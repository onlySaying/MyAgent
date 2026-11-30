# 설계: 2D 바탕화면 마스코트 (Unity)

상태: **설계안** (2026-11-30)

## 0. 목표

노이·시안이 채팅 화면 밖, **바탕화면 구석에 서서** 말하고 표정이 바뀌게 한다(원래 모티브: PC 안에 사는 캐릭터).
Unity 앱은 지금 서버에 붙는 **또 하나의 기기**다. 서버 프로토콜은 처음부터 Unity가 붙을 수 있게 설계했다.

| 하는 것 | 안 하는 것(1차) |
|---|---|
| 투명 창, 항상 위, 캐릭터만 클릭되고 나머지는 뒤 창으로 통과 | 3D, Live2D 리깅 |
| 말할 때 말풍선(답 조각 스트리밍), 통통 튀기 | Unity 안에서 글 입력(1차는 더블클릭 → 웹 채팅 열기) |
| 표정 전환(서버가 판정) | 음성(TTS·립싱크)은 나중에 |
| 숨쉬기, 깜빡임(눈 감은 그림이 있으면) | |
| 드래그로 위치 옮기기, 위치 기억 | |
| 재접속 이어받기(A단계), 접속 기기 목록(B단계)에 "마스코트"로 | |

## 1. 그림 (2D 스프라이트)

- 캐릭터마다 **표정별 PNG 한 장**. 배경 투명, 같은 캔버스 크기(권장 1024×1536), 발 위치를 맞춰서
- 파일 이름: `noi_neutral.png`, `noi_happy.png`, `noi_sulky.png`, `noi_surprised.png`, `noi_flustered.png`, `noi_worried.png`, `noi_shocked.png`, `noi_mischief.png`, `noi_proud.png`, `noi_sleepy.png` (시안도 `sian_…`). 표정 10개, 두 캐릭터가 같은 목록
- 이름은 **상황** 기준이고 그림은 캐릭터마다 다르다:

  | 이름 | 상황 | 노이 | 시안 |
  |---|---|---|---|
  | mischief | 장난이 들켰을 때 | 딴청(눈동자 옆으로, 입술 오므림) | 다 알고 있음(한쪽 눈썹 올리고 노이 보기) |
  | proud | 일이 잘 풀렸을 때 | 으쓱(눈 가늘게, 입꼬리 한쪽 씩) | 조용히 뿌듯(눈매 풀리고 입꼬리 살짝) |
  | sleepy | 새벽까지 켜져 있을 때 | 졸린 하품 | 꾸벅 직전 |
- `sleepy`는 표정 판정과 별개로 시간으로도 쓴다(새벽 2시 넘어 주인님이 있으면)
- 노이의 노이즈(글리치 픽셀)는 그림에 넣지 않고 Unity 파티클로 준다. 표정에 따라 세기를 바꾼다
- 선택: `noi_neutral_blink.png`(눈 감음) → 깜빡임, `noi_neutral_talk.png`(입 벌림) → 말할 때 입
- 오리지널 그림만(에네 원작 그림은 쓰지 않는다). 노이는 분홍, 시안은 하늘색
- **그림이 오기 전에는 임시 그림**으로 만든다: 파이썬으로 색 원 + 눈·입 모양만 다른 PNG를 생성. 그림이 오면 파일만 바꿔 끼운다

## 2. 표정은 누가 정하나

| 방법 | 장점 | 단점 |
|---|---|---|
| A. 페르소나가 답 앞에 `[삐짐]` 같은 태그를 붙임 | 추가 호출 없음 | 대화 기록·화면 글이 지저분해지고, 태그를 빼먹는다 |
| B. 감독(Haiku) 호출에 얹기 | 추가 호출 없음 | 감독은 매 차례 불리지 않는다(차례 한도에 닿으면 안 부름) |
| C. **표정 판정을 따로**(Haiku + Structured Outputs) | 확실, 대화 기록을 안 건드림 | 차례마다 작은 호출 1번 |
| D. 클라이언트가 글자로 짐작 | 비용 없음 | 부정확 |

**C를 추천.** 20장 위험도 판정과 같은 방식(Structured Outputs, `enum` 하나).
- 에이전트 한 명의 차례가 끝나면, 그 말과 직전 몇 줄만 주고 `{ expression: "sulky" }`를 받는다. 기다리지 않는다(답이 흐르는 데 영향 없음)
- **마스코트가 붙어 있을 때만** 부른다(접속 기기 목록에 마스코트가 있을 때). 안 쓰면 비용 0
- 비용 추정: 입력 300~500 Token + 출력 몇 Token, Haiku 기준 차례당 약 $0.0005. 측정해서 기록
- 새 메시지: `chat.expression { agentId, messageId, expression }` (방 이벤트라 이어받기에도 들어간다)

## 3. Unity 앱 구조

```
apps/mascot/                (Unity 6 LTS 프로젝트, 2D URP)
  Assets/Scripts/
    Net/RealtimeClient.cs   ClientWebSocket + 20초 ping + 재접속(lastEventId 이어받기) — 웹의 realtime-client.ts와 같은 규칙
    Net/Protocol.cs         필요한 메시지만: hello, welcome, chat.delta, chat.turnEnd, chat.userMessage, chat.expression, presence.state
    Mascot/Character.cs     표정 스프라이트 전환, 숨쉬기, 깜빡임, 말할 때 튀기
    Mascot/SpeechBubble.cs  답 조각을 이어 붙여 보여 주고, 끝나면 몇 초 뒤 사라짐
    Window/TransparentWindow.cs  Win32: 테두리 없음, 투명(DwmExtendFrameIntoClientArea), 항상 위, 커서가 캐릭터 위가 아니면 클릭 통과(WS_EX_TRANSPARENT 토글)
  Assets/Sprites/           noi_*.png, sian_*.png (교체 가능)
```

- JSON: `com.unity.nuget.newtonsoft-json` 패키지
- 투명 창은 **빌드한 실행 파일에서만** 동작한다(에디터에서는 일반 창). 그래서 확인은 빌드로 한다
- 서버 주소는 설정 파일(`mascot.json`)에서. 기본 `ws://127.0.0.1:55558/ws`(이 PC라 기기 쿠키 불필요)
- hello: `client: 'mascot'`, `deviceKind: 'other'`, `deviceName: '마스코트'`

## 4. 서버 쪽에서 바뀌는 것

- `ExpressionJudge` 서비스(Haiku, Structured Outputs) + 차례 끝에서 호출(마스코트가 있을 때만)
- 프로토콜: `chat.expression` 추가. 웹 화면은 무시해도 된다(원하면 말풍선 옆 작은 표시)
- 그 외에는 그대로(인증·이어받기·접속 기기 목록 재사용)

## 5. 순서

| 단계 | 내용 | 필요한 것 |
|---|---|---|
| 1 | 서버: 표정 판정 + `chat.expression`, 측정 | 없음 |
| 2 | 임시 그림 생성(파이썬) | 없음 |
| 3 | Unity 프로젝트: 연결·말풍선·표정 전환(에디터에서) | **Unity 설치** |
| 4 | 투명 창·클릭 통과·드래그(빌드해서 확인) | Unity |
| 5 | 진짜 그림으로 교체 | **노이·시안 그림** |

## 6. 정해 주실 것
1. Unity 설치: Unity Hub + **Unity 6 LTS**(Windows Build Support 포함). 예전에 쓰시던 2022.3도 되지만 새로 깐다면 6 LTS
2. 표정 판정 방식: C(따로 판정, 추천)로 갈지
