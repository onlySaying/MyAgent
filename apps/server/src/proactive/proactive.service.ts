import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { AgentPaths } from '../core/agent-paths.js';
import { AgentSettings } from '../core/agent-settings.js';
import { Runtime } from '../core/runtime.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';

// 노이·시안이 먼저 말을 거는 일입니다. (주인님이 말해야만 움직이던 것을 비서답게)
//   1. 아침 브리핑: 정해진 시각(기본 8:30) 뒤 처음 화면이 켜져 있을 때 하루 한 번. 오늘 일정·날씨·밤사이 메일을 둘이 만담처럼
//   2. 늦은 밤 잔소리: 새벽 1~5시에 PC를 쓰고 있으면(마지막 입력이 2분 안) 시안이 하룻밤에 한 번
//   3. 빈 시간: 일정이 끝났는데 다음 일정까지 1시간 넘게 비면 노이가 알려 주고 할 일(Tasks)을 하나 권한다
// (회의 10분 전 알림은 ReminderService가 이미 한다: Model을 부르지 않는 카드 알림)
//
// 노이·시안이 직접 Tool(캘린더·Gmail·Tasks·웹 검색)을 불러 확인한다. 여기서는 "지금 이걸 해"라는 알림만 넣는다(AgentRunner.enqueueEvent).
// 대화 중이면(대기열이 비어 있지 않으면) 끼어들지 않고 다음 분에 다시 본다.
// 오늘 한 일은 ~/.myagent/proactive.json에 적어 둔다(서버를 다시 켜도 아침 브리핑을 두 번 하지 않게).

const EVERY_MS = 60_000;
const GAP_CHECK_MS = 5 * 60_000;

interface State {
  briefing?: string; // 마지막으로 한 날(YYYY-MM-DD, 서울)
  lateNight?: string; // 마지막으로 잔소리한 밤(그 밤이 시작된 날)
  gaps?: string[]; // 오늘 알린 빈 시간(일정 id)
}

interface Ev {
  id: string;
  title: string;
  start: Date;
  end: Date;
}

