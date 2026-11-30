# 설계: 실시간 동기화 + Redis

상태: **A~E단계 모두 구현됨** (2026-11-30)

## 0. 지금 있는 것과 없는 것

이미 있는 것 (서버 한 대 안에서):
- 서버 권위 상태 복제: 설정·대화가 바뀌면 `ConnectionHub.broadcast`가 연결된 모든 기기에 방송한다
- 재접속하면 `hello` → 상태 전체(`settings.state` + `chat.history`)를 다시 받는다
- `seq`는 **연결마다** 1부터. 건너뛰면 상태 전체를 다시 받는다

없는 것:
| 문제 | 지금 | 이 설계 후 |
|---|---|---|
| iPhone 화면이 잠겼다 깨면 | 대화방 전체를 다시 받음(길어질수록 커짐) | 놓친 이벤트만 이어받기 |
| 누가 붙어 있는지 | 서버 로그에 "총 2" 숫자뿐 | 기기 목록(PC·iPad·iPhone), 노이·시안도 안다 |
| 서버가 둘 이상이면 | 각자 자기 연결에만 방송 → 화면이 갈라짐 | Redis로 모든 노드가 같은 방송을 받음 |
| 밖(iPad·iPhone)에서 접속 | 127.0.0.1만 열려 있음, 인증 없음 | Tailscale 주소 + 기기 토큰 |
| 19장 외부 작업 상태 | 메모리(재시작하면 사라짐) | Redis 키 + TTL |

**영구 데이터는 SQLite, 실시간·휘발성 데이터는 Redis.** 대화 기록은 계속 SQLite에 있다. Redis가 날아가도 잃는 것은 "놓친 이벤트 재생"과 "접속 목록"뿐이고, 그때는 지금처럼 상태 전체를 보낸다.

## 1. 방 이벤트 스트림 (Redis Streams)

모든 방송을 **방 단위 번호(eventId)**가 붙은 이벤트로 바꾼다.

```
ConnectionHub.broadcast(type, data)
   → EventBus.publish(type, data)
        → XADD room:events MAXLEN ~ 5000 * type <type> data <json>    (id 예: 1764480000000-0)
   ← 각 노드의 구독 루프: XREAD BLOCK 0 STREAMS room:events $
        → 자기 노드에 붙은 화면 연결에 send (eventId 포함)
```

- `seq`(연결마다)는 그대로 두고, 방송 봉투에 `eventId`를 하나 더 붙인다. 답(replyTo)은 스트림에 넣지 않는다(그 기기에만 가는 것)
- **이어받기**: 재접속 때 `hello { lastEventId }` →
  - 그 id가 아직 스트림에 있으면 `XRANGE room:events (lastEventId +` 로 놓친 것만 보낸다
  - 너무 오래됐거나(MAXLEN 밖) `chat.history`·`/clear`가 끼어 있으면 지금처럼 상태 전체
- 왜 Pub/Sub가 아니라 Streams인가: Pub/Sub는 듣고 있지 않던 순간의 메시지를 버린다. Streams는 남아 있어서 "놓친 것만 다시"가 된다. 게임 서버의 재접속 처리와 같은 문제다
- `chat.delta`(답 조각)도 스트림에 들어간다. 답 하나에 수백 개라 MAXLEN을 넉넉히 두고, 측정해서 조정한다(조각을 모아 보내는 것은 측정 뒤에 판단)

## 2. 접속 상태 (Presence)

```
SET presence:{deviceId} {"name":"iPhone","node":"n1","since":...} EX 60   ← ping(20초)마다 갱신
SCAN presence:*                                                           ← 목록
```
- 기기 이름은 첫 접속 때 화면이 정한다(브라우저 UA로 PC/iPad/iPhone 추정, 바꿀 수 있음). `localStorage`에 deviceId
- 키가 만료되면 끊긴 것. 노드가 죽어도 60초 뒤 저절로 정리된다(서버 메모리 방식은 노드가 죽으면 정리할 주체가 없다)
- 바뀌면 `presence.state` 방송 → 화면 위쪽에 접속 기기 표시
- **노이·시안도 안다**: 지침 끝(기억 노트 옆)에 "주인님은 지금 iPhone으로 접속 중" 한 줄. 폰이면 짧게 답하라는 지시를 페르소나에 둔다
  - 이 줄이 바뀌면 Prompt Cache 앞부분이 바뀌므로, 기기가 바뀔 때만 바뀌게 한다(측정)

