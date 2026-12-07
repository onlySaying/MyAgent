# 노이·시안 | 바탕화면에 사는 두 자매 AI 비서

노이와 시안은 Windows 바탕화면에서 움직이고, 웹과 태블릿에서도 대화를 이어가는 AI 비서다. 노이는 전에 함께 이야기한 벚꽃을 기억하고, 시안은 메일에서 마감을 찾아 첨부할 파일과 답장을 준비한다. 두 캐릭터의 움직임과 목소리, 여러 기기의 대화와 작업 상태를 한 사람이 설계하고 연결한 프로젝트다.

**[▶ 포트폴리오 영상 재생 · 2분 50초](https://onlysaying.github.io/MyAgent/)** · **[발표 자료 PDF 보기 · 17장](docs/portfolio/노이시안_포트폴리오.pdf)** · **[PPT 보기](https://view.officeapps.live.com/op/view.aspx?src=https%3A%2F%2Fraw.githubusercontent.com%2FonlySaying%2FMyAgent%2Fmain%2Fdocs%2Fportfolio%2F%25EB%2585%25B8%25EC%259D%25B4%25EC%258B%259C%25EC%2595%2588_%25ED%258F%25AC%25ED%258A%25B8%25ED%258F%25B4%25EB%25A6%25AC%25EC%2598%25A4.pptx)** ([PPTX 다운로드](https://raw.githubusercontent.com/onlySaying/MyAgent/main/docs/portfolio/%EB%85%B8%EC%9D%B4%EC%8B%9C%EC%95%88_%ED%8F%AC%ED%8A%B8%ED%8F%B4%EB%A6%AC%EC%98%A4.pptx)) · **[채팅 WebSocket 재접속 시험](docs/bench/chat-reconnect/README.md)** · **[협동 스테이지 부하 테스트 결과](docs/bench/coop-stage-tick/README.md)**

<p><img src="assets/characters/body/noi_stand_r.png" height="108" alt="벚꽃색 단발에 꽃핀을 단 노이"> <img src="assets/characters/body/sian_stand_l.png" height="108" alt="청록색 긴 머리에 코트를 입은 시안"></p>

## 영상에서 볼 수 있는 장면

| 구간 | 장면 |
| --- | --- |
| 00:00–00:20 | 바탕화면에서 춤추고 손길에 반응하는 두 자매. 웹에서는 노이가 벚꽃 이야기를 기억하고 대화를 잇는다. |
| 00:20–00:34 | 협동 스테이지에서 재접속한 두 계정의 위치가 일치한다. 노이가 먼저 성에 닿아 시안을 기다리고, 혼자 플레이할 때는 AI 시안이 노이를 따라간다. |
| 00:34–01:32 | 두 목소리의 학습 과정과 같은 문장 낭독을 비교한다. 이어 뉴스 브리핑, 메일 마감 확인, 테스트 수신함에 도착한 첨부 답장을 볼 수 있다. |
| 01:32–02:50 | 다른 게이트웨이로 재접속해 대화를 복구한다. 두 계정이 같은 작업을 맡거나 회의 시간을 바꿀 때 양쪽 화면과 저장 결과가 어떻게 달라지는지 보여준다. |

[구간별 시연 설명과 구현 코드](docs/portfolio/myagent-portfolio.md)

## 클라이언트와 서버

- **Unity · C#** — 캐릭터가 창 가장자리를 짚고, 마우스로 들어 올렸다 놓으면 낙하와 착지 동작으로 이어진다. PDF나 TXT 파일을 캐릭터에 놓아 메일 초안을 준비할 수 있다. [마스코트 코드](apps/mascot/Assets/Scripts/Mascot)
- **React · TypeScript** — 웹에서 캐릭터와 대화하고 공유 작업을 처리한다. 한 사용자가 회의 후보 시간을 철회하면 상대방 화면의 확정 버튼도 꺼진다. [웹 클라이언트](apps/web/src)
- **NestJS · WebSocket · Redis Streams · SQLite** — 채팅 게이트웨이가 기기 연결을 맡고 코어가 대화방 이벤트의 순서를 정한다. 클라이언트가 마지막으로 반영한 이벤트 번호를 보내면 재접속한 게이트웨이가 빠진 구간을 전달한다. [재접속·동시 처리 검증](docs/portfolio/realtime-sync-case-study.md)

## 로컬에서 실행하기

Node.js 24.22.3과 npm으로 저장소 루트에서 실행한다. 서버가 빌드한 React 화면도 같은 포트에서 제공한다.

~~~powershell
git clone https://github.com/onlySaying/MyAgent.git
cd MyAgent
npm ci
npm run build
npm start
~~~

브라우저에서 `http://127.0.0.1:55558`을 연다. 웹의 공유 작업판에서 계정을 만들면 키보드로 협동 스테이지를 시험할 수 있다. 모델 답변을 받으려면 서버 실행 환경에 `ANTHROPIC_API_KEY`를 설정한다. 협동 방 시험과 아래의 `/memory` 재접속 시험은 모델을 호출하지 않는다.

여러 게이트웨이로 접속하려면 먼저 `docker compose up -d redis`를 실행하고, 각 터미널에서 `$env:REDIS_URL='redis://127.0.0.1:6379'`를 설정한다. 첫 터미널에서 `npm start`로 코어를 실행하고, 둘째 터미널에서 `node apps/server/dist/main.js --role gateway --node gw1 --port 55561`을 실행한다. 게이트웨이의 웹 화면은 `http://127.0.0.1:55561`이다.

## 기기의 입력이 다른 화면까지 가는 경로

~~~mermaid
flowchart LR
  W["React 웹"] <-->|"채팅 WebSocket"| G["NestJS 게이트웨이"]
  U["Unity 마스코트"] <-->|"채팅 WebSocket"| G
  G -->|"room:commands"| R[("Redis Streams")]
  R -->|"명령 소비"| C["NestJS 코어"]
  C -->|"room:events · 요청별 답"| R
  R -->|"따라 읽기 · 재접속 재생"| G
  W <-->|"작업판 HTTP 입력 · SSE"| G
  G <-->|"작업판 프록시"| C
  C <--> M["협동 방 상태 · 서버 물리"]
  M -->|"체크포인트 · 정지 · 완료"| D[("SQLite")]
  D -->|"방 복구"| M
~~~

단일 코어로 실행하면 클라이언트가 코어에 직접 연결한다. Redis를 사용하는 구성에서는 게이트웨이가 끊겨도 코어가 채팅 이벤트를 계속 기록한다. 협동 방에서는 코어가 두 사용자의 이동을 계산하고, 접속 중인 화면은 현재 방 상태를 받아 그린다.

## 서버에서 실측한 두 가지

| 시험 | 조건 | 결과 |
|---|---|---|
| 채팅 WebSocket 재접속 | 게이트웨이 강제 종료, 봇 300개 동시 재접속. 중단 중 이벤트만 발생시키는 경우와 복구 중에도 새 이벤트를 보내는 경우를 각 3회 실행 | 1,800회 모두 이어받기 성공. 76,500건 대조에서 누락·중복·순서 역전 0건. 복구 시작→마지막 이벤트 수신 p99는 회차별 1.22~1.62초, 프로세스 종료→전원 복구는 5.27~5.93초 |
| 협동 스테이지 틱 | 같은 PC에서 방마다 두 계정이 200ms마다 HTTP 입력을 보내고 SSE로 상태를 구독. 활성 방 1·8·16·32·64개에서 저장 방식 전후 비교 | 64개 방·128계정에서 틱 p99 **106.75 → 75.65ms**, 평균 **13.88 → 15.54Hz**, 서버 CPU **93.0 → 53.1%**(논리 코어 하나 기준). 목표는 60ms·16.67Hz |

채팅 시험에서 게이트웨이의 실시간 읽기가 복구 조회를 뒤따라가면 같은 이벤트를 다시 보낼 수 있었다. 첫 교차 시험의 중복 204건을 연결별 마지막 번호 검사로 해결했다. [시험 방법·원시 결과·수정 전 실패 사례](docs/bench/chat-reconnect/README.md)

협동 시험에서는 틱마다 SQLite에서 방을 읽고 다시 쓰던 경로를 활성 방 메모리 계산과 1초 주기 저장으로 바꿨다. 64개 방에서 관측 틱 간격이 120ms를 넘은 횟수는 전후 시험에서 **89 → 0건**이었다. [방 수별 결과와 두 빌드의 표본](docs/bench/coop-stage-tick/README.md)

## 알려진 한계

- **60ms는 예약 간격이다.** 방마다 다음 타이머를 상대시간으로 건다. 변경 후에도 64개 방의 중앙값은 63.14ms였다. 물리는 예약 후 실제 경과시간을 최대 120ms까지 받아 1/60초 이하의 서브스텝으로 나눈다. 예를 들어 150ms가 지나면 30ms는 게임 시간에 반영되지 않는다. 연속한 물리 계산 시작 시각의 차이와 적분에 넣은 경과시간의 측정 지점은 다르다. [물리 계산과 계측 방법](docs/bench/coop-stage-tick/README.md)
- **강제 종료 시 마지막 체크포인트로 복구한다.** 움직이는 동안 응답한 최신 입력이 디스크 저장보다 앞설 수 있다. 실제 코어 강제 종료 시험에서 입력 11까지 응답한 뒤 두 계정 모두 저장된 입력 10에서 다시 시작했다. 정지·완료 전환과 정상 종료 시에는 즉시 저장한다. [강제 종료 시험 코드](docs/bench/coop-stage-tick/verify-restart.mjs)
- **한 PC에서 측정했다.** 채팅 수치는 코어와 Redis가 살아 있는 게이트웨이 장애, 협동 수치는 단일 코어 프로세스의 HTTP·SSE 경로에 해당한다. 여러 코어로 방을 분산할 때의 확장 효과와 인터넷 환경에서의 지연은 후속 검증 대상이다.
