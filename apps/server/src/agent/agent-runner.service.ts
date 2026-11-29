import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import {
  MessageType,
  type ChatDeltaData,
  type ChatHistoryData,
  type ChatStatusData,
  type ChatSystemData,
  type ChatToolData,
  type ChatTurnEndData,
  type ChatUsageData,
  type ChatUserMessageData,
  type PermissionDecision,
  type PermissionRequestData,
  type PermissionResolvedData,
  type SystemLevel,
} from '@myagent/protocol';
import { ChatStore } from '../chat/chat-store.service.js';
import { modeNote } from '../prompt/mode-notes.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { estimateCostUsd } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { AgentSession } from './agent-session.service.js';
import { AgenticLoop } from './agentic-loop.service.js';
import { randomUUID } from 'node:crypto';

// 사용자 메시지를 대기열에 받아 하나씩 처리하고, 결과를 모든 기기에 방송합니다. (교재 7.3·7.4절 AgentRunner)
//
// 식당의 주문 접수와 같습니다.
//   손님(화면, 나중엔 Teammate·외부 작업)은 주방에 들어가지 않고 주문서(메시지)를 대기열에 꽂고 돌아간다.
//   주방장(이 클래스의 작업 루프)은 꽂힌 순서대로 하나씩 꺼내 요리(Agentic Loop)하고, 진행 상황을 방송한다.
//
// 그래서 여러 기기가 동시에 메시지를 보내도 대화 기록이 뒤섞이지 않고,
// 브라우저 탭을 닫거나 새로 고쳐도 서버에서 하던 일은 계속됩니다.
//
// C#은 ConcurrentQueue + SemaphoreSlim으로 여러 스레드를 줄 세우지만,
// Node.js는 스레드가 하나라 평범한 배열과 "지금 돌고 있는가" 표시 하나로 충분합니다.

interface QueuedMessage {
  id: string;
  text: string;
}

@Injectable()
export class AgentRunner {
  private readonly log = new Logger(AgentRunner.name);
  private readonly queue: QueuedMessage[] = [];
  private running = false;
  private abort?: AbortController;
  private pending?: { data: PermissionRequestData; decide: (d: PermissionDecision) => void };
  // 답을 기다리는 Permission 질문입니다. 화면이 아니라 서버에 두므로 페이지를 새로 고쳐도 사라지지 않습니다.

  constructor(
    private readonly session: AgentSession,
    private readonly loop: AgenticLoop,
    private readonly store: ChatStore,
    private readonly hub: ConnectionHub,
    private readonly models: ModelRegistry,
    private readonly providers: ProviderRegistry,
    private readonly tools: ToolRegistry,
  ) {}

  announce(level: SystemLevel, text: string): void {
    // 서버 쪽에서 화면에 안내를 남깁니다(예: Permission Mode가 바뀌었다).
    this.system(level, text);
  }

  enqueue(text: string): string | null {
    // 대기열에 넣습니다. 거절하면 이유를, 받으면 null을 돌려줍니다.
    if (!text.trim()) return '빈 메시지입니다.';
    this.queue.push({ id: randomUUID(), text });
    this.broadcastStatus();
    void this.drain();
    return null;
  }

  cancel(): void {
    // 대기열을 비우고 지금 만드는 응답을 멈춥니다. (교재에는 없음)
    const dropped = this.queue.length;
    this.queue.length = 0;
    this.abort?.abort();
    if (!this.running && dropped > 0) this.system('info', `대기 중이던 메시지 ${dropped}개를 취소했습니다.`);
    this.broadcastStatus();
  }

  history(): ChatHistoryData {
    return {
      messages: this.store.snapshot(),
      busy: this.running,
      queued: this.queue.length,
      pendingPermission: this.pending?.data,
    };
  }

