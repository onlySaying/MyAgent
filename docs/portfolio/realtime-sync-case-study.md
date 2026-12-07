# 개인 AI 비서의 멀티 디바이스 실시간 동기화: Redis Streams 이어받기, 접속 상태, 원격 접속 보안

> MyAgent: 두 AI 캐릭터(노이·시안)가 한 대화방에서 사용자와 대화하고 PC 작업을 하는 개인용 AI 비서
> 기간: 2026-11 · 역할: 설계·구현·측정·보안 시험 전부 (1인)
> 기술: TypeScript, NestJS, 직접 설계한 WebSocket 프로토콜, React, **Redis 8 (Streams, TTL 키, GETDEL, INCR)**, SQLite, Docker Compose, Tailscale

[프로젝트 소개와 시연 영상](./myagent-portfolio.md)

## 실시간 동기화 설계와 검증

개인 AI 비서의 대화방을 하나의 공유 상태로 다뤘다. 웹과 Unity가 같은 방을 보며, 접속을 맡은 게이트웨이가 바뀌어도 코어가 정한 이벤트 순서를 복구할 수 있게 했다.

| 설계 질문 | 구현과 시험 기록 |
| --- | --- |
| 두 게이트웨이가 같은 상태를 어떻게 보여주는가? | 코어 한 곳에서 방 상태와 이벤트 번호를 결정한다. 게이트웨이는 Redis Streams에서 읽어 연결된 기기에 전달한다. 한 PC에서 코어 1개와 게이트웨이 2개를 띄운 시험에서 세 연결이 이벤트 156개를 모두 받았다. |
| 기기가 다른 노드로 재접속하면 무엇을 보내는가? | 기기가 마지막으로 받은 번호 이후의 이벤트를 보낸다. 기준 번호가 없거나 코어가 재시작됐으면 전체 상태를 보낸다. 말풍선 약 50개인 방에서 명령 한 건을 놓친 경우 전송량은 21.8 KB에서 695 B로 줄었다. |
| 게이트웨이를 거치면 전달이 얼마나 늦어지는가? | 같은 PC에서 같은 이벤트가 코어 쪽 기기와 게이트웨이 쪽 기기에 도착한 시각 차이를 측정했다. 이벤트 156개 기준으로 GW1은 p50 2.26 ms, p99 4.16 ms였고 GW2는 p50 2.28 ms, p99 3.96 ms였다. |

2026년 11월 30일 측정값이다. 당시의 실행 조건, 원시 수치 표, 시험 방법을 함께 볼 수 있다. [설계와 측정](../design/realtime-redis.md) · [세 노드 시험 코드](../../scripts/test-nodes.mjs) · [재접속 시험 코드](../../scripts/test-resume.mjs)

구현 순서는 Git에서 추적할 수 있다. `18c8b2e`에서 이벤트 이어받기, `4f9578e`에서 TTL 기반 접속 상태, `c7e03d7`에서 기기 인증, `a789ad5`에서 접속 게이트웨이를 분리했다. [재접속 처리](../../apps/server/src/realtime/message-router.service.ts) · [게이트웨이 이벤트 읽기](../../apps/server/src/gateway/redis-event-reader.ts) · [코어 명령 처리](../../apps/server/src/realtime/command-consumer.service.ts)

### 2026년 12월 6일 3노드 재시험과 실제 웹 재접속

Redis 8.12.0에 코어 1개와 게이트웨이 2개를 연결했다. 기존 대화와 분리한 작업 폴더와 Redis 논리 DB를 사용했다. 저장소의 3노드 시험에서 포트만 시험용으로 바꾸고 명령을 30회 반복했다. 시험 10개가 통과했고 세 노드에 붙은 클라이언트가 이벤트 **158/158개**를 같은 번호로 받았다.

| 동일 이벤트의 도착 시각 차이 | p50 | p99 | 최대 |
| --- | ---: | ---: | ---: |
| GW1 기기와 코어 기기 | 2.64 ms | 3.70 ms | 7.54 ms |
| GW2 기기와 코어 기기 | 2.66 ms | 3.72 ms | 4.25 ms |

