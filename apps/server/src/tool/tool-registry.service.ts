import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AgentSession } from '../agent/agent-session.service.js';
import { AGENT_TOOLS, AgentTool, ToolResult, type RegisteredTool, type ToolDefinition, type ToolKind } from './agent-tool.js';

@Injectable()
export class ToolRegistry {
  // Tool을 등록하고 이름으로 실행합니다. (교재 5.5·5.6·8.4·9.3절 ToolRegistry)

  private readonly log = new Logger(ToolRegistry.name);
  private readonly tools = new Map<string, RegisteredTool>();

  constructor(@Inject(AGENT_TOOLS) tools: AgentTool[]) {
    for (const t of tools) this.tools.set(t.name, t);
  }

  replaceGroup(prefix: string, tools: RegisteredTool[]): void {
    // 이름이 prefix로 시작하는 Tool을 모두 빼고 새 목록으로 바꿉니다. (교재 9.3절 RegisterMcpTools)
    // MCP Server가 다시 연결되거나 Tool 목록이 바뀌었다고 알려 오면 그 서버의 Tool만 통째로 바꿉니다.
    // Model이 한 번에 하나의 요청만 만들고(AgentRunner 대기열) Node.js는 스레드가 하나라, 바꾸는 도중에 섞여 읽힐 일이 없습니다.
    for (const name of [...this.tools.keys()]) if (name.startsWith(prefix)) this.tools.delete(name);
    for (const t of tools) {
      if (this.tools.has(t.name)) {
        this.log.warn(`이름이 겹치는 Tool은 건너뜁니다: ${t.name}`);
        continue;
      }
      this.tools.set(t.name, t);
    }
  }

  kindOf(name: string): ToolKind | undefined {
    return this.tools.get(name)?.kind;
  }

  namesOfKind(kind: ToolKind): string[] {
    // Accept Edits 안내에 편집 Tool의 이름을 적을 때 씁니다(교재 11.2절).
    return [...this.tools.values()].filter((t) => t.kind === kind).map((t) => t.name);
  }

  getDefinitions(include: (kind: ToolKind, name: string) => boolean = () => true): ToolDefinition[] {
    // 등록 순서가 매번 같아야 Prompt Caching이 깨지지 않습니다(4.3절). Map은 넣은 순서를 지킵니다.
    // include로 에이전트에게 줄 분류만 고릅니다(12장: 노이는 edit 없음).
    return [...this.tools.values()].filter((t) => include(t.kind, t.name)).map((t) => t.definition());
  }

  async execute(name: string, inputJson: string, session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) return ToolResult.error(`Unknown tool: ${name}`);

    try {
      return await tool.execute(inputJson, session, signal);
    } catch (e) {
      return ToolResult.error(e instanceof Error ? e.message : String(e));
    }
  }
}
