import { z } from 'zod';
import type { AgentSession } from '../agent/agent-session.service.js';

// Tool의 틀입니다. (교재 5.2절 IAgentTool, AgentTool<TInput>, [AgentTool], ToolResult, ToolDefinition)
//
// 도구 하나를 만들 때 필요한 것은 세 가지뿐입니다.
//   ① name, description : Model이 보는 이름과 설명
//   ② inputSchema       : 입력 모양 (zod). 여기서 JSON Schema를 자동으로 만든다
//   ③ run()             : 실제로 할 일. 도구마다 다른 건 여기뿐
//
// 교재(C#)는 레코드의 [Description] 어트리뷰트를 Reflection으로 읽어 JSON Schema를 만들지만,
// TypeScript에서는 zod 스키마 하나가 "실행 중 입력 검사"와 "JSON Schema 생성"을 같이 해 줍니다.

export interface ToolResult {
  isSuccess: boolean;
  content: string;
}

export const ToolResult = {
  success: (content: string): ToolResult => ({ isSuccess: true, content }),
  error: (message: string): ToolResult => ({ isSuccess: false, content: message }),
};

export interface ToolDefinition {
  // Model에게 보낼 Tool 정의입니다. 회사마다 담는 칸 이름만 다르므로 옮겨 담는 일은 Provider가 합니다.
  name: string;
  description: string;
  inputSchema: Record<string, unknown>; // JSON Schema (type: object)
}

export type ToolKind = 'read' | 'edit' | 'other';
// Tool의 분류입니다. (교재 8.4절 ToolKind) 10·11장의 Permission이 이 분류를 보고 물을지 정합니다.
//   read : 읽기만 한다(파일 읽기, 목록 보기). 묻지 않고 실행
//   edit : 작업 폴더를 바꾼다(파일 쓰기, 고치기). Accept Edits Mode에서는 묻지 않음
//   other: 그 밖(웹 접속, 프로세스 실행). 따로 허락하지 않았으면 늘 묻는다. 기본값

export interface RegisteredTool {
  // ToolRegistry가 다루는 Tool의 공통 모양입니다. (교재의 IAgentTool)
  // 우리가 만든 Tool(AgentTool)과 MCP Server에서 빌려 온 Tool(McpProxyTool) 모두 이 모양을 지킵니다.
  readonly name: string;
  readonly kind: ToolKind;
  definition(): ToolDefinition;
  execute(inputJson: string, session: AgentSession, signal?: AbortSignal): Promise<ToolResult>;
}

export abstract class AgentTool<TSchema extends z.ZodObject = z.ZodObject> implements RegisteredTool {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly inputSchema: TSchema;
  readonly kind: ToolKind = 'other';

  protected abstract run(input: z.infer<TSchema>, session: AgentSession, signal?: AbortSignal): Promise<ToolResult>;

  async execute(inputJson: string, session: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    // JSON 문자열을 검사하고 타입이 정해진 입력으로 바꿔 실행합니다.
    let raw: unknown;
    try {
      raw = JSON.parse(inputJson || '{}');
    } catch {
      return ToolResult.error(`Invalid JSON input for ${this.name}.`);
    }

    const parsed = this.inputSchema.safeParse(raw);
    if (!parsed.success) return ToolResult.error(`Invalid input for ${this.name}: ${parsed.error.message}`);

    return this.run(parsed.data, session, signal);
  }

  definition(): ToolDefinition {
    const schema = z.toJSONSchema(this.inputSchema) as Record<string, unknown>;
    delete schema.$schema; // API에는 JSON Schema 본문만 보낸다
    return { name: this.name, description: this.description, inputSchema: schema };
  }
}

export const AGENT_TOOLS = Symbol('AGENT_TOOLS');
// Nest DI에서 "등록된 모든 Tool"을 꺼낼 때 쓰는 이름표입니다.
// 교재의 DiscoverTools(어셈블리 스캔) 대신, ToolModule에 Tool 목록을 등록하면 Registry가 받아 갑니다.
