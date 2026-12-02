import { Injectable } from '@nestjs/common';
import type { PermissionDecision } from '@myagent/protocol';
import type { ChatEvent } from '../chat/chat-event.js';
import { PermissionSystem } from '../security/permission-system.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import type { MessageSpan } from '../conversation/conversation.js';
import { PromptBuilder } from '../prompt/prompt-builder.service.js';
import { ModelTurn } from '../provider/model-provider.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ToolExecutor } from '../tool/tool-executor.service.js';
import type { Agent } from './agent.js';

export type LoopEvent = ChatEvent | { kind: 'turnEnd'; stopReason: string };

@Injectable()
export class AgenticLoop {
  // Agentic Loop: Tool이 필요하면 실행하고 결과를 붙여 Model을 다시 부릅니다. (교재 5장의 Program.cs 루프 → 7장 AgenticLoop)
  //
  //   사용자 메시지 → Model 호출 ─┬─ 답할 수 있다       → 끝
  //                               └─ Tool이 필요하다     → Tool 실행 → 결과를 대화에 붙임 → 다시 Model 호출 ↺
  //
  // 12장부터 상태(대화, Mode)는 에이전트마다 다르므로 run이 에이전트를 받습니다. 이 클래스는 상태 없이 하나만 둡니다.
  // 노이 차례면 노이로, 시안 차례면 시안으로 같은 run을 부릅니다(AgentRunner).

  static readonly MAX_ITERATIONS = 25;
  // 버그로 Tool 호출이 끝없이 반복되면 돈이 계속 나갑니다. 상한을 둡니다.

  constructor(
    private readonly prompt: PromptBuilder,
    private readonly providers: ProviderRegistry,
    private readonly executor: ToolExecutor,
    private readonly permissions: PermissionSystem,
    private readonly tools: ToolRegistry,
  ) {}

  async *run(agent: Agent, span: MessageSpan, signal?: AbortSignal): AsyncGenerator<LoopEvent> {
    const session = agent.session;
    for (let i = 0; i < AgenticLoop.MAX_ITERATIONS; i++) {
      const request = this.prompt.build(agent);
      const turn = new ModelTurn();

      yield* this.providers.for(request.model).stream(request, turn, signal);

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
        for (const call of result.toolCalls) {
          if (!session.canUseKind(this.tools.kindOf(call.name) ?? 'other')) {
            // 이 에이전트에게 주지 않은 Tool입니다(노이의 edit 등). 정의를 보내지 않았으니 보통은 오지 않지만, 코드로도 막습니다.
            result.span.toolExecutions.push({
              toolUseId: call.id, name: call.name, isError: true,
              output: `ERROR: Tool '${call.name}' is not available to ${agent.profile.name}.`,
            });
            continue;
          }

          // ── Permission 확인 (교재 10.1절) ──
          if (this.permissions.check(session, call.name, call.inputJson) === 'ask') {
            // 지금 Mode로 판정합니다. 응답 도중 Mode를 바꾸면 다음 Tool부터 바로 적용됩니다(코드로 막는 부분).
            let resolve!: (d: PermissionDecision) => void;
            const promise = new Promise<PermissionDecision>((r) => (resolve = r));
            // 나중에 채우는 약속: resolve를 바깥(AgentRunner)에 건네고, 누가 resolve(답)를 부르면 promise가 풀린다.
            // C#의 TaskCompletionSource, 최신 JS의 Promise.withResolvers()와 같다.
            yield {
              kind: 'permissionRequest', toolUseId: call.id, name: call.name, input: call.inputJson,
              toolKind: this.tools.kindOf(call.name) ?? 'other', decide: resolve,
            };

            const decision = await waitOrAbort(promise, signal);
            // 화면에서 답할 때까지 여기서 멈춥니다. 중지 버튼(signal)을 누르면 기다림을 끝내고 빠져나갑니다.

            if (decision === 'deny') {
              // 거부: 실행하지 않고, 거부했다는 결과를 Model에 돌려줍니다.
              // "다른 방법으로 같은 일을 하지 말고 물어보라"고 적어서, Model이 우회하지 않게 합니다.
              result.span.toolExecutions.push({
                toolUseId: call.id, name: call.name, isError: true,
                output:
                  `The user denied execution of tool '${call.name}'. ` +
                  'Do not retry it or try to reach the same result another way. Stop and ask the user how they want to proceed.',
              });
              yield { kind: 'toolDenied', toolUseId: call.id, name: call.name };
              continue;
            }
            if (decision === 'alwaysAllow') this.permissions.allow(session, call.name);
          }

          yield* this.executor.execute(call, result.span, session, signal);
        }
      }
      // continue(pause_turn)는 아무것도 실행하지 않고 다시 부릅니다.
    }

    yield { kind: 'turnEnd', stopReason: 'max_iterations' };
  }
}

function waitOrAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  // 약속(promise)과 중지 신호 중 먼저 오는 쪽을 따릅니다. (교재의 Tcs.Task.WaitAsync(Ct))
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error('aborted'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
      (e) => (signal.removeEventListener('abort', onAbort), reject(e)),
    );
  });
}
