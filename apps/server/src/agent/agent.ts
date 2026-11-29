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
  //   seen      : 방의 대화를 어디까지 들었는지 (AgentRunner.digest)
  //
  // 에이전트마다 따로 가져야 하는 상태는 여기, 모두가 함께 쓰는 기능(Model 호출, Tool, Permission 규칙, 대화방)은 Nest Singleton입니다.
  //
  // 대화방(화면 기록)은 하나지만 Model에게 보내는 대화 기록(Conversation)은 에이전트마다 따로입니다.
  // 같은 대화를 보지만 "나"의 자리가 다르기 때문입니다. 노이의 기록에서 노이의 말은 assistant, 시안의 말은 user 쪽("시안: …")입니다.

  readonly session: AgentSession;
  readonly settings: ModelSettings;
  seen = 0;
  lastInputTokens = 0;
  compactBaseline?: number;
  // 마지막 자동 요약 직후 첫 요청의 입력 Token(요약 + 고정 부분). 이보다 충분히 늘어야 다시 요약한다(Compactor.needs)
  awaitingBaseline = false; // 요약했고, 다음 요청의 입력을 기준선으로 적을 차례 // 이 에이전트의 마지막 요청 입력 합계 = 지금 Context Window를 얼마나 쓰는지(교재 16장)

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

  beginSpan(text: string, editToolNames: string[], images?: { mediaType: string; data: string }[]): MessageSpan {
    // 이 에이전트의 대화 기록에 새 메시지(방에서 새로 들은 말)를 엽니다.
    // Mode가 바뀐 뒤 첫 메시지면 바로 뒤에 Mode 안내를 한 번 끼워 넣습니다(교재 11장, mode-notes.ts).
    const conversation = this.session.conversation;
    const previousMode = conversation.lastMode;
    const span = conversation.addMessageSpan({ text, images: images?.length ? images : undefined });
    span.mode = this.session.permissionMode;
    if (span.mode !== previousMode) span.systemNote = modeNote(span.mode, this.session.canUseKind('edit') ? editToolNames : []);
    return span;
  }
}
