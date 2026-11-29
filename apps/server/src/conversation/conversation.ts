import { randomUUID } from 'node:crypto';
import type { Block } from '../core/block.js';

// 대화 기록입니다. (교재 3.5절 UserInput, AssistantSpan, MessageSpan, Conversation)
//
//   Conversation (대화 전체)
//    └─ MessageSpan (사용자 입력 1번 + 그에 대한 응답 전부)
//        ├─ userInput
//        └─ assistantSpans: Model 호출 1번마다 하나. Tool을 쓰면 여러 개 쌓인다.
//
// Model은 기억하지 못하므로, 매 호출마다 이 기록 전체를 회사의 메시지 목록으로 바꿔 보냅니다.

export interface UserInput {
  text: string;
}

export interface ToolExecution {
  toolUseId: string;
  name: string;
  output: string;
  isError: boolean;
}

export class AssistantSpan {
  // Model 호출 1회의 결과입니다.
  readonly toolExecutions: ToolExecution[] = [];
  // Tool 실행 결과입니다. Tool Call(Tool Use)이 없으면 비어 있습니다.

  constructor(readonly assistantBlocks: readonly Block[]) {}
}

export class MessageSpan {
  readonly id = randomUUID();
  // 화면(클라이언트)이 메시지를 구별하는 이름입니다. 교재에는 없고, 네트워크로 보내면서 생겼습니다.

  readonly assistantSpans: AssistantSpan[] = [];

  constructor(readonly userInput: UserInput) {}
}

export class Conversation {
  private readonly messageSpans: MessageSpan[] = [];

  get spans(): readonly MessageSpan[] {
    return this.messageSpans;
  }

  addMessageSpan(input: UserInput): MessageSpan {
    const span = new MessageSpan(input);
    this.messageSpans.push(span);
    return span;
  }
}
