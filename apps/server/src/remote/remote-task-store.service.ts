import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { REDIS, type RedisClient } from '../realtime/redis-client.js';

// 외부 에이전트(Claude Code 등)가 MCP로 맡긴 작업입니다. (교재 19.3절 RemoteTask, RemoteTaskStore)
//
//   queued ─(차례가 옴)→ running ─(허락 질문)→ approval_required ─(approve/deny 또는 화면에서 답함)→ running
//                                  └→ completed / failed / cancelled
//
// 작업은 대화방과 같은 Session에서 돕니다. 사용자 메시지처럼 대기열에 들어가 차례대로 처리되고, 화면에도 보입니다.
// Agentic Loop는 고치지 않고, AgentRunner가 알려 주는 "시작/끝" 이벤트만 엿들어 상태와 결과를 모읍니다.
// approval_required는 따로 저장하지 않고, 물을 때 AgentRunner에 답을 기다리는 질문이 있는지 보고 정합니다.
//
// 실시간 동기화 E단계: 작업을 Redis에도 적습니다(task:{id}, EX 1일). 서버를 다시 켜도 get_task_result가 결과를 돌려준다.
//   - 읽기는 지금처럼 메모리(Map)에서. 바뀔 때마다 Redis에 그대로 덮어쓴다(write-through). 켜질 때 Redis에서 되살린다
//   - 왜 SQLite가 아니라 Redis인가: 외부 작업 결과는 하루 지나면 쓸모없는 휘발성 데이터다. 지울 시점을 TTL이 정해 준다
//   - 켜질 때 queued/running이던 작업은 서버가 죽으며 끊긴 것이다 → failed로 바꾼다(다시 시도할지는 맡긴 쪽이 정한다)

export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface RemoteTask {
  id: string;
  caller: string;
  prompt: string;
  status: TaskStatus;
  result?: string;
  error?: string;
  createdAt: number;
}

const KEEP = 100; // 끝난 작업은 최근 100개만 남긴다(메모리)
const TTL_SEC = 24 * 60 * 60; // Redis에는 하루

@Injectable()
export class RemoteTaskStore implements OnApplicationBootstrap {
  private readonly log = new Logger(RemoteTaskStore.name);
  private readonly tasks = new Map<string, RemoteTask>();
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(@Inject(REDIS) private readonly redis: RedisClient | null) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.redis) return;
    let restored = 0;
    let interrupted = 0;
    try {
      for await (const keys of this.redis.scanIterator({ MATCH: 'task:*', COUNT: 200 })) {
        if (keys.length === 0) continue;
        for (const raw of await this.redis.mGet(keys)) {
          if (!raw) continue;
          const t = JSON.parse(raw) as RemoteTask;
          if (t.status === 'queued' || t.status === 'running') {
            Object.assign(t, { status: 'failed', error: 'MyAgent 서버가 다시 켜져서 작업이 중단되었습니다. 다시 맡겨 주세요.' });
            this.save(t);
            interrupted++;
          }
          this.tasks.set(t.id, t);
          restored++;
        }
      }
      if (restored > 0) this.log.log(`외부 작업 ${restored}개를 Redis에서 되살렸습니다(중단된 것 ${interrupted}개).`);
    } catch (e) {
      this.log.warn(`외부 작업을 되살리지 못했습니다: ${(e as Error).message}`);
    }
  }

  private save(t: RemoteTask): void {
    // 기다리지 않는다. Redis가 잠깐 죽어도 메모리에는 있다
    if (this.redis) void this.redis.set(`task:${t.id}`, JSON.stringify(t), { expiration: { type: 'EX', value: TTL_SEC } }).catch(() => undefined);
  }

  create(caller: string, prompt: string): RemoteTask {
    const task: RemoteTask = { id: `task-${randomBytes(4).toString('hex')}`, caller, prompt, status: 'queued', createdAt: Date.now() };
    this.tasks.set(task.id, task);
    this.save(task);
    this.trim();
    return task;
  }

  get(id: string): RemoteTask | undefined {
    return this.tasks.get(id);
  }

  running(id: string): void {
    this.update(id, { status: 'running' });
  }

  finish(id: string, outcome: { text?: string; error?: string; cancelled?: boolean }): void {
    if (outcome.cancelled) this.update(id, { status: 'cancelled', result: outcome.text });
    else if (outcome.error && !outcome.text) this.update(id, { status: 'failed', error: outcome.error });
    else this.update(id, { status: 'completed', result: outcome.text || '(no text reply)', error: outcome.error });
  }

  wait(id: string, ms: number): Promise<void> {
    // 상태가 바뀌거나 ms가 지나면 풀립니다. get_task_result가 "바쁘면 조금 기다렸다가 답한다"에 씁니다.
    return new Promise((resolve) => {
      const set = this.waiters.get(id) ?? new Set();
      this.waiters.set(id, set);
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      set.add(done);
    });
  }

  poke(id: string): void {
    // 상태는 그대로지만 기다리는 쪽을 깨워야 할 때(허락 질문이 생겼을 때)
    for (const w of [...(this.waiters.get(id) ?? [])]) w();
  }

  private update(id: string, change: Partial<RemoteTask>): void {
    const t = this.tasks.get(id);
    if (!t) return;
    Object.assign(t, change);
    this.save(t);
    this.poke(id);
  }

  private trim(): void {
    const done = [...this.tasks.values()].filter((t) => t.status !== 'queued' && t.status !== 'running');
    for (const t of done.slice(0, Math.max(0, done.length - KEEP))) this.tasks.delete(t.id);
  }
}
