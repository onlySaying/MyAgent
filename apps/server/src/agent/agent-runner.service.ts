import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import {
  type MascotActionData,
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
  type PermissionRiskData,
  type SystemLevel,
} from '@myagent/protocol';
import { randomUUID } from 'node:crypto';
import { ChatStore } from '../chat/chat-store.service.js';
import { estimateCostUsd } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { AgentHub } from './agent-hub.service.js';
import { AgenticLoop, type LoopEvent } from './agentic-loop.service.js';
import type { Agent } from './agent.js';
import type { MessageSpan } from '../conversation/conversation.js';
import { TurnDirector, USER, handoffTarget, type RoomLine } from './turn-director.service.js';
import { CommandRegistry } from '../command/command-registry.service.js';
import { SkillRegistry } from '../skill/skill-registry.service.js';
import { AgentPipeline, CommandMiddleware, type RoomInput } from './middleware.js';
import { MentionMiddleware } from '../mention/mention-middleware.js';
import { TokenTracker } from '../token/token-tracker.service.js';
import { ImageStore } from '../image/image-store.service.js';
import { Runtime } from '../core/runtime.js';
import { MailTasks } from '../remote/mail-tasks.js';
import { answerToOffer, appendOfferQuestion } from '../remote/mail-reminder-rule.js';
import { RemoteTaskStore } from '../remote/remote-task-store.service.js';
import { RiskAssessor } from '../decision/risk-assessor.service.js';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import { fromStored } from '../conversation/conversation.js';
import { Compactor } from './compactor.service.js';
import { CharacterNotes } from '../prompt/character-notes.service.js';
import { ExpressionJudge } from '../decision/expression-judge.service.js';
import { TtsService } from '../voice/tts.service.js';
import { TagStreamFilter, stripEmotionTags } from '../voice/emotion-tags.js';

// 사용자 메시지를 대기열에 받아 하나씩 처리하고, 결과를 모든 기기에 방송합니다. (교재 7.3·7.4절 AgentRunner)
//
// 식당의 주문 접수와 같습니다.
//   손님(화면, 나중엔 외부 작업)은 주방에 들어가지 않고 주문서(메시지)를 대기열에 꽂고 돌아간다.
//   주방장(이 클래스의 작업 루프)은 꽂힌 순서대로 하나씩 꺼내 요리(Agentic Loop)하고, 진행 상황을 방송한다.
//
// 그래서 여러 기기가 동시에 메시지를 보내도 대화 기록이 뒤섞이지 않고,
// 브라우저 탭을 닫거나 새로 고쳐도 서버에서 하던 일은 계속됩니다.
//
// C#은 ConcurrentQueue + SemaphoreSlim으로 여러 스레드를 줄 세우지만,
// Node.js는 스레드가 하나라 평범한 배열과 "지금 돌고 있는가" 표시 하나로 충분합니다.
//
// 대화방은 하나입니다(교재 12장 확장). 노이와 시안이 단톡방처럼 번갈아 말합니다.
//
//   주인님 말 → 감독(TurnDirector)에게 "다음은 누구?" → 그 에이전트의 Agentic Loop 한 번 → 다시 묻기 → … → "주인님" → 멈춤
//
// 에이전트는 방의 대화를 자기 대화 기록의 user 메시지로 받습니다. 지난번 자기 차례 뒤로 다른 사람이 한 말을
// "주인님: …", "노이: …"처럼 이름을 붙여 한 덩어리로 넣습니다(digest). 자기 말은 이미 assistant로 들어 있습니다.

type QueuedMessage = RoomInput;
const EVENT = 'event'; // 서버가 먼저 말을 거는 일(enqueueEvent)의 화자

@Injectable()
export class AgentRunner implements OnApplicationBootstrap {
  private readonly log = new Logger(AgentRunner.name);
  private readonly queue: QueuedMessage[] = [];
  private running = false;
  private abort?: AbortController;
  private pending?: { data: PermissionRequestData; decide: (d: PermissionDecision) => void };
  private readonly room: RoomLine[] = [];
  private readonly tagFilters = new Map<string, TagStreamFilter>(); // messageId → 감정 표시 지우개(화면·기록용)
  // 최근 방 대화 n줄("이름: 말"). 마스코트 대사(MascotVoice)가 분위기를 참고할 때 쓴다
  recentLines(n: number): string[] {
    return this.room.slice(-n).map((l) => `${l.speaker}: ${l.text.slice(0, 300)}`);
  }
  private readonly converseListeners = new Set<(text: string) => void>();
  // 방에서 오간 말(글만). 감독이 차례를 정할 때와 에이전트에게 새 대화를 넘길 때 씁니다.
  // 답을 기다리는 Permission 질문입니다. 화면이 아니라 서버에 두므로 페이지를 새로 고쳐도 사라지지 않습니다.

