import type { AgentProfile } from '../core/agent-settings.js';
import type { MessageSpan } from '../conversation/conversation.js';
import type { ModelRegistry } from '../model/model-registry.service.js';
import { ModelSettings } from '../model/model-settings.service.js';
import { Opus55 } from '../model/models.js';
import { modeNote } from '../prompt/mode-notes.js';
import { AgentSession } from './agent-session.service.js';

export class Agent {
  // 에이전트 한 명(노이 또는 시안)에게 딸린 것을 한데 묶습니다. (교재 12장 확장, 18장 Agent Team의 준비)
  //
  //   session   : 대화 기록, Permission Mode, 항상 허용 목록
  //   settings  : 고른 Model, 생각, Effort
  //   teammates : delegate_task로 일을 맡길 수 있는 동료 (진행자 노이 → 시안)
  //
  // 에이전트마다 따로 가져야 하는 상태는 여기, 모두가 함께 쓰는 기능(Model 호출, Tool, Permission 규칙, 대화방)은 Nest Singleton입니다.
  //
  // 대화방(화면 기록)은 하나지만 Model에게 보내는 대화 기록(Conversation)은 에이전트마다 따로입니다.
  //   노이의 기록: 주인님 메시지, 노이의 답, delegate_task 결과(시안의 보고)
  //   시안의 기록: 노이가 맡긴 요청, 시안의 작업과 보고
  // 시안은 수다를 몰라도 되고(Token 절약), 요청문에 필요한 것이 다 적혀 오기 때문입니다.

  readonly session: AgentSession;
  readonly settings: ModelSettings;
  teammates: Agent[] = [];

  constructor(profile: AgentProfile, models: ModelRegistry) {
    this.session = new AgentSession(profile);
    const initial = (profile.model && models.findById(profile.model)) || Opus55;
    this.settings = new ModelSettings(models, profile.id, initial);
  }

  get id(): string {
    return this.session.id;
  }

  get profile(): AgentProfile {
    return this.session.profile;
  }

  beginSpan(text: string, editToolNames: string[]): MessageSpan {
    // 이 에이전트의 대화 기록에 새 메시지(사용자 입력 또는 노이의 요청)를 엽니다.
    // Mode가 바뀐 뒤 첫 메시지면 바로 뒤에 Mode 안내를 한 번 끼워 넣습니다(교재 11장, mode-notes.ts).
    const conversation = this.session.conversation;
    const previousMode = conversation.lastMode;
    const span = conversation.addMessageSpan({ text });
    span.mode = this.session.permissionMode;
    if (span.mode !== previousMode) span.systemNote = modeNote(span.mode, this.session.canUseKind('edit') ? editToolNames : []);
    return span;
  }
}