## 3. 노드 둘로 늘리기 (게이트웨이 분리)

서버 하나를 **역할 둘**로 나눌 수 있게 한다.
- `core`: 노이·시안(AgentRunner)이 사는 노드. 하나뿐
- `gateway`: WebSocket 연결만 받는 노드. 여러 개 가능. 받은 요청은 Redis로 core에 넘긴다

```
iPhone ─ws─ gateway(55559) ─┐                 ┌─ XADD room:events ─→ 모든 gateway·core가 XREAD
PC     ─ws─ core(55558) ────┼─ Redis ─────────┤
                            └─ XADD room:commands → core만 XREADGROUP(소비자 그룹, 처리 후 XACK)
```
- 요청(chat.send 등)은 `room:commands` 스트림 + 소비자 그룹. core가 죽었다 살아나도 처리 안 된 요청이 남는다
- 지금은 한 PC라 꼭 필요하지는 않다. **게임 서버의 "게이트웨이 / 게임 로직" 분리와 같은 구조를 실제로 돌려 보는 것**이 목적이다. 측정: 노드를 건너는 방송 지연(같은 노드 vs 다른 노드)
- 단계를 나눠서 1·2를 먼저 하고, 3은 그 뒤에 한다

## 4. 밖에서 접속 (iPad·iPhone)

- `HOST`를 Tailscale 주소로도 연다(127.0.0.1 + 100.x.x.x). 공유기 포트 개방은 하지 않는다
- **기기 토큰**: 노이·시안은 파일을 고칠 수 있으므로 Tailscale 안이라도 인증한다
  - PC 화면에서 "기기 추가" → 1회용 코드(QR) → 새 기기가 코드로 토큰을 받음 → `hello { token }`
  - 127.0.0.1 접속은 토큰 없이 허용(지금과 같음)
  - 토큰은 SQLite(영구), 1회용 코드는 Redis `pair:{code}` EX 300(5분 뒤 저절로 사라짐 — TTL이 딱 맞는 자리)
- PWA: `manifest.json` + 아이콘으로 홈 화면에 추가. 오프라인 기능은 안 함

## 5. 작은 것

- 19장 `RemoteTaskStore`: `task:{id}` 해시 + EXPIRE 1일. 서버를 다시 켜도 `get_task_result`가 된다
- 5장 웹 페이지 캐시(15분): `webcache:{url}` EX 900

## 6. 코드 구조

- `realtime/event-bus.ts`: 인터페이스 `EventBus { publish, subscribe, since(lastId) }`
  - `RedisEventBus`(Streams), `MemoryEventBus`(지금 동작 + 메모리 링 버퍼 이어받기)
- `presence/presence.service.ts`: `PresenceStore` 인터페이스, Redis·메모리 구현
- settings.json `redis: { url: "redis://127.0.0.1:6379" }` — **없거나 접속 실패면 메모리 구현으로**(경고 한 줄). Redis를 안 켜도 노이·시안은 그대로 돈다
- Teammate 프로세스는 Redis를 쓰지 않는다(일회용, 지금 WebSocket IPC 그대로)
- Redis 명령은 이 두 파일과 RemoteTaskStore 구현에만. SQLite 때와 같은 원칙
- 클라이언트 라이브러리: `redis`(node-redis v5, Redis 공식). 구독(XREAD BLOCK)용 연결은 따로 하나 더(BLOCK 중에는 다른 명령을 못 보냄)

## 7. 측정 (전·후)

1. iPhone 재접속 때 받는 바이트: 지금(상태 전체) vs 이어받기 — 대화 짧을 때·길 때
2. 방송 지연: 메모리 vs Redis(같은 노드) vs Redis(다른 노드). 답 조각 1000개 기준 p50/p99
3. 답 하나당 스트림 항목 수 → MAXLEN 결정

## 8. 순서