  constructor(
    private readonly agents: AgentHub,
    private readonly loop: AgenticLoop,
    private readonly store: ChatStore,
    private readonly hub: ConnectionHub,
    private readonly models: ModelRegistry,
    private readonly providers: ProviderRegistry,
    private readonly tools: ToolRegistry,
    private readonly director: TurnDirector,
    commands: CommandRegistry,
    skills: SkillRegistry,
    private readonly tracker: TokenTracker,
    private readonly imageStore: ImageStore,
    private readonly tasks: RemoteTaskStore,
    private readonly mailTasks: MailTasks,
    private readonly risk: RiskAssessor,
    private readonly repo: MemoryRepository,
    private readonly compactor: Compactor,
    private readonly notes: CharacterNotes,
    private readonly expressions: ExpressionJudge,
    private readonly tts: TtsService,
  ) {
    this.pipeline = new AgentPipeline()
      // 메시지가 대화에 닿기 전에 지나는 관문들입니다(교재 13.3절). Command면 여기서 끝나고 Model을 부르지 않습니다.
      .use(new CommandMiddleware(commands, skills, () => this.commandContext()))
      .use(new MentionMiddleware(this.agents)) // @에이전트, @파일 (15장 확장)
      .run((input) => this.converse(input));
  }

  private readonly pipeline: AgentPipeline;

  private commandContext() {
    return {
      agents: this.agents,
      notify: (level: SystemLevel, text: string) => this.system(level, text),
      resetRoom: (reason: 'clear' | 'compact') => this.resetRoom(reason),
      signal: this.abort?.signal ?? new AbortController().signal,
    };
  }

  onApplicationBootstrap(): void {
    // 서버가 켜질 때 memory.db의 지금 구간으로 대화방과 노이·시안의 기억을 되살립니다(설계: docs/design/memory-db.md).
    if (!this.repo.enabled) return;
    const { messages, lines } = this.repo.loadRoom();
    this.store.restore(messages);
    this.room.push(...lines);
    for (const a of this.agents.all()) {
      const { spans, state } = this.repo.loadAgent(a.id);
      a.session.conversation.restore(spans.map((s) => fromStored(s, (id) => this.imageStore.base64(id))));
      a.seen = Math.min(state?.seen ?? this.room.length, this.room.length);
      a.lastInputTokens = state?.lastInputTokens ?? 0;
    }
    if (messages.length > 0)
      this.log.log(`대화 복원: 말풍선 ${messages.length}개, ${this.agents.all().map((a) => `${a.profile.name} ${a.session.conversation.spans.length}`).join(', ')}`);
  }

  private async autoCompact(signal: AbortSignal): Promise<void> {
    // 자동 요약(22장이 "MyAgent에는 없다"고 한 Auto Compaction). 입력이 기준을 넘은 에이전트만, 화면은 비우지 않고 기록만 요약한다.
    for (const a of this.agents.all()) {
      if (!this.compactor.needs(a)) continue;
      const before = a.lastInputTokens;
      this.system('info', `${a.profile.name}의 대화가 길어져서(${before.toLocaleString()} Token) 요약하고 있어요…`);
      const r = await this.compactor.compact(a, signal);
      if ('error' in r) this.system('error', r.error);
      else
        this.system(
          'info',
          `${a.profile.name}의 대화를 요약했어요(${before.toLocaleString()} Token → 요약 ${r.chars.toLocaleString()}자). 화면은 그대로이고, 다음 답부터 요약을 바탕으로 이어 갑니다.`,
        );
      this.repo.saveAgentState(a.id, { seen: a.seen, lastInputTokens: a.lastInputTokens });
      this.agents.notifyContext();
    }
  }

