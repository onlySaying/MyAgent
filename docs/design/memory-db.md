# 대화 저장 설계 (SQLite)

> 상태: 구현됨 · 2026-11-30 (재시작 복원, /clear 구간 나누기, 한국어 검색 인덱스까지 확인)

## 목표

1. **서버를 다시 켜도 그대로**: 대화방 화면 기록, 노이·시안이 기억하는 대화, 첨부 이미지
2. **장기 기억의 바탕**: 지난 대화를 한국어로 검색할 수 있게 (검색 Tool은 다음 단계)
3. **지우지 않는다**: `/clear`, `/compact`도 DB에서는 지우지 않고 "구간"만 나눈다. 예전 대화는 장기 기억으로 찾을 수 있어야 하기 때문

이번 범위가 아닌 것: 장기 기억 검색 Tool, 자동 요약, Redis(실시간 단계)

## 기술 선택

- **`node:sqlite`** (Node 26 내장, SQLite 3.54.1). 설치할 패키지 없음
- 파일: `{작업 폴더}/.myagent/memory.db` (작업 폴더마다 기억이 따로. `.gitignore`에 넣는다)
- 시작할 때 `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA foreign_keys = ON`
  - WAL: 쓰는 동안에도 읽기가 막히지 않는다. 쓰기는 여전히 한 번에 하나지만, 쓰는 쪽은 우리 서버 하나뿐이라 충분하다
- 스키마 버전은 `PRAGMA user_version`으로 관리한다(마이그레이션 함수 목록의 번호)
- Teammate 프로세스(18장)는 저장하지 않는다. 일회용이고, 같은 파일에 여러 프로세스가 쓰는 상황을 만들지 않기 위해서

## 확인한 사실 (이 PC에서 직접 실행)

| 확인 | 결과 | 설계에 주는 영향 |
|---|---|---|
| 기본 FTS5(unicode61)로 "물약" 검색 | **0건** ("물약을"을 한 낱말로 봄) | 한국어에는 쓸 수 없다 |
| FTS5 `tokenize='trigram'`로 "회복 물약", "작명을" | 찾음 | 3글자 이상 검색은 MATCH(인덱스) |
| trigram으로 2글자 "물약" MATCH | **0건** (trigram은 3글자 단위) | 2글자 이하는 `LIKE '%물약%'`로. 개인 규모에서는 충분히 빠르다 |

## 테이블