| 단계 | 내용 | Redis 필요 |
|---|---|---|
| A | Redis 설치, EventBus(Streams) + 이어받기, 측정 1·2 | O |
| B | Presence + 화면 표시 + 노이·시안이 기기를 앎 | O |
| C | 밖에서 접속: Tailscale + 기기 토큰(페어링) + PWA | 1회용 코드만 |
| D | 게이트웨이 노드 분리, 측정 2(다른 노드) | O |
| E | RemoteTaskStore·웹 캐시 TTL | O |

## 9. 정한 것

1. **Redis는 Docker로** (Docker Desktop, WSL2 위). 저장소 루트 `docker-compose.yml`에 Redis만 둔다. 우리 서버는 PC에서 그대로 돌린다(개발 중 흔한 구성: 의존 프로그램은 컨테이너, 내 코드는 PC)
   - `redis:8-alpine`, 포트는 `127.0.0.1:6379`에만(기본 비밀번호가 없으므로), 볼륨 + AOF로 다시 켜도 스트림이 남음, healthcheck
   - D단계에서 우리 서버도 이미지로 만들어 core 1 + gateway 2 + Redis를 compose 한 번에 띄운다
2. **범위**: A~C 먼저, D·E는 그 뒤

## 10. A단계 결과 (2026-11-30)

### 구현에서 설계와 달라진 점
- **번호는 서버가 만든다**(`밀리초-순번`, Redis Stream ID 모양). XADD의 답을 기다리면 화면에 보내는 일이 늦어지므로, 화면에는 바로 보내고 Redis에는 기다리지 않고 기록만 한다. **Redis는 답이 흘러나오는 경로 밖에 있다**
- 이어받기 거절(→ 상태 전체): 번호가 Stream에 없음 / 이 서버가 켜지기 전 번호 / 그 뒤로 Redis에 못 쓴 이벤트가 있음
- 이어받기를 준비하는 동안(XRANGE 중) 온 방송은 연결에 모아 두었다가 이어서 보낸다. hello 전에는 방송을 보내지 않는다(곧 올 상태에 들어 있다)
- 다시 보낼 때: 이어진 답 조각은 하나로 합치고, 중간에 chat.history가 있으면 그것부터, settings.state는 놓친 사이 바뀌었을 때만 지금 것 하나
- Redis 쪽 MAXLEN ~ 5000. `redis` 설정이 없거나 붙지 못하면 MemoryEventBus(같은 규칙, 서버 메모리)

### 측정 (`scripts/test-resume.mjs`, `bench-reconnect.mjs`, `bench-eventbus.mjs`)
재접속 때 받는 양. 대화방 말풍선 약 50개 기준:

| 놓친 것 | 이어받기 | 상태 전체(바꾸기 전 방식) |
|---|---|---|
| 아무것도 | 107 B | 약 21 KB |
| Command 하나(/memory) | **695 B** | 21.8 KB |
| 노이 답 한 차례(방송 53개, 조각 43개) | **5.4 KB** (조각 43 → 2, 설정 3.1 KB 포함) | 22.7 KB |

- 상태 전체는 대화가 길수록 커진다(말풍선 하나 약 450 B). 이어받기는 놓친 양에만 비례한다
- 정확성: 이어받아 합친 답 글자 == 상태 전체의 새 말풍선 글자 (매번 확인)
- 실패 시험: Redis를 끈 채 재접속 → resumed=false로 상태 전체 / 다시 켜면 이어받기 복구 / 서버 재시작 → 상태 전체 / 엉터리 번호 → 상태 전체
- 브라우저: 연결을 강제로 끊고 그사이 다른 기기에서 Command → 다시 붙으며 "놓친 이벤트 5개", 새로 고침 없이 화면에 붙음

기록 비용(같은 틱에 답 조각 N개):

| N | memory append | redis append(동기) | Redis 저장 완료 | 이어받기 읽기 |
|---|---|---|---|---|
| 100 | 0.09 ms | 0.51 ms | 7.7 ms | 2.3 ms |
| 1000 | 0.41 ms | 3.06 ms | 24 ms | 4.1 ms |
| 4000 | 0.77 ms | 8.56 ms | 30 ms | 10.6 ms |

- 답 조각 하나 기록에 이벤트 루프 약 2~5 µs. 파이프라이닝으로 4000개가 30ms 안에 Redis에 들어간다
- Stream 항목 하나 약 90 B(답 조각 기준) → 5000칸 ≈ 0.5 MB. 단, settings.state는 하나에 3 KB

