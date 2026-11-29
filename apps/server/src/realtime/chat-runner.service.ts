import { Injectable, Logger } from '@nestjs/common';
import {
  MessageType,
  type ChatDeltaData,
  type ChatHistoryData,
  type ChatStatusData,
  type ChatToolData,
  type ChatTurnEndData,
  type ChatUsageData,
  type ChatUserMessageData,
  type HistoryBlock,
  type HistoryMessage,
} from '@myagent/protocol';
import { AgentSession } from '../agent/agent-session.service.js';
import { AgenticLoop } from '../agent/agentic-loop.service.js';
import { estimateCostUsd } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ConnectionHub } from './connection-hub.service.js';

@Injectable()
export class ChatRunner {
  // 사용자 메시지를 받아 Agentic Loop를 돌리고, 나오는 이벤트를 모든 기기에 방송합니다. (교재 7장 AgentRunner에 해당)
  // 한 번에 하나의 응답만 만듭니다. 응답 중에 온 메시지는 거절합니다(7장에서 대기열로 바꿀 수 있다).

  private readonly log = new Logger(ChatRunner.name);
  private busy = false;
  private abort?: AbortController;

  constructor(
    private readonly session: AgentSession,
    private readonly loop: AgenticLoop,
    private readonly hub: ConnectionHub,
    private readonly models: ModelRegistry,
  ) {}

  get isBusy(): boolean {
    return this.busy;
  }

  async send(text: string): Promise<string | null> {
    // 성공하면 null, 거절하면 이유를 돌려줍니다.
    if (this.busy) return '이전 응답을 만드는 중입니다.';
    if (!text.trim()) return '빈 메시지입니다.';

    this.setBusy(true);
    const span = this.session.conversation.addMessageSpan({ text });
    const messageId = span.id; // 사용자 메시지와 그 응답을 같은 id로 묶는다
    this.hub.broadcast<ChatUserMessageData>(MessageType.ChatUserMessage, { id: messageId, text });

    this.abort = new AbortController();
    try {
      for await (const evt of this.loop.run(span, this.abort.signal)) {
        switch (evt.kind) {
          case 'assistant':
          case 'thinking':
            this.hub.broadcast<ChatDeltaData>(MessageType.ChatDelta, {
              messageId,
              kind: evt.kind === 'assistant' ? 'text' : 'thinking',
              text: evt.text,
            });
            break;
          case 'toolStart':
            this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { messageId, phase: 'start', toolUseId: evt.toolUseId, name: evt.name, input: evt.input });
            break;
          case 'toolEnd':
            this.hub.broadcast<ChatToolData>(MessageType.ChatTool, {
              messageId, phase: 'end', toolUseId: evt.toolUseId, name: evt.name, result: truncate(evt.result, 4000), isError: evt.isError,
            });
            break;
          case 'usage': {
            const price = this.models.findById(evt.model)?.price;
            this.hub.broadcast<ChatUsageData>(MessageType.ChatUsage, {
              messageId, model: evt.model, inputTokens: evt.inputTokens, cacheReadTokens: evt.cacheReadTokens,
              cacheWriteTokens: evt.cacheWriteTokens, outputTokens: evt.outputTokens,
              costUsd: price ? estimateCostUsd(price, evt) : 0,
            });
            break;
          }
          case 'turnEnd':
            this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { messageId, stopReason: evt.stopReason });
            break;
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.log.error(`응답 생성 실패: ${message}`);
      this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { messageId, stopReason: 'error', error: message });
    } finally {
      this.abort = undefined;
      this.setBusy(false);
    }
    return null;
  }

  history(): ChatHistoryData {
    // 대화 전체를 화면용 모양으로 바꿉니다. 새로 연결했거나 메시지를 놓친 기기가 이걸로 화면을 다시 맞춥니다.
    const messages: HistoryMessage[] = [];

    for (const span of this.session.conversation.spans) {
      messages.push({ role: 'user', id: span.id, text: span.userInput.text });

      const blocks: HistoryBlock[] = [];
      for (const a of span.assistantSpans) {
        for (const b of a.assistantBlocks) {
          if (b.type === 'text') blocks.push({ type: 'text', text: b.content });
          else if (b.type === 'thinking' && b.content) blocks.push({ type: 'thinking', text: b.content });
          else if (b.type === 'toolUse') {
            const exec = a.toolExecutions.find((t) => t.toolUseId === b.id);
            blocks.push({ type: 'tool', id: b.id, name: b.name, input: b.inputJson, result: exec ? truncate(exec.output, 4000) : undefined, isError: exec?.isError });
          }
        }
      }
      if (blocks.length > 0) messages.push({ role: 'assistant', id: span.id, blocks });
    }

    return { messages, busy: this.busy };
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.hub.broadcast<ChatStatusData>(MessageType.ChatStatus, { busy });
  }
}

function truncate(s: string, max: number): string {
  // 화면에 보내는 Tool 결과는 길면 자릅니다. Model에게는 원문 그대로 갑니다.
  return s.length > max ? s.slice(0, max) + `… (${s.length - max}자 생략)` : s;
}
