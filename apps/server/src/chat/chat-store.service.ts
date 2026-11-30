import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Expression, HistoryBlock, HistoryMessage, ImageRef, SystemLevel, UsageLine } from '@myagent/protocol';

// 화면용 대화 기록입니다. (교재 7.2절 ChatStore)
//
// 대화 기록(Conversation)과 화면 기록(ChatStore)은 다릅니다.
//   - Conversation: Model에게 보내는 기록. 생각의 서명, Tool 결과 원문이 들어 있고 시스템 안내는 없다.
//   - ChatStore   : 사람에게 보여 주는 기록. 오류 안내, 생각 시간, Token 사용량이 들어 있고 Tool 결과는 잘라서 담는다.
// 새로 연결한 기기나 메시지를 놓친 기기는 이 기록으로 화면을 다시 맞춥니다(chat.history).

type Assistant = Extract<HistoryMessage, { role: 'assistant' }>;

const TOOL_RESULT_PREVIEW = 4000;

@Injectable()
export class ChatStore {
  // 대화방 하나의 화면 기록입니다. 노이와 시안의 말풍선이 한 줄에 섞여 쌓이고, 말풍선마다 화자(agentId)가 적힙니다.

  private readonly messages: HistoryMessage[] = [];
  private readonly speakers = new Map<string, string>();
  // 말풍선 id → 화자. open으로 먼저 정해 두고, 첫 내용이 올 때 그 화자로 말풍선을 만든다.

  restore(messages: HistoryMessage[]): void {
    // 서버가 켜질 때 DB(memory.db)의 지금 구간 말풍선으로 되살립니다. 새로 연결한 기기는 이걸 chat.history로 받습니다.
    this.messages.length = 0;
    this.messages.push(...messages);
  }

  entry(id: string): { message: HistoryMessage; position: number } | undefined {
    // 저장할 때 씁니다. position은 화면 기록 안의 순서(DB의 seq)
    const position = this.messages.findIndex((m) => m.id === id);
    return position < 0 ? undefined : { message: this.messages[position], position };
  }

  clear(): void {
    // 화면 기록을 비웁니다(/clear, /compact).
    this.messages.length = 0;
    this.speakers.clear();
    this.thinkingStartedAt = undefined;
  }

  open(agentId: string, messageId: string = randomUUID()): string {
    // 새 말풍선을 예약합니다. 아무것도 쓰지 않으면 화면에 생기지 않습니다.
    this.speakers.set(messageId, agentId);
    return messageId;
  }
  private thinkingStartedAt?: number;
  // 지금 열려 있는 생각 블록이 시작된 시각입니다. 다른 이벤트가 오면 닫고 걸린 시간을 적습니다.

  snapshot(): HistoryMessage[] {
    return structuredClone(this.messages);
  }

  addUser(id: string, text: string, images?: ImageRef[], caller?: string, device?: string): void {
    this.messages.push({ role: 'user', id, text, ...(images?.length ? { images } : {}), ...(caller ? { caller } : {}), ...(device ? { device } : {}) });
  }

  addSystem(level: SystemLevel, text: string): { id: string; level: SystemLevel; text: string } {
    this.closeThinking();
    const m = { role: 'system' as const, id: randomUUID(), level, text };
    this.messages.push(m);
    return m;
  }

  appendDelta(messageId: string, kind: 'text' | 'thinking', text: string): void {
    const a = this.assistant(messageId);
    const last = a.blocks.at(-1);

    if (kind === 'thinking') {
      if (last?.type === 'thinking' && last.durationMs === undefined) last.text += text;
      else {
        this.closeThinking();
        a.blocks.push({ type: 'thinking', text });
        this.thinkingStartedAt = Date.now();
      }
      return;
    }

    this.closeThinking();
    if (last?.type === 'text') last.text += text;
    else a.blocks.push({ type: 'text', text });
  }

  toolStart(messageId: string, id: string, name: string, input: string): void {
    this.closeThinking();
    const existing = this.tool(messageId, id);
    if (existing) delete existing.approval; // Approval 대기였던 블록이면 대기 표시만 지우고 그대로 쓴다
    else this.assistant(messageId).blocks.push({ type: 'tool', id, name, input });
  }

  toolAwaitingApproval(messageId: string, id: string, name: string, input: string): void {
    // 교재 10.1절: 허락을 기다리는 동안 Tool 블록을 'Approval 대기'로 그린다.
    this.closeThinking();
    this.assistant(messageId).blocks.push({ type: 'tool', id, name, input, approval: 'waiting' });
  }

  toolDenied(messageId: string, id: string): void {
    const block = this.tool(messageId, id);
    if (block) block.approval = 'denied';
  }

  private tool(messageId: string, id: string): Extract<HistoryBlock, { type: 'tool' }> | undefined {
    return this.assistant(messageId).blocks.find((b): b is Extract<HistoryBlock, { type: 'tool' }> => b.type === 'tool' && b.id === id);
  }

  toolEnd(messageId: string, id: string, result: string, isError: boolean): string {
    // 화면에 보낼 결과는 길면 자릅니다. Model에게는 원문 그대로 갑니다.
    const preview = result.length > TOOL_RESULT_PREVIEW ? result.slice(0, TOOL_RESULT_PREVIEW) + `… (${result.length - TOOL_RESULT_PREVIEW}자 생략)` : result;
    const block = this.assistant(messageId).blocks.find((b): b is Extract<HistoryBlock, { type: 'tool' }> => b.type === 'tool' && b.id === id);
    if (block) Object.assign(block, { result: preview, isError });
    return preview;
  }

  usage(messageId: string, line: UsageLine): void {
    this.closeThinking();
    this.assistant(messageId).usage.push(line);
  }

  end(messageId: string, stopReason: string): string | undefined {
    // 오류로 끝나도 진행 중이던 생각을 마무리합니다(교재 7.7절). 안 그러면 생각 초시계가 영원히 돈다.
    // 말풍선이 있으면 화자를 돌려줍니다. 비어서 만들어지지 않은 말풍선이면 undefined.
    this.closeThinking();
    const a = this.messages.find((m): m is Assistant => m.role === 'assistant' && m.id === messageId);
    if (!a) return undefined;
    a.stopReason = stopReason;
    return a.agentId;
  }

  setExpression(messageId: string, expression: Expression): void {
    const a = this.messages.find((m): m is Assistant => m.role === 'assistant' && m.id === messageId);
    if (a) a.expression = expression;
  }

  private assistant(id: string): Assistant {
    let a = this.messages.find((m): m is Assistant => m.role === 'assistant' && m.id === id);
    if (!a) {
      a = { role: 'assistant', id, agentId: this.speakers.get(id) ?? '', blocks: [], usage: [] };
      this.messages.push(a);
    }
    return a;
  }

  private closeThinking(): void {
    if (this.thinkingStartedAt === undefined) return;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role !== 'assistant') continue;
      const open = [...m.blocks].reverse().find((b) => b.type === 'thinking' && b.durationMs === undefined);
      if (open && open.type === 'thinking') open.durationMs = Date.now() - this.thinkingStartedAt;
      break;
    }
    this.thinkingStartedAt = undefined;
  }
}