  private saveTurn(agent: Agent, span: MessageSpan, messageId: string, said: string): void {
    // 에이전트 한 명의 차례가 끝났다. 말풍선(최종 모양), 방의 대화, 그 에이전트의 기록, 상태를 트랜잭션 하나로 저장한다.
    // 답이 흘러나오는 동안에는 쓰지 않는다(글자 조각마다 쓰면 SQLite가 매번 디스크를 동기화해서 느리다).
    this.repo.transaction(() => {
      const e = this.store.entry(messageId);
      if (e) this.repo.saveRoomMessage(e.message, e.position);
      if (said) this.repo.saveLine({ speaker: agent.id, text: said });
      const i = agent.session.conversation.spans.indexOf(span);
      if (i >= 0) this.repo.saveSpan(agent.id, span, i); // 실패로 지워진 span(답 없는 질문)은 저장하지 않는다
      this.repo.saveAgentState(agent.id, { seen: agent.seen, lastInputTokens: agent.lastInputTokens });
    });
  }

  private resetRoom(reason: 'clear' | 'compact'): void {
    // 화면 기록과 방의 대화를 비우고, 모든 기기에 빈 화면(새 스냅샷)을 보냅니다.
    // DB에서는 지우지 않고 새 구간을 시작합니다. 노이·시안의 옛 기록은 active = 0으로 밀어 둡니다(지금 기록으로 바꿈).
    this.repo.transaction(() => {
      this.repo.newSession(reason);
      for (const a of this.agents.all()) this.repo.replaceAgentSpans(a.id, a.session.conversation.spans);
    });
    this.store.clear();
    this.imageStore.clear();
    this.room.length = 0;
    for (const a of this.agents.all()) {
      a.seen = 0;
      a.lastInputTokens = 0; // 대화(Messages)가 0이 된다. 다음 차례에 실제 값으로 바뀐다
    }
    this.agents.notifyContext();
    this.hub.broadcast<ChatHistoryData>(MessageType.ChatHistory, this.history());
  }

  announce(level: SystemLevel, text: string): void {
    // 서버 쪽에서 화면에 안내를 남깁니다(예: Permission Mode가 바뀌었다).
    this.system(level, text);
  }

  enqueue(text: string, images: { mediaType: string; data: string }[] = [], meta: { taskId?: string; caller?: string; device?: string; fromMascot?: boolean } = {}): string | null {
    // 대기열에 넣습니다. 거절하면 이유를, 받으면 null을 돌려줍니다.
    // meta: 외부 에이전트가 MCP로 맡긴 작업이면 작업 id와 맡긴 쪽 이름(교재 19장)
    if (!text.trim() && images.length === 0) return '빈 메시지입니다.';
    this.queue.push({ id: randomUUID(), text, images: images.length ? images : undefined, ...meta });
    this.broadcastStatus();
    void this.drain();
    return null;
  }

  enqueueTeamReport(name: string, text: string): void {
    // Teammate의 보고를 대기열에 넣습니다(교재 18장). 사용자 메시지처럼 차례대로 처리되고, 작업 담당(시안)이 받아 정리합니다.
    this.queue.push({ id: randomUUID(), text, from: name });
    this.broadcastStatus();
    void this.drain();
  }

  enqueueEvent(label: string, text: string, addressed: string[] = []): void {
    // 서버가 먼저 말을 거는 일(ProactiveService). 사용자 메시지가 아니라 "알림"으로 방에 올리고, addressed 순서로 먼저 말하게 한다.
    // 화면에는 안내 한 줄(🔔 label)만, 노이·시안에게는 text(무엇을 해야 하는지)가 "알림: …"으로 보인다
    this.queue.push({ id: randomUUID(), text, event: label, addressed });
    this.broadcastStatus();
    void this.drain();
  }

  // 먼저 말 걸기(enqueueEvent)가 끝나면 그때 한 말을 알려 준다(휴대폰 푸시에 쓴다)
  private readonly eventListeners = new Set<(label: string, spoken: string[]) => void>();
  onEventDone(listener: (label: string, spoken: string[]) => void): void {
    this.eventListeners.add(listener);
  }

  get idle(): boolean {
    return !this.running && this.queue.length === 0;
  }

  onConverseDone(listener: (text: string) => void): void {
    // 대화 한 차례(사용자 메시지 하나에 대한 응답 전부)가 끝나면 그 답을 알려 줍니다.
    // Teammate 프로세스의 TeamLink가 구독해 Team Lead에게 보고합니다.
    this.converseListeners.add(listener);
  }

