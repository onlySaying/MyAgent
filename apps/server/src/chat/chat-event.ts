import type { PermissionDecision, ToolKindName } from '@myagent/protocol';

// Agentic Loop에서 바깥(화면, 네트워크)으로 흘려보내는 Streaming 이벤트입니다. (교재 3장, 5장, 10장 ChatEvent)
// 어느 회사의 Model이든 Provider가 이 이벤트로 바꿔 보냅니다.

export type ChatEvent =
  | { kind: 'assistant'; text: string } //  답 글 조각
  | { kind: 'thinking'; text: string } //   생각 조각
  | { kind: 'toolStart'; toolUseId: string; name: string; input: string }
  | { kind: 'toolEnd'; toolUseId: string; name: string; result: string; isError: boolean }
  | {
      kind: 'permissionRequest'; //         이 Tool을 실행해도 되는지 사용자에게 물음 (교재 10장)
      toolUseId: string;
      name: string;
      input: string;
      toolKind: ToolKindName;
      decide: (d: PermissionDecision) => void;
      // 사용자의 답을 넣는 손잡이입니다. Agentic Loop는 답이 들어올 때까지 기다립니다.
      // C#의 TaskCompletionSource에 해당합니다(Promise.withResolvers).
    }
  | { kind: 'toolDenied'; toolUseId: string; name: string } // 사용자가 거부함
  | {
      kind: 'usage'; //                     Model 호출 한 번의 Token 사용량 (교재 16장을 앞당김)
      model: string;
      inputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
    };
