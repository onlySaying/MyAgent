import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { MessageType, type MascotAlertData, type ReminderAction, type ReminderResolvedData } from '@myagent/protocol';
import { MailTasks } from './mail-tasks.js';
import { Followups } from '../assistant/followups.js';
import { JobWatch } from '../assistant/job-watch.js';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { Runtime } from '../core/runtime.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { PushService } from './push.service.js';

// 일정·할 일 알림입니다. (꼬미의 "알람"을 Google 캘린더·Tasks와 연결)
// 1분마다 Google 캘린더(앞으로 3시간)와 Tasks(오늘 시각이 정해진 것)를 읽어서,
//   10분 전 → "곧" 알림, 그 시각 → "지금" 알림
// 을 보냅니다. 마스코트는 뛰어다니며 알리고, 웹 화면에는 안내 한 줄이 남습니다.
//
// 웹 화면은 알림을 카드로 보여 주고 [완료]·[10분 뒤]를 누를 수 있다(act). 완료는 할 일만(Tasks의 complete_task), 일정은 확인만.
//
// Model을 부르지 않습니다(비용 0). MCP Tool을 서버가 직접 부른다(노이가 부르는 것과 같은 Tool, 읽기만).
// Google에 로그인하지 않았으면(gcal·gtasks Tool이 없으면) 아무것도 하지 않는다.

const EVERY_MS = 60_000;
const SOON_MIN = 10;
const SNOOZE_MIN = 10;

interface Item {
  id: string;
  title: string;
  at: Date;
  kind: 'event' | 'task';
}