```sql
-- 대화 구간. /clear마다 새 구간이 시작된다. 지금 구간은 ended_at이 NULL인 마지막 줄
CREATE TABLE sessions (
  id          INTEGER PRIMARY KEY,
  started_at  INTEGER NOT NULL,          -- Unix ms
  ended_at    INTEGER,
  end_reason  TEXT                       -- 'clear'
) STRICT;

-- 대화방 화면 기록(말풍선). 재접속·재시작 때 이걸로 화면을 다시 그린다
CREATE TABLE room_messages (
  id          TEXT PRIMARY KEY,          -- 말풍선 id (지금 ChatStore의 id 그대로)
  session_id  INTEGER NOT NULL REFERENCES sessions(id),
  seq         INTEGER NOT NULL,          -- 구간 안 순서
  role        TEXT NOT NULL,             -- user | assistant | system
  speaker     TEXT,                      -- assistant의 agentId(noi, sian, team:alice), user의 caller
  body        TEXT NOT NULL,             -- HistoryMessage 전체를 JSON으로 (블록, 사용량 등 구조가 깊어서)
  created_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX room_messages_by_session ON room_messages(session_id, seq);

-- 방의 대화(감독과 에이전트가 주고받는 글만). 장기 기억 검색의 원본이 된다
CREATE TABLE room_lines (
  id          INTEGER PRIMARY KEY,
  session_id  INTEGER NOT NULL REFERENCES sessions(id),
  speaker     TEXT NOT NULL,             -- user, noi, sian, team:alice
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
) STRICT;

-- 한국어 검색용 인덱스. room_lines의 글을 trigram으로 (외부 콘텐츠 테이블: 글은 room_lines에만 있고 여기엔 인덱스만)
CREATE VIRTUAL TABLE room_lines_fts USING fts5(text, content='room_lines', content_rowid='id', tokenize='trigram');
-- room_lines에 넣을 때 트리거로 함께 넣는다

-- 노이·시안이 Model에게 보내는 대화 기록(Conversation의 MessageSpan 하나가 한 줄)
CREATE TABLE agent_spans (
  id          TEXT PRIMARY KEY,          -- MessageSpan.id
  agent_id    TEXT NOT NULL,             -- noi, sian
  session_id  INTEGER NOT NULL REFERENCES sessions(id),
  seq         INTEGER NOT NULL,
  body        TEXT NOT NULL,             -- MessageSpan을 JSON으로 (userInput, assistantSpans, mode, systemNote)
  active      INTEGER NOT NULL DEFAULT 1 -- /compact로 요약에 밀려난 줄은 0. 지우지 않는다
) STRICT;
CREATE INDEX agent_spans_active ON agent_spans(agent_id, active, seq);

-- 에이전트마다 기억해 둘 값
CREATE TABLE agent_state (
  agent_id          TEXT PRIMARY KEY,
  seen              INTEGER NOT NULL,    -- 방의 대화를 어디까지 들었는지(digest)
  last_input_tokens INTEGER NOT NULL     -- Context 미터(16장)
) STRICT;

-- 첨부 이미지 원본(17장). 지금은 메모리라 재시작하면 말풍선의 그림이 깨진다
CREATE TABLE images (
  id          TEXT PRIMARY KEY,
  media_type  TEXT NOT NULL,
  data        BLOB NOT NULL,
  created_at  INTEGER NOT NULL
) STRICT;
```

### 왜 이렇게 나눴나

- **화면 기록(room_messages)과 Model 기록(agent_spans)을 따로**: 지금 코드도 ChatStore와 Conversation이 다르다(7장). 화면에는 시스템 안내·사용량이 있고 Model 기록에는 생각 서명·Tool 원문이 있다. 하나로 합치면 둘 다 불편하다
- **깊은 구조는 JSON 칸에**: 말풍선의 블록 목록, MessageSpan의 assistantSpans는 계층이 깊고 모양이 자주 바뀐다. 정규화하면 테이블이 대여섯 개 늘고 조인만 복잡해진다. 대신 **검색하고 거를 값(구간, 화자, 순서, 시간)만 칸으로** 뺐다
- **이미지 Base64는 agent_spans에 넣지 않는다**: MessageSpan JSON에는 이미지 id만 남기고, 불러올 때 images에서 채운다. 같은 그림을 두 번 저장하지 않기 위해서
- **room_lines는 장기 기억의 원본**: 사람과 에이전트가 실제로 한 말만 있어서 검색 결과가 깔끔하다(Tool 결과, 생각은 빠짐)

## 언제 쓰나

| 때 | 쓰는 것 | 트랜잭션 |
|---|---|---|
| 사용자 메시지가 차례를 받음 | room_messages(user), room_lines | 하나로 묶음 |
| 에이전트 한 명의 차례가 끝남 | room_messages(assistant 최종 모양), room_lines, agent_spans(그 에이전트의 새 span), agent_state | 하나로 묶음 |
| 시스템 안내 | room_messages(system) | 한 줄 |
| 이미지 첨부 | images | 한 줄 |
| `/clear` | sessions에 ended_at, 새 구간 시작, agent_state 초기화 | 하나로 묶음 |
| `/compact` | 그 에이전트의 agent_spans를 active=0, 요약 span을 새로 | 하나로 묶음 |

- 답이 **흘러나오는 동안(Streaming)에는 쓰지 않는다.** 글자 조각마다 쓰면 SQLite는 쓸 때마다 디스크를 동기화하므로 느리다. 차례가 끝날 때 최종 모양을 한 번에 쓴다
- 그래서 답하는 도중 서버가 죽으면 그 차례는 저장되지 않는다(지금도 repairAfterFailure가 지우는 부분이라 같다)

