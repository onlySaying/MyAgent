import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { GoogleOAuth } from '../../auth/google-oauth.service.js';
import { mailSearch } from '../../proactive/feeds.js';
import { WatchStore, type Watch } from '../../proactive/watch-store.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

// 조건 알림을 넣고·보고·지우는 Tool입니다. 확인과 알림은 ProactiveService가 5분마다 한다.
//   mail: 이 Gmail 검색어에 맞는 새 메일이 오면 ("민수한테 메일 오면", "견적서 메일 오면")
//   rain: 이 지역에 비 올 확률이 기준 이상이면(오늘 것은 그날 아침~저녁, 내일 것은 전날 저녁 6시 뒤)
// 주인님 PC 안의 알림 목록만 바꾼다(밖의 계정은 건드리지 않는다) → read로 둔다(노이가 묻지 않고 넣는다).

const Input = z.object({
  action: z.enum(['add', 'list', 'remove']),
  kind: z.enum(['mail', 'rain']).optional().describe('add: what to watch'),
  label: z.string().optional().describe('add: short Korean description shown to the user, e.g. "민수한테 메일 오면"'),
  query: z.string().optional().describe('add mail: Gmail search syntax, e.g. "from:minsu@example.com", "subject:견적"'),
  location: z.string().optional().describe('add rain: city name, e.g. "서울" (default 서울)'),
  threshold: z.number().min(10).max(100).optional().describe('add rain: rain probability % (default 60)'),
  once: z.boolean().optional().describe('add: true = notify once then delete; default false = keep watching'),
  id: z.string().optional().describe('remove: watch id from list'),
});

@Injectable()
export class WatchTool extends AgentTool<typeof Input> {
  readonly name = 'watch';
  readonly kind = 'read' as const;
  readonly description = `Conditional alerts: the server checks every 5 minutes and you will get a notice to tell the user when the condition is met.
- add kind "mail": new email matching a Gmail query arrives (e.g. "민수한테 메일 오면 알려 줘" → query "from:민수 OR from:minsu").
- add kind "rain": rain probability ≥ threshold today/tomorrow in a city ("내일 비 오면 알려 줘").
- list: show current alerts. remove: delete by id.
For time-based reminders use Google Tasks/Calendar instead.`;
  readonly inputSchema = Input;

  constructor(private readonly google: GoogleOAuth) {
    super();
  }

  protected async run(args: z.infer<typeof Input>, _s: AgentSession): Promise<ToolResult> {
    if (args.action === 'list') {
      const all = WatchStore.all();
      if (!all.length) return ToolResult.success('조건 알림이 없습니다.');
      return ToolResult.success(all.map((w) => `- id ${w.id}: ${w.label} (${w.kind === 'mail' ? `메일 "${w.query}"` : `${w.location} 비 ${w.threshold}% 이상`}${w.once ? ', 한 번만' : ''})`).join('\n'));
    }
    if (args.action === 'remove') {
      if (!args.id) return ToolResult.error('id is required (use list).');
      return WatchStore.remove(args.id) ? ToolResult.success('지웠습니다.') : ToolResult.error(`없는 id: ${args.id}`);
    }
    if (!args.kind || !args.label) return ToolResult.error('add needs kind and label.');
    const base = { id: randomUUID().slice(0, 6), label: args.label, created: new Date().toISOString(), once: args.once ?? false };
    let w: Watch;
    if (args.kind === 'mail') {
      if (!args.query) return ToolResult.error('add mail needs query (Gmail search syntax).');
      // 지금 이미 있는 메일은 "본 것"으로: 넣자마자 옛 메일로 알리지 않게
      const now = await mailSearch(this.google, `${args.query} newer_than:2d`, 20).catch((e) => e as Error);
      if (now instanceof Error) return ToolResult.error(`Gmail 확인 실패: ${now.message}`);
      w = { ...base, kind: 'mail', query: args.query, seen: now.map((h) => h.id) };
    } else {
      w = { ...base, kind: 'rain', location: args.location ?? '서울', threshold: args.threshold ?? 60, told: [] };
    }
    WatchStore.add(w);
    return ToolResult.success(`조건 알림을 넣었습니다(id ${w.id}): ${w.label}. 5분마다 확인합니다.`);
  }
}
