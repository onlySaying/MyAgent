# 노이·시안 | 바탕화면에 사는 두 자매 AI 비서

노이와 시안은 Windows 바탕화면에서 움직이고, 웹과 태블릿에서도 대화를 이어가는 AI 비서다. 노이는 전에 함께 이야기한 벚꽃을 기억하고, 시안은 메일에서 마감을 찾아 첨부할 파일과 답장을 준비한다. 두 캐릭터의 움직임과 목소리, 여러 기기의 대화와 작업 상태를 한 사람이 설계하고 연결한 프로젝트다.

**[▶ 포트폴리오 영상 재생 · 2분 50초](https://onlysaying.github.io/MyAgent/)** · **[발표 자료 PDF 보기 · 17장](docs/portfolio/노이시안_포트폴리오.pdf)** · **[PPT 보기](https://view.officeapps.live.com/op/view.aspx?src=https%3A%2F%2Fraw.githubusercontent.com%2FonlySaying%2FMyAgent%2Fmain%2Fdocs%2Fportfolio%2F%25EB%2585%25B8%25EC%259D%25B4%25EC%258B%259C%25EC%2595%2588_%25ED%258F%25AC%25ED%258A%25B8%25ED%258F%25B4%25EB%25A6%25AC%25EC%2598%25A4.pptx)** ([PPTX 다운로드](https://raw.githubusercontent.com/onlySaying/MyAgent/main/docs/portfolio/%EB%85%B8%EC%9D%B4%EC%8B%9C%EC%95%88_%ED%8F%AC%ED%8A%B8%ED%8F%B4%EB%A6%AC%EC%98%A4.pptx)) · **[협동 스테이지 부하 테스트 결과](docs/bench/coop-stage-tick/README.md)**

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

## 협동 방이 늘어날 때

한 PC에서 방마다 두 계정이 이동 입력을 보내고 상태를 구독하게 한 뒤, **목표 60ms**인 서버 물리 틱의 실제 간격을 쟀다. 8개 방(16계정)에서는 틱 간격의 99%가 **64.9ms 이내**였고, 64개 방(128계정)에서는 **117.5ms 이내**였다. 이 수치는 협동 스테이지의 HTTP 입력·SSE 구독 경로에서 측정했다.

[전체 결과와 해석](docs/bench/coop-stage-tick/README.md) · [방별 원본 측정값](docs/bench/coop-stage-tick/run.json) · [재현 스크립트](docs/bench/coop-stage-tick/run.mjs)