## 서버가 켜질 때

1. 마지막 구간(`ended_at IS NULL`)을 찾고, 없으면 새로 만든다
2. 그 구간의 room_messages → ChatStore, room_lines → 방의 대화(room), agent_spans(active=1) → 각 에이전트의 Conversation, agent_state → seen·미터
3. 화면은 hello에 대한 답(chat.history)으로 복원된 기록을 받는다. 화면 코드는 고치지 않는다

## 코드 구조

- `apps/server/src/memory/memory-db.service.ts`: 파일 열기, PRAGMA, 마이그레이션(`user_version`)
- `apps/server/src/memory/memory-repository.service.ts`: 위 표의 "쓰는 것"과 "켜질 때 읽기"만 있는 저장소 계층. **SQL은 이 파일 밖으로 나가지 않는다**
- AgentRunner, ChatStore, Conversation, ImageStore는 저장소 계층만 부른다(나중에 다른 DB로 갈아 끼울 자리)

## 정해야 할 것

1. `/clear` 뒤 화면: 새 구간만 보여 줄지(지금과 같음, 추천) / 예전 구간도 위로 스크롤하면 보이게 할지
2. 보관 기간: 무제한(추천. 텍스트는 작다) / 이미지만 N일 뒤 삭제

## 장기 기억 (구현됨, 2026-11-30)

| | 하는 일 | 저장 |
|---|---|---|
| `recall` Tool | 지난 대화 검색(기본은 지금 구간 제외). 3글자 이상 낱말은 trigram MATCH + bm25 순위, 2글자 이하는 LIKE. 찾은 줄의 앞뒤 한 줄을 맥락으로 | room_lines, room_lines_fts |
| `memory_note` Tool | 주인님에 대한 사실을 한 줄 저장(save) / 지움(forget, 표시만) | memory_notes (마이그레이션 v2) |
| 노트 주입 | 노트 목록을 지침(대화 맨 앞 user 메시지) 끝에 "Memory notes"로 붙임. /clear 뒤에도 앎 | — |
| `/memory` | 사람이 노트 목록 보기, `/memory forget 번호`로 지우기 | — |

- 두 Tool 모두 kind는 read: 작업 폴더·바깥을 바꾸지 않고 MyAgent 자신의 기억만 다뤄서 묻지 않는다. 그래서 노이도 쓸 수 있다
- 노트가 바뀌면 지침 글이 바뀌므로 그다음 요청은 앞부분 캐시를 새로 쓴다(노트 저장은 드물어서 괜찮다)
- 확인: /clear 뒤 "지난번에 좋아한다고 한 간식?" → 노이가 recall로 지난 구간에서 찾음 → 노트 저장.
  다시 /clear 뒤 "편의점에서 뭐 사 올까?" → recall 없이 노트만으로 "민트초코"(호출 1회)

## 자동 요약 (구현됨, 2026-11-30)

- 차례가 끝날 때마다 에이전트별로 확인해서, 입력이 기준을 넘은 에이전트만 Model용 기록을 요약한다. 화면(대화방)은 비우지 않는다
- 기준은 비율이 아니라 Token(기본 20만, settings.json `autoCompact.threshold`, `/autocompact 150k|off`로 바꿈). 창이 100만이라 비율이면 너무 늦고 비싸다
- 요약 코드는 수동 `/compact`와 같은 Compactor. 옛 span은 active=0, 요약 span이 새 기록
- **히스테리시스**: 요약 직후 첫 요청의 입력을 기준선(compactBaseline)으로 적고, 그보다 기준의 25% 넘게 늘어야 다시 요약한다
  - 겪은 문제: 기준 10k로 시험하자 요약 직후에도 고정 부분(지침·Tool·노트) 때문에 12k라 차례마다 다시 요약했다
  - 고친 뒤: 요약 직후 12.6k → 다음 차례 12.7k, 다시 요약하지 않음
- 짧은 대화에서는 요약해도 입력이 거의 줄지 않는다(대부분이 고정 부분). 기준이 클수록 대화 몫이 커서 효과가 크다
