import type { PermissionModeName } from '@myagent/protocol';
import { Conversation } from '../conversation/conversation.js';
import type { AgentProfile } from '../core/agent-settings.js';

export class AgentSession {
  // 에이전트 한 명이 유지하는 상태입니다. (교재 3.5·11.2절 AgentSession)
  // 12장부터 에이전트가 여럿(노이, 시안)이라 Nest Singleton이 아니라 에이전트마다 하나씩 만듭니다(AgentHub).
  // 연결된 모든 기기(PC, iPad, iPhone)는 같은 에이전트의 같은 대화를 함께 봅니다.

  readonly conversation = new Conversation();
  readonly allowedTools = new Set<string>();
  // "항상 허용"한 Tool 이름(소문자). 노이에게 허락한 것이 시안에게 넘어가지 않게 에이전트마다 따로 둡니다(교재 10장).
  // 메모리에만 두므로 서버를 다시 켜면 비워집니다.

  private mode: PermissionModeName = 'manual';
  private readonly listeners = new Set<() => void>();

  constructor(readonly profile: AgentProfile) {}

  get id(): string {
    return this.profile.id;
  }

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

  canUseKind(kind: string): boolean {
    // 이 에이전트가 이 분류의 Tool을 쓸 수 있는지(settings.json의 agents[].toolKinds).
    return (this.profile.toolKinds as string[]).includes(kind);
  }
}
