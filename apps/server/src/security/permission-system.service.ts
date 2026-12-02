import { Injectable } from '@nestjs/common';
import type { AgentSession } from '../agent/agent-session.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { Runtime } from '../core/runtime.js';

// Tool 실행 Permission입니다. (교재 10.1·11.2절 PermissionSystem)
// Tool의 분류(ToolKind)와 에이전트의 Permission Mode를 보고 실행해도 되는지 판정합니다.
//
//                 read     edit                      other
//   manual        실행     묻기 (항상 허용이면 실행)   묻기 (항상 허용이면 실행)
//   acceptEdits   실행     실행                      묻기 (항상 허용이면 실행)
//   plan          실행     늘 묻기                    늘 묻기
//
// Plan Mode는 "읽기만 하라"는 안내(Prompt)가 주인공이고, 이 코드는 Model이 안내를 어겼을 때의 마지막 방어선입니다.
// 판정 규칙은 모두 같고, Mode와 "항상 허용" 목록은 에이전트마다 다릅니다(AgentSession). 그래서 이 클래스는 상태 없이 하나만 둡니다.

export type PermissionCheck = 'allow' | 'ask';

@Injectable()
export class PermissionSystem {
  constructor(private readonly tools: ToolRegistry) {}

  allow(session: AgentSession, toolName: string): void {
    session.allowedTools.add(toolName.toLowerCase());
  }

  check(session: AgentSession, toolName: string, input?: unknown): PermissionCheck {
    const kind = this.tools.kindOf(toolName) ?? 'other';
    const mode = session.permissionMode;

    if (Runtime.isTeammate) return 'allow';
    // Teammate는 모든 Tool을 묻지 않고 실행합니다(교재 18.1절). 화면을 하나하나 열어 승인할 수 없기 때문입니다.
    // 대신 Team Lead가 팀을 만들기 전에 계획을 보여 주고 사용자의 승인을 받습니다(team Tool 설명).

    if (kind === 'read') return 'allow'; //                          읽기는 어느 Mode에서나 묻지 않는다
    if (toolName.toLowerCase() === 'web_fetch' && session.wasSearched(urlOf(input))) return 'allow';
    // 방금 검색에 나온 주소를 읽는 것은 묻지 않는다. 그 밖의 주소(Model이 만든 주소, 메일·페이지에서 본 주소)는 아래 규칙대로 묻는다
    if (mode === 'plan') return 'ask'; //                            계획 중에는 항상 허용한 Tool이라도 매번 묻는다
    if (mode === 'acceptEdits' && kind === 'edit') return 'allow'; // 편집 Tool은 묻지 않는다
    if (session.allowedTools.has(toolName.toLowerCase())) return 'allow';
    return 'ask';
  }
}

// Tool 입력(JSON 글 또는 객체)에서 url을 꺼낸다. 없으면 빈 글
function urlOf(input: unknown): string {
  try {
    const o = (typeof input === 'string' ? JSON.parse(input) : input) as { url?: unknown } | null;
    return typeof o?.url === 'string' ? o.url : '';
  } catch {
    return '';
  }
}
