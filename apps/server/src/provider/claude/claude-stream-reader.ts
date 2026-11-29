import type Anthropic from '@anthropic-ai/sdk';
import type { ChatEvent } from '../../chat/chat-event.js';
import { AssistantSpan } from '../../conversation/conversation.js';
import type { Block } from '../../core/block.js';
import type { ModelTurnResult } from '../model-provider.js';

// Claude 호출 1회의 Streaming 응답을 읽고 모읍니다. (교재 3.3절, 5장 ClaudeStreamReader)
//
// 스트림은 이런 순서로 옵니다.
//   message_start (입력 Token 수)
//     content_block_start (생각)  → thinking_delta … → signature_delta → content_block_stop
//     content_block_start (글)    → text_delta …                       → content_block_stop
//     content_block_start (Tool)  → input_json_delta …                 → content_block_stop
//   message_delta (종료 이유, 출력 Token 수)
//
// 조각은 화면으로 바로 내보내고(ChatEvent), 동시에 버퍼에 모았다가 블록이 끝나면 Block으로 확정합니다.

type StreamEvent = Anthropic.Beta.Messages.BetaRawMessageStreamEvent;

type Active =
  | { type: 'text' }
  | { type: 'thinking' }
  | { type: 'toolUse'; id: string; name: string }
  | null; // 블록 사이

export class ClaudeStreamReader {
  private current: Active = null;
  private textBuffer = '';
  private thinkingBuffer = '';
  private signature: string | undefined;
  private toolJsonBuffer = '';
  private readonly blocks: Block[] = [];

  private stopReason: string | null = null;
  private inputTokens = 0;
  private cacheReadTokens = 0;
  private cacheWriteTokens = 0;
  private servedModel = '';

  process(event: StreamEvent): ChatEvent | null {
    switch (event.type) {
      case 'message_start': {
        const u = event.message.usage;
        this.servedModel = event.message.model;
        this.inputTokens = u.input_tokens;
        this.cacheReadTokens = u.cache_read_input_tokens ?? 0;
        this.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
        return null;
      }

      case 'content_block_start': {
        const b = event.content_block;
        if (b.type === 'text') this.current = { type: 'text' };
        else if (b.type === 'thinking') this.current = { type: 'thinking' };
        else if (b.type === 'tool_use') this.current = { type: 'toolUse', id: b.id, name: b.name };
        else this.current = null; // fallback 표시 등 지금 쓰지 않는 블록
        return null;
      }

      case 'content_block_delta': {
        const d = event.delta;
        if (this.current?.type === 'text' && d.type === 'text_delta') {
          this.textBuffer += d.text;
          return { kind: 'assistant', text: d.text };
        }
        if (this.current?.type === 'thinking' && d.type === 'thinking_delta') {
          this.thinkingBuffer += d.thinking;
          return { kind: 'thinking', text: d.thinking };
        }
        if (this.current?.type === 'thinking' && d.type === 'signature_delta') {
          this.signature = d.signature; // 생각 뒤에 따로 온다. 화면에는 보내지 않고 저장만 한다
          return null;
        }
        if (this.current?.type === 'toolUse' && d.type === 'input_json_delta') {
          this.toolJsonBuffer += d.partial_json; // 잘린 JSON 조각이라 다 모은 뒤 해석한다
          return null;
        }
        return null;
      }

      case 'content_block_stop':
        this.closeBlock();
        return null;

      case 'message_delta':
        if (event.delta.stop_reason) this.stopReason = event.delta.stop_reason;
        return {
          kind: 'usage',
          model: this.servedModel,
          inputTokens: this.inputTokens,
          cacheReadTokens: this.cacheReadTokens,
          cacheWriteTokens: this.cacheWriteTokens,
          outputTokens: event.usage.output_tokens,
        };

      default:
        return null;
    }
  }

  private closeBlock(): void {
    const c = this.current;
    if (c?.type === 'text' && this.textBuffer) {
      this.blocks.push({ type: 'text', content: this.textBuffer });
    } else if (c?.type === 'thinking' && (this.thinkingBuffer || this.signature)) {
      this.blocks.push({
        type: 'thinking',
        content: this.thinkingBuffer,
        payload: this.signature ? { provider: 'claude', data: this.signature } : undefined,
      });
    } else if (c?.type === 'toolUse') {
      this.blocks.push({ type: 'toolUse', id: c.id, name: c.name, inputJson: this.toolJsonBuffer || '{}' });
    }

    this.textBuffer = '';
    this.thinkingBuffer = '';
    this.signature = undefined;
    this.toolJsonBuffer = '';
    this.current = null;
  }

  complete(): ModelTurnResult {
    // 모은 블록을 AssistantSpan으로 묶고, 종료 이유로 다음 행동을 정합니다.
    const span = new AssistantSpan([...this.blocks]);
    const toolCalls = this.blocks.filter((b): b is Extract<Block, { type: 'toolUse' }> => b.type === 'toolUse');

    if (toolCalls.length > 0 && this.stopReason === 'tool_use') return { kind: 'executeTools', span, toolCalls };
    if (this.stopReason === 'pause_turn') return { kind: 'continue', span };
    return { kind: 'end', span, stopReason: this.stopReason ?? 'unknown' };
  }
}