녹화에는 실제 React 채팅 화면 두 개를 사용했다. 왼쪽은 코어에 붙어 있고, 오른쪽은 GW1에 붙어 같은 방을 본다. 오른쪽의 WebSocket 연결을 끊은 동안 다른 클라이언트가 `/memory`를 보냈다. 코어가 시험용 점검 메모를 방송하자 왼쪽에만 먼저 나타났다. 오른쪽 웹 앱은 새로고침 없이 자동 재접속했고, 시험용 중계기가 이 연결을 GW2로 전달했다.

- 오른쪽이 GW2로 보낸 `lastEventId`는 `1796526349710-3`였다. GW2의 응답은 `resumed=true`, `replayed=5`였고 전체 대화 스냅숏은 0건이었다.
- 왼쪽과 오른쪽이 받은 메모의 이벤트 ID는 모두 `1796526355208-2`였다. 두 메시지의 본문과 메시지 ID가 일치했고, 오른쪽 화면에는 메모가 한 번만 표시됐다. 복구 후 보낸 다음 명령의 결과도 두 기기에 도착했다.

최종 시연 영상의 01:43부터 두 웹 화면의 재접속을, 02:03부터 채용 알림 등록 재시도, 02:24부터 두 기기의 동시 승인·거절 처리 결과를 볼 수 있다. [프로젝트 영상 · 2분 50초](./myagent-portfolio.mp4) · [웹 재접속 장면 · 28초](./gateway-reconnect-live-no-captions.mp4) · [웹 이벤트 기록](./gateway-reconnect-run.json) · [알림 재등록 시험 기록](./myagent-job-watch-run.json)

### 같은 방에서 동시에 도착한 입력은 어떻게 처리하는가

2026년 12월 7일, 한 PC에 코어 1개와 게이트웨이 2개를 띄웠다. 두 WebSocket 클라이언트를 서로 다른 게이트웨이에, 관찰용 클라이언트를 코어에 연결했다. 한 테스트 프로세스가 두 연결로 연속 전송하고, 어느 쪽이 먼저 도착했는지는 Redis 명령 스트림의 순서로 판정했다.

| 같은 방에서 일어난 일 | 서버가 적용한 규칙 | 세 연결에서 확인한 결과 |
| --- | --- | --- |
| 두 기기가 동시에 대화 스타일을 서로 다른 값으로 변경 | 코어가 두 명령을 대기열 순서대로 처리한다. 마지막에 적용한 값이 방 설정이 된다. | 20회에 걸쳐 변경 요청 40건을 보냈다. 매회 세 연결 모두 같은 이벤트 번호 두 개를 같은 순서로 받았고, 설정을 다시 조회한 결과가 마지막 변경값과 일치했다. |
| 같은 파일 생성 요청에 한 기기는 승인, 다른 기기는 거절 | 코어가 현재 대기 중인 요청 번호를 확인하고 먼저 접수한 결정으로 요청을 닫는다. 뒤에 도착한 결정은 이미 닫힌 요청에 적용할 수 없다. | 8회 모두 결정 이벤트가 각 연결에 한 번씩 전달됐다. 승인이 앞선 4회는 지정한 내용의 파일이 생겼고, 거절이 앞선 4회는 파일이 생기지 않았다. |

첫 번째 파일 시험에서는 GW-B의 거절과 GW-A의 승인이 같은 밀리초에 Redis에 기록됐다. 거절에 더 이른 순번이 붙었다. 세 연결이 모두 거절을 받았고 작업 폴더에도 파일이 생기지 않았다.

방 설정 명령은 모델 호출 없이 실행했다. 파일 시험은 로컬 테스트 모델이 매번 같은 종류의 도구를 선택하게 했다. 승인·거절 처리, 파일 생성, 이벤트 전파는 앱 구현을 사용했다. 같은 방의 충돌 처리와 상태 일치를 확인한 시험이며, 동시접속 수에 따른 처리량과 틱 기반 월드 시뮬레이션은 별도 측정 대상이다.

[게이트웨이 명령 소비](../../apps/server/src/realtime/command-consumer.service.ts) · [대화 대기열과 승인 처리](../../apps/server/src/agent/agent-runner.service.ts)