### 측정하다 찾은 버그
- Notes MCP 서버가 꺼져 있으면 3초마다 다시 붙으려 하면서 **상태가 그대로여도 설정 전체(3 KB)를 모든 기기에 방송**하고 있었다(원래부터). 방송을 기록하자 Stream 최근 40개 중 35개가 이것이었다
  - 그대로 두면 5000칸이 약 4시간 만에 차서 이어받을 대화가 밀려난다
  - 상태가 바뀔 때만 알리도록 고침 → 쉬는 동안 15초에 0개. 새로 접속할 때 settings.state도 2개 → 1개

## 11. B단계 결과 (2026-11-30)

### 구현
- 화면이 hello에 `deviceId`(localStorage에 한 번 만듦), `deviceName`·`deviceKind`(User-Agent로 짐작: PC / iPhone / iPad / Android)를 보낸다. 같은 브라우저의 탭들은 기기 하나
  - iPadOS Safari는 스스로를 Mac이라고 소개한다 → "터치가 되는 Mac"은 iPad로 본다
- `presence:{deviceId}` = JSON, `EX 60`. ping(20초)마다 `EXPIRE`(15초 안에 다시 오면 건너뜀). 연결이 닫히면 같은 기기의 다른 탭이 없을 때 `DEL`
- 목록은 `SCAN presence:*` + `MGET`(KEYS는 Redis 전체를 멈추므로 안 씀). 15초마다 다시 읽고 바뀌었을 때만 `presence.state` 방송
- 서버가 켜질 때 자기 노드(`core`)가 남긴 키를 지운다(죽었다 켜지면 60초 동안 유령 기기가 보이는 것을 막음)
- Redis 연결 하나를 방 이벤트와 접속 상태가 함께 쓴다(`REDIS` Provider). 없으면 둘 다 메모리 구현
- 화면: 헤더에 접속 기기(이 기기는 굵게), PC가 아닌 기기에서 보낸 말풍선 아래 "iPhone에서 보냄"

### 노이·시안이 기기를 아는 방법
- 폰·태블릿에서 보낸 메시지의 방 대화 줄 앞에 `[iPhone에서] `를 붙인다(PC는 붙이지 않음). 페르소나에 "폰이면 짧게" 규칙
- System Prompt나 지침에 "지금 기기"를 넣지 않은 이유: 기기를 바꿀 때마다 그 뒤 대화 전체가 캐시를 못 쓴다. 대화 끝에 덧붙이는 글이라 앞부분 캐시는 그대로(11장 Mode 안내와 같은 원칙)

### 시험·측정
| 시험 | 결과 |
|---|---|
| 가짜 iPad 접속 → 나감 | 목록에 PC, iPad → 키 TTL 57초 → 나가자 키 바로 삭제 |
| 죽은 노드의 키(TTL 20초)를 직접 넣음 | 13초 뒤 목록에 나타남(확인 주기) → 27초 뒤 저절로 사라짐 |
| 가짜 iPhone이 메시지 | 헤더 칩, "iPhone에서 보냄", 노이·시안 모두 한 문장 |
| 같은 질문 PC vs iPhone(`bench-device.mjs`) | 노이 답 129자 → 88자. 캐시 읽기 98% → 97%(유지) |

- 길이 비교는 한 번뿐이고, 이 대화방은 앞서 "짧게" 요청이 많아 PC 답도 이미 짧다. 효과가 있다는 정도로만 본다

## 12. C단계: 밖에서 접속 (2026-11-30)

### 방식: tailscale serve (설계의 "HOST를 Tailscale 주소로"에서 바꿈)
- 서버는 그대로 `127.0.0.1`에만 연다. `tailscale serve --bg 55558`이 `https://<PC>.<tailnet>.ts.net`으로 받은 요청을 넘겨 준다
- 이유: 공유기 포트 개방이 없다 / **HTTPS**라서 PWA·`crypto.randomUUID`·나중의 마이크(음성) 같은 보안 컨텍스트 기능이 된다 / WireGuard 위에 TLS 한 겹 더
- 대가: 밖에서 온 요청도 주소는 127.0.0.1이다 → tailscale serve가 붙이는 `X-Forwarded-For`·`Tailscale-User-Login` 헤더가 있으면 "밖"으로 본다(이 PC의 다른 프로그램은 원래 믿는 대상)

