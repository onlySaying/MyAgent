import type Anthropic from '@anthropic-ai/sdk';
import type { EffortName } from '@myagent/protocol';
import type { MessageSpan, ToolExecution, UserInput } from '../../conversation/conversation.js';
import type { Block } from '../../core/block.js';
import type { ModelDefinition } from '../../model/model.js';
import type { ToolDefinition } from '../../tool/agent-tool.js';
import type { ModelRequest } from '../model-provider.js';

// 우리 요청(ModelRequest)을 Claude의 요청으로 바꿉니다. (교재 3~6장 ClaudeRequest)
// Claude SDK 타입은 이 폴더(provider/claude) 밖으로 나가지 않습니다.

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaToolUnion = Anthropic.Beta.Messages.BetaToolUnion;
type BetaThinkingConfigParam = Anthropic.Beta.Messages.BetaThinkingConfigParam;

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export function buildParams(request: ModelRequest) {
  // 교재와 다른 점: 안전 분류기가 거절(refusal)하면 서버가 알아서 다른 Model로 다시 시도하는
  // "서버 측 fallback"을 켭니다(Anthropic 권장). 이 기능 때문에 beta 엔드포인트를 씁니다.
  const fallback = request.model.serverFallback;

  return {
    model: request.model.id,
    max_tokens: request.maxTokens,
    cache_control: { type: 'ephemeral' as const, ttl: '1h' as const },
    // 요청의 앞부분(System Prompt, Tool 정의, 앞선 대화)을 서버에 저장해 다시 쓴다(4.3절)
    // 1시간: 저장 값은 5분짜리보다 비싸지만(2배 대 1.25배), 대화 사이가 5분 넘게 비면 5분짜리는 매번 새로 저장해서 더 비쌌다
    system: request.systemPrompt ? [{ type: 'text' as const, text: request.systemPrompt }] : undefined,
    tools: request.tools.length > 0 ? request.tools.map(toTool) : undefined,
    tool_choice: request.noToolCalls && request.tools.length > 0 ? { type: 'none' as const } : undefined,
    // Tool을 부르지 못하게 할 때는 tool_choice: none. Tool 정의는 있어야 대화 기록의 tool_use·tool_result가 유효하다(13.5절)
    messages: toMessages(request.messages, request.prefixKey, request.instructions),
    thinking: toThinking(request.model, request.thinking),
    output_config:
      request.effort || request.responseSchema
        ? {
            ...(request.effort ? { effort: toEffort(request.effort) } : {}),
            ...(request.responseSchema ? { format: { type: 'json_schema' as const, schema: request.responseSchema } } : {}),
          }
        : undefined,
    // Effort Level(6장)과 답의 JSON Schema(20장 판정)를 output_config 한 칸에 담는다
    ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
  };
}

function toThinking(model: ModelDefinition, thinking: boolean): BetaThinkingConfigParam {
  // 생각 설정을 Claude의 thinking 칸으로 바꿉니다. 끄는 값은 Model마다 다릅니다(교재 6.6절).
  if (!thinking && model.thinking === 'optional') return { type: 'disabled' }; //         Haiku 5.5
  if (!thinking && model.thinking === 'optionalUpFront') return { type: 'between_tools' } as BetaThinkingConfigParam; // Sonnet 5.5
  return { type: 'adaptive', display: 'summarized' }; // 켜고 생각의 요약을 받는다
}

function toEffort(e: EffortName): 'low' | 'medium' | 'high' | 'xhigh' | 'max' {
  return e === 'extrahigh' ? 'xhigh' : e;
}

function toTool(d: ToolDefinition): BetaToolUnion {
  return {
    name: d.name,
    description: d.description,
    input_schema: d.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
    eager_input_streaming: true,
    // Tool 입력도 만들어지는 대로 흘려보내게 한다. 대신 받은 입력은 우리가 직접 검사한다(AgentTool.execute의 zod 검사).
  };
}

export function toMessages(spans: readonly MessageSpan[], prefixKey?: string, instructions?: string): BetaMessageParam[] {
  // 대화 기록을 Claude의 메시지 목록으로 펼칩니다.
  // [user: 지침] → [user] → [assistant: 생각+글+tool_use] → [user: tool_result] → [assistant: 글] …
  const messages: BetaMessageParam[] = [];

  if (instructions) messages.push({ role: 'user', content: [{ type: 'text', text: instructions }] });
  // [12장] Instruction File은 System Prompt가 아니라 대화 맨 앞의 User Message로 넣습니다(Claude Code의 CLAUDE.md와 같은 자리).
  // System Prompt는 하네스를 만든 사람의 규칙, 지침은 사용자가 쓴 정보라서 자리를 나눕니다.
  // 바로 뒤에 사용자의 첫 메시지가 와서 user가 두 번 이어지지만, API는 이어진 user 메시지를 한 Turn으로 합쳐 받습니다.
  // 부를 때마다 새 목록을 만들므로 대화 기록(Conversation)에는 쌓이지 않습니다.

  for (const span of spans) {
    messages.push({ role: 'user', content: toUserContent(span.userInput) });
    if (span.systemNote) messages.push({ role: 'system', content: span.systemNote });
    // 대화 중간 system 메시지(교재 11장의 Permission Mode 안내). user 메시지 바로 뒤에 오고, 다음은 assistant이거나 맨 끝이어야 한다.
    // 앞부분(System Prompt, Tool, 이전 대화)을 건드리지 않으므로 캐시와 생각 Block이 그대로 유지된다.

    for (const a of span.assistantSpans) {
      const keepThinking = a.prefixKey === prefixKey;
      // 앞부분 지문이 이번 요청과 다른 응답의 생각 Block은 뺍니다(교재 9.3절). 글·Tool Call·Tool 결과는 그대로라 대화 내용은 남는다.
      messages.push({ role: 'assistant', content: a.assistantBlocks.flatMap((b) => toContent(b, keepThinking)) });
      if (a.toolExecutions.length > 0) messages.push({ role: 'user', content: a.toolExecutions.map(toToolResult) });
    }
  }

  return messages;
}

function toUserContent(input: UserInput): BetaContentBlockParam[] {
  // 사용자 입력을 Claude의 블록 목록으로 바꿉니다. 이미지는 Image Block으로, 글보다 앞에 둡니다(교재 17.1절).
  // Anthropic 문서도 이미지를 글보다 앞에 두기를 권합니다.
  const blocks: BetaContentBlockParam[] = (input.images ?? []).map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.mediaType as 'image/png', data: img.data },
  }));
  if (input.text.trim()) blocks.push({ type: 'text', text: input.text });
  return blocks.length > 0 ? blocks : [{ type: 'text', text: '.' }]; // 빈 user 메시지는 API가 거절한다
}

function toContent(block: Block, keepThinking: boolean): BetaContentBlockParam[] {
  switch (block.type) {
    case 'text':
      return block.content ? [{ type: 'text', text: block.content }] : [];
    case 'thinking':
      // Claude가 만든 생각만 서명과 함께 그대로 되돌려 보냅니다. 서명이 없거나 바뀌면 API가 거부합니다.
      return keepThinking && block.payload?.provider === 'claude'
        ? [{ type: 'thinking', thinking: block.content, signature: block.payload.data }]
        : [];
    case 'toolUse':
      return [{ type: 'tool_use', id: block.id, name: block.name, input: safeParse(block.inputJson) }];
  }
}

function toToolResult(e: ToolExecution): BetaContentBlockParam {
  return { type: 'tool_result', tool_use_id: e.toolUseId, content: e.output, ...(e.isError ? { is_error: true } : {}) };
}

function safeParse(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json || '{}');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
