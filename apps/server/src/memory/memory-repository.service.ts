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

export interface AgentStateRow {
  seen: number;
  lastInputTokens: number;
}

@Injectable()
export class MemoryRepository {
  private sessionId = 0;

  constructor(private readonly mem: MemoryDb) {
    if (!mem.db) return;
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