@Injectable()
export class ProactiveService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(ProactiveService.name);
  private readonly file = path.join(AgentPaths.userConfigDir, 'proactive.json');
  private timer?: NodeJS.Timeout;
  private lastGapCheck = 0;

  constructor(
    private readonly settings: AgentSettings,
    private readonly runner: AgentRunner,
    private readonly hub: ConnectionHub,
    private readonly tools: ToolRegistry,
    private readonly agents: AgentHub,
  ) {}

  private get cfg() {
    return this.settings.data.proactive;
  }

  onApplicationBootstrap(): void {
    if (Runtime.isTeammate || Runtime.role !== 'core' || !this.cfg.enabled) return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn(`먼저 말 걸기 실패: ${String(e)}`)), EVERY_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  // /proactive briefing|night|gap: 시각을 기다리지 않고 바로 시험
  async trigger(what: 'briefing' | 'night' | 'gap'): Promise<string> {
    if (what === 'briefing') {
      await this.briefing();
      return '아침 브리핑을 넣었어요.';
    }
    if (what === 'night') {
      this.lateNight(new Date(), true);
      return '늦은 밤 잔소리를 넣었어요.';
    }
    const ok = await this.gaps(new Date(), true);
    return ok ? '빈 시간 알림을 넣었어요.' : '오늘 일정에서 빈 시간을 찾지 못했어요(일정이 없거나 Google 연결 없음).';
  }

  private async tick(): Promise<void> {
    if (!this.runner.idle || this.hub.count === 0) return; // 대화 중이거나 아무 화면도 안 켜져 있으면 다음에
    const now = new Date();
    const { hour, minute, day } = seoul(now);
    const st = this.read();

    // 1. 아침 브리핑: 정한 시각 ~ 12시 사이, 오늘 아직 안 했으면
    const [bh, bm] = this.cfg.briefing.split(':').map(Number);
    if (st.briefing !== day && hour < 12 && hour * 60 + minute >= bh * 60 + bm) {
      this.save({ ...st, briefing: day });
      return this.briefing();
    }

    // 2. 늦은 밤
    if (this.cfg.lateNight && hour >= 1 && hour < 5) {
      const night = seoul(new Date(now.getTime() - 6 * 3600_000)).day; // 새벽 3시면 "어젯밤"
      if (st.lateNight !== night && (await idleSeconds()) < 120) {
        this.save({ ...st, lateNight: night });
        return this.lateNight(now);
      }
    }

    // 3. 빈 시간(5분마다 캘린더 확인)
    if (this.cfg.gaps && hour >= 8 && hour < 21 && Date.now() - this.lastGapCheck > GAP_CHECK_MS) {
      this.lastGapCheck = Date.now();
      await this.gaps(now);
    }
  }

  private async briefing(): Promise<void> {
    const { date, time } = seoul(new Date());
    this.log.log('아침 브리핑');
    // 웹 검색은 허락을 묻는 Tool이라, 날씨·뉴스는 서버가 미리 받아 넣는다
    const weather = await this.weather().catch((e) => void this.log.warn(`날씨 실패: ${String(e)}`));
    const news = await this.news().catch((e) => void this.log.warn(`뉴스 실패: ${String(e)}`));
    this.runner.enqueueEvent(
      '아침 브리핑',
      `[아침 브리핑] 지금은 ${date} ${time}. 주인님께 아침 인사를 하면서 오늘을 짧게 알려 줘. Tool로 직접 확인해:
1) 오늘 일정(캘린더, 오늘 하루)
2) ${weather ? `오늘 날씨(이미 확인함, 검색하지 마): ${weather}` : `${this.cfg.location} 오늘 날씨는 확인하지 못했어. 날씨는 말하지 마`}
3) 어제부터 온 안 읽은 메일 중 중요해 보이는 것(mail 도구, query "is:unread newer_than:1d category:primary". 광고·뉴스레터·자동 알림은 빼고 사람이 보낸 것 위주, 최대 3개: 누가, 무슨 일로)
4) 할 일(Tasks)에 오늘 것이 있으면 한두 개
5) ${news ? `오늘 주요 뉴스 제목(이미 받아 옴, 검색하지 마). 이 중 2~3개만 골라 한 줄씩 쉽게:
${news}` : '뉴스는 받아 오지 못했어. 뉴스는 말하지 마'}
노이가 먼저 밝게 일정·날씨·할 일을 말하고, 시안이 메일과 뉴스를 정리하듯 받아치는 만담으로. 각자 4~6문장, 표나 긴 목록은 쓰지 마. 확인 못 한 건 못 했다고 하고, 없는 건 지어내지 마.`,
      ['noi', 'sian'],
    );
  }

  private async news(): Promise<string> {
    // Google 뉴스 한국 주요 기사(RSS, 키 없음). 제목만 8개
    const xml = await (await fetch('https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko', { signal: AbortSignal.timeout(10_000) })).text();
    const titles = [...xml.matchAll(/<item>[\s\S]*?<title>([^<]+)<\/title>/g)].map((m) => decodeXml(m[1])).slice(0, 8);
    if (!titles.length) throw new Error('기사 없음');
    return titles.map((t) => `- ${t}`).join('\n');
  }

  private async weather(): Promise<string> {
    // Open-Meteo(키 없음). 지역 이름 → 좌표 → 오늘 최고·최저 기온, 비 올 확률, 지금 기온
    // 한글 지명은 검색이 안 돼서(서울 → 결과 없음) 자주 쓰는 곳은 영어 이름으로 바꿔 찾는다
    const name = CITY[this.cfg.location] ?? this.cfg.location;
    const g = (await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=ko`, { signal: AbortSignal.timeout(10_000) })).json()) as { results?: { latitude: number; longitude: number; name: string }[] };
    const at = g.results?.[0];
    if (!at) throw new Error('지역을 못 찾음');
    const q = `latitude=${at.latitude}&longitude=${at.longitude}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&current=temperature_2m,weather_code&timezone=Asia%2FSeoul&forecast_days=1`;
    const w = (await (await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(10_000) })).json()) as {
      current: { temperature_2m: number; weather_code: number };
      daily: { temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[]; weather_code: number[] };
    };
    const d = w.daily;
    return `${at.name}, ${sky(d.weather_code[0])}, 지금 ${w.current.temperature_2m}°C, 최저 ${d.temperature_2m_min[0]}°C / 최고 ${d.temperature_2m_max[0]}°C, 비 올 확률 ${d.precipitation_probability_max[0]}%`;
  }

  private lateNight(now: Date, test = false): void {
    const { time } = seoul(now);
    this.log.log('늦은 밤 잔소리');
    this.runner.enqueueEvent(
      '늦은 밤',
      `[늦은 밤] 지금 ${time}${test ? '(시험)' : ''}인데 주인님이 아직 PC를 쓰고 있어. 시안이 짧게(1~2문장) 이제 자라고 잔소리해. 걱정하는 티는 덜 내고 새침하게. 노이는 거들어도 되고 안 해도 돼(거들면 1문장).`,
      ['sian'],
    );
  }

  private async gaps(now: Date, test = false): Promise<boolean> {
    const evs = await this.todayEvents(now);
    const st = this.read();
    const day = seoul(now).day;
    const told = (st.gaps ?? []).filter((g) => g.startsWith(day)); // 지난날 것은 버린다
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      const next = evs.slice(i + 1).find((e) => e.start.getTime() >= ev.end.getTime());
      const sinceEnd = now.getTime() - ev.end.getTime();
      const free = next ? (next.start.getTime() - ev.end.getTime()) / 60_000 : Infinity;
      const key = `${day}:${ev.id}`;
      const fresh = test || (sinceEnd >= 0 && sinceEnd < 10 * 60_000);
      if (!fresh || free < 60 || told.includes(key)) continue;
      if (!next && seoul(now).hour >= 18) continue; // 저녁에 마지막 일정이 끝난 건 "빈 시간"이 아니다
      this.save({ ...st, gaps: [...told, key] });
      this.log.log(`빈 시간: ${ev.title} 뒤`);
      const until = next ? `다음 일정 "${next.title}"(${seoul(next.start).time})까지 약 ${Math.round(free / 60)}시간` : '오늘 남은 일정이 없어';
      this.runner.enqueueEvent(
        '빈 시간',
        `[빈 시간] 방금 "${ev.title}" 일정이 끝났고 ${until} 비어 있어. 노이가 짧게(2문장 안) 알려 주고, 할 일(Tasks)을 확인해서 이 시간에 할 만한 게 있으면 하나만 골라 권해 줘. 없으면 쉬라고 해.`,
        ['noi'],
      );
      return true;
    }
    return false;
  }

  private async todayEvents(now: Date): Promise<Ev[]> {
    const name = 'mcp__gcal__list_events';
    if (!this.tools.kindOf(name)) return [];
    const day = seoul(now).day;
    const r = await this.tools.execute(name, JSON.stringify({ startTime: `${day}T00:00:00`, endTime: `${day}T23:59:59`, orderBy: 'startTime' }), this.agents.lead.session, AbortSignal.timeout(20_000));
    if (!r.isSuccess) return [];
    let data: unknown;
    try {
      data = JSON.parse(r.content);
    } catch {
      return [];
    }
    const out: Ev[] = [];
    walk(data, (o) => {
      const title = typeof o.summary === 'string' ? o.summary : undefined;
      const s = (o.start as Record<string, unknown> | undefined)?.dateTime;
      const e = (o.end as Record<string, unknown> | undefined)?.dateTime;
      if (title && typeof s === 'string' && typeof e === 'string' && typeof o.id === 'string') out.push({ id: o.id, title, start: new Date(s), end: new Date(e) });
    });
    return out.filter((e) => !Number.isNaN(e.start.getTime())).sort((a, b) => a.start.getTime() - b.start.getTime());
  }

  private read(): State {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as State;
    } catch {
      return {};
    }
  }

  private save(s: State): void {
    fs.writeFileSync(this.file, JSON.stringify(s, null, 2));
  }
}

function seoul(d: Date): { day: string; date: string; time: string; hour: number; minute: number } {
  const s = new Date(d.getTime() + 9 * 3600_000);
  const day = s.toISOString().slice(0, 10);
  const hour = s.getUTCHours();
  const minute = s.getUTCMinutes();
  const week = '일월화수목금토'[s.getUTCDay()];
  return { day, date: `${s.getUTCMonth() + 1}월 ${s.getUTCDate()}일(${week})`, time: `${hour}시 ${minute}분`, hour, minute };
}

const CITY: Record<string, string> = {
  서울: 'Seoul', 부산: 'Busan', 인천: 'Incheon', 대구: 'Daegu', 대전: 'Daejeon', 광주: 'Gwangju', 울산: 'Ulsan', 세종: 'Sejong',
  수원: 'Suwon', 성남: 'Seongnam', 고양: 'Goyang', 용인: 'Yongin', 창원: 'Changwon', 청주: 'Cheongju', 전주: 'Jeonju', 제주: 'Jeju', 춘천: 'Chuncheon', 포항: 'Pohang',
};

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function sky(code: number): string {
  // WMO 날씨 코드 → 한국어
  if (code === 0) return '맑음';
  if (code <= 3) return '구름 조금~많음';
  if (code <= 48) return '안개';
  if (code <= 57) return '이슬비';
  if (code <= 67) return '비';
  if (code <= 77) return '눈';
  if (code <= 82) return '소나기';
  if (code <= 86) return '눈보라';
  return '뇌우';
}

function walk(v: unknown, visit: (o: Record<string, unknown>) => void): void {
  if (Array.isArray(v)) for (const x of v) walk(x, visit);
  else if (v && typeof v === 'object') {
    visit(v as Record<string, unknown>);
    for (const x of Object.values(v)) if (x && typeof x === 'object') walk(x, visit);
  }
}

// Windows: 마지막 키보드·마우스 입력 뒤 지난 초. 실패하면 Infinity(쓰는 중이 아닌 것으로)
function idleSeconds(): Promise<number> {
  if (process.platform !== 'win32') return Promise.resolve(Infinity);
  const ps = `Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Idle { [StructLayout(LayoutKind.Sequential)] struct L { public uint s; public uint t; }
[DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l);
public static uint Sec() { L l = new L(); l.s = 8; GetLastInputInfo(ref l); return ((uint)Environment.TickCount - l.t) / 1000; } }
'@
[Idle]::Sec()`;
  return new Promise((resolve) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15_000, windowsHide: true }, (err, out) => {
      const n = Number(String(out).trim());
      resolve(err || Number.isNaN(n) ? Infinity : n);
    }),
  );
}
