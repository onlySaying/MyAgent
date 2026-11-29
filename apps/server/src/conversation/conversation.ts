import { randomUUID } from 'node:crypto';
import type { PermissionModeName } from '@myagent/protocol';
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
  images?: { mediaType: string; data: string }[];
  // 교재 17장: 첨부 이미지(Base64). Provider가 회사의 Image Block으로 바꾼다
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

  prefixKey?: string;
  // 이 응답을 만든 요청의 앞부분 지문(교재 9.3절). AgenticLoop가 적는다.

  constructor(readonly assistantBlocks: readonly Block[]) {}
}

export class MessageSpan {
  readonly id = randomUUID();
  // 화면(클라이언트)이 메시지를 구별하는 이름입니다. 교재에는 없고, 네트워크로 보내면서 생겼습니다.

  readonly assistantSpans: AssistantSpan[] = [];

  mode: PermissionModeName = 'manual';
  // 이 메시지를 처리하기 시작할 때의 Permission Mode (교재 11장)

  systemNote?: string;
  // 이 사용자 메시지 바로 뒤에 넣을 system 안내입니다(Mode가 바뀌었을 때 한 번). 한 번 정하면 고치지 않습니다.

  constructor(readonly userInput: UserInput) {}
}

const COMPACT_PREFACE =
  // 요약으로 대화를 이어 갈 때 요약 앞에 붙이는 안내입니다(교재 13.5절). Model에게 보내는 글이라 영어로 씁니다.
  'This session is being continued from a previous conversation that ran out of context. ' +
  'The summary below covers the earlier portion of the conversation.\n\n';

export class Conversation {
  private readonly messageSpans: MessageSpan[] = [];

  get isEmpty(): boolean {
    return this.messageSpans.length === 0;
  }

  clear(): void {
    // 대화 기록을 모두 지웁니다(/clear).
    this.messageSpans.length = 0;
  }

  compact(summary: string): void {
    // 대화 기록을 요약 하나로 바꿉니다(/compact).
    // 요약은 user 메시지로 넣습니다. 다음 user 메시지와 이어지지만 API가 둘을 한 Turn으로 합칩니다.
    // Mode는 지금 Mode를 이어받게 둡니다. 마지막 메시지의 Mode가 그대로 남아야 안내가 다시 붙지 않습니다.
    const mode = this.lastMode;
    this.messageSpans.length = 0;
    const span = new MessageSpan({ text: COMPACT_PREFACE + summary });
    span.mode = mode;
    this.messageSpans.push(span);
  }

  get spans(): readonly MessageSpan[] {
    return this.messageSpans;
  }

  addMessageSpan(input: UserInput): MessageSpan {
    const span = new MessageSpan(input);
    this.messageSpans.push(span);
    return span;
  }

  get lastMode(): PermissionModeName {
    // 대화 기록에 마지막으로 적힌 Mode. 실패해서 지운 메시지는 목록에 없으므로 자연히 빠진다.
    return this.messageSpans.at(-1)?.mode ?? 'manual';
  }

  repairAfterFailure(span: MessageSpan): void {
    // 응답 도중 오류나 중지로 끝났을 때 다음 요청이 API에 거절되지 않게 기록을 고칩니다. (교재에는 없음)
    //  1) 답이 하나도 없는 질문은 지운다. 답 없는 질문이 남으면 다음 요청에 질문 두 개가 연달아 간다(교재 7.7절의 고민).
    //  2) Tool을 부르다 멈췄으면, 결과가 없는 tool_use마다 "취소됨" 결과를 붙인다.
    //     Claude API는 tool_use 뒤에 그 결과(tool_result)가 반드시 오기를 요구한다.
    if (span.assistantSpans.length === 0) {
      const i = this.messageSpans.lastIndexOf(span);
      if (i >= 0) this.messageSpans.splice(i, 1);
      return;
    }

    for (const a of span.assistantSpans) {
      for (const b of a.assistantBlocks) {
        if (b.type === 'toolUse' && !a.toolExecutions.some((t) => t.toolUseId === b.id))
          a.toolExecutions.push({ toolUseId: b.id, name: b.name, output: 'Cancelled before the tool ran.', isError: true });
      }
    }
  }
}
