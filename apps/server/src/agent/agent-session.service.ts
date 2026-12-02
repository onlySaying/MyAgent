import type { PermissionModeName } from '@myagent/protocol';
import { Conversation } from '../conversation/conversation.js';
import type { AgentProfile } from '../core/agent-settings.js';

export class AgentSession {
  // 에이전트 한 명이 유지하는 상태입니다. (교재 3.5·11.2절 AgentSession)
  // 12장부터 에이전트가 여럿(노이, 시안)이라 Nest Singleton이 아니라 에이전트마다 하나씩 만듭니다(AgentHub).
  // 연결된 모든 기기(PC, iPad, iPhone)는 같은 에이전트의 같은 대화를 함께 봅니다.

  readonly conversation = new Conversation();
  readonly allowedTools = new Set<string>();
  readonly searchedUrls = new Set<string>();
  // web_search가 돌려준 주소. 여기 있는 주소는 web_fetch가 묻지 않고 연다(찾아 달라고 한 결과를 읽는 것이라서).
  // Model이 스스로 지어낸 주소나 메일·페이지 속에서 본 주소는 여기 없으므로 계속 묻는다(비밀을 주소에 실어 내보내는 것을 막는 자리)

  rememberSearched(urls: string[]): void {
    for (const u of urls) {
      const k = urlKey(u);
      if (k) this.searchedUrls.add(k);
    }
    while (this.searchedUrls.size > 500) this.searchedUrls.delete(this.searchedUrls.values().next().value as string); // 오래된 것부터 버린다
  }

  wasSearched(url: string): boolean {
    const k = urlKey(url);
    return !!k && this.searchedUrls.has(k);
  }
  // "항상 허용"한 Tool 이름(소문자). 노이에게 허락한 것이 시안에게 넘어가지 않게 에이전트마다 따로 둡니다(교재 10장).
  // 메모리에만 두므로 서버를 다시 켜면 비워집니다.

  private mode: PermissionModeName = 'manual';
  // Permission Mode. 방 전체에 하나라서 AgentHub.setPermissionMode가 모든 에이전트에 같은 값을 넣습니다.

  constructor(readonly profile: AgentProfile) {}

  get id(): string {
    return this.profile.id;
  }

  get permissionMode(): PermissionModeName {
    return this.mode;
  }

  setPermissionMode(mode: PermissionModeName): void {
    this.mode = mode;
  }

  canUseKind(kind: string): boolean {
    // 이 에이전트가 이 분류의 Tool을 쓸 수 있는지(settings.json의 agents[].toolKinds).
    return (this.profile.toolKinds as string[]).includes(kind);
  }
}

// 주소를 비교하기 좋게 다듬는다(#뒤는 버린다). 주소가 아니면 null
function urlKey(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}
