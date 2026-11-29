import type { ChatEvent } from '../chat/chat-event.js';
import type { AssistantSpan, MessageSpan } from '../conversation/conversation.js';
import type { Block } from '../core/block.js';
import type { EffortName } from '@myagent/protocol';
import type { ModelDefinition, ModelProviderKind } from '../model/model.js';
import type { ToolDefinition } from '../tool/agent-tool.js';

// Provider: 회사에 묶인 코드를 한 자리에 모으는 약속입니다. (교재 3.6절, 5장, 6장)
// 나머지 코드는 어느 회사인지 모른 채 이 인터페이스만 부릅니다.

export interface ModelRequest {
  // Model 호출 하나에 필요한 재료입니다. (교재 ModelRequest)
  model: ModelDefinition;
  maxTokens: number;
  systemPrompt?: string;
  messages: readonly MessageSpan[];
  tools: readonly ToolDefinition[];
  onUsage?: (u: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number }) => void;
  // complete()가 끝나면 Token 사용량을 알려 줍니다(보조 호출 측정용). stream()은 usage 이벤트로 따로 흘려보냅니다.
  responseSchema?: Record<string, unknown>;
  // 답을 이 JSON Schema 모양으로만 쓰게 합니다(Structured Outputs, 교재 20.4절의 판정). 비어 있으면 보통의 글
  noToolCalls?: boolean;
  // true면 Tool 정의는 그대로 보내되 이번 답에서는 Tool을 부르지 못하게 합니다(교재 13.5절 /compact).
  instructions?: string;
  // Instruction File(페르소나, MYAGENT.md)을 감싼 글입니다. Provider가 대화 맨 앞에 User Message로 넣습니다(교재 12장).
  thinking: boolean; //                생각을 끌 수 없는 Model은 이 값과 상관없이 켠다
  effort?: EffortName; //              비어 있으면 보내지 않아 Model 기본값을 쓴다
  prefixKey?: string;
  // 앞부분(System Prompt + Tool 정의 + Instruction File)의 지문(SHA-256). 교재 9.3절, 12장.
  // 대화 도중 MCP Server가 붙어 Tool이 늘면 앞부분이 바뀐다. Claude는 생각 Block을 그때의 앞부분에 묶어 두므로,
  // 앞부분이 바뀐 뒤 옛 생각 Block을 보내면 요청 전체를 거절한다. 그래서 지문이 다른 응답의 생각 Block은 빼고 보낸다.
}

export type ModelTurnResult =
  // Model 호출 한 번이 끝난 뒤 다음 행동입니다. (교재 ModelTurnResult)
  | { kind: 'executeTools'; span: AssistantSpan; toolCalls: Extract<Block, { type: 'toolUse' }>[] }
  | { kind: 'continue'; span: AssistantSpan } //  서버가 Turn을 일시 중지함(pause_turn)
  | { kind: 'end'; span: AssistantSpan; stopReason: string };

export class ModelTurn {
  // Model 호출 한 번의 결과를 담는 그릇입니다. (교재 ModelTurn)
  // async generator는 값을 따로 돌려줄 수 없으므로, 부르는 쪽이 빈 그릇을 넘기고 끝나면 꺼냅니다.
  result?: ModelTurnResult;
}

export interface WebSearchRequest {
  model: ModelDefinition;
  systemPrompt: string;
  prompt: string;
  allowedDomains?: string[];
  blockedDomains?: string[];
  maxUses: number;
}

export interface WebSearchResult {
  title: string;
  url: string;
  page_age?: string | null;
}

export interface ModelProvider {
  readonly kind: ModelProviderKind;
  readonly smallModelId: string; // 보조 호출(웹 검색, 요약)에 쓰는 작은 Model
  readonly usesApiKey: boolean;

  checkReady(): string | null;

  stream(request: ModelRequest, turn: ModelTurn, signal?: AbortSignal): AsyncGenerator<ChatEvent>;
  // Model을 한 번 부릅니다. 글 조각은 ChatEvent로 바로 흘려보내고, 끝나면 결과를 turn에 채웁니다.

  complete(request: ModelRequest, signal?: AbortSignal): Promise<string>;

  countInputTokens(request: ModelRequest, signal?: AbortSignal): Promise<number>;
  // 요청 하나의 입력 Token 수를 셉니다. 답은 만들지 않습니다(교재 16장). Claude는 count_tokens API(무료).
  // Model을 한 번 부르고 답의 글만 돌려줍니다(Streaming 없이).

  searchWeb(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult[]>;
  // 이 회사의 웹 검색 Tool로 찾은 페이지 목록을 돌려줍니다.
}

export const MODEL_PROVIDERS = Symbol('MODEL_PROVIDERS');
// Nest DI에서 "등록된 모든 Provider"를 꺼낼 때 쓰는 이름표입니다.
// TypeScript 인터페이스는 실행 중에 사라지므로(C#과 다른 점), 이름표(토큰)로 등록하고 꺼냅니다.
