import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AgentPaths } from '../core/agent-paths.js';
import { Runtime } from '../core/runtime.js';

// 대화 저장용 SQLite 파일입니다. (설계: docs/design/memory-db.md)
//
// node:sqlite는 Node에 들어 있는 SQLite입니다(설치할 패키지 없음). 서버형 DB(MySQL, PostgreSQL)와 다른 점:
//   - DB 서버가 없다. 우리 프로세스가 파일 하나({작업 폴더}/.myagent/memory.db)를 직접 읽고 쓴다
//   - 접속 풀·계정이 없다. 연결 하나를 열어 두고 계속 쓴다
//   - 쓰기는 한 번에 하나. 쓰는 쪽은 우리 서버 하나뿐이라 문제없다
//   - API가 동기(Sync)다. 쿼리 하나가 1ms도 안 걸려서 await로 나눌 이득이 없다
//
// 스키마 버전은 PRAGMA user_version에 적습니다. 아래 MIGRATIONS의 i번째를 실행하면 버전이 i+1이 됩니다.
// 새 칸이 필요하면 기존 항목을 고치지 말고 맨 뒤에 하나를 더합니다(이미 만든 DB 파일도 같은 길로 올라가게).

const MIGRATIONS: string[] = [
  // v1: 처음 만든 표
  `
  CREATE TABLE sessions (
    id          INTEGER PRIMARY KEY,
    started_at  INTEGER NOT NULL,
    ended_at    INTEGER,
    end_reason  TEXT
  ) STRICT;

  CREATE TABLE room_messages (
    id          TEXT PRIMARY KEY,
    session_id  INTEGER NOT NULL REFERENCES sessions(id),
    seq         INTEGER NOT NULL,
    role        TEXT NOT NULL,
    speaker     TEXT,
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX room_messages_by_session ON room_messages(session_id, seq);

  CREATE TABLE room_lines (
    id          INTEGER PRIMARY KEY,
    session_id  INTEGER NOT NULL REFERENCES sessions(id),
    speaker     TEXT NOT NULL,
    text        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX room_lines_by_session ON room_lines(session_id, id);

  -- 한국어 검색: 기본 토크나이저는 "물약을"을 한 낱말로 봐서 "물약"을 못 찾는다. trigram은 3글자 조각으로 찾는다
  -- 외부 콘텐츠 테이블: 글은 room_lines에만 두고 여기엔 인덱스만. 넣을 때 트리거로 함께 넣는다
  CREATE VIRTUAL TABLE room_lines_fts USING fts5(text, content='room_lines', content_rowid='id', tokenize='trigram');
  CREATE TRIGGER room_lines_ai AFTER INSERT ON room_lines BEGIN
    INSERT INTO room_lines_fts(rowid, text) VALUES (new.id, new.text);
  END;

  CREATE TABLE agent_spans (
    id          TEXT PRIMARY KEY,
    agent_id    TEXT NOT NULL,
    session_id  INTEGER NOT NULL REFERENCES sessions(id),
    seq         INTEGER NOT NULL,
    body        TEXT NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1
  ) STRICT;
  CREATE INDEX agent_spans_active ON agent_spans(agent_id, active, seq);

  CREATE TABLE agent_state (
    agent_id          TEXT PRIMARY KEY,
    seen              INTEGER NOT NULL,
    last_input_tokens INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE images (
    id          TEXT PRIMARY KEY,
    media_type  TEXT NOT NULL,
    data        BLOB NOT NULL,
    created_at  INTEGER NOT NULL
  ) STRICT;
  `,
  // v2: 기억 노트(장기 기억). 주인님에 대한 사실을 따로 적어 두고 매 요청마다 함께 보낸다
  `
  CREATE TABLE memory_notes (
    id          INTEGER PRIMARY KEY,
    text        TEXT NOT NULL,
    saved_by    TEXT NOT NULL,             -- 저장한 에이전트(noi, sian)
    created_at  INTEGER NOT NULL,
    deleted_at  INTEGER                    -- forget하면 표시만. 지우지 않는다
  ) STRICT;
  `,
  // v3: 밖에서 접속하는 기기(실시간 동기화 C단계). 페어링한 기기마다 토큰 하나. 토큰 원문은 저장하지 않고 SHA-256만
  `
  CREATE TABLE paired_devices (
    id          TEXT PRIMARY KEY,          -- 쿠키 앞부분. 어느 기기의 토큰인지 찾는 데 쓴다
    name        TEXT NOT NULL,
    token_hash  TEXT NOT NULL,             -- sha256(비밀값) hex. DB 파일이 새도 토큰을 되살릴 수 없다
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER,
    revoked_at  INTEGER                    -- 해제하면 표시만
  ) STRICT;
  `,
  // v4: 호감도(마스코트 쓰다듬기, 함께한 날)
  `
  CREATE TABLE affinity (
    agent_id    TEXT PRIMARY KEY,
    points      INTEGER NOT NULL DEFAULT 0,
    days        INTEGER NOT NULL DEFAULT 0, -- 대화한 날 수
    pets        INTEGER NOT NULL DEFAULT 0, -- 쓰다듬은 횟수
    last_day    TEXT                        -- 마지막으로 대화한 날(서울, YYYY-MM-DD)
  ) STRICT;
  `,
];

@Injectable()
export class MemoryDb implements OnApplicationShutdown {
  private readonly log = new Logger(MemoryDb.name);
  readonly db?: DatabaseSync;
  readonly readOnly: boolean = false;
  // Teammate 프로세스(18장)는 저장하지 않습니다(undefined). 일회용이고, 여러 프로세스가 한 파일에 쓰는 상황을 만들지 않기 위해서.

  constructor() {
    if (Runtime.isTeammate) return;
    const file = path.join(AgentPaths.configDir, 'memory.db');
    if (Runtime.role === 'gateway') {
      // 게이트웨이(D단계)는 기기 쿠키 확인과 이미지만 읽는다. 쓰는 것은 core 하나뿐(SQLite는 쓰는 프로세스가 하나일 때 제일 안전하다)
      this.db = new DatabaseSync(file, { readOnly: true });
      this.readOnly = true;
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL'); //   쓰는 동안에도 읽기가 막히지 않는다(쓰기 내용은 memory.db-wal에 먼저 쌓였다가 합쳐진다)
    db.exec('PRAGMA synchronous = NORMAL'); // WAL에서는 이 정도로도 전원이 나가도 DB가 깨지지 않는다(마지막 몇 건만 잃을 수 있음)
    db.exec('PRAGMA foreign_keys = ON'); //    SQLite는 외래 키 검사가 기본으로 꺼져 있다
    this.db = db;
    this.migrate();
  }

  private migrate(): void {
    const db = this.db!;
    const current = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        db.exec(MIGRATIONS[v]);
        db.exec(`PRAGMA user_version = ${v + 1}`);
      });
      this.log.log(`memory.db 스키마 v${v + 1}`);
    }
  }

  transaction<T>(work: () => T): T {
    // 여러 쓰기를 하나로 묶습니다. 중간에 실패하면 전부 되돌립니다.
    // SQLite는 트랜잭션 없이 한 줄씩 쓰면 줄마다 디스크를 동기화해서 아주 느립니다. 묶는 게 기본입니다.
    const db = this.db!;
    db.exec('BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  onApplicationShutdown(): void {
    this.db?.close();
  }
}
