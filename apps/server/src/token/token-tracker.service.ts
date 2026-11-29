import { Injectable, Logger } from '@nestjs/common';
import type { ContextUsage } from '@myagent/protocol';
import type { Agent } from '../agent/agent.js';
import { MessageSpan } from '../conversation/conversation.js';
import { readInstructionFiles, wrapInstructions } from '../prompt/instruction-files.js';
import { PromptBuilder, Section } from '../prompt/prompt-builder.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { SkillRegistry } from '../skill/skill-registry.service.js';
import type { ToolDefinition } from '../tool/agent-tool.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';

// Context Window를 무엇이 얼마나 쓰고 있는지 잽니다. (교재 16.1절 TokenTracker, TokenUsage)
//
// 응답은 "이번 요청의 입력이 모두 몇 Token이었다"는 합계만 줍니다(input + cache_read + cache_creation).
// 그래서 요청마다 똑같이 들어가는 고정 부분은 Token 세기 API(count_tokens, 무료)로 따로 재고,
// 대화(Messages)는 합계에서 고정 부분을 뺀 나머지로 구합니다.
//
//   기준선   = 세기("." 메시지만)
//   System   = 세기("." + System Prompt(Skill 목록 뺀 것)) − 기준선
//   지침     = 세기("." + Instruction File 글)             − 기준선   (실제로는 첫 user 메시지지만 잴 때는 system 자리에)
//   Skills   = 세기("." + Skill 목록)                      − 기준선
//   Tools    = 세기("." + Tool 정의)                       − 기준선
//
// 에이전트마다 Model·페르소나·Tool이 달라서 따로 잽니다(노이와 시안의 미터가 따로).
// 잴 내용(Model, 각 글, Tool 이름)이 지난번과 같으면 다시 재지 않습니다. 대부분의 메시지에서는 세기 요청이 하나도 나가지 않습니다.

interface Fixed {
  systemPrompt: number;
  instructions: number;
  skills: number;
  tools: number;
}

const DUMMY = [new MessageSpan({ text: '.' })]; // 세기 요청에도 메시지가 하나는 있어야 한다

@Injectable()
export class TokenTracker {
  private readonly log = new Logger(TokenTracker.name);
  private readonly measured = new Map<string, { key: string; fixed: Fixed }>();

  constructor(
    private readonly prompt: PromptBuilder,
    private readonly tools: ToolRegistry,
    private readonly skills: SkillRegistry,
    private readonly providers: ProviderRegistry,
  ) {}

  async measure(agent: Agent, signal?: AbortSignal): Promise<void> {
    // 고정 부분을 잽니다. 재지 못해도(네트워크 오류, 요청 수 제한) 대화는 계속되어야 하므로 경고만 남깁니다.
    const model = agent.settings.current;
    const system = this.prompt.buildSystemPrompt(agent.profile, Section.Skills);
    const instructions = wrapInstructions(readInstructionFiles(agent.profile), agent.profile.name) ?? '';
    const skills = this.skills.listingPrompt(agent.id) ?? '';
    const tools = this.tools.getDefinitions((kind) => agent.session.canUseKind(kind));

    const key = JSON.stringify([model.id, system, instructions, skills, tools.map((t) => t.name)]);
    // "무엇이든 바뀌면 다시 잰다"를 문자열 비교 한 번으로(교재의 record MeasureKey). Model마다 Tokenizer가 다를 수 있어 Model도 넣는다.
    if (this.measured.get(agent.id)?.key === key) return;

    const provider = this.providers.for(model);
    const count = (systemPrompt?: string, toolDefs?: ToolDefinition[]): Promise<number> => {
      if (systemPrompt === '' || toolDefs?.length === 0) return Promise.resolve(0); // 비어 있는 항목은 세지 않는다
      return provider.countInputTokens({ model, maxTokens: 1, systemPrompt, tools: toolDefs ?? [], messages: DUMMY, thinking: false }, signal);
    };

    try {
      // 다섯 번의 세기는 서로 상관이 없으므로 한꺼번에 보냅니다(교재의 Task.WhenAll). 걸리는 시간은 가장 느린 하나 정도.
      const [base, sys, md, sk, tl] = await Promise.all([count(), count(system), count(instructions), count(skills), count(undefined, tools)]);
      const size = (n: number) => (n > 0 ? Math.max(0, n - base) : 0);
      this.measured.set(agent.id, { key, fixed: { systemPrompt: size(sys), instructions: size(md), skills: size(sk), tools: size(tl) } });
    } catch (e) {
      if (signal?.aborted) throw e;
      this.log.warn(`Token을 재지 못했습니다(다음 차례에 다시 잽니다): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  usage(agent: Agent): ContextUsage {
    // 항목별 사용량. 대화(Messages)는 마지막 응답의 입력 합계에서 고정 부분을 뺀 나머지입니다.
    // 아직 재지 않았으면 고정 부분이 0이라, 첫 메시지 전에는 미터가 0%입니다(Claude Code도 같다).
    const f = this.measured.get(agent.id)?.fixed ?? { systemPrompt: 0, instructions: 0, skills: 0, tools: 0 };
    const total = agent.lastInputTokens;
    const fixedSum = f.systemPrompt + f.instructions + f.skills + f.tools;
    const window = agent.settings.current.contextWindow;
    return {
      window,
      total: Math.max(total, fixedSum),
      ...f,
      messages: Math.max(0, total - fixedSum),
      // 세기 API는 추정치라 항목 합이 응답 합계와 딱 맞지 않을 수 있다. 그 차이는 대화 쪽에 섞인다.
      measured: this.measured.has(agent.id),
    };
  }
}