@Injectable()
export class ReminderService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(ReminderService.name);
  private timer?: NodeJS.Timeout;
  private readonly fired = new Map<string, number>(); // "id:soon" → 보낸 시각(하루 지나면 잊는다)
  private readonly recent = new Map<string, Item>(); //  알린 것(카드의 버튼이 가리키는 대상). 하루 지나면 잊는다
  private readonly snoozes = new Set<NodeJS.Timeout>();

  constructor(
    private readonly tools: ToolRegistry,
    private readonly agents: AgentHub,
    private readonly hub: ConnectionHub,
    private readonly runner: AgentRunner,
    private readonly push: PushService,
    private readonly mail: MailTasks,
    private readonly followups: Followups,
    private readonly jobs: JobWatch,
  ) {}

  onApplicationBootstrap(): void {
    if (Runtime.isTeammate || Runtime.role !== 'core') return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    setTimeout(() => void this.tick(), 15_000); // 켜진 직후 MCP 연결을 조금 기다렸다가 한 번
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    for (const t of this.snoozes) clearTimeout(t);
  }

  async tick(): Promise<void> {
    const notify = (id: string, message: string) => {
      const at = new Date();
      const title = message.split('\n')[0];
      this.recent.set(id, {id, title, at, kind:'event'});
      this.hub.broadcast<MascotAlertData>(MessageType.MascotAlert, {id, kind:'event', title, at:at.toISOString(), when:'now', minutes:0});
      this.runner.announce('info', message);
      void this.push.send('시안 · 확인할 일', title, {tag:id}).catch(() => {});
    };
    void this.followups.tick(notify).catch(err => this.log.warn('비서 알림 확인 실패: ' + String(err)));
    void this.jobs.tick(notify).catch(err => this.log.warn('채용공고 확인 실패: ' + String(err)));
    for (const task of this.mail.due(new Date())) {
      this.fire({ id: 'mail:' + task.id, title: task.title, at: new Date(task.reminder!), kind: 'task' }, 'now', 0, true);
    }
    const items = [...(await this.events()), ...(await this.tasks())];
    const now = Date.now();
    for (const [k, t] of this.fired) if (now - t > 86_400_000) this.fired.delete(k);
    for (const [k, it] of this.recent) if (now - it.at.getTime() > 86_400_000) this.recent.delete(k);
    for (const it of items) {
      const diff = it.at.getTime() - now;
      if (diff > 0 && diff <= SOON_MIN * 60_000) this.fire(it, 'soon', Math.ceil(diff / 60_000));
      else if (diff <= 0 && diff > -5 * 60_000) this.fire(it, 'now', 0);
    }
  }

  private fire(it: Item, when: 'soon' | 'now', minutes: number, again = false): void {
    const key = `${it.id}:${when}`;
    if (this.fired.has(key) && !again) return;
    this.fired.set(key, Date.now());
    this.recent.set(it.id, it);
    const label = it.kind === 'event' ? '일정' : '할 일';
    this.hub.broadcast<MascotAlertData>(MessageType.MascotAlert, { id: it.id, kind: it.kind, title: it.title, at: it.at.toISOString(), when, minutes });
    this.runner.announce('info', when === 'soon' ? `⏰ ${minutes}분 뒤 ${label}: ${it.title}` : `⏰ 지금 ${label}: ${it.title}`);
    this.log.log(`알림(${when}): ${label} ${it.title}`);
    void this.push.send('노이 · 알림', when === 'soon' ? `${minutes}분 뒤 ${label}: ${it.title}` : `지금 ${label}: ${it.title}`, { tag: it.id }).catch(() => {});
  }

  // /alarm test: 가짜 할 일 알림. 카드의 버튼도 시험할 수 있다([완료]는 Google에 아무것도 하지 않는다)
  test(): void {
    this.fire({ id: `test:${Date.now()}`, title: '알림 시험', at: new Date(Date.now() + SOON_MIN * 60_000), kind: 'task' }, 'soon', SOON_MIN);
  }

  // 알림 카드의 버튼. 결과는 모든 기기에 알려 카드를 닫는다
  async act(id: string, action: ReminderAction): Promise<void> {
    const it = this.recent.get(id);
    const done = (ok: boolean, message?: string) => this.hub.broadcast<ReminderResolvedData>(MessageType.ReminderResolved, { id, action, ok, message });
    if (!it) return done(false, '지난 알림이라 처리할 수 없어요.');
    if (id.startsWith('mail:')) {
      try {
        if (action === 'snooze') this.mail.reschedule(id.slice(5), 'reminder', new Date(Date.now() + SNOOZE_MIN * 60_000).toISOString());
        else this.mail.complete(id.slice(5));
        this.recent.delete(id);
        return done(true);
      } catch { return done(false, '메일 할 일이 이미 완료되었거나 변경됐어요.'); }
    }
    if (action === 'snooze') {
      const t = setTimeout(() => {
        this.snoozes.delete(t);
        this.fire(it, 'now', 0, true);
      }, SNOOZE_MIN * 60_000);
      this.snoozes.add(t);
      this.runner.announce('info', `⏰ ${SNOOZE_MIN}분 뒤에 다시 알려 줄게요: ${it.title}`);
      return done(true);
    }
    if (it.kind === 'event') return done(true); // 일정은 "확인"만
    if (it.id.startsWith('test:')) return done(true); // 시험 알림
    const r = await this.completeTask(it.id.slice(2));
    if (r === true) this.runner.announce('info', `✓ 할 일 완료: ${it.title}`);
    else this.log.warn(`할 일 완료 실패(${it.title}): ${r}`);
    done(r === true, r === true ? undefined : '완료 처리를 못 했어요. 노이에게 부탁해 주세요.');
  }

  private async completeTask(taskId: string): Promise<true | string> {
    // complete_task의 입력 이름은 Tool 정의(inputSchema)를 보고 맞춘다(MCP Server가 이름을 바꿔도 되게)
    const name = 'mcp__gtasks__complete_task';
    if (!this.tools.kindOf(name)) return 'Google Tasks 연결 없음';
    const def = this.tools.getDefinitions((_, n) => n === name)[0] as { inputSchema?: { properties?: Record<string, unknown>; required?: string[] } } | undefined;
    const props = Object.keys(def?.inputSchema?.properties ?? {});
    const args: Record<string, string> = {};
    for (const p of props) {
      if (/^(task_?id|id|task)$/i.test(p)) args[p] = taskId;
      else if (/list/i.test(p)) args[p] = '~default';
    }
    if (Object.keys(args).length === 0) args.taskId = taskId;
    const r = await this.tools.execute(name, JSON.stringify(args), this.agents.lead.session, AbortSignal.timeout(20_000));
    return r.isSuccess ? true : `${r.content.slice(0, 200)} (입력 ${JSON.stringify(args)}, 정의 ${JSON.stringify(def?.inputSchema ?? {}).slice(0, 300)})`;
  }

  private async call(name: string, args: unknown): Promise<unknown> {
    if (!this.tools.kindOf(name)) return undefined; // Google에 아직 로그인 안 함
    const r = await this.tools.execute(name, JSON.stringify(args), this.agents.lead.session, AbortSignal.timeout(20_000));
    if (!r.isSuccess) {
      this.log.warn(`${name} 실패: ${r.content.slice(0, 200)}`);
      return undefined;
    }
    try {
      return JSON.parse(r.content) as unknown;
    } catch {
      return undefined;
    }
  }

  private async events(): Promise<Item[]> {
    const now = new Date();
    const data = await this.call('mcp__gcal__list_events', { startTime: local(now), endTime: local(new Date(now.getTime() + 3 * 3600_000)), orderBy: 'startTime' });
    const out: Item[] = [];
    walk(data, (o) => {
      const title = str(o.summary) ?? str(o.title);
      const start = o.start as Record<string, unknown> | string | undefined;
      const when = typeof start === 'string' ? start : str(start?.dateTime); // 종일 일정(date만 있음)은 알리지 않는다
      if (title && when && str(o.id)) out.push({ id: `e:${o.id as string}`, title, at: new Date(when), kind: 'event' });
    });
    return out.filter((i) => !Number.isNaN(i.at.getTime()));
  }

  private async tasks(): Promise<Item[]> {
    const today = local(new Date()).slice(0, 10);
    const data = await this.call('mcp__gtasks__list_tasks', { filter: { state: 'UNCOMPLETED', timeFilter: { property: 'SCHEDULED_TIME', startDate: today, endDate: today } } });
    const out: Item[] = [];
    walk(data, (o) => {
      const title = str(o.title);
      const date = str(o.scheduledDate);
      const time = str(o.scheduledTime);
      if (!title || !date || !time || o.completed === true || !str(o.id)) return;
      out.push({ id: `t:${o.id as string}`, title, at: new Date(`${date}T${time}+09:00`), kind: 'task' }); // Tasks는 서울 시각으로 넣는다
    });
    return out.filter((i) => !Number.isNaN(i.at.getTime()));
  }
}

function walk(v: unknown, visit: (o: Record<string, unknown>) => void): void {
  // Tool 결과의 모양이 바뀌어도 되게, 안의 객체를 모두 훑으며 일정·할 일처럼 생긴 것을 고른다
  if (Array.isArray(v)) for (const x of v) walk(x, visit);
  else if (v && typeof v === 'object') {
    visit(v as Record<string, unknown>);
    for (const x of Object.values(v)) if (x && typeof x === 'object') walk(x, visit);
  }
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function local(d: Date): string {
  // "2026-11-30T21:50:00" (서울 시각, 노이가 쓰는 것과 같은 모양)
  const s = new Date(d.getTime() + 9 * 3600_000).toISOString();
  return s.slice(0, 19);
}