  cancel(): void {
    // 대기열을 비우고 지금 만드는 응답을 멈춥니다. 시안이 일하는 중이면 시안도 같은 신호로 멈춥니다. (교재에는 없음)
    const dropped = this.queue.length;
    for (const m of this.queue) if (m.taskId) this.tasks.finish(m.taskId, { cancelled: true }); // 맡긴 작업도 취소로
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

  private currentTaskId?: string;
  private lastSpoken: string[] = []; // 이번 메시지에 에이전트들이 한 말("노이: …"). 외부 작업의 결과가 된다(교재 19장)
  private inputNotes: { level: SystemLevel; text: string }[] = []; // 이번 메시지 처리 중 남긴 안내(Command 결과, 오류)

  private async process(msg: QueuedMessage): Promise<void> {
    // 차례가 온 메시지를 Pipeline에 넣습니다. Command면 CommandMiddleware가 처리하고, 아니면 대화(converse)로 갑니다.
    this.abort = new AbortController();
    this.currentTaskId = msg.taskId;
    this.lastSpoken = [];
    this.inputNotes = [];
    if (msg.taskId) this.tasks.running(msg.taskId);
    try {
      await this.pipeline.execute(msg);
      await this.autoCompact(this.abort.signal); // 길어진 에이전트가 있으면 요약(같은 대기열 안이라 다음 메시지와 섞이지 않는다)
    } catch (e) {
      const aborted = this.abort.signal.aborted;
      if (!aborted) this.log.error(`처리 실패: ${String(e)}`);
      this.system(aborted ? 'info' : 'error', aborted ? '중지했습니다.' : describeError(e));
    } finally {
      if (msg.taskId) {
        // 외부 작업의 결과: 에이전트들이 한 말, 없으면(Command 등) 남긴 안내. 오류 안내가 있으면 error로.
        const errors = this.inputNotes.filter((n) => n.level === 'error').map((n) => n.text);
        const text = this.lastSpoken.join('\n\n') || this.inputNotes.filter((n) => n.level === 'info').map((n) => n.text).join('\n');
        this.tasks.finish(msg.taskId, { text, error: errors.join('\n') || undefined, cancelled: this.abort.signal.aborted });
      }
      this.abort = undefined;
    }
  }

  private async converse(input: RoomInput): Promise<void> {
    let msg = input;
    // 대화: 사용자 메시지를 화면에 올리고(교재 7.5절), 감독이 정하는 차례대로 노이·시안이 말합니다.
    // 대기 중일 때 올리면 아직 처리 안 된 질문이 답 사이에 끼어 보이기 때문에 이때 올립니다.
    const lead = this.agents.lead;

    const problem = this.providers.for(lead.settings.current).checkReady();
    if (problem) {
      // 대화 기록에 넣기 전에 검사합니다(교재 7.7절). 답 없는 질문이 기록에 남지 않게.
      this.system('error', `${problem} 터미널에서 ant auth login을 실행하거나 설정을 확인해 주세요.`);
      return;
    }

    if (msg.from) return this.converseFromTeammate(msg, lead);
    if (msg.event) {
      this.system('info', `🔔 ${msg.event}`);
      this.room.push({ speaker: EVENT, text: msg.text });
      this.repo.transaction(() => this.repo.saveLine(this.room.at(-1)!));
      await this.speak(msg, msg.addressed ?? []);
      for (const l of this.eventListeners) l(msg.event, [...this.lastSpoken]);
      return;
    }

    // Only a direct chat reply to the last visible Sian turn can change the future default.
    const prior = this.room.at(-1);
    const priorSpan = this.agents.get('sian')?.session.conversation.spans.at(-1);
    const answer = prior?.speaker === 'sian' && priorSpan && !msg.caller && !msg.taskId && !msg.attachment && !msg.images?.length &&
      !msg.addressed?.some(id => id !== 'sian') && stripEmotionTags(spokenText(priorSpan)) === prior.text
      ? answerToOffer(priorSpan, prior.text, msg.text) : undefined;
    const userMessageId = randomUUID();
    const imageRefs = msg.images ? this.imageStore.save(msg.images) : undefined;
    if (msg.images && imageRefs) msg = { ...msg, images: msg.images.map((img, i) => ({ ...img, id: imageRefs[i].id })) };
    // 이미지에 서버 id를 붙여 둔다. 대화 기록을 DB에 저장할 때 Base64 대신 이 id만 남긴다.
    // 이미지 원본은 서버 메모리에, 화면 기록에는 id만(교재 17장 확장). 기기들은 /images/{id}로 받아 그린다.
    const imageNote = msg.images?.length ? ` [이미지 ${msg.images.length}장]` : '';
    const callerNote = msg.caller ? `[${msg.caller}(외부 에이전트)가 맡긴 일] ` : '';
    const deviceNote = msg.device ? `[${msg.device}에서] ` : '';
    this.room.push({ speaker: USER, text: callerNote + deviceNote + (msg.modelText ?? msg.text) + imageNote });
    // 폰·태블릿에서 보냈으면 "[iPhone에서]"를 붙인다(PC는 기본이라 붙이지 않는다). 대화 기록 끝에 덧붙는 글이라 앞부분 캐시는 그대로다.
    // System Prompt나 지침에 "지금 기기"를 적으면 기기를 바꿀 때마다 그 뒤 대화 전체가 캐시를 못 쓴다(Mode 안내를 대화 중간에 넣은 것과 같은 이유)
    // 외부 에이전트가 맡긴 일이면 주인님이 아니라는 표시를 붙인다. 노이·시안이 그 사람을 주인님으로 착각하지 않게.
    // 방의 대화(감독과 두 번째 화자가 보는 글)에는 "이미지가 있었다"는 표시만. 이미지 자체는 처음 말하는 에이전트에게만 간다.
    this.store.addUser(userMessageId, msg.text, imageRefs, msg.caller, msg.device);
    this.repo.transaction(() => {
      if (answer) this.mailTasks.recordAnswer(answer.rule, answer.accepted);
      const e = this.store.entry(userMessageId);
      if (e) this.repo.saveRoomMessage(e.message, e.position);
      this.repo.saveLine(this.room.at(-1)!);
    });
    this.hub.broadcast<ChatUserMessageData>(MessageType.ChatUserMessage, { id: userMessageId, text: msg.text, images: imageRefs, caller: msg.caller, device: msg.device });
    this.tts.userSpoke(msg.fromMascot ? undefined : msg.device); // 휴대폰에서 보냈으면 목소리도 휴대폰에서. 마스코트는 같은 PC라 마스코트가

    const receipt = answer ? (answer.accepted ? '사용자가 방금 동의한 메일 마감 알림을 기본값으로 저장했다. 짧게 확인해 줘.' : '이번 알림만 바꿨다. 다음 마감 기본값은 그대로다. 추가로 제안하지 마.') : undefined;
    await this.speak(msg, answer ? ['sian'] : msg.addressed ?? [], receipt);
  }

  private async converseFromTeammate(msg: RoomInput, lead: Agent): Promise<void> {
    // Teammate의 보고를 방에 올리고, 작업 담당(팀을 만든 에이전트, 시안)이 먼저 받아 정리하게 합니다.
    const speaker = `team:${msg.from}`;
    const messageId = this.store.open(speaker);
    this.store.appendDelta(messageId, 'text', msg.text);
    this.store.end(messageId, 'end_turn');
    this.hub.broadcast<ChatDeltaData>(MessageType.ChatDelta, { agentId: speaker, messageId, kind: 'text', text: msg.text });
    this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { agentId: speaker, messageId, stopReason: 'end_turn' });
    this.room.push({ speaker, text: msg.text });
    this.repo.transaction(() => {
      const e = this.store.entry(messageId);
      if (e) this.repo.saveRoomMessage(e.message, e.position);
      this.repo.saveLine({ speaker, text: msg.text });
    });
    const worker = this.agents.all().find((a) => a.session.canUseKind('edit')) ?? lead;
    await this.speak(msg, [worker.id]);
  }

