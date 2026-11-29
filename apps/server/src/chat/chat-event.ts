// Agentic Loop에서 바깥(화면, 네트워크)으로 흘려보내는 Streaming 이벤트입니다. (교재 3장, 5장 ChatEvent)
// 어느 회사의 Model이든 Provider가 이 이벤트로 바꿔 보냅니다.

export type ChatEvent =
  | { kind: 'assistant'; text: string } //  답 글 조각
  | { kind: 'thinking'; text: string } //   생각 조각
  | { kind: 'toolStart'; toolUseId: string; name: string; input: string }
  | { kind: 'toolEnd'; toolUseId: string; name: string; result: string; isError: boolean }
  | {
      kind: 'usage'; //                     Model 호출 한 번의 Token 사용량 (교재 16장을 앞당김)
      model: string;
      inputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
    };
