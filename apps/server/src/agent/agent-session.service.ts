import { Injectable } from '@nestjs/common';
import type { PermissionModeName } from '@myagent/protocol';
import { Conversation } from '../conversation/conversation.js';

@Injectable()
export class AgentSession {
  // 에이전트 한 명이 유지하는 상태입니다. (교재 3.5·11.2절 AgentSession)
  // 서버에 하나만 있고, 연결된 모든 기기(PC, iPad, iPhone)가 같은 대화를 함께 봅니다.
  // 18장의 Agent Team에서는 팀원마다 Session이 따로 있어서, 에이전트마다 Permission Mode가 다를 수 있습니다.

  readonly conversation = new Conversation();

  private mode: PermissionModeName = 'manual';
  private readonly listeners = new Set<() => void>();

  get permissionMode(): PermissionModeName {
    return this.mode;
  }

  setPermissionMode(mode: PermissionModeName): void {
    if (this.mode === mode) return;
    this.mode = mode;
    for (const l of this.listeners) l();
  }

  onModeChanged(listener: () => void): void {
    // 바뀐 Mode를 모든 기기에 방송하려고 RealtimeServer가 구독합니다.
    this.listeners.add(listener);
  }
}
