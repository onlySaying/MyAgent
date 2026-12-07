import { Injectable } from '@nestjs/common';
import type { HistoryMessage } from '@myagent/protocol';
import { toStored, type MessageSpan, type StoredSpan } from '../conversation/conversation.js';
import { MemoryDb } from './memory-db.service.js';

// 대화 저장소 계층입니다. SQL은 이 파일 밖으로 나가지 않습니다. (설계: docs/design/memory-db.md)
// 나머지 코드(AgentRunner, ChatStore, ImageStore)는 이 메서드들만 부르고 SQLite인지 모릅니다.
// 나중에 다른 DB(MySQL, PostgreSQL)로 바꾼다면 이 파일만 새로 쓰면 됩니다. 3장에서 Claude SDK를 Provider에 가둔 것과 같은 원리입니다.
//
// Teammate 프로세스처럼 DB가 없으면(MemoryDb.db === undefined) 모든 쓰기는 아무것도 하지 않고, 읽기는 빈 값을 돌려줍니다.

export interface RoomLineRow {
  speaker: string;
  text: string;
}

export interface RecallHit {
  sessionId: number;
  speaker: string;
  text: string;
  createdAt: number;
  before?: RoomLineRow; // 같은 구간의 바로 앞 줄(맥락)
  after?: RoomLineRow; //  바로 뒤 줄
}

export interface MemoryNote {
  id: number;
  text: string;
  savedBy: string;
  createdAt: number;
}

export interface PairedDeviceRow {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: number;
  lastSeen?: number;
}

export interface AgentStateRow {
  seen: number;
  lastInputTokens: number;
}

@Injectable()
export class MemoryRepository {
  private sessionId = 0;

  constructor(private readonly mem: MemoryDb) {
    if (!mem.db) return;
    if (mem.readOnly) return; // 게이트웨이: 구간을 만들지 않는다
    const open = mem.db.prepare('SELECT id FROM sessions WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1').get() as { id: number } | undefined;
    this.sessionId = open?.id ?? this.startSession();
  }

  get enabled(): boolean {
    return this.mem.db !== undefined;
  }

  transaction(work: () => void): void {
    if (this.mem.db) this.mem.transaction(work);
  }

  // ── 켜질 때 읽기 ──

  loadRoom(): { messages: HistoryMessage[]; lines: RoomLineRow[] } {
    const db = this.mem.db;
    if (!db) return { messages: [], lines: [] };
    const messages = (db.prepare('SELECT body FROM room_messages WHERE session_id = ? ORDER BY seq').all(this.sessionId) as { body: string }[]).map(
      (r) => JSON.parse(r.body) as HistoryMessage,
    );
    const lines = db.prepare('SELECT speaker, text FROM room_lines WHERE session_id = ? ORDER BY id').all(this.sessionId) as unknown as RoomLineRow[];
    return { messages, lines };
  }

  loadAgent(agentId: string): { spans: StoredSpan[]; state?: AgentStateRow } {
    const db = this.mem.db;
    if (!db) return { spans: [] };
    const spans = (db.prepare('SELECT body FROM agent_spans WHERE agent_id = ? AND active = 1 ORDER BY seq').all(agentId) as { body: string }[]).map(
      (r) => JSON.parse(r.body) as StoredSpan,
    );
    const s = db.prepare('SELECT seen, last_input_tokens FROM agent_state WHERE agent_id = ?').get(agentId) as
      | { seen: number; last_input_tokens: number }
      | undefined;
    return { spans, state: s ? { seen: s.seen, lastInputTokens: s.last_input_tokens } : undefined };
  }

  loadImage(id: string): { mediaType: string; data: Buffer } | undefined {
    const r = this.mem.db?.prepare('SELECT media_type, data FROM images WHERE id = ?').get(id) as { media_type: string; data: Uint8Array } | undefined;
    return r ? { mediaType: r.media_type, data: Buffer.from(r.data) } : undefined;
  }

  // ── 장기 기억: 지난 대화 검색 ──

