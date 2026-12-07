import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AssistantWorkspace } from './workspace.js';
import { documentText } from './documents.js';
import { parsePosting, pastedPosting, fieldNames, type Field, type Posting } from './job-posting.js';
import { postingUrl, readJobPage } from './job-page.js';

interface Watch {
  id: string;
  url: string;
  fields: string;
  snapshot: string;
  last_success: number;
  next_check: number;
  failures: number;
  error: string | null;
  revision: number;
}
export interface JobSource {
  url: string;
  text?: string;
  title?: string;
}
const hour = 3_600_000;
const standard: Field[] = ['deadline', 'required', 'preferred', 'status'];
const labels = Object.keys(fieldNames) as Field[];
const tech =
  /C\+\+|C#|\.NET\b|Node\.?JS|TypeScript|JavaScript|Java\b|C언어|Python|WebSockets?|TCP|UDP|Redis|SQL(?:ite)?|MySQL|PostgreSQL|Docker|Linux|멀티스레드|동기화|재접속|트랜잭션|부하|비동기|분산|메모리|보상|인벤토리|랭킹|매치메이킹/gi;
function terms(text: string) {
  return new Set((text.match(tech) ?? []).map((t) => t.toLowerCase()));
}
function portfolioMatches(text: string, posting: Posting) {
  const needed = terms([...posting.required, ...posting.duties, ...posting.preferred].join(' '));
  return text
    .split(/\r?\n/)
    .map((line, i) => {
      const shared = [...terms(line)].filter((t) => needed.has(t));
      return { line: i + 1, quote: line.trim().slice(0, 380), terms: shared };
    })
    .filter((row) => row.terms.length && row.quote && !row.quote.startsWith('#'))
    .sort((a, b) => b.terms.length - a.terms.length)
    .slice(0, 4);
}
function delta(before: Posting, after: Posting, fields: Field[]) {
  const changes: string[] = [];
  for (const field of fields) {
    const prev = before[field],
      next = after[field];
    const removed = prev.filter((line) => !next.includes(line)),
      added = next.filter((line) => !prev.includes(line));
    if (!removed.length && !added.length) continue;
    const rows = [fieldNames[field] + ' 변경'];
    for (const [sign, lines] of [
      ['−', removed],
      ['+', added],
    ] as const) {
      for (const line of lines.slice(0, 3)) rows.push(sign + ' ' + line.slice(0, 200));
      if (lines.length > 3) rows.push(sign + ' 외 ' + (lines.length - 3) + '건');
    }
    changes.push(rows.join('\n'));
  }
  return changes;
}
@Injectable()
export class JobWatch {
  private polling = false;
  constructor(private readonly files: AssistantWorkspace) {}
  async read(url: string, signal?: AbortSignal) {
    const page = await readJobPage(url, signal);
    return { source: page.url, posting: parsePosting(page.html) };
  }
  async compare(sources: JobSource[], portfolio?: string, signal?: AbortSignal) {
    let text = '';
    if (portfolio) {
      const file =
        portfolio === 'myagent'
          ? fileURLToPath(new URL('../../../../docs/portfolio/realtime-sync-case-study.md', import.meta.url))
          : this.files.resolve(portfolio);
      text = await documentText(file);
    }
    return Promise.all(
      sources.map(async (source) => {
        try {
          const url = postingUrl(source.url);
          const result = source.text
            ? { source: url, posting: pastedPosting(source.text, source.title) }
            : await this.read(url, signal);
          const p = result.posting;
          return {
            url: result.source,
            origin: source.text ? '사용자가 준 본문' : '공개 웹페이지',
            title: p.title,
            company: p.company || null,
            ...Object.fromEntries(
              labels.map((k) => [fieldNames[k], p[k].slice(0, 24).map((line) => line.slice(0, 500))]),
            ),
            ...(portfolio ? { portfolio, portfolioExcerpts: portfolioMatches(text, p) } : {}),
          };
        } catch (e) {
          return { url: source.url, error: (e as Error).message };
        }
      }),
    );
  }
  private summary(w: Watch) {
    const posting = JSON.parse(w.snapshot) as Posting;
    const fields = JSON.parse(w.fields) as Field[];
    return {
      id: w.id,
      url: w.url,
      title: posting.title,
      fields,
      missingFields: fields.filter((field) => !posting[field].length).map((field) => fieldNames[field]),
      lastSuccess: new Date(w.last_success).toISOString(),
      nextCheck: new Date(w.next_check).toISOString(),
      error: w.error,
    };
  }
  list() {
    return (
      this.files.db.prepare('SELECT * FROM job_watches ORDER BY rowid DESC').all() as unknown as Watch[]
    ).map((w) => this.summary(w));
  }
  async watch(input: string, fields?: Field[], signal?: AbortSignal) {
    const db = this.files.db;
    const url = postingUrl(input);
    const existing = db.prepare('SELECT * FROM job_watches WHERE url=?').get(url) as unknown as
      Watch | undefined;
    if (existing) {
      if (fields) {
        existing.fields = JSON.stringify([...new Set(fields)]);
        db.prepare('UPDATE job_watches SET fields=?,revision=revision+1 WHERE id=?').run(
          existing.fields,
          existing.id,
        );
      }
      return this.summary(existing);
    }
    const { posting } = await this.read(url, signal);
    const now = Date.now();
    db.prepare(
      'INSERT INTO job_watches(id,url,fields,snapshot,last_success,next_check) VALUES(?,?,?,?,?,?) ON CONFLICT(url) DO NOTHING',
    ).run(
      randomUUID(),
      url,
      JSON.stringify([...new Set(fields ?? standard)]),
      JSON.stringify(posting),
      now,
      now + hour,
    );
    return this.summary(db.prepare('SELECT * FROM job_watches WHERE url=?').get(url) as unknown as Watch);
  }
  remove(id: string) {
    return Number(this.files.db.prepare('DELETE FROM job_watches WHERE id=? OR url=?').run(id, id).changes);
  }
  private async check(w: Watch, now: number) {
    const db = this.files.db;
    let next: Posting;
    try {
      next = (await this.read(w.url)).posting;
    } catch (e) {
      this.commit(w, () => {
        const error = (e as Error).message.slice(0, 200);
        db.prepare(
          'UPDATE job_watches SET failures=failures+1,error=?,next_check=?,revision=revision+1 WHERE id=?',
        ).run(error, now + Math.min(hour, 15 * 60_000 * 2 ** Math.min(w.failures, 2)), w.id);
        if (w.failures === 2)
          this.enqueue(
            w.id,
            '채용공고 확인 지연 · ' + (JSON.parse(w.snapshot) as Posting).title + '\n' + error + '\n' + w.url,
          );
      });
      return;
    }
    this.commit(w, () => {
      const changes = delta(JSON.parse(w.snapshot) as Posting, next, JSON.parse(w.fields) as Field[]);
      db.prepare(
        'UPDATE job_watches SET snapshot=?,last_success=?,next_check=?,failures=0,error=NULL,revision=revision+1 WHERE id=?',
      ).run(JSON.stringify(next), now, now + hour, w.id);
      if (changes.length)
        this.enqueue(w.id, '채용공고 변경 · ' + next.title + '\n' + changes.join('\n') + '\n' + w.url);
    });
  }
  private enqueue(id: string, message: string) {
    this.files.db.prepare('INSERT INTO job_alerts(watch_id,message) VALUES(?,?)').run(id, message);
  }
  private commit(w: Watch, fn: () => void) {
    const db = this.files.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT 1 FROM job_watches WHERE id=? AND revision=?').get(w.id, w.revision)) fn();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  async tick(notify: (id: string, message: string) => void, now = Date.now()) {
    if (this.polling) return;
    this.polling = true;
    try {
      const db = this.files.db;
      const due = db
        .prepare('SELECT * FROM job_watches WHERE next_check<=? ORDER BY next_check LIMIT 6')
        .all(now) as unknown as Watch[];
      await Promise.all(due.map((w) => this.check(w, now)));
      for (const alert of db
        .prepare('SELECT id,message FROM job_alerts WHERE delivered=0 ORDER BY id LIMIT 30')
        .all()) {
        notify('job:' + alert.id, String(alert.message));
        db.prepare('DELETE FROM job_alerts WHERE id=?').run(alert.id);
      }
    } finally {
      this.polling = false;
    }
  }
}
