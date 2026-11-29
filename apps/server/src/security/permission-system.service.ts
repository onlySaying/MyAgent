import { Injectable } from '@nestjs/common';
import { ToolRegistry } from '../tool/tool-registry.service.js';

// Tool 실행 Permission입니다. (교재 10.1절 ToolPermission, PermissionSystem)
//
// 판정은 Tool의 분류(ToolKind, 8장)로 합니다.
//   read  → 묻지 않고 실행 (읽기만 하니까)
//   그 밖 → 물어본다. 단, 사용자가 "항상 허용"을 고른 Tool은 묻지 않는다(Allowlist)
//
// Allowlist는 메모리에만 두므로 서버를 다시 켜면 비워집니다. 11장에서 Permission Mode와 함께 설정으로 넓힙니다.

export type PermissionCheck = 'allow' | 'ask';

@Injectable()
export class PermissionSystem {
  private readonly allowedTools = new Set<string>();

  constructor(private readonly tools: ToolRegistry) {}

  allow(toolName: string): void {
    // "항상 허용"을 고르면 여기 들어갑니다.
    this.allowedTools.add(toolName.toLowerCase());
  }

  check(toolName: string): PermissionCheck {
    if (this.tools.kindOf(toolName) === 'read') return 'allow';
    if (this.allowedTools.has(toolName.toLowerCase())) return 'allow';
    return 'ask';
  }
}
