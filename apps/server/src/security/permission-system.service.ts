import { Injectable } from '@nestjs/common';
import type { PermissionModeName } from '@myagent/protocol';
import { ToolRegistry } from '../tool/tool-registry.service.js';

// Tool 실행 Permission입니다. (교재 10.1·11.2절 PermissionSystem)
// Tool의 분류(ToolKind)와 Permission Mode를 보고 실행해도 되는지 판정합니다.
//
//                 read     edit                      other
//   manual        실행     묻기 (항상 허용이면 실행)   묻기 (항상 허용이면 실행)
//   acceptEdits   실행     실행                      묻기 (항상 허용이면 실행)
//   plan          실행     늘 묻기                    늘 묻기
//
// Plan Mode는 "읽기만 하라"는 안내(Prompt)가 주인공이고, 이 코드는 Model이 안내를 어겼을 때의 마지막 방어선입니다.
// Allowlist는 메모리에만 두므로 서버를 다시 켜면 비워집니다.

export type PermissionCheck = 'allow' | 'ask';

@Injectable()
export class PermissionSystem {
  private readonly allowedTools = new Set<string>();

  constructor(private readonly tools: ToolRegistry) {}

  allow(toolName: string): void {
    this.allowedTools.add(toolName.toLowerCase());
  }

  check(toolName: string, mode: PermissionModeName): PermissionCheck {
    const kind = this.tools.kindOf(toolName) ?? 'other';

    if (kind === 'read') return 'allow'; //                          읽기는 어느 Mode에서나 묻지 않는다
    if (mode === 'plan') return 'ask'; //                            계획 중에는 항상 허용한 Tool이라도 매번 묻는다
    if (mode === 'acceptEdits' && kind === 'edit') return 'allow'; // 편집 Tool은 묻지 않는다
    if (this.allowedTools.has(toolName.toLowerCase())) return 'allow';
    return 'ask';
  }
}
