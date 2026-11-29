import { Injectable } from '@nestjs/common';
import { AgentSettings } from '../core/agent-settings.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { Agent } from './agent.js';
import { AgenticLoop } from './agentic-loop.service.js';

@Injectable()
export class AgentHub {
  // 작업 폴더 settings.json의 agents 목록대로 에이전트를 만들어 들고 있습니다. (교재 12장 확장)
  // Nest DI가 만드는 Singleton은 이것 하나이고, 에이전트들은 이 안에서 평범한 new로 만듭니다.
  // 에이전트 수가 설정 파일로 정해지기 때문입니다(DI 등록은 코드에 고정된 개수만 할 수 있다).

  private readonly agents = new Map<string, Agent>();

  constructor(settings: AgentSettings, models: ModelRegistry, loop: AgenticLoop, hub: ConnectionHub, providers: ProviderRegistry, tools: ToolRegistry) {
    const deps = { loop, hub, models, providers, tools };
    for (const profile of settings.data.agents) this.agents.set(profile.id, new Agent(profile, models, deps));
  }

  get(id: unknown): Agent | undefined {
    return typeof id === 'string' ? this.agents.get(id) : undefined;
  }

  all(): Agent[] {
    return [...this.agents.values()]; // settings.json에 적은 순서 그대로
  }
}