<details>
<summary>시험 원본 JSON · 회차별 명령 순서, 세 연결의 수신 번호와 결과</summary>

```json
{"time":"2026-12-07T02:00:16.413Z","topology":"one PC; one core, two gateways; separate room and Redis DB; three protocol clients","method":"two WebSocket sends in the same driver turn; actual observed Redis stream order; local deterministic LLM tool selection for permission rounds","styleRounds":20,"changeRequests":40,"approvalsRounds":8,"allowWon":4,"denyWon":4,"selectionCalls":8,
"styles": [
{"round":1,"streamOrder":["economy","lively"],"eventIds":["1796608815294-0","1796608815296-2"],"observed":[{"connection":"core","changeIds":["1796608815294-0","1796608815296-2"],"readback":"lively"},{"connection":"a","changeIds":["1796608815294-0","1796608815296-2"],"readback":"lively"},{"connection":"b","changeIds":["1796608815294-0","1796608815296-2"],"readback":"lively"}],"final":"lively"},
{"round":2,"streamOrder":["lively","economy"],"eventIds":["1796608815322-3","1796608815325-3"],"observed":[{"connection":"core","changeIds":["1796608815322-3","1796608815325-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815322-3","1796608815325-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815322-3","1796608815325-3"],"readback":"economy"}],"final":"economy"},
{"round":3,"streamOrder":["economy","lively"],"eventIds":["1796608815353-3","1796608815356-0"],"observed":[{"connection":"core","changeIds":["1796608815353-3","1796608815356-0"],"readback":"lively"},{"connection":"a","changeIds":["1796608815353-3","1796608815356-0"],"readback":"lively"},{"connection":"b","changeIds":["1796608815353-3","1796608815356-0"],"readback":"lively"}],"final":"lively"},
{"round":4,"streamOrder":["economy","lively"],"eventIds":["1796608815384-0","1796608815386-3"],"observed":[{"connection":"core","changeIds":["1796608815384-0","1796608815386-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815384-0","1796608815386-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815384-0","1796608815386-3"],"readback":"lively"}],"final":"lively"},
{"round":5,"streamOrder":["lively","economy"],"eventIds":["1796608815414-3","1796608815416-3"],"observed":[{"connection":"core","changeIds":["1796608815414-3","1796608815416-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815414-3","1796608815416-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815414-3","1796608815416-3"],"readback":"economy"}],"final":"economy"},
{"round":6,"streamOrder":["economy","lively"],"eventIds":["1796608815445-3","1796608815447-3"],"observed":[{"connection":"core","changeIds":["1796608815445-3","1796608815447-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815445-3","1796608815447-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815445-3","1796608815447-3"],"readback":"lively"}],"final":"lively"},
{"round":7,"streamOrder":["economy","lively"],"eventIds":["1796608815476-3","1796608815479-0"],"observed":[{"connection":"core","changeIds":["1796608815476-3","1796608815479-0"],"readback":"lively"},{"connection":"a","changeIds":["1796608815476-3","1796608815479-0"],"readback":"lively"},{"connection":"b","changeIds":["1796608815476-3","1796608815479-0"],"readback":"lively"}],"final":"lively"},
{"round":8,"streamOrder":["economy","lively"],"eventIds":["1796608815506-3","1796608815508-3"],"observed":[{"connection":"core","changeIds":["1796608815506-3","1796608815508-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815506-3","1796608815508-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815506-3","1796608815508-3"],"readback":"lively"}],"final":"lively"},
{"round":9,"streamOrder":["lively","economy"],"eventIds":["1796608815537-3","1796608815539-3"],"observed":[{"connection":"core","changeIds":["1796608815537-3","1796608815539-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815537-3","1796608815539-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815537-3","1796608815539-3"],"readback":"economy"}],"final":"economy"},
{"round":10,"streamOrder":["lively","economy"],"eventIds":["1796608815568-1","1796608815570-3"],"observed":[{"connection":"core","changeIds":["1796608815568-1","1796608815570-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815568-1","1796608815570-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815568-1","1796608815570-3"],"readback":"economy"}],"final":"economy"},
{"round":11,"streamOrder":["lively","economy"],"eventIds":["1796608815598-3","1796608815600-3"],"observed":[{"connection":"core","changeIds":["1796608815598-3","1796608815600-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815598-3","1796608815600-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815598-3","1796608815600-3"],"readback":"economy"}],"final":"economy"},
{"round":12,"streamOrder":["lively","economy"],"eventIds":["1796608815629-3","1796608815631-3"],"observed":[{"connection":"core","changeIds":["1796608815629-3","1796608815631-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815629-3","1796608815631-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815629-3","1796608815631-3"],"readback":"economy"}],"final":"economy"},
{"round":13,"streamOrder":["economy","lively"],"eventIds":["1796608815660-3","1796608815662-3"],"observed":[{"connection":"core","changeIds":["1796608815660-3","1796608815662-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815660-3","1796608815662-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815660-3","1796608815662-3"],"readback":"lively"}],"final":"lively"},
{"round":14,"streamOrder":["lively","economy"],"eventIds":["1796608815690-1","1796608815692-3"],"observed":[{"connection":"core","changeIds":["1796608815690-1","1796608815692-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815690-1","1796608815692-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815690-1","1796608815692-3"],"readback":"economy"}],"final":"economy"},
{"round":15,"streamOrder":["economy","lively"],"eventIds":["1796608815720-3","1796608815722-3"],"observed":[{"connection":"core","changeIds":["1796608815720-3","1796608815722-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815720-3","1796608815722-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815720-3","1796608815722-3"],"readback":"lively"}],"final":"lively"},
{"round":16,"streamOrder":["lively","economy"],"eventIds":["1796608815751-0","1796608815753-3"],"observed":[{"connection":"core","changeIds":["1796608815751-0","1796608815753-3"],"readback":"economy"},{"connection":"a","changeIds":["1796608815751-0","1796608815753-3"],"readback":"economy"},{"connection":"b","changeIds":["1796608815751-0","1796608815753-3"],"readback":"economy"}],"final":"economy"},
{"round":17,"streamOrder":["economy","lively"],"eventIds":["1796608815782-0","1796608815784-2"],"observed":[{"connection":"core","changeIds":["1796608815782-0","1796608815784-2"],"readback":"lively"},{"connection":"a","changeIds":["1796608815782-0","1796608815784-2"],"readback":"lively"},{"connection":"b","changeIds":["1796608815782-0","1796608815784-2"],"readback":"lively"}],"final":"lively"},
{"round":18,"streamOrder":["economy","lively"],"eventIds":["1796608815812-3","1796608815814-3"],"observed":[{"connection":"core","changeIds":["1796608815812-3","1796608815814-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815812-3","1796608815814-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815812-3","1796608815814-3"],"readback":"lively"}],"final":"lively"},
{"round":19,"streamOrder":["economy","lively"],"eventIds":["1796608815843-2","1796608815845-3"],"observed":[{"connection":"core","changeIds":["1796608815843-2","1796608815845-3"],"readback":"lively"},{"connection":"a","changeIds":["1796608815843-2","1796608815845-3"],"readback":"lively"},{"connection":"b","changeIds":["1796608815843-2","1796608815845-3"],"readback":"lively"}],"final":"lively"},
{"round":20,"streamOrder":["lively","economy"],"eventIds":["1796608815874-3","1796608815877-0"],"observed":[{"connection":"core","changeIds":["1796608815874-3","1796608815877-0"],"readback":"economy"},{"connection":"a","changeIds":["1796608815874-3","1796608815877-0"],"readback":"economy"},{"connection":"b","changeIds":["1796608815874-3","1796608815877-0"],"readback":"economy"}],"final":"economy"}
],
"approvals": [
{"round":1,"stream":[["gw-b","deny","1796608815965-0"],["gw-a","allow","1796608815965-1"]],"winner":"deny","fileCreated":false,"eventId":"1796608815965-0","resolutions":[{"connection":"core","count":1,"value":"deny","id":"1796608815965-0"},{"connection":"a","count":1,"value":"deny","id":"1796608815965-0"},{"connection":"b","count":1,"value":"deny","id":"1796608815965-0"}]},
{"round":2,"stream":[["gw-b","allow","1796608816027-0"],["gw-a","deny","1796608816028-0"]],"winner":"allow","fileCreated":true,"eventId":"1796608816027-0","resolutions":[{"connection":"core","count":1,"value":"allow","id":"1796608816027-0"},{"connection":"a","count":1,"value":"allow","id":"1796608816027-0"},{"connection":"b","count":1,"value":"allow","id":"1796608816027-0"}]},
{"round":3,"stream":[["gw-b","deny","1796608816090-0"],["gw-a","allow","1796608816090-1"]],"winner":"deny","fileCreated":false,"eventId":"1796608816091-0","resolutions":[{"connection":"core","count":1,"value":"deny","id":"1796608816091-0"},{"connection":"a","count":1,"value":"deny","id":"1796608816091-0"},{"connection":"b","count":1,"value":"deny","id":"1796608816091-0"}]},
{"round":4,"stream":[["gw-b","allow","1796608816151-0"],["gw-a","deny","1796608816151-1"]],"winner":"allow","fileCreated":true,"eventId":"1796608816151-0","resolutions":[{"connection":"core","count":1,"value":"allow","id":"1796608816151-0"},{"connection":"a","count":1,"value":"allow","id":"1796608816151-0"},{"connection":"b","count":1,"value":"allow","id":"1796608816151-0"}]},
{"round":5,"stream":[["gw-b","deny","1796608816213-0"],["gw-a","allow","1796608816213-1"]],"winner":"deny","fileCreated":false,"eventId":"1796608816213-0","resolutions":[{"connection":"core","count":1,"value":"deny","id":"1796608816213-0"},{"connection":"a","count":1,"value":"deny","id":"1796608816213-0"},{"connection":"b","count":1,"value":"deny","id":"1796608816213-0"}]},
{"round":6,"stream":[["gw-b","allow","1796608816273-0"],["gw-a","deny","1796608816273-1"]],"winner":"allow","fileCreated":true,"eventId":"1796608816273-0","resolutions":[{"connection":"core","count":1,"value":"allow","id":"1796608816273-0"},{"connection":"a","count":1,"value":"allow","id":"1796608816273-0"},{"connection":"b","count":1,"value":"allow","id":"1796608816273-0"}]},
{"round":7,"stream":[["gw-b","deny","1796608816334-0"],["gw-a","allow","1796608816334-1"]],"winner":"deny","fileCreated":false,"eventId":"1796608816334-0","resolutions":[{"connection":"core","count":1,"value":"deny","id":"1796608816334-0"},{"connection":"a","count":1,"value":"deny","id":"1796608816334-0"},{"connection":"b","count":1,"value":"deny","id":"1796608816334-0"}]},
{"round":8,"stream":[["gw-b","allow","1796608816380-0"],["gw-a","deny","1796608816380-1"]],"winner":"allow","fileCreated":true,"eventId":"1796608816380-0","resolutions":[{"connection":"core","count":1,"value":"allow","id":"1796608816380-0"},{"connection":"a","count":1,"value":"allow","id":"1796608816380-0"},{"connection":"b","count":1,"value":"allow","id":"1796608816380-0"}]}
]}
```
</details>

