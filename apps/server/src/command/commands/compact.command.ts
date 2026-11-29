import { Injectable, Logger } from '@nestjs/common';
import type { Agent } from '../../agent/agent.js';
import { MessageSpan } from '../../conversation/conversation.js';
import { PromptBuilder } from '../../prompt/prompt-builder.service.js';
import { ProviderRegistry } from '../../provider/provider-registry.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class CompactCommand implements AgentCommand {
  // 대화를 요약 하나로 바꿔 Context를 줄입니다. (교재 13.4·13.5절 CompactCommand)
  //
  // 쌓인 메모지(대화 기록)를 모두 읽고 핵심만 추린 한 장짜리 요약본을 만든 뒤, 원래 메모지는 버리는 것입니다.
  // 노이와 시안은 기록이 따로라서 각자 자기 Model로 자기 기록을 요약합니다.
  //
  // 요약 요청은 평소 요청과 똑같이 만들고(System Prompt, Tool 정의, 지침, 대화 기록), 끝에 요약 지시만 붙입니다.
  //   - Tool을 쓴 대화에는 tool_use·tool_result가 있어서 Tool 정의를 빼면 API가 거절한다
  //   - 앞부분이 평소와 같으니 Prompt Cache를 그대로 쓴다
  // 대신 요약 도중 Tool을 부르면 안 되므로 tool_choice: none을 보냅니다(noToolCalls). 부탁은 Prompt로, 안전장치는 코드로.

  readonly name = '/compact';
  readonly description = '대화를 요약해 Context를 줄입니다. 뒤에 요약 지시를 붙일 수 있습니다';
  readonly icon = '⇲';

  private readonly log = new Logger(CompactCommand.name);

  constructor(
    private readonly prompt: PromptBuilder,
    private readonly providers: ProviderRegistry,
  ) {}

  async run(args: string[], ctx: CommandContext): Promise<void> {
    const targets = ctx.agents.all().filter((a) => !a.session.conversation.isEmpty);
    if (targets.length === 0) return ctx.notify('info', '요약할 대화가 없습니다.');

    const instruction = args.length > 0 ? args.join(' ') : undefined;
    // "/compact 가격 작업 위주로" → 추가 지시 "가격 작업 위주로"

    const results: string[] = [];
    for (const agent of targets) {
      const problem = this.providers.for(agent.settings.current).checkReady();
      if (problem) return ctx.notify('error', problem);

      ctx.notify('info', `${agent.profile.name}의 대화를 요약하고 있습니다…`);
      const summary = await this.summarize(agent, instruction, ctx.signal);
      if (!summary) {
        ctx.notify('error', `${agent.profile.name}의 요약에 실패했습니다. 대화 기록은 그대로 둡니다.`);
        return;
      }
      agent.session.conversation.compact(summary);
      results.push(`${agent.profile.name} ${summary.length.toLocaleString()}자`);
    }

    ctx.resetRoom('compact'); // 화면을 비우고, 요약으로 이어 간다고 알린다
    ctx.notify('info', `이전 대화를 요약했습니다(${results.join(', ')}). 요약을 바탕으로 이어서 대화합니다.`);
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
