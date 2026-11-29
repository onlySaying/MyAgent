import { Injectable } from '@nestjs/common';
import type { AgentSession } from '../agent/agent-session.service.js';
import type { ChatEvent } from '../chat/chat-event.js';
import type { AssistantSpan } from '../conversation/conversation.js';
import type { Block } from '../core/block.js';
import { ToolRegistry } from './tool-registry.service.js';

@Injectable()
export class ToolExecutor {
  // Tool을 실행하고 결과를 AssistantSpan에 기록합니다. (교재 5.6절 ToolExecutor)
  // 10장에서 여기에 Permission(허락 묻기)이 끼어듭니다.

  constructor(private readonly registry: ToolRegistry) {}

  async *execute(
    call: Extract<Block, { type: 'toolUse' }>,
    span: AssistantSpan,
    session: AgentSession,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    yield { kind: 'toolStart', toolUseId: call.id, name: call.name, input: call.inputJson };

    const result = await this.registry.execute(call.name, call.inputJson, session, signal);
    span.toolExecutions.push({ toolUseId: call.id, name: call.name, output: result.content, isError: !result.isSuccess });

    yield { kind: 'toolEnd', toolUseId: call.id, name: call.name, result: result.content, isError: !result.isSuccess };
  }
}