## 한 줄 요약

PC 한 대에서만 쓰던 AI 비서를 **iPhone·iPad에서도 실시간으로 같이 쓰게** 만들었다.
**재접속 때 받는 양을 21.8KB → 695B로 줄였고(Redis Streams 이어받기)**, 서버가 죽어도 저절로 정리되는 **접속 기기 목록(TTL 키)**,
인터넷에 아무것도 공개하지 않는 **원격 접속(Tailscale + 기기 쿠키 + 1회용 페어링 코드)**을 만들었다.
측정과 시험 과정에서 **원래 있던 보안 구멍(CSWSH)과 불필요한 방송 버그**, 실제 iPhone에서만 드러난 **흰 화면 버그**를 찾아 고쳤다.

---

## 1. 배경

- 서버(NestJS)는 PC에서 돌고, 화면(React)은 WebSocket으로 붙는다. 프로토콜은 **서버 권위**: 상태는 서버만 바꾸고 연결된 모든 기기에 방송한다.
- 이미 PC 브라우저 탭 여러 개는 같은 화면을 봤다. 남은 문제는 세 가지였다.

| 문제 | 그전 |
|---|---|
| 폰 화면이 잠겼다 깨면 | 대화방 **전체**를 다시 받음. 대화가 길수록 커짐 |
| 지금 어떤 기기가 붙어 있나 | 서버 로그의 숫자뿐 |
| 밖에서 iPhone으로 접속 | 불가능(127.0.0.1에만 열림, 인증 없음) |

