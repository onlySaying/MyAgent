import { z } from 'zod';
import type { ToolDefinition } from '../tool/agent-tool.js';
import type { Agent } from './agent.js';

// delegate_task: 진행자(노이)가 동료(시안)에게 일을 맡기는 Tool입니다. (교재 18·21장을 앞당김)
//
// 보통 Tool과 다른 점: ToolRegistry에 등록하지 않고 AgenticLoop가 직접 처리합니다.
//   - 실행 = 동료의 Agentic Loop를 한 번 돌리는 것이라, 동료가 하는 일(생각, Tool, 허락 묻기)을 화면에 그대로 흘려야 합니다.
//     보통 Tool은 결과 글 하나만 돌려주므로 이걸 할 수 없습니다.
//   - 동료가 있는 에이전트(진행자)에게만 정의를 보냅니다.
// 맡기는 것 자체는 묻지 않습니다. 동료가 파일을 고치려 하면 그때 동료의 Permission이 묻습니다.

export const DELEGATE_TOOL = 'delegate_task';

export const DelegateInput = z.object({
  to: z.string().describe('Teammate id to delegate to.'),
  task: z
    .string()
    .describe(
      'The request, written plainly without character voice: what to do, which files or folders, what not to do, and what to report back when done.',
    ),
});

export function delegateDefinition(teammates: Agent[]): ToolDefinition {
  const ids = teammates.map((t) => t.id);
  const list = teammates.map((t) => `- ${t.id} (${t.profile.name}): ${t.profile.role}`).join('\n');
  const schema = z.toJSONSchema(DelegateInput.extend({ to: z.enum(ids as [string, ...string[]]).describe('Teammate id to delegate to.') })) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: DELEGATE_TOOL,
    description: `Hand a task to a teammate who works with their own tools, then get their report back as the result.
The teammate's work and report are shown to the user in the same chat room, so after it returns, react to it briefly instead of repeating it.
Use this for creating, editing, moving or deleting files, multi-step work, and long research. Do not use it for chatting.

Teammates:
${list}`,
    inputSchema: schema,
  };
}
