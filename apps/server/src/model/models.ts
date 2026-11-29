import { EFFORT_ORDER, type ModelDefinition } from './model.js';

// Claude Model 네 개입니다. (교재 6.6절 Fable51·Opus55·Sonnet55·Haiku55)
// 교재는 [AgentModel] 어트리뷰트로 클래스를 찾아 등록하지만, TypeScript에서는 목록을 직접 둡니다.
// 교재의 Fable 5.1 대신 최신 Fable 5.2를 넣었습니다.

export const Fable52: ModelDefinition = {
  id: 'claude-fable-5-2',
  displayName: 'Fable 5.2',
  description: '가장 어렵고 긴 작업을 위한, 지능이 가장 높은 Model입니다.',
  provider: 'claude',
  maxOutputTokens: 128_000,
  contextWindow: 1_000_000,
  thinking: 'alwaysOn',
  efforts: EFFORT_ORDER,
  defaultEffort: 'high',
  maxEffortWithoutThinking: null,
  serverFallback: true,
  price: { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};

export const Opus55: ModelDefinition = {
  id: 'claude-opus-5-5',
  displayName: 'Opus 5.5',
  description: '장시간 Agentic Loop 작업과 코딩에 강한 Model입니다.',
  provider: 'claude',
  maxOutputTokens: 128_000,
  contextWindow: 1_000_000,
  thinking: 'alwaysOn', // 생각을 끌 수 없다. 양은 Effort로 조절한다
  efforts: EFFORT_ORDER,
  defaultEffort: 'medium', // Opus 5.5는 기본값이 medium이다
  maxEffortWithoutThinking: null,
  serverFallback: true,
  price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export const Sonnet55: ModelDefinition = {
  id: 'claude-sonnet-5-5',
  displayName: 'Sonnet 5.5',
  description: '속도와 지능의 균형을 갖춘 Model입니다.',
  provider: 'claude',
  maxOutputTokens: 128_000,
  contextWindow: 1_000_000,
  thinking: 'optionalUpFront', // 끄면 between_tools(답하기 전 생각만 끔). high 이하에서만 가능
  efforts: EFFORT_ORDER,
  defaultEffort: 'high',
  maxEffortWithoutThinking: 'high',
  serverFallback: true,
  price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};

export const Haiku55: ModelDefinition = {
  id: 'claude-haiku-5-5',
  displayName: 'Haiku 5.5',
  description: '가장 빠르고 값이 싼 Model입니다.',
  provider: 'claude',
  maxOutputTokens: 128_000,
  contextWindow: 1_000_000,
  thinking: 'optional', // 끄면 disabled. high 이하에서만 가능
  efforts: EFFORT_ORDER,
  defaultEffort: 'medium',
  maxEffortWithoutThinking: 'high',
  serverFallback: false, // Haiku 5.5는 서버 측 fallback이 없다
  price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export const ALL_MODELS: readonly ModelDefinition[] = [Fable52, Opus55, Sonnet55, Haiku55];
