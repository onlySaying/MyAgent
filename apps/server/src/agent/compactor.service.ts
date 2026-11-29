import { Injectable, Logger } from '@nestjs/common';
import { AgentSettings } from '../core/agent-settings.js';
import { MessageSpan } from '../conversation/conversation.js';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import { PromptBuilder } from '../prompt/prompt-builder.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import type { Agent } from './agent.js';

// 대화 요약(Compaction)입니다. (교재 13.4·13.5절, 그리고 22장이 "없다"고 한 Auto Compaction)
//
//   수동: /compact      → 노이·시안 모두 요약하고 화면도 비운다(CompactCommand)
//   자동: 차례가 끝날 때 → 입력이 기준(threshold)을 넘은 에이전트만 요약하고, 화면은 그대로 둔다(AgentRunner)
//
// 기준은 비율이 아니라 Token 수입니다. 우리 Model은 창이 100만 Token이라 "70%"를 기준으로 하면
// 요청 한 번에 70만 Token을 보내게 되어 너무 비쌉니다. 기본 20만 Token, /autocompact로 바꿉니다(Claude Code의 /autocompact와 같은 생각).
//
// 요약 요청은 평소 요청과 똑같이 만들고(System Prompt, Tool 정의, 지침, 대화 기록), 끝에 요약 지시만 붙입니다.
//   - Tool을 쓴 대화에는 tool_use·tool_result가 있어서 Tool 정의를 빼면 API가 거절한다
//   - 앞부분이 평소와 같으니 Prompt Cache를 그대로 쓴다
// 대신 요약 도중 Tool을 부르면 안 되므로 tool_choice: none을 보냅니다(noToolCalls). 부탁은 Prompt로, 안전장치는 코드로.

@Injectable()
export class Compactor {
  private readonly log = new Logger(Compactor.name);
  threshold: number;
  // 자동 요약 기준(Token). 0이면 끈다. 처음 값은 settings.json의 autoCompact.threshold

  constructor(
    private readonly prompt: PromptBuilder,
    private readonly providers: ProviderRegistry,
    private readonly repo: MemoryRepository,
    settings: AgentSettings,
  ) {
    this.threshold = settings.data.autoCompact.threshold;
  }

  needs(agent: Agent): boolean {
    // 입력이 기준을 넘었고, 지난 요약 뒤로 충분히(기준의 25%) 늘었을 때만.
    // 늘어남을 보지 않으면 요약해도 줄지 않는 부분(지침·Tool·기억 노트·요약 자체)만으로 기준을 넘을 때
    // 차례마다 다시 요약하는 일이 생긴다(실제로 기준 10k에서 겪었다: 요약 직후에도 12k). 다시 켜지는 것을 막는 여유(히스테리시스).
    if (this.threshold <= 0 || agent.awaitingBaseline) return false;
    if (agent.lastInputTokens < this.threshold) return false;
    if (agent.session.conversation.spans.length <= 1) return false; // 이미 요약 하나뿐이면 더 줄일 게 없다
    const grown = agent.lastInputTokens - (agent.compactBaseline ?? 0);
    return grown >= this.threshold * 0.25;
  }

  async compact(agent: Agent, signal: AbortSignal, instruction?: string): Promise<{ chars: number } | { error: string }> {
    // 이 에이전트의 대화 기록을 요약 하나로 바꾸고 DB에도 반영합니다. 화면(대화방)은 건드리지 않습니다.
    const problem = this.providers.for(agent.settings.current).checkReady();
    if (problem) return { error: problem };
    const summary = await this.summarize(agent, instruction, signal);
    if (!summary) return { error: `${agent.profile.name}의 요약에 실패했습니다. 대화 기록은 그대로 둡니다.` };
    agent.session.conversation.compact(summary);
    this.repo.transaction(() => this.repo.replaceAgentSpans(agent.id, agent.session.conversation.spans));
    // 옛 기록은 지우지 않고 active = 0으로(장기 기억이 찾을 수 있게), 요약 하나가 새 기록이 된다
    agent.lastInputTokens = 0; // 다음 차례에 실제 값으로 바뀐다
    agent.awaitingBaseline = true; // 다음 요청의 입력(요약 + 고정 부분)을 기준선으로 적는다
    return { chars: summary.length };
  }

  private async summarize(agent: Agent, instruction: string | undefined, signal: AbortSignal): Promise<string | undefined> {
    const normal = this.prompt.build(agent);
    const request = instruction ? `${SUMMARY_PROMPT}\n\nAdditional Instructions:\n${instruction}` : SUMMARY_PROMPT;

    try {
      const text = await this.providers.for(normal.model).complete(
        {
          ...normal, // 평소 요청을 복사하고(교재의 record with)
          messages: [...normal.messages, new MessageSpan({ text: request })], // 대화 기록 끝에 요약 지시를 더하고
          noToolCalls: true, //                                                   Tool은 부르지 못하게 한다
        },
        signal,
      );
      const match = /<summary>([\s\S]*?)<\/summary>/.exec(text);
      // <summary> 안의 내용만 씁니다. 태그가 없으면 응답 전체를 씁니다.
      return (match ? match[1] : text).trim() || undefined;
    } catch (e) {
      if (signal.aborted) throw e;
      this.log.warn(`요약 실패(${agent.id}): ${String(e)}`);
      return undefined;
    }
  }
}

