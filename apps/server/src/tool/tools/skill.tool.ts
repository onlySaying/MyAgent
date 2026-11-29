import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { buildInstruction, SkillRegistry } from '../../skill/skill-registry.service.js';
import { AgentTool, ToolResult, type ToolKind } from '../agent-tool.js';

const Input = z.object({
  skill: z.string().describe('The name of a skill from the available-skills list. Do not guess names.'),
  args: z.string().optional().describe('Optional arguments for the skill'),
});

@Injectable()
export class SkillTool extends AgentTool<typeof Input> {
  // Skill을 불러오는 Tool입니다. (교재 14.3절 SkillTool)
  // Model이 대화에 맞는 Skill을 골라 부르면 본문을 Tool 결과로 돌려주고, Model은 그 지침을 따릅니다.
  // 아무것도 바꾸지 않고 지시만 가져오므로 읽기 Tool입니다. 어느 Mode에서나 묻지 않습니다.
  // Skill이 불린 뒤 실제로 쓰는 Tool(edit_file 등)은 그 Tool의 분류대로 따로 묻습니다.

  readonly name = 'skill';
  override readonly kind: ToolKind = 'read';
  readonly inputSchema = Input;
  // 설명은 Claude Code의 Skill Tool 설명을 거의 그대로 옮겼습니다(교재 14.3절).
  readonly description = `Invoke a skill.

A skill is a packaged set of instructions the user or project has set up for a
particular kind of task (a review checklist, a data update procedure, a
project-specific workflow). Available skills appear in a system-reminder listing
with one-line descriptions. When the task at hand is one a listed skill covers,
call this tool first — the skill's instructions load into the turn for you to
follow in place of your default approach. Users may also ask for one by name
(\`/<name>\`); that's a request to invoke it.

- \`skill\`: exact name from the listing, no leading slash.
- \`args\`: optional arguments to pass through.

Only names from the listing (or that the user typed explicitly) are valid.
Built-in commands (\`/clear\`, \`/compact\`) aren't skills. If a skill's instructions
are already present this turn, the skill is loaded — follow them directly rather
than calling again.`;

  constructor(private readonly skills: SkillRegistry) {
    super();
  }

  protected async run(args: z.infer<typeof Input>, session: AgentSession): Promise<ToolResult> {
    const skill = this.skills.get(args.skill);
    if (!skill) return ToolResult.error(`Unknown skill: '${args.skill}'.`);
    if (!skill.modelInvocable)
      // 사용자만 부를 수 있는 Skill은 Model이 부르지 못하게 막습니다(목록에 없지만 이름을 짐작할 수 있으므로).
      return ToolResult.error(`Skill '${args.skill}' cannot be invoked by the model. User must invoke it manually with /${args.skill}.`);
    if (skill.agents && !skill.agents.includes(session.id))
      return ToolResult.error(`Skill '${args.skill}' is not available to ${session.profile.name}.`);
    return ToolResult.success(buildInstruction(skill, args.args));
  }
}
