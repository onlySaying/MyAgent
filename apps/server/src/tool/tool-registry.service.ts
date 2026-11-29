import { Inject, Injectable } from '@nestjs/common';
import type { AgentSession } from '../agent/agent-session.service.js';
import { AGENT_TOOLS, AgentTool, ToolResult, type ToolDefinition } from './agent-tool.js';

@Injectable()
export class ToolRegistry {
  // Tool을 등록하고 이름으로 실행합니다. (교재 5.5·5.6절 ToolRegistry)

  private readonly tools = new Map<string, AgentTool>();

  constructor(@Inject(AGENT_TOOLS) tools: AgentTool[]) {
    for (const t of tools) this.register(t);
  }

  register(tool: AgentTool): void {
    // 9장의 MCP Tool처럼 실행 중에 더해지는 Tool도 여기로 들어옵니다.
    this.tools.set(tool.name, tool);
  }

  getDefinitions(): ToolDefinition[] {
    // 등록 순서가 매번 같아야 Prompt Caching이 깨지지 않습니다(4.3절). Map은 넣은 순서를 지킵니다.
    return [...this.tools.values()].map((t) => t.definition());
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