### 인증: 기기 쿠키
- 쿠키 = `<기기 id>.<비밀값 32바이트>`. DB(`paired_devices`, v3)에는 SHA-256만. 비교는 `timingSafeEqual`
- `HttpOnly`(JS가 못 읽음), `SameSite=Strict`, HTTPS로 들어왔으면 `Secure`, 1년
- 쿠키 하나로 HTML·JS·이미지·WebSocket을 모두 인증한다(`<img>`에는 헤더를 붙일 수 없어서 토큰 헤더 방식보다 쿠키가 맞다)
- 밖에서 온 요청: 쿠키 없으면 페이지는 `/pair`로, 나머지는 401. `/mcp`(Claude Code용)는 쿠키가 있어도 PC에서만

### 페어링
- PC 화면 설정 → 기기 추가 → 8자 코드(헷갈리는 글자 뺀 32자 × 8 = 40비트) + `tailscale status --json`으로 찾은 주소의 QR
- 코드는 Redis `pair:{코드}` EX 300, 꺼낼 때 `GETDEL`(1회용, 두 기기가 같은 코드로 붙지 못함)
- 틀린 코드: Redis `pairfail:{IP}` INCR + EX 300, 10번이면 5분 막음
- 기기 추가·해제는 PC 화면에서만(폰을 잃어버려도 그 폰으로 기기를 늘리지 못한다). 해제하면 그 기기의 연결을 4401로 바로 끊고, 화면은 `/pair`로 간다

### 하다가 찾은 원래 있던 구멍: 다른 사이트에서 연 WebSocket
- 브라우저는 다른 사이트에서도 `ws://127.0.0.1:55558/ws`를 열 수 있다(Cross-Site WebSocket Hijacking). 서버는 "이 PC에서 왔으니 믿는다"였으므로 **PC 브라우저로 악성 사이트를 열기만 해도 그 사이트가 노이·시안에게 파일 수정을 시킬 수 있었다**
- WebSocket과 `/pair` POST에 Origin 검사: Origin이 없으면(스크립트) 허용, 있으면 요청 Host와 같아야(우리 화면) 한다. 아니면 4403

### PWA
- `manifest.webmanifest`, `apple-touch-icon.png`(180), 192·512 아이콘(노이 분홍·시안 하늘 두 원, 파이썬으로 PNG 직접 생성), iOS용 meta
- Safari 공유 → 홈 화면에 추가 → 주소창 없이 앱처럼 열린다. 오프라인(Service Worker)은 안 함

### 시험 (`scripts/test-auth.mjs`, 밖의 요청은 X-Forwarded-For를 붙여 흉내) — 22개 통과
| 시험 | 결과 |
|---|---|
| 밖에서 쿠키 없이 페이지 / 정적 파일 / 이미지 / `/mcp` | /pair로 302 / 401 / 401 / 403 |
| 밖에서 쿠키 없이 WebSocket, PC에서 다른 사이트 Origin | 4401, 4403 |
| 코드 제출: 다른 사이트에서 / 정상 / 같은 코드 두 번째 | 403(코드 안 씀) / 쿠키 + 302 / 400 |
| 쿠키 속성 | HttpOnly, SameSite=Strict, Secure |
| 비밀값 한 글자 바꾼 쿠키 | 거절 |
| 밖의 연결에서 기기 추가 시도 | 거절 |
| PC에서 해제 | 밖의 연결이 4401로 끊기고, 그 쿠키로는 다시 /pair |
| 틀린 코드 11번 | 막힘 |

- 실패 2개를 먼저 겪었다: (1) 이미지 요청도 /pair로 302를 줘서 fetch가 따라가 200이 됨 → 페이지 요청(`Accept: text/html`)만 302, 나머지는 401 (2) 시험 스크립트가 해제 전에 연결을 닫음 → 시험 고침