  private async speak(msg: RoomInput, addressedIds: string[], receipt?: string): Promise<void> {
    // 감독이 정하는 차례대로 에이전트들이 말합니다. addressedIds가 있으면 그 순서로 먼저 말합니다.
    const signal = this.abort!.signal;
    const spokenThisTime: string[] = [];
    let current: { agent: Agent; span: MessageSpan; messageId: string; ended: boolean } | undefined;
    // 지금 말하는 중인 에이전트. 중지·오류로 빠져나가면 이 에이전트의 기록을 고치고 말풍선을 닫는다.

    try {
      let turns = 0;
      const addressed = [...addressedIds];
      // @노이, @시안으로 부른 에이전트는 감독에게 묻지 않고 그 순서로 말한다. 그 뒤는 감독이 정한다.
      const pickNext = async () => {
        if (!addressed.length) addressed.push(...await this.director.next(this.room, turns, signal));
        return addressed.shift() ?? USER;
      };
      let attachment = msg.attachment; // @파일 내용은 처음 말하는 에이전트에게만
      const sawImages = new Set<string>();
      // 첨부 이미지는 이번 메시지에서 말하는 에이전트마다 한 번씩 준다(노이·시안 둘 다 그림을 본다).
      // 처음엔 첫 화자에게만 줬는데(17장, 토큰 절약), 두 번째 화자가 "나한텐 글자로만 왔어"라고 해서 바꿨다.
      // 한 장에 약 1,600 Token이 에이전트마다 들고, 이후 차례에서는 캐시로 읽혀서 1/10 값이다

      for (let next = await pickNext(); next !== USER; next = await pickNext()) {
        const agent = this.agents.get(next);
        if (!agent) break;

        await this.tracker.measure(agent, signal);
        // 고정 부분(System, 지침, Skill, Tool)의 Token을 잽니다. 지난번과 같으면 아무 요청도 보내지 않습니다(교재 16.1절).

        const heard = this.digest(agent, attachment);
        const images = msg.images && !sawImages.has(agent.id) ? msg.images : undefined;
        sawImages.add(agent.id);
        const span = agent.beginSpan(heard, this.tools.namesOfKind('edit'), images);
        const character = this.notes.notesFor(agent, heard, this.room.length);
        if (character) span.systemNote = span.systemNote ? `${span.systemNote}

${character}` : character;
        // 로어북(키워드가 나왔을 때만 배경 설정)과 작가 노트(몇 차례마다 캐릭터 상기). Mode 안내와 같은 자리라 캐시는 그대로
        if (receipt && turns === 0) span.systemNote = [span.systemNote, receipt].filter(Boolean).join('\n\n');
        attachment = undefined;
        current = { agent, span, messageId: this.store.open(agent.id), ended: false };

        let stopReason = 'error';
        for await (const evt of this.loop.run(agent, span, signal)) {
          if (evt.kind === 'turnEnd') {
            stopReason = evt.stopReason;
            if (agent.id === 'sian' && stopReason === 'end_turn' && !msg.event && !msg.from && !msg.taskId && !msg.caller) {
              const question = appendOfferQuestion(span);
              if (question) this.emit({ kind: 'assistant', text: question }, agent.id, current.messageId);
            }
            current.ended = true;
          }
          this.emit(evt, agent.id, current.messageId);
        }

        this.agents.notifyContext(); // 이번 차례의 입력 합계로 미터를 고친다
        const raw = spokenText(span);
        if (turns === 0 && stopReason === 'end_turn' && addressed.length === 0) {
          const target = handoffTarget(agent.id, raw);
          if (target && this.agents.get(target)) addressed.push(target);
        }
        const said = stripEmotionTags(raw); // 다른 에이전트·기억·표정 판정에는 표시 없이
        if (said) {
          const messageId = current.messageId;
          this.expressions.judge(agent.id, agent.profile.name, messageId, said, this.room.slice(-4).map((l) => `${l.speaker}: ${l.text}`), (e) => {
            this.store.setExpression(messageId, e);
            const entry = this.store.entry(messageId);
            if (entry) this.repo.saveRoomMessage(entry.message, entry.position);
          });
          // 표정(기다리지 않음). 마스코트 얼굴과 웹 말풍선 얼굴. 기록에도 남긴다
          this.room.push({ speaker: agent.id, text: said });
          spokenThisTime.push(said);
          this.lastSpoken.push(`${agent.profile.name}: ${said}`);
        }
        if (stopReason !== 'end_turn') agent.session.conversation.repairAfterFailure(span);
        this.saveTurn(agent, span, current.messageId, said);
        current = undefined;
        turns++;
        if (stopReason !== 'end_turn') break; // 끊기거나 거절되면 주인님 차례로
      }
    } catch (e) {
      const aborted = signal.aborted;
      if (!aborted) this.log.error(`응답 생성 실패: ${String(e)}`);
      this.system(aborted ? 'info' : 'error', aborted ? '응답을 중지했습니다.' : describeError(e));
    } finally {
      if (current && !current.ended) {
        // 끝 표시 없이 빠져나왔다(오류, 중지). 기록을 고치고 화면의 진행 표시를 닫는다.
        current.agent.session.conversation.repairAfterFailure(current.span);
        this.endMessage(current.messageId, signal.aborted ? 'cancelled' : 'error');
        this.saveTurn(current.agent, current.span, current.messageId, stripEmotionTags(spokenText(current.span)));
        // 중지·오류여도 고쳐서 남은 기록은 저장한다. 안 그러면 다시 켰을 때 메모리와 DB가 어긋난다
      }
      for (const l of this.converseListeners) l(spokenThisTime.join('\n\n'));
      if (this.pending) {
        // 중지나 오류로 끝났는데 질문이 남아 있으면 치우고, 기기들의 대화상자를 닫게 합니다.
        const toolUseId = this.pending.data.toolUseId;
        this.pending = undefined;
        this.hub.broadcast<PermissionResolvedData>(MessageType.PermissionResolved, { toolUseId, decision: 'deny' });
      }
    }
  }

