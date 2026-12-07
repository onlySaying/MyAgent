import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  offerQuestion,
  reminderFor,
  ruleFromTimes,
  type ReminderRule,
} from './mail-reminder-rule.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { GoogleOAuth } from '../auth/google-oauth.service.js';
import { readSource } from '../tool/tools/mail.tool.js';
import { AgentTool, ToolResult } from '../tool/agent-tool.js';
import type { AgentSession } from '../agent/agent-session.service.js';

export interface MailTask {
  id: string;
  messageId: string;
  subject: string;
  recipient: string;
  title: string;
  evidence: string;
  deadline: string | null;
  reminder: string | null;
}
const fields =
  'id, messageId, subject, recipient, title, evidence, deadline, reminder';
const when = z.iso.datetime({ offset: true }).nullable().optional();
const input = z.object({
  action: z.enum([
    'list',
    'create',
    'set_reminder',
    'set_deadline',
    'get_reminder_default',
    'clear_reminder_default',
    'complete',
  ]),
  offerDefault: z
    .boolean()
    .optional()
    .describe(
      'Sian only, when changing this reminder: offer the same local time for future mail deadlines. Skip for one-time requests.',
    ),
  taskId: z.string().optional(),
  messageId: z.string().optional(),
  title: z.string().trim().min(1).max(240).optional(),
  evidence: z.string().trim().min(1).max(1600).optional(),
  deadline: when,
  reminder: when,
});
function instant(v: string | null | undefined) {
  return v ? new Date(v).toISOString() : null;
}

@Injectable()
export class MailTasks {
  constructor(private readonly memory: MemoryDb) {}
  private get db() {
    if (!this.memory.db || this.memory.readOnly)
      throw new Error('주 서버의 메일 작업 저장소가 필요합니다.');
    return this.memory.db;
  }
  defaultRule(): ReminderRule | undefined {
    return this.db
      .prepare(
        'SELECT days_before AS daysBefore, minute_of_day AS minuteOfDay FROM mail_reminder_rules WHERE accepted=1',
      )
      .get() as ReminderRule | undefined;
  }
  offer(task: MailTask) {
    const rule = ruleFromTimes(task.deadline, task.reminder);
    if (
      !rule ||
      this.db
        .prepare(
          'SELECT 1 FROM mail_reminder_rules WHERE days_before=? AND minute_of_day=?',
        )
        .get(rule.daysBefore, rule.minuteOfDay)
    )
      return;
    return { rule, question: offerQuestion(rule) };
  }
  recordAnswer(rule: ReminderRule, accepted: boolean) {
    // The partial unique index replaces the previous active rule in the same SQLite statement.
    this.db
      .prepare(
        'INSERT OR REPLACE INTO mail_reminder_rules(days_before,minute_of_day,accepted) VALUES(?,?,?)',
      )
      .run(rule.daysBefore, rule.minuteOfDay, Number(accepted));
  }
  clearDefault() {
    this.db.prepare('DELETE FROM mail_reminder_rules').run();
  }
  list(): MailTask[] {
    return this.db
      .prepare(
        'SELECT ' +
          fields +
          ' FROM mail_tasks WHERE completed=0 ORDER BY rowid DESC',
      )
      .all() as unknown as MailTask[];
  }
  get(id: string): MailTask {
    const row = this.db
      .prepare(
        'SELECT ' + fields + ' FROM mail_tasks WHERE id=? AND completed=0',
      )
      .get(id);
    if (!row) throw new Error('열려 있는 메일 할 일을 다시 선택해 주세요.');
    return row as unknown as MailTask;
  }
  add(
    source: Awaited<ReturnType<typeof readSource>>,
    title: string,
    evidence: string,
    deadline?: string | null,
    reminder?: string | null,
  ) {
    const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
    if (!normalize(source.text).includes(normalize(evidence)))
      throw new Error('근거 문장이 원본 메일 본문과 일치하지 않습니다.');
    const rule =
      reminder === undefined && deadline ? this.defaultRule() : undefined;
    const notifyAt =
      rule && deadline ? reminderFor(rule, deadline) : instant(reminder);
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO mail_tasks(id,messageId,subject,recipient,title,evidence,deadline,reminder) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(messageId,title,evidence) DO NOTHING',
      )
      .run(
        id,
        source.id,
        source.subject,
        source.replyTo,
        title,
        evidence,
        instant(deadline),
        notifyAt,
      );
    const row = this.db
      .prepare(
        'SELECT id FROM mail_tasks WHERE messageId=? AND title=? AND evidence=?',
      )
      .get(source.id, title, evidence)!;
    return this.get(String(row.id));
  }
  reschedule(id: string, field: 'deadline' | 'reminder', value: string | null) {
    this.get(id);
    const sql =
      field === 'reminder'
        ? 'UPDATE mail_tasks SET reminder=?, notified=0 WHERE id=?'
        : 'UPDATE mail_tasks SET deadline=? WHERE id=?';
    this.db.prepare(sql).run(instant(value), id);
    return this.get(id);
  }
  complete(id: string) {
    this.get(id);
    this.db.prepare('UPDATE mail_tasks SET completed=1 WHERE id=?').run(id);
  }
  due(now: Date): MailTask[] {
    return this.db
      .prepare(
        'UPDATE mail_tasks SET notified=1 WHERE completed=0 AND notified=0 AND reminder IS NOT NULL AND reminder<=? RETURNING ' +
          fields,
      )
      .all(now.toISOString()) as unknown as MailTask[];
  }
}

