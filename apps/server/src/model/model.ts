import type { EffortName, ThinkingSupportName } from '@myagent/protocol';

// Model 정의입니다. (교재 6.6절 IModel, EffortLevel, ThinkingSupport)
// 회사와 상관없는 칸만 둡니다. 회사의 요청 모양으로 바꾸는 일은 Provider가 이 칸들을 읽어서 합니다.

export const EFFORT_ORDER: readonly EffortName[] = ['low', 'medium', 'high', 'extrahigh', 'max'];
// 아래로 갈수록 큽니다. 크기를 비교할 때는 이 배열의 위치를 씁니다.

export const effortRank = (e: EffortName): number => EFFORT_ORDER.indexOf(e);

export type ModelProviderKind = 'claude';
// Model을 내놓는 회사입니다. 20장에서 'openai'가 더해집니다.

export interface ModelPrice {
  // 100만 Token당 달러 (공개 가격, 2026년 11월). 화면에 보이는 예상 요금 계산용입니다.
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number; // 5분 캐시 쓰기 = 입력 가격의 1.25배
}

export interface ModelDefinition {
  id: string; //                     API에 보내는 Model ID
  displayName: string;
  description: string;
  provider: ModelProviderKind;
  maxOutputTokens: number;
  contextWindow: number;
  thinking: ThinkingSupportName;
  // alwaysOn: 생각을 끌 수 없음 / optional: 끌 수 있음 / optionalUpFront: 답하기 전 생각만 끌 수 있음
  efforts: readonly EffortName[];
  defaultEffort: EffortName;
  maxEffortWithoutThinking: EffortName | null; // 생각을 껐을 때 쓸 수 있는 가장 높은 단계
  serverFallback: boolean;
  // 안전 분류기가 거절(refusal)하면 서버가 다른 Model로 다시 시도하게 할지. Haiku 5.5는 지원하지 않습니다.
  price: ModelPrice;
}

export function estimateCostUsd(
  price: ModelPrice,
  u: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number },
): number {
  return (
    (u.inputTokens * price.input +
      u.cacheReadTokens * price.cacheRead +
      u.cacheWriteTokens * price.cacheWrite +
      u.outputTokens * price.output) /
    1_000_000
  );
}