### 실제 연결 (2026-11-30)
- Tailscale 설치(PC·iPhone·iPad 같은 계정) → 관리 페이지 DNS에서 HTTPS Certificates, Serve 켜기 → `tailscale serve --bg 55558`
- 실제 주소로 쿠키 없이: 페이지 302→/pair, `/mcp` 403, 이미지 401 (헤더 흉내가 아니라 진짜 tailscale serve로 확인)
- iPhone·iPad 페어링 완료. 접속 기기 목록에 iPhone·iPad가 뜨고, Safari를 닫으면 빠진다

### 실제 iPhone에서 찾은 버그: 흰 화면
- iPhone에서 QR을 찍으면 Safari에 흰 화면만 떴다
- 원인: React 화면을 내보내는 규칙(확장자 없는 GET → index.html)이 `/pair`까지 가로챘다. 쿠키 없는 기기에서는 React의 JS가 401로 막혀 빈 틀만 남았다
- 시험이 놓친 이유: `/pair`가 **200인지만** 봤다. index.html도 200이다 → 이제 코드 입력 칸과 코드가 들어 있는지까지 본다
- 교훈: 상태 코드만 보는 시험은 "다른 페이지가 200으로 나오는" 경우를 못 잡는다. 내용을 확인해야 한다
- 덤: 서버가 Tailscale 설치 전에 켜져 PATH에 `tailscale`이 없어 QR 주소를 못 찾았다 → Windows는 설치 경로를 직접 쓴다

## 13. D단계 결과: 게이트웨이 분리 (2026-11-30)

### 실행
```
node apps/server/dist/main.js                                          # core(노이·시안) 55558
node apps/server/dist/main.js --role gateway --node gw1 --port 55561   # 게이트웨이
node apps/server/dist/main.js --role gateway --node gw2 --port 55562
```
(55560은 notes MCP Server가 쓴다. 처음에 gw2를 55560에 띄워 MCP 연결이 404가 났다)

### 구조
| | core | gateway |
|---|---|---|
| 모듈 | AppModule(전부) | GatewayModule(연결·인증·접속 상태·이미지만. Model·Tool·MCP 없음) |
| 방 이벤트 | `XADD room:events`(유일한 쓰기) | `XREAD BLOCK`으로 따라 읽어 자기 기기에 전달 |
| 요청 | `XREADGROUP GROUP core` → `MessageRouter.handle(가짜 연결)` → `XACK` | 기기 메시지를 `XADD room:commands` |
| 답(그 기기에만) | `XADD replies:<노드>` | `XREAD`로 읽어 연결 id로 전달 |
| hello | 직접 | 접속 상태·이어받기는 직접(Redis), 처음 붙은 기기만 core에 snapshot 요청 |
| SQLite | 읽기·쓰기 | 읽기 전용(기기 쿠키, 이미지) |

- **MessageRouter는 요청이 어느 노드에서 왔는지 모른다**: 게이트웨이 요청은 `send()`가 Redis 답 Stream으로 가는 가짜 연결(RemoteClient)로 들어온다
- **방 Stream에 쓰는 건 core 하나**: 그래서 서버가 만든 번호가 겹치지 않는다. 접속 상태는 방 이벤트가 아니게 바꿨다(노드마다 자기 기기에만 `sendLocal`) + 바뀌면 **Pub/Sub** `presence:changed`로 다른 노드가 바로 다시 읽는다(놓쳐도 15초 확인이 있으니 Pub/Sub가 맞는 자리)
- 스냅숏 정합성: core가 스냅숏에 그 순간의 번호를 붙이고, 게이트웨이는 기다리는 동안 모은 방송 중 그 번호보다 뒤의 것만 이어서 보낸다
- 이어받기 정합성: core가 켜질 때 `room:events:boot`에 번호를 적고, 게이트웨이는 그보다 앞의 번호면 거절(상태 전체)
- 요청은 소비자 그룹: core가 죽었다 살아나면 XACK 안 된 것('0')부터 다시 처리