@Injectable()
export class MailTaskTool extends AgentTool<typeof input> {
  readonly name = 'mail_task';
  readonly kind = 'other' as const;
  readonly inputSchema = input;
  readonly description =
    'Track user-requested action items from Gmail. First read the selected message with mail. Create one task per action with messageId, title and exact evidence quoted from the message. Interpret relative dates using the message date for deadlines and user local time for reminders. Do not invent a time: ask if ambiguous. Use explicit ISO date/time with offset. Deadline is the sender’s due time; reminder is the user’s requested notification time. Omit reminder to apply the confirmed default to a new mail deadline. Pass reminder:null only when the user asks for no reminder. Explicit times take priority. get_reminder_default reads the confirmed rule (Asia/Seoul); clear_reminder_default forgets it on request. A one-time correction is never consent. When set_reminder returns defaultOffer, state only the current change. The chat server appends the consent question and processes the next human reply. Never save a reminder rule in memory_note. For follow-up edits use list to resolve the task (ask if ambiguous), then set_reminder or set_deadline with taskId and only the requested field. Show title, source quote, deadline and reminder separately to the user; a user can drop a PDF or TXT on Noi to reply to that message.';
  constructor(
    private readonly tasks: MailTasks,
    private readonly google: GoogleOAuth,
  ) {
    super();
  }
  protected async run(
    a: z.infer<typeof input>,
    session: AgentSession,
    signal?: AbortSignal,
  ) {
    try {
      if (a.action === 'get_reminder_default')
        return ToolResult.success(
          JSON.stringify(this.tasks.defaultRule() ?? null),
        );
      if (a.action === 'clear_reminder_default') {
        this.tasks.clearDefault();
        return ToolResult.success('메일 마감의 기본 알림 설정을 지웠습니다.');
      }
      if (a.action === 'list')
        return ToolResult.success(JSON.stringify(this.tasks.list()));
      if (a.action === 'create' && a.messageId && a.title && a.evidence) {
        const source = await readSource(this.google, a.messageId, signal);
        return ToolResult.success(
          JSON.stringify(
            this.tasks.add(source, a.title, a.evidence, a.deadline, a.reminder),
          ),
        );
      }
      if (a.taskId && a.action === 'complete') {
        this.tasks.complete(a.taskId);
        return ToolResult.success('완료했습니다.');
      }
      const field =
        a.action === 'set_reminder'
          ? 'reminder'
          : a.action === 'set_deadline'
            ? 'deadline'
            : null;
      if (a.taskId && field && a[field] !== undefined) {
        const task = this.tasks.reschedule(a.taskId, field, a[field]);
        const defaultOffer =
          field === 'reminder' && a.offerDefault && session.id === 'sian'
            ? this.tasks.offer(task)
            : undefined;
        return ToolResult.success(JSON.stringify({ ...task, defaultOffer }));
      }
      return ToolResult.error('선택한 작업에 필요한 입력이 없습니다.');
    } catch (err) {
      return ToolResult.error(err instanceof Error ? err.message : String(err));
    }
  }
}