**설계 원칙: 영구 데이터는 SQLite, 실시간·휘발성은 Redis.** 대화 기록은 SQLite에 그대로 두고, Redis가 날아가도 잃는 것은 "놓친 것만 받기"와 "접속 목록"뿐이 되게 했다. Redis가 없으면 같은 규칙의 메모리 구현으로 자동 전환된다.

## 2. 재접속 이어받기 (Redis Streams)

### 설계
- 모든 방송에 **방 단위 번호(eventId)**를 붙이고 `XADD room:events MAXLEN ~ 5000`으로 기록한다.
- 화면은 마지막으로 받은 번호를 기억했다가, 다시 연결할 때 `hello { lastEventId }`로 보낸다. 서버는 `XRANGE room:events (lastEventId +`로 놓친 것만 보낸다.
- **Pub/Sub가 아니라 Streams**: Pub/Sub는 듣고 있지 않던 순간의 메시지를 버린다. "놓친 것만 다시"에는 남아 있는 로그가 필요하다.

### 핵심 결정: Redis를 응답 경로 밖에 둔다
- XADD의 결과로 돌아오는 ID를 기다리면 AI 답이 흘러나오는 속도가 Redis에 묶인다.
- 그래서 **ID를 서버가 직접 만든다**(`밀리초-순번`, Stream ID와 같은 모양). 화면에는 바로 보내고 Redis에는 기다리지 않고 기록한다. 방에 쓰는 프로세스가 하나라서 ID가 겹치지 않는다.
- 측정: 답 조각 4000개를 같은 틱에 기록해도 이벤트 루프는 **8.6ms**만 막힌다. 파이프라이닝으로 30ms 안에 Redis에 들어간다.