### 시험 (`scripts/test-nodes.mjs`) — 10개 통과
- 세 노드(core, gw1, gw2)의 기기가 같은 대화방(말풍선 50/50/50)
- 다른 노드의 기기까지 접속 목록에 보임(Pub/Sub)
- gw2에서 보낸 Command → core가 처리 → 세 노드가 **같은 eventId**로 받음
- 그 요청에만 가는 답(mention.items, pair.devices)은 보낸 기기에만
- 게이트웨이 기기도 방 이벤트 156/156개를 모두 받음
- **gw1에서 끊긴 기기가 gw2로 붙어도 이어받기**(replayed=5): Stream을 같이 읽기 때문
- core만 다시 켜도 게이트웨이 기기는 연결이 유지되고, core가 켜지며 흘린 스냅숏으로 화면을 맞춤
- 브라우저로 게이트웨이(55561)를 거쳐 실제 대화(답 스트리밍) 확인. 기존 인증 시험 22개도 그대로 통과

### 측정: 노드를 건너는 방송 지연
같은 방 이벤트가 core 기기보다 게이트웨이 기기에 늦게 도착한 시간(이벤트 156개, 한 PC 안):

| | p50 | p99 | 최대 |
|---|---|---|---|
| gw1 | 2.26 ms | 4.16 ms | 6.91 ms |
| gw2 | 2.28 ms | 3.96 ms | 4.51 ms |

- XADD → XREAD BLOCK → WebSocket 한 홉이 약 2ms. 사람 눈으로는 차이가 없다

### 하다가 찾은 버그
1. **Ctrl-C로 서버가 안 꺼짐(원래부터)**: Nest는 HTTP 서버를 닫은 **뒤에** `onApplicationShutdown`을 부른다. HTTP 서버는 열린 연결이 끝나기를 기다리는데, WebSocket은 그 뒤에야 닫으니 서로 기다렸다(브라우저가 붙어 있을 때만). → `beforeApplicationShutdown`에서 소켓을 먼저 끊음
2. `XREAD BLOCK` 연결을 `close()`로 닫으면 명령이 끝날 때까지(최대 5초) 기다림 → `destroy()`
3. 게이트웨이 포트가 MCP Server 포트와 겹침 → 55561/55562

## 14. E단계 결과: 휘발성 데이터에 TTL (2026-11-30)

### 외부 작업 상태 (19장 RemoteTaskStore)
- `task:{id}` = JSON, `EX 86400`(하루). 바뀔 때마다 덮어쓴다(write-through). 읽기는 그대로 메모리 Map(부르는 곳이 모두 동기 코드라 바꾸지 않았다)
- 켜질 때 `SCAN task:*` + `MGET`으로 되살린다. **queued/running이던 작업은 서버가 죽으며 끊긴 것** → failed + "서버가 다시 켜져서 중단" (다시 맡길지는 맡긴 쪽이 정한다)
- SQLite가 아니라 Redis인 이유: 하루 지나면 쓸모없는 데이터. 지울 시점을 TTL이 정해 준다

### 웹 페이지 캐시 (5장 WebFetch)
- `webcache:{URL의 SHA-256}` = Markdown, `EX 900`(15분). URL은 길 수 있어서 해시로
- 서버를 다시 켜도, 노드가 여럿이어도 같은 캐시. Redis가 없으면(Teammate 프로세스) 메모리 캐시

### 시험 (`scripts/test-tasks.mjs`, `scripts/test-webcache.mjs`)
| 시험 | 결과 |
|---|---|
| 작업을 끝낸 뒤 core 재시작 → get_task_result | completed + 결과 그대로 (Redis TTL 86400) |
| 작업이 도는 중에 core 종료 → 다시 켜고 get_task_result | failed + "서버가 다시 켜져서 작업이 중단" |
| 페이지를 읽고 core 재시작 → 같은 URL 다시 | 캐시 사용(키 TTL이 처음 받은 때부터 계속 줄어듦 = 다시 받지 않음) |

### 측정에서 배운 것
- 같은 페이지 두 번째(캐시) web_fetch가 871ms → 1009ms로 **빨라지지 않았다**
- 이유: web_fetch 시간의 대부분은 페이지 받기가 아니라 **Haiku 요약 호출**이다. example.org는 몇 KB라 받는 시간이 거의 없다
- 캐시가 아끼는 것은 페이지 다운로드(큰 문서 페이지일수록 효과)와 같은 사이트에 반복 요청하지 않는 것. 요약은 질문(prompt)이 매번 달라 캐시하지 않는다
- "캐시를 넣었으니 빨라졌겠지"를 재 보고 아니라는 걸 확인한 경우. 시간이 어디서 쓰이는지부터 봐야 한다
