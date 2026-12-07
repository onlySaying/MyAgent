import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { GoogleOAuth } from '../auth/google-oauth.service.js';
import { readSource } from '../tool/tools/mail.tool.js';
import { AssistantWorkspace } from './workspace.js';

interface Watch {
  message: string;
  thread: string;
  subject: string;
  recipient: string;
  due: string;
  draft: string;
  status: string;
}
export interface Purchase {
  item: string;
  seller?: string;
  order?: string;
  proof?: string;
  deadline?: string;
  remind?: string;
  id?: string;
}
interface ThreadMessage {
  id: string;
  labelIds?: string[];
  internalDate: string;
}
export function hasReply(messages: ThreadMessage[], anchor: string) {
  const index = messages.findIndex((m) => m.id === anchor);
  if (index < 0) throw Error('원본 메일을 확인할 수 없어요.');
  const sent = Number(messages[index].internalDate);
  return messages.some(
    (m, i) =>
      (Number(m.internalDate) > sent || (Number(m.internalDate) === sent && i > index)) &&
      !m.labelIds?.some((l) => ['DRAFT', 'SENT', 'TRASH', 'SPAM'].includes(l)),
  );
}

@Injectable()
export class Followups {
  private polling = false;
  private lastCheck = new Map<string, number>();
  constructor(
    private readonly scope: AssistantWorkspace,
    private readonly google: GoogleOAuth,
  ) {}
  savePurchase(input: Purchase) {
    const db = this.scope.db;
    const id =
      input.id ||
      createHash('sha256')
        .update(JSON.stringify([input.item, input.seller ?? '', input.order ?? '', input.proof ?? '']))
        .digest('hex')
        .slice(0, 20);
    const existing = db.prepare('SELECT * FROM purchase_records WHERE id=?').get(id);
    if (input.id && !existing) throw Error('수정할 영수증이 없어요.');
    const deadline = input.deadline
      ? new Date(input.deadline).toISOString()
      : ((existing?.deadline as string | null) ?? null);
    let remind = (existing?.remind_at as string | null) ?? null;
    if (input.remind) remind = new Date(input.remind).toISOString();
    else if (input.deadline && deadline !== existing?.deadline)
      remind =
        deadline &&
        new Date(
          Math.min(Date.parse(deadline), Math.max(Date.now(), Date.parse(deadline) - 86400000)),
        ).toISOString();
    if (remind && deadline && remind > deadline) throw Error('알림 시각이 기한보다 늦어요.');
    db.prepare(
      'INSERT INTO purchase_records VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET item=excluded.item,seller=excluded.seller,order_no=excluded.order_no,proof=excluded.proof,deadline=excluded.deadline,notified=CASE WHEN remind_at IS excluded.remind_at THEN notified ELSE 0 END,remind_at=excluded.remind_at',
    ).run(
      id,
      input.item,
      input.seller ?? existing?.seller ?? '',
      input.order ?? existing?.order_no ?? '',
      input.proof ?? existing?.proof ?? '',
      deadline,
      remind,
    );
    return db.prepare('SELECT * FROM purchase_records WHERE id=?').get(id);
  }
  purchases(query: string) {
    return this.scope.db
      .prepare(
        'SELECT * FROM purchase_records WHERE instr(lower(item || char(10) || seller || char(10) || order_no),lower(?))>0 ORDER BY rowid DESC LIMIT 40',
      )
      .all(query);
  }
  async watch(message: string, due: string, draft: string, signal?: AbortSignal) {
    if (Date.parse(due) <= Date.now()) throw Error('아직 지나지 않은 기한을 골라 주세요.');
    const source = await readSource(this.google, message, signal);
    if (!source.labels.includes('SENT') || source.labels.includes('DRAFT'))
      throw Error('보낸 편지함의 원본 메시지를 골라 주세요.');
    this.scope.db
      .prepare(
        "INSERT INTO reply_watches VALUES(?,?,?,?,?,?,'waiting') ON CONFLICT(message) DO UPDATE SET due=excluded.due,draft=excluded.draft,status='waiting'",
      )
      .run(message, source.threadId, source.subject, source.to, new Date(due).toISOString(), draft);
    this.lastCheck.delete(message);
    return { message, subject: source.subject, recipient: source.to, due };
  }
  watches() {
    return this.scope.db.prepare('SELECT * FROM reply_watches ORDER BY due DESC LIMIT 50').all();
  }
  cancel(message: string) {
    return this.scope.db
      .prepare(
        "UPDATE reply_watches SET status='cancelled' WHERE message=? AND status IN ('waiting','unverified')",
      )
      .run(message).changes;
  }
  async tick(notify: (id: string, title: string) => void, now = new Date()) {
    if (this.polling) return;
    this.polling = true;
    try {
      const db = this.scope.db;
      for (const r of db
        .prepare('SELECT id,item FROM purchase_records WHERE notified=0 AND remind_at<=? ORDER BY remind_at')
        .all(now.toISOString())) {
        notify('purchase:' + r.id, '구매 기한 확인 · ' + r.item);
        db.prepare('UPDATE purchase_records SET notified=1 WHERE id=?').run(r.id);
      }
      const rows = db
        .prepare("SELECT * FROM reply_watches WHERE status IN ('waiting','unverified') ORDER BY due")
        .all() as unknown as Watch[];
      const active = new Set(rows.map((w) => w.message));
      for (const key of this.lastCheck.keys()) if (!active.has(key)) this.lastCheck.delete(key);
      for (const w of rows) {
        const overdue = w.due <= now.toISOString();
        if (now.getTime() - (this.lastCheck.get(w.message) ?? 0) < (overdue ? 55_000 : 300_000)) continue;
        this.lastCheck.set(w.message, now.getTime());
        let reply: boolean;
        try {
          const token = await this.google.token();
          if (!token) throw Error('Google 연결이 필요해요.');
          const url =
            'https://gmail.googleapis.com/gmail/v1/users/me/threads/' +
            encodeURIComponent(w.thread) +
            '?format=metadata&fields=messages(id,labelIds,internalDate)';
          const res = await fetch(url, {
            headers: { authorization: 'Bearer ' + token },
            signal: AbortSignal.timeout(7000),
          });
          if (!res.ok) throw Error('Gmail ' + res.status);
          reply = hasReply((await res.json()).messages ?? [], w.message);
        } catch {
          if (
            overdue &&
            w.status === 'waiting' &&
            db
              .prepare(
                "UPDATE reply_watches SET status='unverified' WHERE message=? AND status='waiting' AND due=?",
              )
              .run(w.message, w.due).changes
          )
            notify(
              'followup:' + w.message,
              'Gmail 답장 여부를 확인하지 못했어요. 연결 후 다시 확인할게요 · ' + w.subject,
            );
          continue;
        }
        if (!reply && !overdue) continue;
        const changed = db
          .prepare(
            "UPDATE reply_watches SET status=? WHERE message=? AND due=? AND draft=? AND status IN ('waiting','unverified')",
          )
          .run(reply ? 'answered' : 'due', w.message, w.due, w.draft).changes;
        if (changed && !reply)
          notify(
            'followup:' + w.message,
            '아직 답장이 없어요 · ' + w.subject + '\n' + w.recipient + '에게 보낼 초안\n' + w.draft,
          );
      }
    } finally {
      this.polling = false;
    }
  }
}
