import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { RoutineStore } from '../../proactive/routine-store.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

// 정해 둔 일(반복 작업)을 넣고·보고·지우는 Tool입니다. 그 시각이 되면 ProactiveService가 알림으로 올리고, 노이·시안이 그때 일을 한다.
// 주인님 PC 안의 목록만 바꾼다 → read(묻지 않고 넣는다). 그때 하는 일(메일 보내기 등)은 그 Tool의 허락을 따로 받는다.

const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

const Input = z.object({
  action: z.enum(['add', 'list', 'remove']),
  label: z.string().optional().describe('add: short Korean name shown to the user, e.g. "저녁 정리"'),
  instruction: z.string().optional().describe('add: what to do at that time, written for your future self with every detail needed (which tools to check, what to tell the user). Korean.'),
  time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional().describe('add: "HH:MM" 24h, Seoul time'),
  days: z.array(z.number().int().min(0).max(6)).optional().describe('add: weekdays 0=Sun … 6=Sat. Omit or [] for every day. Weekdays = [1,2,3,4,5]'),
  who: z.enum(['noi', 'sian']).optional().describe('add: who speaks first (default: noi for chatty check-ins, sian for work summaries)'),
  id: z.string().optional().describe('remove: routine id from list'),
});

@Injectable()
export class RoutineTool extends AgentTool<typeof Input> {
  readonly name = 'routine';
  readonly kind = 'read' as const;
  readonly description = `Recurring tasks the user sets by talking ("매일 저녁 9시에 오늘 한 일 정리해 줘", "금요일마다 다음 주 일정 훑어 줘").
At that time the server posts a notice and you do the task then (it costs nothing while waiting).
- add: label, instruction, time (HH:MM), optional days and who. Confirm the time and days back to the user in one line.
- list: show routines. remove: delete by id.
For one-time reminders use Google Tasks/Calendar; for "when X happens" use watch.`;
  readonly inputSchema = Input;

  protected async run(args: z.infer<typeof Input>, _s: AgentSession): Promise<ToolResult> {
    if (args.action === 'list') {
      const all = RoutineStore.all();
      if (!all.length) return ToolResult.success('정해 둔 일이 없습니다.');
      return ToolResult.success(all.map((r) => `- id ${r.id}: ${r.label} · ${when(r.days)} ${r.time} · ${r.who}\n  ${r.instruction}`).join('\n'));
    }
    if (args.action === 'remove') {
      if (!args.id) return ToolResult.error('id is required (use list).');
      return RoutineStore.remove(args.id) ? ToolResult.success('지웠습니다.') : ToolResult.error(`없는 id: ${args.id}`);
    }
    if (!args.label || !args.instruction || !args.time) return ToolResult.error('add needs label, instruction, and time.');
    if (RoutineStore.all().length >= 20) return ToolResult.error('정해 둔 일이 20개입니다. 안 쓰는 것을 먼저 지우세요.');
    const [h, m] = args.time.split(':');
    const r = {
      id: randomUUID().slice(0, 6), label: args.label.slice(0, 40), instruction: args.instruction.slice(0, 600),
      time: `${h.padStart(2, '0')}:${m}`, days: [...new Set(args.days ?? [])].sort(), who: args.who ?? 'noi', created: new Date().toISOString(),
    };
    RoutineStore.add(r);
    return ToolResult.success(`정해 둔 일을 넣었습니다(id ${r.id}): ${r.label} · ${when(r.days)} ${r.time}`);
  }
}

function when(days: number[]): string {
  if (days.length === 0 || days.length === 7) return '매일';
  if (days.join() === '1,2,3,4,5') return '평일';
  return days.map((d) => DAYS[d]).join('·');
}