### 정확성: 이어받으면 안 되는 경우를 먼저 정했다
| 상황 | 동작 |
|---|---|
| 번호가 Stream에 없다(MAXLEN에 밀림, Redis 비움) | 상태 전체 |
| 서버가 다시 켜졌다(그 전 번호) | 상태 전체. 죽기 직전 답 조각은 SQLite에 없을 수 있어 화면과 서버가 다를 수 있다 |
| 그 번호 뒤로 Redis에 못 쓴 이벤트가 있다 | 상태 전체(기록에 구멍) |
| 이어받기 준비 중(XRANGE 대기)에 새 방송 | 연결별 버퍼에 모았다가 번호로 중복을 걸러 이어서 보냄 |

- 다시 보낼 때는 **답 조각을 합친다**(조각 43개 → 2개). 조각마다 봉투(약 120B)가 붙어 그대로 보내면 오히려 상태 전체보다 커질 수 있었다.

### 결과 (말풍선 약 50개 대화방)
| 놓친 것 | 그전(상태 전체) | 이어받기 |
|---|---|---|
| Command 하나 | 21.8 KB | **695 B** |
| AI 답 한 차례 | 22.7 KB | **5.4 KB** |

- 매번 "이어받아 합친 답 글자 == 상태 전체의 새 말풍선 글자"로 정확성을 확인했다.
- 실패 시험: Redis를 끈 채 재접속 → 상태 전체 / 다시 켜면 이어받기 복구 / 서버 재시작 → 상태 전체.

### 측정하다 찾은 버그
- 방송을 기록하자 Stream 최근 40개 중 **35개가 같은 설정 방송(3KB)**이었다. 외부 MCP 서버가 꺼져 있으면 3초마다 재연결하면서, 상태가 그대로여도 설정 전체를 모든 기기에 방송하고 있었다(원래부터 있던 낭비).
- 그대로면 5000칸이 4시간 만에 차서 이어받을 대화가 밀려난다 → **바뀔 때만 알리게** 고쳐 쉬는 동안 방송 0개.

