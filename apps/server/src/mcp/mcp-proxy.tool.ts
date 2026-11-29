import type { Client, Tool } from '@modelcontextprotocol/client';
import type { AgentSession } from '../agent/agent-session.service.js';
import { ToolResult, type RegisteredTool, type ToolDefinition, type ToolKind } from '../tool/agent-tool.js';

// MCP Server의 Tool을 우리 Tool처럼 감싸는 대리인(Proxy)입니다. (교재 9.3절 McpProxyTool)
//
//   Model이 "mcp__notes__note_add"를 부름
//     → McpProxyTool.execute()
//       → client.callTool({ name: "note_add", arguments })   (MCP의 tools/call)
//         → 결과의 text 블록을 모아 ToolResult로

export const mcpToolName = (server: string, tool: string) => `mcp__${clean(server)}__${clean(tool)}`;
// Claude Code와 같은 이름 규칙입니다. 서로 다른 서버의 같은 이름 Tool이 겹치지 않습니다.
// Claude API의 Tool 이름은 영문·숫자·_·-만 쓸 수 있어서 나머지 글자는 _로 바꿉니다.

const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export class McpProxyTool implements RegisteredTool {
  readonly name: string;

  constructor(
    private readonly client: Client,
    private readonly server: string,
    private readonly tool: Tool,
    readonly kind: ToolKind,
    // 분류는 MCP Server가 스스로 밝힌 정보가 아니라 사용자가 settings.json에 적은 것만 씁니다(교재 9.3절).
    // 남이 만든 서버의 말을 믿고 "읽기 전용"으로 분류했다가 실제로는 파일을 지우면 안 되니까요.
  ) {
    this.name = mcpToolName(server, tool.name);
  }

  definition(): ToolDefinition {
    return {
      name: this.name,
      description: this.tool.description ?? `${this.tool.name} (MCP: ${this.server})`,
      inputSchema: (this.tool.inputSchema as Record<string, unknown>) ?? { type: 'object', properties: {} },
    };
  }

  async execute(inputJson: string, _session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    let args: Record<string, unknown> = {};
    try {
      const v: unknown = JSON.parse(inputJson || '{}');
      if (v && typeof v === 'object') args = v as Record<string, unknown>;
    } catch {
      return ToolResult.error(`Invalid JSON input for ${this.name}.`);
    }

    const result = await this.client.callTool({ name: this.tool.name, arguments: args }, { signal });
    const text = (result.content ?? [])
      .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
      .join('\n');

    return result.isError ? ToolResult.error(text) : ToolResult.success(text || '(no output)');
  }
}
