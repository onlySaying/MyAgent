import { Injectable } from '@nestjs/common';
import type { PermissionModeName } from '@myagent/protocol';
import { AgentSettings } from '../core/agent-settings.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { Agent } from './agent.js';

@Injectable()
export class AgentHub {
  // 작업 폴더 settings.json의 agents 목록대로 에이전트를 만들어 들고 있습니다. (교재 12장 확장)
  // Nest DI가 만드는 Singleton은 이것 하나이고, 에이전트들은 이 안에서 평범한 new로 만듭니다.
  // 에이전트 수가 설정 파일로 정해지기 때문입니다(DI 등록은 코드에 고정된 개수만 할 수 있다).
  //
  // 첫 번째 에이전트가 방의 진행자(lead)입니다. 감독이 판단을 못 하면 진행자가 주인님 말에 답합니다.

  private readonly agents = new Map<string, Agent>();
  private readonly modeListeners = new Set<() => void>();

  constructor(settings: AgentSettings, models: ModelRegistry) {
    for (const profile of settings.data.agents) this.agents.set(profile.id, new Agent(profile, models));
  }

  get lead(): Agent {
    return this.all()[0];
  }

  get(id: unknown): Agent | undefined {
    return typeof id === 'string' ? this.agents.get(id) : undefined;
  }

  all(): Agent[] {
    return [...this.agents.values()]; // settings.json에 적은 순서 그대로
  }

  get permissionMode(): PermissionModeName {
    return this.lead.session.permissionMode;
  }

  setPermissionMode(mode: PermissionModeName): void {
    // Permission Mode는 방 전체에 하나입니다. 계획 Mode면 노이가 맡긴 시안의 일도 계획만 세워야 하니까요.
    // 판정은 에이전트마다 하므로(PermissionSystem.check(session)) 모두에게 같은 값을 넣습니다.
    if (mode === this.permissionMode) return;
    for (const a of this.all()) a.session.setPermissionMode(mode);
    for (const l of this.modeListeners) l();
  }

  onModeChanged(listener: () => void): void {
    this.modeListeners.add(listener);
  }

  private readonly contextListeners = new Set<() => void>();

  onContextChanged(listener: () => void): void {
    // Context 사용량이 바뀌면(차례가 끝나거나 /clear) 모든 기기에 새 미터 값을 방송하려고 RealtimeServer가 구독합니다.
    this.contextListeners.add(listener);
  }

  notifyContext(): void {
    for (const l of this.contextListeners) l();
  }
}