## 3. 접속 상태 (Redis TTL 키)

- 기기마다 `SET presence:{deviceId} … EX 60`, 20초 ping마다 `EXPIRE`, 정상 종료 시 `DEL`. 목록은 `SCAN` + `MGET`(KEYS는 Redis 전체를 멈추므로 안 씀).
- **서버가 죽어도 60초 뒤 Redis가 키를 지운다.** 서버 메모리 방식으로는 정리할 주체가 없다. 이것이 Redis를 쓰는 진짜 이유다.
  - 시험: 죽은 노드가 남긴 키(TTL 20초)를 넣자 13초 뒤 목록에 나타나고 27초 뒤 저절로 사라졌다.
- AI도 기기를 안다: 폰에서 보낸 메시지의 대화 줄에 `[iPhone에서]`를 붙이고 페르소나에 "폰이면 짧게".
  - System Prompt에 "지금 기기"를 넣지 않은 이유: 기기를 바꿀 때마다 그 뒤 대화 전체가 **Prompt Cache**를 못 쓴다. 대화 끝에 덧붙이면 캐시 읽기 98% → 97%로 유지된다.

## 4. 밖에서 접속: 공개하지 않는 원격 접속

### 방식
- 공유기 포트를 열면 전 세계에 AI가 파일을 고칠 수 있는 서버가 열린다. 클라우드로 옮기면 "PC 파일을 다루는 비서"가 성립하지 않는다.
- **Tailscale**(내 계정 기기끼리만 보이는 WireGuard 망) + `tailscale serve`(HTTPS 프록시). 서버는 그대로 127.0.0.1에만 열린다.
- HTTPS라서 PWA(홈 화면 앱), 나중의 음성 입력 같은 보안 컨텍스트 기능이 된다.

### 인증: 기기 쿠키
- 쿠키 = `<기기 id>.<비밀값 32바이트>`. **DB에는 SHA-256만**, 비교는 `timingSafeEqual`. `HttpOnly`, `SameSite=Strict`, `Secure`.
- 쿠키 하나로 HTML·이미지·WebSocket을 모두 인증한다(`<img>`에는 헤더를 붙일 수 없어 토큰 헤더보다 쿠키가 맞다).
- **페어링**: PC 화면에서 8자 코드(40비트) + QR → 새 기기에서 입력. 코드는 Redis `pair:{코드} EX 1800`(현재 30분, 변경 커밋 `acd0b33`), 꺼낼 때 **`GETDEL`**(1회용, 원자적). 틀린 코드는 IP당 `INCR` + `EX`로 10번이면 5분 차단.
- 기기 추가·해제는 PC에서만. 해제하면 그 기기의 연결을 즉시 끊는다(close 4401).

### 원래 있던 보안 구멍: Cross-Site WebSocket Hijacking
- 브라우저는 다른 사이트에서도 `ws://127.0.0.1:55558`을 열 수 있다. 서버는 "이 PC에서 왔으니 믿는다"였으므로, **PC 브라우저로 악성 사이트를 열기만 해도 그 사이트가 AI에게 파일 수정을 시킬 수 있었다.**
- WebSocket과 페어링 요청에 **Origin 검사**를 넣어 막았다(4403).

### 보안 시험 22개 (`scripts/test-auth.mjs`)
tailscale serve가 붙이는 헤더를 흉내 내 "밖의 요청"을 만들고 자동 시험했다: 쿠키 없는 접근 차단, 다른 사이트 Origin 차단, 코드 1회용, 쿠키 한 글자 위조 거절, 원격 기기의 기기 추가 시도 거절, 해제 즉시 끊김, 무차별 대입 차단.

### 실제 iPhone에서만 드러난 버그: 흰 화면
- 시험 22개가 통과했는데, 실제 iPhone에서 QR을 찍으면 Safari에 **흰 화면**만 떴다.
- 원인: React 화면을 내보내는 규칙(확장자 없는 GET → index.html)이 `/pair`까지 가로챘다. 쿠키 없는 기기는 React의 JS가 401로 막혀 빈 틀만 남았다.
- **시험이 놓친 이유: 상태 코드(200)만 봤다. index.html도 200이다.** → 응답 내용(코드 입력 칸)까지 확인하도록 시험을 고쳤다.
- 교훈: 상태 코드만 보는 시험은 "다른 페이지가 200으로 나오는" 경우를 잡지 못한다.