  decide(toolUseId: string, decision: PermissionDecision): void {
    // 사용자의 답을 기다리는 Agentic Loop에 전달합니다. (교재 10.1절 AgentRunner.Decide)
    // 어느 질문에 대한 답인지 toolUseId로 확인합니다. 다른 기기에서 이미 답했거나 다음 질문으로 넘어갔으면,
    // 보지 못한 요청을 승인하지 않도록 무시합니다.
    // C#은 두 탭이 동시에 누를 때를 대비해 Interlocked.CompareExchange가 필요하지만,
    // Node.js는 한 번에 한 메시지만 처리하므로 "먼저 비운 쪽만 받는다"가 이 if 하나로 됩니다.
    const p = this.pending;
    if (!p || p.data.toolUseId !== toolUseId) return;
    this.pending = undefined;
    p.decide(decision);
    this.hub.broadcast<PermissionResolvedData>(MessageType.PermissionResolved, { toolUseId, decision });
  }

  private async drain(): Promise<void> {
    if (this.running) return; // 이미 주방장이 일하는 중이면, 그가 대기열을 마저 비운다
    this.running = true;
    this.broadcastStatus();

    try {
      for (let next = this.queue.shift(); next; next = this.queue.shift()) {
        this.broadcastStatus();
        await this.process(next);
      }
    } finally {
      this.running = false;
      this.broadcastStatus();
    }
  }

  private async process(msg: QueuedMessage): Promise<void> {
    // 차례가 온 메시지를 처리합니다. 사용자 메시지는 이때 화면에 올립니다(교재 7.5절).
    // 대기 중일 때 올리면 아직 처리 안 된 질문이 답 사이에 끼어 보이기 때문입니다.

    const problem = this.providers.main.checkReady();
    if (problem) {
      // 대화 기록에 넣기 전에 검사합니다(교재 7.7절). 답 없는 질문이 기록에 남지 않게.
      this.system('error', `${problem} 터미널에서 ant auth login을 실행하거나 설정을 확인해 주세요.`);
      return;
    }

    const conversation = this.session.conversation;
    const previousMode = conversation.lastMode;
    const span = conversation.addMessageSpan({ text: msg.text });
    span.mode = this.session.permissionMode;
    if (span.mode !== previousMode) span.systemNote = modeNote(span.mode, this.tools.namesOfKind('edit'));
    // Mode가 바뀐 뒤 첫 메시지 바로 뒤에 Mode 안내를 한 번 끼워 넣습니다(대화 중간 system 메시지, mode-notes.ts 참고).
    const messageId = span.id;
    this.store.addUser(messageId, msg.text);
    this.hub.broadcast<ChatUserMessageData>(MessageType.ChatUserMessage, { id: messageId, text: msg.text });

    this.abort = new AbortController();
    let ended = false;

    try {
      for await (const evt of this.loop.run(span, this.abort.signal)) {
        switch (evt.kind) {
          case 'assistant':
          case 'thinking': {
            const kind = evt.kind === 'assistant' ? 'text' : 'thinking';
            this.store.appendDelta(messageId, kind, evt.text);
            this.hub.broadcast<ChatDeltaData>(MessageType.ChatDelta, { messageId, kind, text: evt.text });
            break;
          }
          case 'toolStart':
            this.store.toolStart(messageId, evt.toolUseId, evt.name, evt.input);
            this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { messageId, phase: 'start', toolUseId: evt.toolUseId, name: evt.name, input: evt.input });
            break;
          case 'permissionRequest': {
            // 답이 올 때까지 질문을 보관하고 모든 기기에 묻습니다. 가장 먼저 답한 기기의 결정을 따릅니다.
            const data: PermissionRequestData = { messageId, toolUseId: evt.toolUseId, name: evt.name, input: evt.input, kind: evt.toolKind };
            this.pending = { data, decide: evt.decide };
            this.store.toolAwaitingApproval(messageId, evt.toolUseId, evt.name, evt.input);
            this.hub.broadcast<PermissionRequestData>(MessageType.PermissionRequest, data);
            break;
          }
          case 'toolDenied':
            this.store.toolDenied(messageId, evt.toolUseId);
            this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { messageId, phase: 'denied', toolUseId: evt.toolUseId, name: evt.name });
            break;
          case 'toolEnd': {
            const preview = this.store.toolEnd(messageId, evt.toolUseId, evt.result, evt.isError);
            this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { messageId, phase: 'end', toolUseId: evt.toolUseId, name: evt.name, result: preview, isError: evt.isError });
            break;
          }
          case 'usage': {
            const price = this.models.findById(evt.model)?.price;
            const line = {
              model: evt.model, inputTokens: evt.inputTokens, cacheReadTokens: evt.cacheReadTokens,
              cacheWriteTokens: evt.cacheWriteTokens, outputTokens: evt.outputTokens, costUsd: price ? estimateCostUsd(price, evt) : 0,
            };
            this.store.usage(messageId, line);
            this.hub.broadcast<ChatUsageData>(MessageType.ChatUsage, { messageId, ...line });
            break;
          }
          case 'turnEnd':
            ended = true;
            this.store.end(messageId, evt.stopReason);
            this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { messageId, stopReason: evt.stopReason });
            if (evt.stopReason === 'refusal') this.system('info', '안전 정책에 따라 답변이 중단되었습니다.');
            else if (evt.stopReason === 'max_tokens') this.system('info', '답이 길이 한도에 닿아 끊겼습니다.');
            else if (evt.stopReason === 'max_iterations') this.system('info', 'Tool 호출이 너무 많이 반복되어 멈췄습니다.');
            break;
        }
      }
    } catch (e) {
      const aborted = this.abort.signal.aborted;
      if (!aborted) this.log.error(`응답 생성 실패: ${String(e)}`);
      this.system(aborted ? 'info' : 'error', aborted ? '응답을 중지했습니다.' : describeError(e));
    } finally {
      if (!ended) {
        // 끝 표시 없이 빠져나왔다(오류, 중지). 기록을 고치고 화면의 진행 표시를 닫는다.
        this.session.conversation.repairAfterFailure(span);
        this.store.end(messageId, this.abort.signal.aborted ? 'cancelled' : 'error');
        this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { messageId, stopReason: this.abort.signal.aborted ? 'cancelled' : 'error' });
      }
      this.abort = undefined;
      if (this.pending) {
        // 중지나 오류로 끝났는데 질문이 남아 있으면 치우고, 기기들의 대화상자를 닫게 합니다.
        const toolUseId = this.pending.data.toolUseId;
        this.pending = undefined;
        this.hub.broadcast<PermissionResolvedData>(MessageType.PermissionResolved, { toolUseId, decision: 'deny' });
      }
    }
  }

  private system(level: SystemLevel, text: string): void {
    const m = this.store.addSystem(level, text);
    this.hub.broadcast<ChatSystemData>(MessageType.ChatSystem, { id: m.id, level, text });
  }

  private broadcastStatus(): void {
    this.hub.broadcast<ChatStatusData>(MessageType.ChatStatus, { busy: this.running, queued: this.queue.length });
  }
}

