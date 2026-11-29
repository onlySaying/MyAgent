import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

// 외부 에이전트(Claude Code 등)가 MCP로 맡긴 작업입니다. (교재 19.3절 RemoteTask, RemoteTaskStore)
//
//   queued ─(차례가 옴)→ running ─(허락 질문)→ approval_required ─(approve/deny 또는 화면에서 답함)→ running
//                                  └→ completed / failed / cancelled
//
// 작업은 대화방과 같은 Session에서 돕니다. 사용자 메시지처럼 대기열에 들어가 차례대로 처리되고, 화면에도 보입니다.
// Agentic Loop는 고치지 않고, AgentRunner가 알려 주는 "시작/끝" 이벤트만 엿들어 상태와 결과를 모읍니다.
// approval_required는 따로 저장하지 않고, 물을 때 AgentRunner에 답을 기다리는 질문이 있는지 보고 정합니다.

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

const KEEP = 100; // 끝난 작업은 최근 100개만 남긴다

@Injectable()
export class RemoteTaskStore {
  private readonly tasks = new Map<string, RemoteTask>();
  private readonly waiters = new Map<string, Set<() => void>>();

  create(caller: string, prompt: string): RemoteTask {
    const task: RemoteTask = { id: `task-${randomBytes(4).toString('hex')}`, caller, prompt, status: 'queued', createdAt: Date.now() };
    this.tasks.set(task.id, task);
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
    this.poke(id);
  }

  private trim(): void {
    const done = [...this.tasks.values()].filter((t) => t.status !== 'queued' && t.status !== 'running');
    for (const t of done.slice(0, Math.max(0, done.length - KEEP))) this.tasks.delete(t.id);
  }
}
