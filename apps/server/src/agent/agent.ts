import { ChatStore } from '../chat/chat-store.service.js';
import type { AgentProfile } from '../core/agent-settings.js';
import type { ModelRegistry } from '../model/model-registry.service.js';
import { ModelSettings } from '../model/model-settings.service.js';
import { Opus55 } from '../model/models.js';
import { AgentRunner, type RunnerDeps } from './agent-runner.service.js';
import { AgentSession } from './agent-session.service.js';

export class Agent {
  // 에이전트 한 명(노이 또는 시안)에게 딸린 것을 한데 묶습니다. (교재 12장 확장, 18장 Agent Team의 준비)
  //
  //   session  : 대화 기록, Permission Mode, 항상 허용 목록
  //   settings : 고른 Model, 생각, Effort
  //   store    : 화면용 기록
  //   runner   : 대기열과 처리 루프
  //
  // 에이전트마다 따로 가져야 하는 상태는 여기, 모두가 함께 쓰는 기능(Model 호출, Tool, Permission 규칙)은 Nest Singleton입니다.
  // 교재처럼 Singleton 하나에 상태를 두면 에이전트를 늘릴 수 없으므로, "상태"와 "기능"을 나눴습니다.

  readonly session: AgentSession;
  readonly settings: ModelSettings;
  readonly store = new ChatStore();
  readonly runner: AgentRunner;

  constructor(profile: AgentProfile, models: ModelRegistry, deps: RunnerDeps) {
    this.session = new AgentSession(profile);
    const initial = (profile.model && models.findById(profile.model)) || Opus55;
    this.settings = new ModelSettings(models, profile.id, initial);
    this.runner = new AgentRunner(this, deps);
  }

  get id(): string {
    return this.session.id;
  }

  get profile(): AgentProfile {
    return this.session.profile;
  }
}