function describeError(e: unknown): string {
  // 오류를 사람이 읽을 안내로 바꿉니다. 영어 오류 원문만 보여 주지 않습니다(교재 7.7절).
  if (e instanceof Anthropic.AuthenticationError)
    return '인증에 실패했습니다. 로그인이 만료되었을 수 있어요. 터미널에서 ant auth login을 다시 실행해 주세요.';
  if (e instanceof Anthropic.PermissionDeniedError) return '이 Model을 쓸 권한이 없습니다. 다른 Model을 골라 주세요.';
  if (e instanceof Anthropic.RateLimitError) return '요청이 너무 많습니다. 잠시 후 다시 보내 주세요.';
  if (e instanceof Anthropic.BadRequestError) return `요청이 거절되었습니다: ${e.message}`;
  if (e instanceof Anthropic.InternalServerError) return 'Claude 서버에 문제가 있습니다. 잠시 후 다시 시도해 주세요.';
  if (e instanceof Anthropic.APIConnectionError) return '인터넷 연결을 확인해 주세요. Claude 서버에 닿지 못했습니다.';
  if (e instanceof Anthropic.APIError) return `Claude API 오류(${e.status ?? '?'}): ${e.message}`;
  return `오류가 났습니다: ${e instanceof Error ? e.message : String(e)}`;
}
