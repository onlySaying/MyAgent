import { Injectable } from '@nestjs/common';
import type { ChatEvent } from '../chat/chat-event.js';
import type { MessageSpan } from '../conversation/conversation.js';
import { PromptBuilder } from '../prompt/prompt-builder.service.js';
import { ModelTurn } from '../provider/model-provider.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ToolExecutor } from '../tool/tool-executor.service.js';
import { AgentSession } from './agent-session.service.js';

export type LoopEvent = ChatEvent | { kind: 'turnEnd'; stopReason: string };

@Injectable()
export class AgenticLoop {
  // Agentic Loop: Tool이 필요하면 실행하고 결과를 붙여 Model을 다시 부릅니다. (교재 5장의 Program.cs 루프 → 7장 AgenticLoop)
  //
  //   사용자 메시지 → Model 호출 ─┬─ 답할 수 있다       → 끝
  //                               └─ Tool이 필요하다     → Tool 실행 → 결과를 대화에 붙임 → 다시 Model 호출 ↺

  static readonly MAX_ITERATIONS = 25;
  // 버그로 Tool 호출이 끝없이 반복되면 돈이 계속 나갑니다. 상한을 둡니다.

  constructor(
    private readonly session: AgentSession,
    private readonly prompt: PromptBuilder,
    private readonly providers: ProviderRegistry,
    private readonly executor: ToolExecutor,
  ) {}

  async *run(span: MessageSpan, signal?: AbortSignal): AsyncGenerator<LoopEvent> {
    for (let i = 0; i < AgenticLoop.MAX_ITERATIONS; i++) {
      const request = this.prompt.build(this.session);
      const turn = new ModelTurn();

      yield* this.providers.main.stream(request, turn, signal);

      const result = turn.result;
      if (!result) {
        yield { kind: 'turnEnd', stopReason: 'error' };
        return;
      }

      result.span.prefixKey = request.prefixKey; // "이 응답은 이런 앞부분에서 나왔다"는 기록
      span.assistantSpans.push(result.span);

      if (result.kind === 'end') {
        yield { kind: 'turnEnd', stopReason: result.stopReason };
        return;
      }

      if (result.kind === 'executeTools') {
        for (const call of result.toolCalls) yield* this.executor.execute(call, result.span, this.session, signal);
      }
      // continue(pause_turn)는 아무것도 실행하지 않고 다시 부릅니다.
    }

    yield { kind: 'turnEnd', stopReason: 'max_iterations' };
  }
}