  private digest(agent: Agent, attachment?: string): string {
    // 이 에이전트가 지난번 자기 차례 뒤로 못 들은 말을 이름표를 붙여 모읍니다.
    //   주인님: Items.csv에 큰 물약 넣어 줘
    //
    //   노이: 언니~ 일감 왔어요!
    const fresh = this.room.slice(agent.seen).filter((l) => l.speaker !== agent.id);
    agent.seen = this.room.length;
    const label = (id: string) =>
      id === USER ? (Runtime.isTeammate ? 'Team Lead' : '주인님') : id === EVENT ? '알림(주인님이 쓴 말이 아님, 너희가 먼저 말을 거는 차례)' : id.startsWith('team:') ? `팀원 ${id.slice(5)}` : (this.agents.get(id)?.profile.name ?? id);
    // Teammate 프로세스에서 "사용자"는 Team Lead다. 팀원 보고는 "팀원 alice: …"로 보인다.
    const said = fresh.map((l) => `${label(l.speaker)}: ${l.text}`).join('\n\n');
    return attachment ? `${said}\n\n${attachment}` : said;
  }

  private emit(evt: LoopEvent, agentId: string, messageId: string): void {
    // 이벤트 하나를 화면 기록(ChatStore)에 적고 모든 기기에 방송합니다. agentId는 화자입니다.
    switch (evt.kind) {
      case 'assistant':
      case 'thinking': {
        const kind = evt.kind === 'assistant' ? 'text' : 'thinking';
        let shown = evt.text;
        if (kind === 'text') {
          // 감정 표시(〔걱정〕)는 목소리에만 쓰고 화면·기록에서는 지운다
          let f = this.tagFilters.get(messageId);
          if (!f) this.tagFilters.set(messageId, (f = new TagStreamFilter()));
          shown = f.push(evt.text);
          // 동작 표시(〔춤〕)가 있었으면 바탕화면 캐릭터에게 그 동작을 시킨다
          for (const action of f.actions.splice(0)) this.hub.broadcast<MascotActionData>(MessageType.MascotAction, { agentId, action });
          this.tts.delta(agentId, messageId, evt.text); // 문장이 끝나는 대로 목소리로(표시 포함)
        }
        if (shown) {
          this.store.appendDelta(messageId, kind, shown);
          this.hub.broadcast<ChatDeltaData>(MessageType.ChatDelta, { agentId, messageId, kind, text: shown });
        }
        break;
      }
      case 'toolStart':
        this.store.toolStart(messageId, evt.toolUseId, evt.name, evt.input);
        this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { agentId, messageId, phase: 'start', toolUseId: evt.toolUseId, name: evt.name, input: evt.input });
        break;
      case 'permissionRequest': {
        // 답이 올 때까지 질문을 보관하고 모든 기기에 묻습니다. 가장 먼저 답한 기기의 결정을 따릅니다.
        const data: PermissionRequestData = { agentId, messageId, toolUseId: evt.toolUseId, name: evt.name, input: evt.input, kind: evt.toolKind };
        this.pending = { data, decide: evt.decide };
        for (const m of [this.currentTaskId].filter(Boolean)) this.tasks.poke(m!); // 외부 작업을 기다리는 쪽에 "허락 필요"를 바로 알린다
        this.store.toolAwaitingApproval(messageId, evt.toolUseId, evt.name, evt.input);
        this.hub.broadcast<PermissionRequestData>(MessageType.PermissionRequest, data);
        void this.assessRisk(data); // 대화상자는 바로 띄우고, 위험도는 판정이 끝나는 대로 덧붙인다(기다리지 않는다)
        break;
      }
      case 'toolDenied':
        this.store.toolDenied(messageId, evt.toolUseId);
        this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { agentId, messageId, phase: 'denied', toolUseId: evt.toolUseId, name: evt.name });
        break;
      case 'toolEnd': {
        const preview = this.store.toolEnd(messageId, evt.toolUseId, evt.result, evt.isError);
        this.hub.broadcast<ChatToolData>(MessageType.ChatTool, { agentId, messageId, phase: 'end', toolUseId: evt.toolUseId, name: evt.name, result: preview, isError: evt.isError });
        break;
      }
      case 'usage': {
        const speaker = this.agents.get(agentId);
        if (speaker) {
          speaker.lastInputTokens = evt.inputTokens + evt.cacheReadTokens + evt.cacheWriteTokens;
          if (speaker.awaitingBaseline) {
            speaker.compactBaseline = speaker.lastInputTokens; // 요약 직후 첫 요청: 줄일 수 없는 바닥값
            speaker.awaitingBaseline = false;
          }
        }
        // 입력은 캐시 읽기·캐시 쓰기·나머지 세 칸으로 나뉘어 온다. 셋을 더해야 전체 입력이다(교재 16.0절).
        const price = this.models.findById(evt.model)?.price;
        const line = {
          model: evt.model, inputTokens: evt.inputTokens, cacheReadTokens: evt.cacheReadTokens,
          cacheWriteTokens: evt.cacheWriteTokens, outputTokens: evt.outputTokens, costUsd: price ? estimateCostUsd(price, evt) : 0,
        };
        this.store.usage(messageId, line);
        this.hub.broadcast<ChatUsageData>(MessageType.ChatUsage, { agentId, messageId, ...line });
        break;
      }
      case 'turnEnd': {
        const rest = this.tagFilters.get(messageId)?.flush();
        this.tagFilters.delete(messageId);
        if (rest) {
          this.store.appendDelta(messageId, 'text', rest);
          this.hub.broadcast<ChatDeltaData>(MessageType.ChatDelta, { agentId, messageId, kind: 'text', text: rest });
        }
        this.endMessage(messageId, evt.stopReason);
        const who = this.agents.get(agentId)?.profile.name ?? agentId;
        if (evt.stopReason === 'refusal') this.system('info', `안전 정책에 따라 ${who}의 답변이 중단되었습니다.`);
        else if (evt.stopReason === 'max_tokens') this.system('info', `${who}의 답이 길이 한도에 닿아 끊겼습니다.`);
        else if (evt.stopReason === 'max_iterations') this.system('info', `${who}의 Tool 호출이 너무 많이 반복되어 멈췄습니다.`);
        break;
      }
    }
  }

  private async assessRisk(data: PermissionRequestData): Promise<void> {
    // 사용자의 마지막 요청과 Tool 호출을 보조 Model에 보여 주고 위험도를 묻습니다(교재 20.4절).
    // 판정 중에 사람이 이미 답했으면 버립니다. 판정은 자동 승인에 쓰지 않습니다.
    const request = [...this.room].reverse().find((l) => l.speaker === USER)?.text ?? '';
    const risk = await this.risk.assess(request, data.name, data.input);
    if (!risk || this.pending?.data.toolUseId !== data.toolUseId) return;
    this.pending.data.risk = risk;
    this.hub.broadcast<PermissionRiskData>(MessageType.PermissionRisk, { toolUseId: data.toolUseId, risk });
    if (this.currentTaskId) this.tasks.poke(this.currentTaskId);
  }

  private endMessage(messageId: string, stopReason: string): void {
    const agentId = this.store.end(messageId, stopReason);
    this.tts.end(messageId);
    if (agentId) this.hub.broadcast<ChatTurnEndData>(MessageType.ChatTurnEnd, { agentId, messageId, stopReason });
    // 아무것도 쓰지 않은 말풍선(예: 시안의 보고 뒤 노이가 할 말이 없을 때)은 화면에 만들지 않는다.
  }

  private system(level: SystemLevel, text: string): void {
    this.inputNotes.push({ level, text });
    const m = this.store.addSystem(level, text);
    const e = this.store.entry(m.id);
    if (e) this.repo.saveRoomMessage(e.message, e.position); // 시스템 안내(오류, Mode 변경 등)도 화면 기록이라 저장한다
    this.hub.broadcast<ChatSystemData>(MessageType.ChatSystem, { id: m.id, level, text });
  }

  private broadcastStatus(): void {
    this.hub.broadcast<ChatStatusData>(MessageType.ChatStatus, { busy: this.running, queued: this.queue.length });
  }
}

function spokenText(span: MessageSpan): string {
  // 이번 차례에 에이전트가 쓴 글 전부(Tool 사이사이의 말 포함). 다른 에이전트와 감독은 이 글만 봅니다.
  return span.assistantSpans
    .flatMap((a) => a.assistantBlocks.flatMap((b) => (b.type === 'text' && b.content.trim() ? [b.content.trim()] : [])))
    .join('\n');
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