## 5. 게이트웨이 분리 (수평 확장 구조)

WebSocket 연결을 받는 게이트웨이와 대화방 상태를 관리하는 코어를 별도 프로세스로 실행했다.

- **core**(노이·시안, 하나) + **gateway**(WebSocket만, 여러 개). 같은 코드를 `--role gateway`로 켠다
- 방 이벤트: core만 `XADD`, 게이트웨이는 `XREAD BLOCK`으로 따라 읽어 자기 기기에 전달
- 요청: 게이트웨이 → `room:commands`(**소비자 그룹**, XACK) → core. 답은 `replies:<노드>` Stream으로 그 기기에만
- 핵심 설계: core의 메시지 처리 코드는 **요청이 어느 노드에서 왔는지 모른다.** 게이트웨이 요청은 `send()`가 Redis로 가는 가짜 연결로 들어온다
- 접속 상태 변경 알림은 **Pub/Sub**(놓쳐도 주기 확인이 있으니 남길 필요가 없는 자리). 방 이벤트(Streams)와 일부러 구분했다

| 시험·측정 | 결과 |
|---|---|
| 노드 셋(core, gw1, gw2)의 기기 | 같은 대화방, 같은 eventId, 이벤트 156/156 |
| gw1에서 끊긴 기기가 gw2로 재접속 | **노드를 건너 이어받기 성공**(Stream을 공유하므로) |
| core만 재시작 | 게이트웨이 기기는 연결 유지, 스냅숏으로 화면 재정렬 |
| 노드를 건너는 방송 지연 | **p50 2.3ms, p99 4.2ms** |

- 찾은 버그: Nest는 HTTP 서버를 닫은 뒤에 종료 훅을 불러, 열린 WebSocket과 서로 기다리며 **Ctrl-C로 서버가 안 꺼졌다**(원래부터) → 소켓을 HTTP보다 먼저 끊음

## 6. 휘발성 데이터에 TTL

- 외부 에이전트(Claude Code)가 MCP로 맡긴 작업 상태: `task:{id} EX 86400`. 서버를 다시 켜도 결과를 돌려주고, 도는 중에 꺼진 작업은 "중단"으로 정리
- 웹 페이지 캐시: `webcache:{sha256} EX 900`. 재시작·노드 간 공유
- 측정: 캐시를 넣어도 web_fetch가 빨라지지 않았다(871ms → 1009ms). 시간의 대부분이 페이지 받기가 아니라 요약 Model 호출이었다. **가정 대신 측정으로 병목을 확인**한 사례

## 7. 정리

| 영역 | 한 것 | 숫자 |
|---|---|---|
| 재접속 | Redis Streams 이어받기, 조각 합치기 | 21.8KB → 695B / 5.4KB |
| 비용 영향 | Redis를 응답 경로 밖에 | 답 조각 4000개 기록에 이벤트 루프 8.6ms |
| 접속 상태 | TTL 키, 노드 단위 정리 | 죽은 노드 키 27초 뒤 자동 정리 |
| AI 맥락 | 기기 표시를 대화 끝에 | 캐시 읽기 98% → 97% 유지 |
| 원격 접속 | Tailscale + 기기 쿠키 + 1회용 코드 | 보안 시험 22개, 실제 iPhone·iPad 연결 |
| 휘발성 데이터 | 작업 상태·웹 캐시에 TTL | 재시작 후 결과 유지, 중단 작업 정리 |
| 수평 확장 | core + 게이트웨이 2개, Streams·소비자 그룹·Pub/Sub | 노드 간 지연 p50 2.3ms, 노드를 건너는 이어받기 |
| 찾은 버그 | CSWSH, 3초마다 3KB 방송, /pair 흰 화면, 종료 교착 | 모두 수정 + 시험 추가 |

설계 상세: `docs/design/realtime-redis.md` · 시험: `scripts/test-resume.mjs`, `scripts/test-auth.mjs`, `scripts/bench-eventbus.mjs`