// 요약 요청 Prompt입니다. Claude Code의 요약 방식을 본뜬 교재 13.5절의 글 그대로입니다.
// Tool을 쓰지 말라고 못 박고, <analysis>로 대화를 시간순으로 분석하게 한 뒤, <summary>에 정해진 아홉 항목으로 정리하게 합니다.
// 단톡방이라 받은 메시지에 "주인님: …", "시안: …" 이름표가 붙어 있으니, 누가 한 말인지 지키라는 한 줄을 더했습니다.
const SUMMARY_PROMPT = `CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.

- Do NOT use write_file, edit_file, or ANY other tool.
- You already have all the context you need in the conversation above.
- Tool calls will be REJECTED and will waste your only turn — you will fail the task.
- Your entire response must be plain text: an <analysis> block followed by a <summary> block.

Your task is to create a detailed summary of the conversation so far, paying close
attention to the user's explicit requests and your previous actions.
This summary should be thorough in capturing names, paths, data, and decisions
that would be essential for continuing the work without losing context.
This is a group chat: incoming lines are labeled with the speaker ("주인님: …", "노이: …", "시안: …").
Keep track of who said what.

Before providing your final summary, wrap your analysis in <analysis> tags to organize
your thoughts and ensure you've covered all necessary points. In your analysis process:

1. Chronologically analyze each message and section of the conversation. For each section
   thoroughly identify:
   - The user's explicit requests and intents
   - Your approach to addressing the user's requests
   - Key decisions, technical concepts and patterns
   - Specific details like:
     - file names, paths, and important values
     - code or text you wrote
     - changes made in the workspace
   - Errors that you ran into and how you fixed them
   - Pay special attention to specific user feedback that you received, especially if
     the user told you to do something differently.
   - Note any security-relevant instructions or constraints the user stated (e.g., files
     or folders not to touch, operations that must not be performed, credential or secret
     handling rules). These MUST be preserved verbatim in the summary so they continue
     to apply after compaction.
2. Double-check for technical accuracy and completeness, addressing each required element
   thoroughly.

Your summary should include the following sections:

1. Primary Request and Intent: Capture all of the user's explicit requests and intents in detail
2. Key Technical Concepts: List all important technical concepts, tools, and
   patterns discussed.
3. Files and Code Sections: Enumerate specific files, data, and code examined,
   modified, or created. Pay special attention to the most recent messages and include
   exact names, paths, and code snippets where applicable, with a summary of why each
   is important.
4. Errors and fixes: List all errors that you ran into, and how you fixed them. Pay special
   attention to specific user feedback that you received, especially if the user told you
   to do something differently.
5. Problem Solving: Document problems solved and any ongoing troubleshooting efforts.
6. All user messages: List ALL user messages that are not tool results. These are critical
   for understanding the users' feedback and changing intent. Preserve any
   security-relevant instructions or constraints verbatim so they remain in effect after
   compaction.
7. Pending Tasks: Outline any pending tasks that you have explicitly been asked to work on.
8. Current Work: Describe in detail precisely what was being worked on immediately before
   this summary request, paying special attention to the most recent messages from both
   user and assistant. Include file names, paths, and code snippets where applicable.
9. Optional Next Step: List the next step that you will take that is related to the most
   recent work you were doing. IMPORTANT: ensure that this step is DIRECTLY in line with
   the user's most recent explicit requests, and the task you were working on immediately
   before this summary request. If your last task was concluded, then only list next steps
   if they are explicitly in line with the user's request. If there is a next step, include
   direct quotes from the most recent conversation showing exactly what task you were
   working on and where you left off.

Here's an example of how your output should be structured:

<example>
<analysis>
[Your thought process, ensuring all points are covered thoroughly and accurately]
</analysis>

<summary>
1. Primary Request and Intent:
   [Detailed description]

2. Key Technical Concepts:
   - [Concept 1]
   - [...]

3. Files and Code Sections:
   - [File name 1]
      - [Why it is important and what changed]
      - [Important code snippet or property values]
   - [...]

4. Errors and fixes:
   - [Error 1]: [How you fixed it] [User feedback, if any]

5. Problem Solving:
   [Description of solved problems and ongoing troubleshooting]

6. All user messages:
   - [Detailed non tool use user message]

7. Pending Tasks:
   - [Task 1]

8. Current Work:
   [Precise description of current work]

9. Optional Next Step:
   [Optional next step to take]
</summary>
</example>

Please provide your summary based on the conversation so far, following this structure
and ensuring precision and thoroughness in your response.

There may be additional summarization instructions provided in the included context
(for example, in MYAGENT.md or under "Additional Instructions" below). If so,
remember to follow these instructions when creating the above summary.`;