  recall(query: string, opts: { includeCurrent: boolean; limit: number; sharedWith?: string }): RecallHit[] {
    // 낱말마다: 3글자 이상은 trigram 인덱스(MATCH), 2글자 이하는 LIKE. 모든 낱말이 들어 있는 줄만(AND).
    // trigram은 3글자 조각으로 인덱스를 만들어서 2글자 낱말은 MATCH로 못 찾는다(설계 문서의 확인 결과).
    const db = this.mem.db;
    if (!db) return [];
    const terms = query.split(/\s+/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
    if (terms.length === 0) return [];
    const long = terms.filter((t) => [...t].length >= 3);
    const short = terms.filter((t) => [...t].length < 3);

    const where: string[] = [];
    const params: (string | number)[] = [];
    if (!opts.includeCurrent) {
      where.push('l.session_id <> ?'); // 지금 구간은 이미 대화 기록에 있다
      params.push(this.sessionId);
    }
    if (opts.sharedWith) {
      // Match either side of an actual adjacent exchange in the same session. Exclude externally assigned tasks.
      const neighbor = (previous: boolean) => `(SELECT CASE WHEN n.speaker='user' AND instr(n.text, '(외부 에이전트)가 맡긴 일]')>0
        THEN 'external' ELSE n.speaker END FROM room_lines n WHERE n.session_id=l.session_id
        AND n.id ${previous ? '<' : '>'} l.id ORDER BY n.id ${previous ? 'DESC' : 'ASC'} LIMIT 1)`;
      where.push(`l.speaker IN ('user', ?) AND instr(l.text, '(외부 에이전트)가 맡긴 일]')=0
        AND (CASE WHEN l.speaker='user' THEN ? ELSE 'user' END) IN (${neighbor(true)}, ${neighbor(false)})`);
      params.push(opts.sharedWith, opts.sharedWith);
    }
    for (const t of short) {
      where.push("l.text LIKE ? ESCAPE '\\'");
      params.push(`%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    }

    let sql: string;
    if (long.length > 0) {
      const match = long.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND '); // 큰따옴표: FTS5 문법 기호를 글자로
      sql = `SELECT l.id, l.session_id, l.speaker, l.text, l.created_at FROM room_lines_fts f JOIN room_lines l ON l.id = f.rowid
             WHERE room_lines_fts MATCH ? ${where.map((w) => 'AND ' + w).join(' ')}
             ORDER BY bm25(room_lines_fts), l.id DESC LIMIT ?`;
      // bm25: FTS5가 주는 관련도 점수(작을수록 관련 높음). 같으면 최근 것 먼저
      params.unshift(match);
    } else {
      sql = `SELECT l.id, l.session_id, l.speaker, l.text, l.created_at FROM room_lines l
             ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.id DESC LIMIT ?`;
    }
    params.push(opts.limit);

    const rows = db.prepare(sql).all(...params) as { id: number; session_id: number; speaker: string; text: string; created_at: number }[];
    const prev = db.prepare('SELECT speaker, text FROM room_lines WHERE session_id = ? AND id < ? ORDER BY id DESC LIMIT 1');
    const next = db.prepare('SELECT speaker, text FROM room_lines WHERE session_id = ? AND id > ? ORDER BY id LIMIT 1');
    return rows.map((r) => ({
      sessionId: r.session_id,
      speaker: r.speaker,
      text: r.text,
      createdAt: r.created_at,
      before: (prev.get(r.session_id, r.id) as unknown as RoomLineRow | undefined) ?? undefined,
      after: (next.get(r.session_id, r.id) as unknown as RoomLineRow | undefined) ?? undefined,
    }));
  }

  // ── 장기 기억: 기억 노트 ──

  notes(): MemoryNote[] {
    const rows = (this.mem.db?.prepare('SELECT id, text, saved_by, created_at FROM memory_notes WHERE deleted_at IS NULL ORDER BY id').all() ?? []) as {
      id: number;
      text: string;
      saved_by: string;
      created_at: number;
    }[];
    return rows.map((r) => ({ id: r.id, text: r.text, savedBy: r.saved_by, createdAt: r.created_at }));
  }

  addNote(text: string, savedBy: string): number {
    const r = this.mem.db?.prepare('INSERT INTO memory_notes (text, saved_by, created_at) VALUES (?, ?, ?)').run(text, savedBy, Date.now());
    return Number(r?.lastInsertRowid ?? 0);
  }

  forgetNote(id: number): boolean {
    const r = this.mem.db?.prepare('UPDATE memory_notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(Date.now(), id);
    return Number(r?.changes ?? 0) > 0;
  }

  // ── 호감도 ──

  affinity(agentId: string): { points: number; days: number; pets: number; lastDay?: string } {
    const r = this.mem.db?.prepare('SELECT points, days, pets, last_day FROM affinity WHERE agent_id = ?').get(agentId) as
      | { points: number; days: number; pets: number; last_day: string | null }
      | undefined;
    return r ? { points: r.points, days: r.days, pets: r.pets, lastDay: r.last_day ?? undefined } : { points: 0, days: 0, pets: 0 };
  }

  addAffinity(agentId: string, points: number, how: { pet?: boolean; day?: string }): void {
    if (this.mem.readOnly) return;
    this.mem.db
      ?.prepare(
        `INSERT INTO affinity (agent_id, points, days, pets, last_day) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET points = points + excluded.points, days = days + excluded.days,
           pets = pets + excluded.pets, last_day = COALESCE(excluded.last_day, last_day)`,
      )
      .run(agentId, points, how.day ? 1 : 0, how.pet ? 1 : 0, how.day ?? null);
  }

  // ── 밖에서 접속하는 기기 (실시간 동기화 C단계) ──

  pairedDevice(id: string): PairedDeviceRow | undefined {
    const r = this.mem.db?.prepare('SELECT id, name, token_hash, created_at, last_seen FROM paired_devices WHERE id = ? AND revoked_at IS NULL').get(id) as
      | { id: string; name: string; token_hash: string; created_at: number; last_seen: number | null }
      | undefined;
    return r && { id: r.id, name: r.name, tokenHash: r.token_hash, createdAt: r.created_at, lastSeen: r.last_seen ?? undefined };
  }

  pairedDevices(): Omit<PairedDeviceRow, 'tokenHash'>[] {
    const rows = (this.mem.db?.prepare('SELECT id, name, created_at, last_seen FROM paired_devices WHERE revoked_at IS NULL ORDER BY created_at').all() ?? []) as {
      id: string;
      name: string;
      created_at: number;
      last_seen: number | null;
    }[];
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeen: r.last_seen ?? undefined }));
  }

  addPairedDevice(id: string, name: string, tokenHash: string): void {
    this.mem.db?.prepare('INSERT INTO paired_devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)').run(id, name, tokenHash, Date.now());
  }

  touchPairedDevice(id: string): void {
    if (this.mem.readOnly) return; // 게이트웨이에서는 마지막 접속 시각을 적지 않는다
    this.mem.db?.prepare('UPDATE paired_devices SET last_seen = ? WHERE id = ?').run(Date.now(), id);
  }

  revokePairedDevice(id: string): boolean {
    const r = this.mem.db?.prepare('UPDATE paired_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id);
    return Number(r?.changes ?? 0) > 0;
  }

  // ── 쓰기 ──

  saveRoomMessage(message: HistoryMessage, position: number): void {
    // 말풍선 하나. position은 화면 기록 안의 순서(ChatStore의 위치)라서, 나중에 최종 모양으로 덮어써도 순서가 유지된다.
    // ON CONFLICT … DO UPDATE: 처음이면 넣고, 이미 있으면(같은 말풍선의 최종 모양) 고친다(upsert).
    this.mem.db
      ?.prepare(
        `INSERT INTO room_messages (id, session_id, seq, role, speaker, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, speaker = excluded.speaker, body = excluded.body`,
      )
      .run(message.id, this.sessionId, position, message.role, speakerOf(message), JSON.stringify(message), Date.now());
  }

  saveLine(line: RoomLineRow): void {
    // 방의 대화 한 줄. 트리거가 한국어 검색 인덱스(room_lines_fts)에도 함께 넣는다.
    this.mem.db?.prepare('INSERT INTO room_lines (session_id, speaker, text, created_at) VALUES (?, ?, ?, ?)').run(this.sessionId, line.speaker, line.text, Date.now());
  }

  saveSpan(agentId: string, span: MessageSpan, position: number): void {
    this.mem.db
      ?.prepare(
        `INSERT INTO agent_spans (id, agent_id, session_id, seq, body, active) VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, body = excluded.body, active = 1`,
      )
      .run(span.id, agentId, this.sessionId, position, JSON.stringify(toStored(span)));
  }

  saveAgentState(agentId: string, state: AgentStateRow): void {
    this.mem.db
      ?.prepare(
        `INSERT INTO agent_state (agent_id, seen, last_input_tokens) VALUES (?, ?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET seen = excluded.seen, last_input_tokens = excluded.last_input_tokens`,
      )
      .run(agentId, state.seen, state.lastInputTokens);
  }

  replaceAgentSpans(agentId: string, spans: readonly MessageSpan[]): void {
    // /clear(빈 목록)나 /compact(요약 하나)로 기록이 바뀌었다. 옛 줄은 지우지 않고 active = 0으로 밀어 둔다.
    // 지우지 않는 까닭: 나중에 장기 기억으로 예전 대화를 찾을 수 있어야 하기 때문(설계 문서 목표 3).
    if (!this.mem.db) return;
    this.mem.db.prepare('UPDATE agent_spans SET active = 0 WHERE agent_id = ?').run(agentId);
    spans.forEach((s, i) => this.saveSpan(agentId, s, i));
  }

  newSession(reason: 'clear' | 'compact'): void {
    // 화면을 비울 때 새 구간을 시작한다. 지난 구간의 말풍선과 대화는 그대로 남는다.
    const db = this.mem.db;
    if (!db) return;
    db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ?').run(Date.now(), reason, this.sessionId);
    this.sessionId = this.startSession();
    db.prepare('UPDATE agent_state SET seen = 0, last_input_tokens = 0').run();
  }

  saveImage(id: string, mediaType: string, data: Buffer): void {
    this.mem.db?.prepare('INSERT OR IGNORE INTO images (id, media_type, data, created_at) VALUES (?, ?, ?, ?)').run(id, mediaType, data, Date.now());
  }

  private startSession(): number {
    const r = this.mem.db!.prepare('INSERT INTO sessions (started_at) VALUES (?)').run(Date.now());
    return Number(r.lastInsertRowid);
  }
}

function speakerOf(m: HistoryMessage): string | null {
  if (m.role === 'assistant') return m.agentId;
  if (m.role === 'user') return m.caller ?? null;
  return null;
}
