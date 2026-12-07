// ── MyAgent 실시간 프로토콜 v1 ──
// 서버(NestJS)와 클라이언트(React, 나중에 Unity)가 함께 쓰는 메시지 정의입니다.
//
// 모든 메시지는 WebSocket JSON 텍스트 프레임 하나이고, 모양이 같습니다.
//   클라이언트 → 서버: { "type": "...", "id": 7,   "data": { ... } }
//   서버 → 클라이언트: { "type": "...", "seq": 42, "replyTo": 7, "data": { ... } }
//
// - id      : 클라이언트가 요청마다 붙이는 번호. 서버는 그 요청의 답에 replyTo로 돌려준다.
// - seq     : 서버가 연결마다 1부터 하나씩 올리며 붙이는 번호.
//             클라이언트는 번호가 건너뛰면 놓친 메시지가 있다는 뜻이므로 hello를 다시 보내 상태 전체를 받는다.
// - replyTo : 어떤 요청에 대한 답인지. 서버가 먼저 보내는 방송은 비어 있다.
//
// 방과 에이전트(교재 12장부터 노이·시안): 대화방은 하나이고, 그 안에 에이전트가 여럿 있다.
//   - 사용자 메시지는 방의 진행자(첫 번째 에이전트, 노이)가 받는다. 노이는 delegate_task로 시안에게 일을 맡긴다.
//   - 답 조각(chat.delta 등)의 agentId는 "누가 말하는가(화자)"다. 화면은 이것으로 말풍선의 이름과 색을 정한다.
//   - Model 설정은 에이전트마다 따로라서 settings.selectModel 등은 agentId를 받는다.
//   - Permission Mode는 방 전체에 하나다.
//
// 서버 권위(server-authoritative): 설정·대화 같은 상태는 서버만 바꾼다.
// 클라이언트는 "바꿔 달라"고 요청하고, 서버가 바꾼 뒤 연결된 모든 기기에 새 상태를 방송한다.
// 그래서 PC에서 보낸 메시지가 iPad 화면에도 그대로 나타난다.

export const PROTOCOL_VERSION = 3;
// v2 (교재 12장): 에이전트가 여럿이 되어 에이전트 설정 메시지에 agentId가 붙었다.
// v3: 에이전트마다 따로이던 대화를 방 하나로 합쳤다. 답 메시지의 agentId는 화자다.

// ── 메시지 종류 ──

export const MessageType = {
  // 연결
  Hello: 'hello', //               C→S  연결(재연결) 직후. 서버는 welcome + 상태 전체로 답한다
  Welcome: 'welcome', //           S→C  프로토콜 버전, 서버 정보
  Ping: 'ping', //                 C→S  하트비트
  Pong: 'pong', //                 S→C  하트비트 답
  Error: 'error', //               S→C  요청을 처리하지 못함

  // 설정 (교재 6장)
  SettingsGet: 'settings.get', //               C→S
  SettingsState: 'settings.state', //           S→C  설정 상태 전체. 바뀌면 모두에게 방송
  SettingsSelectModel: 'settings.selectModel', // C→S { agentId, modelId }
  SettingsSetThinking: 'settings.setThinking', // C→S { agentId, enabled }
  SettingsSetEffort: 'settings.setEffort', //     C→S { agentId, effort }
  SettingsSetMode: 'settings.setMode', //         C→S { mode }  Permission Mode (교재 11장). 방 전체에 적용
  SettingsCycleMode: 'settings.cycleMode', //     C→S 다음 Mode로 (Shift+Tab). 어느 Mode가 "다음"인지는 서버가 정한다
  // 화면이 "지금이 manual이니 다음은 acceptEdits"라고 계산해 보내면, 빠르게 두 번 누를 때 서버 답이 오기 전이라
  // 두 번 다 acceptEdits를 보내는 문제가 생긴다. 지금 상태를 아는 서버가 돌리면 몇 번을 눌러도 정확하다.

  // 대화 (교재 7장)
  ChatSend: 'chat.send', //             C→S  { text, images? }  응답 중이면 대기열에 들어간다
  ChatCancel: 'chat.cancel', //         C→S  지금 만드는 응답(시안의 일 포함)을 멈추고 대기열을 비운다
  ChatSystem: 'chat.system', //         S→C  시스템 안내(오류, 중지 알림)
  ChatHistory: 'chat.history', //       S→C  대화방 전체 스냅샷 (hello에 대한 답, 재동기화). /clear·/compact 뒤에도 모두에게 보낸다
  ChatUserMessage: 'chat.userMessage', // S→C 누군가 보낸 사용자 메시지 (모든 기기에 방송)
  ChatDelta: 'chat.delta', //           S→C  답·생각 조각
  ChatTool: 'chat.tool', //             S→C  Tool 시작·끝
  ChatUsage: 'chat.usage', //           S→C  Model 호출 한 번의 Token 사용량
  ChatTurnEnd: 'chat.turnEnd', //       S→C  사용자 메시지 하나에 대한 응답이 끝남
  ChatStatus: 'chat.status', //         S→C  { busy } 응답 생성 중인지

  // Permission (교재 10장)
  PermissionRequest: 'permission.request', //   S→C  이 Tool을 실행해도 되는지 물음 (모든 기기에)
  PermissionDecide: 'permission.decide', //     C→S  { toolUseId, decision }
  PermissionResolved: 'permission.resolved', // S→C  누군가 답했음. 다른 기기는 대화상자를 닫는다
  PermissionRisk: 'permission.risk', //         S→C  { toolUseId, risk } 위험도 판정(교재 20.4절). 질문보다 1~2초 늦게 온다

  // Agent Team (교재 18장). Teammate 프로세스는 Team Lead 서버에 클라이언트로 접속한다
  //   교재는 파일 Mailbox(3초마다 폴더 확인)로 주고받지만, 우리는 이 WebSocket 연결로 바로 주고받는다
  TeamTask: 'team.task', //         S→C  Team Lead → Teammate: { text } 할 일(첫 메시지는 역할과 과제)
  TeamShutdown: 'team.shutdown', // S→C  Team Lead → Teammate: 하던 일을 멈추고 꺼져라
  TeamReport: 'team.report', //     C→S  Teammate → Team Lead: { text } 한 차례 일을 마치고 보고

  // 접속 상태 (실시간 동기화 B단계)
  PresenceState: 'presence.state', // S→C  { devices } 지금 붙어 있는 기기. 바뀌면 모두에게 방송, hello에 대한 답에도

  // 밖에서 접속하는 기기 (실시간 동기화 C단계). 기기 추가·해제는 이 PC 화면에서만
  PairCreate: 'pair.create', //   C→S  1회용 코드를 만든다
  PairCode: 'pair.code', //       S→C  { code, expiresAt, url?, qrSvg? } 그 요청에만 답한다
  PairList: 'pair.list', //       C→S  페어링한 기기 목록
  PairRevoke: 'pair.revoke', //   C→S  { id } 해제. 그 기기의 연결은 바로 끊긴다(close 4401)
  PairDevices: 'pair.devices', // S→C  { devices } 목록. 요청한 기기에만

  // 마스코트 (Unity)
  MascotAlert: 'mascot.alert', //       S→C  { id, kind, title, at, when, minutes } 일정·할 일 알림. 마스코트가 뛰어다니며 알리고, 웹은 카드로
  ReminderAct: 'reminder.act', //       C→S  { id, action: 'done' | 'snooze' } 알림 카드의 [완료]·[10분 뒤]. 이 PC나 페어링한 기기만
  ReminderResolved: 'reminder.resolved', // S→C  { id, action, ok, message? } 그 알림을 처리했다(모든 기기의 카드를 닫는다)
  LocationRequest: 'location.request', //   S→C  { requestId } 지금 위치를 알려 달라(동선·근처 찾기). 화면이 브라우저 위치 기능으로 바로 답한다
  LocationResponse: 'location.response', // C→S  { requestId, lat?, lng?, accuracy?, error? } 이 PC나 페어링한 기기만
  MascotPet: 'mascot.pet', //           C→S  { agentId } 마스코트에서 머리를 쓰다듬었다(호감도 +2)
  MascotReact: 'mascot.react', //       C→S  { agentId, event } 마스코트에서 일이 생겼다(쓰다듬기·던지기·혼잣말 차례 등). 이 PC의 마스코트만
  MascotSay: 'mascot.say', //           S→C  { event, lines: [{ agentId, text, expression }] } 그 일에 대한 짧은 말(Haiku가 만든다). 물어본 마스코트에게만
  MascotAction: 'mascot.action', // S→C  { agentId, action } 대화 답의 동작 표시(〔춤〕 등) → 바탕화면 캐릭터가 그 동작을
  MascotAffinity: 'mascot.affinity', // S→C  { agentId, level, points, leveledUp } 호감도가 바뀌었다
  ChatExpression: 'chat.expression', // S→C  { agentId, messageId, expression } 그 말을 할 때의 표정. 화면(웹·마스코트)이 붙어 있을 때 판정하고 기록(expression)에도 남긴다
  ChatAudio: 'chat.audio', //           S→C  { agentId, messageId, seq, url, text, audience } 답의 한 문장을 그 목소리로 읽은 wav(/voice/…). seq 순서로 튼다
  MascotAudio: 'mascot.audio', //       S→C  { agentId, event, url } 마스코트 한마디(mascot.say)의 목소리. 물어본 기기에만

  // 측정
  UsageHelper: 'usage.helper', //    S→C  보조 Model 호출(감독 등)의 Token 사용량. 화면 말풍선에는 안 붙는다. 측정 스크립트가 모은다

  // Mention (교재 15장)
  MentionQuery: 'mention.query', // C→S  { query }  입력창의 마지막 @ 뒤 글자
  MentionItems: 'mention.items', // S→C  { query, basePath, items }  그 요청에만 답한다(replyTo). 방송하지 않는다
} as const;

export type MessageTypeName = (typeof MessageType)[keyof typeof MessageType];

// ── 봉투(envelope) ──

export interface ClientEnvelope<T = unknown> {
  type: string;
  id?: number;
  data?: T;
}

export interface ServerEnvelope<T = unknown> {
  type: string;
  seq: number;
  replyTo?: number;
  eventId?: string; // 방송에 붙는 방 단위 번호(실시간 동기화 A단계). 재접속 때 hello의 lastEventId로 돌려주면 그 뒤만 받는다
  data?: T;
}

// ── 설정 ──

export type EffortName = 'low' | 'medium' | 'high' | 'extrahigh' | 'max';
export type ThinkingSupportName = 'alwaysOn' | 'optional' | 'optionalUpFront';
export type AuthMode = 'apiKey' | 'antLogin';

export interface ModelInfo {
  id: string;
  displayName: string;
  description: string;
  thinking: ThinkingSupportName;
  efforts: EffortName[];
  defaultEffort: EffortName;
  maxEffortWithoutThinking: EffortName | null;
}

export interface AgentRef {
  agentId: string; // 어느 에이전트의 메시지인지 (settings.json의 agents[].id, 예: "noi", "sian")
}

export interface SettingsState {
  models: ModelInfo[];
  authMode: AuthMode;
  workspace: string; //                  작업 폴더 경로
  mcpServers: McpServerStatus[]; //      MCP Server 연결 상태 (교재 9장). 모든 에이전트가 함께 쓴다
  permissionMode: PermissionModeName; // Permission Mode (교재 11장). 방 전체에 하나
  agents: AgentState[]; //               에이전트마다의 설정. settings.json의 agents 순서 그대로 (첫 번째가 진행자)
  commands: CommandInfo[]; //            /로 시작하는 Command 목록 (교재 13장). 입력창의 팝업이 그린다
  team?: TeamState; //                   지금 팀 (교재 18장). 없으면 팀이 없다
  role: 'leader' | 'teammate'; //        이 서버가 Team Lead인지 Teammate인지
}

export interface TeamState {
  name: string;
  members: TeammateState[];
}

export interface TeammateState {
  name: string;
  port: number; //   Teammate 서버의 포트. 화면은 이 주소를 iframe으로 띄워 그 Teammate가 하는 일을 본다
  model: string;
  status: 'starting' | 'working' | 'idle' | 'exited';
}

export interface HelloData {
  client: string; // 'web' | 'teammate' | 'bench' …
  team?: string; //  Teammate일 때: 팀 이름
  name?: string; //  Teammate일 때: 이름
  token?: string; // Teammate일 때: Team Lead가 띄울 때 준 토큰
  deviceId?: string; //   화면일 때: 기기 id(브라우저 localStorage에 한 번 만들어 둔다). 기기 목록(presence)에 쓴다
  deviceName?: string; // 화면일 때: "PC", "iPhone" … 화면이 User-Agent로 짐작한다
  deviceKind?: DeviceKind;
  lastEventId?: string; // 재접속일 때: 마지막으로 받은 eventId. 서버가 그 뒤를 아직 갖고 있으면 놓친 것만 보낸다
}

export interface TeamTextData { text: string }

// ── 접속 상태 (실시간 동기화 B단계) ──

export type DeviceKind = 'pc' | 'tablet' | 'phone' | 'other';
export const DEVICE_KINDS: readonly DeviceKind[] = ['pc', 'tablet', 'phone', 'other'];

export interface DeviceInfo {
  id: string;
  name: string;
  kind: DeviceKind;
  since: string; // 처음 붙은 시각(ISO)
}

export interface PresenceStateData { devices: DeviceInfo[] }

// ── 마스코트 표정 ── 이름은 상황 기준, 그림은 캐릭터마다 다르다(assets/characters/{noi|sian}_{표정}.png)
export const EXPRESSIONS = ['neutral', 'happy', 'sulky', 'surprised', 'flustered', 'worried', 'shocked', 'mischief', 'proud', 'sleepy'] as const;
export type Expression = (typeof EXPRESSIONS)[number];
export interface ChatExpressionData extends AgentRef { messageId: string; expression: Expression }
export interface MascotAlertData { id: string; kind: 'event' | 'task'; title: string; at: string; when: 'soon' | 'now'; minutes: number }
export type ReminderAction = 'done' | 'snooze';
export interface ReminderActData { id: string; action: ReminderAction }
export interface ReminderResolvedData { id: string; action: ReminderAction; ok: boolean; message?: string }
export interface LocationRequestData { requestId: string }
export interface LocationResponseData { requestId: string; lat?: number; lng?: number; accuracy?: number; error?: string }
export const MASCOT_EVENTS = ['pet', 'grab', 'dizzy', 'thrown', 'landed', 'fell', 'climb', 'hang', 'teleport', 'idle', 'banter', 'greet', 'poke_head', 'poke_body', 'wave', 'wake'] as const;
// poke_head/poke_body: 주인님이 한 번 콕 찔렀다(머리/몸) / wave: 커서가 가까이 와서 알아챘다 / wake: 자리 비운 동안 졸다가 주인님이 돌아왔다
// landed: 주인님이 놓거나 던져서 세게 떨어짐 / fell: 스스로 뛰어내리거나 미끄러져 떨어짐 / banter: 둘이 주고받는 만담(3~4줄)
export type MascotEvent = (typeof MASCOT_EVENTS)[number];
export interface MascotReactData extends AgentRef { event: MascotEvent; where?: 'desktop' | 'web' } // where: PC 바탕화면 마스코트 / 웹 화면(휴대폰)의 캐릭터 띠
export interface MascotSayLine extends AgentRef { text: string; expression: Expression }
export interface MascotSayData { event: MascotEvent; lines: MascotSayLine[]; agentId?: string }
// lines가 비어 있으면 "이번에는 만들지 않는다"(너무 잦다). agentId = 물어본 캐릭터. 마스코트는 조용히 있거나 대사 파일로 말한다
// 목소리를 누가 틀까. 같은 PC에서 마스코트와 웹 화면이 둘 다 틀면 소리가 겹친다
//   remote: 휴대폰·태블릿에서 보낸 말 → 밖의 기기(웹 화면)가 튼다
//   mascot: PC에서 보냈고 마스코트가 붙어 있다 → 마스코트가 튼다
//   local:  PC에서 보냈고 마스코트가 없다 → PC의 웹 화면이 튼다
export type VoiceAudience = 'remote' | 'mascot' | 'local';
export interface ChatAudioData extends AgentRef {
  messageId: string; seq: number; url: string; text: string; audience: VoiceAudience
  seconds?: number // 이 조각의 소리 길이. 화면이 몇 초 모아 두었다가 이어서 튼다(조각 사이가 비지 않게)
  last?: boolean //   이 답의 마지막 표시(url은 빈 글). 모으던 것을 바로 틀기 시작한다
}
export interface MascotAudioData extends AgentRef { event: MascotEvent; url: string; text?: string } // text: 그 목소리의 대사(마스코트가 목소리와 말풍선을 맞춘다)
export interface MascotAffinityData extends AgentRef { level: number; points: number; leveledUp: boolean }
export type MascotAction = 'dance' | 'run' | 'jump' | 'type' | 'read_note';
export interface MascotActionData extends AgentRef { action: MascotAction }

// ── 밖에서 접속하는 기기 (실시간 동기화 C단계) ──

export interface PairCodeData {
  code: string; //      8자리. 새 기기의 /pair 페이지에 넣는다
  expiresAt: string; // 5분 뒤
  url?: string; //      https://<PC>.<tailnet>.ts.net/pair?code=… tailscale이 있을 때만
  qrSvg?: string; //    url의 QR 코드(SVG). iPhone 카메라로 찍으면 바로 열린다
}

export interface PairedDeviceInfo { id: string; name: string; createdAt: number; lastSeen?: number }
export interface PairDevicesData { devices: PairedDeviceInfo[] }

// WebSocket close code: 4401 인증 없음·해제됨(화면은 /pair로 간다), 4403 다른 사이트(Origin)에서 온 연결

export interface ContextUsage {
  // Context Window를 무엇이 얼마나 쓰는지 (교재 16장 TokenUsage). 단위는 Token
  window: number; //       Model의 Context Window 크기
  total: number; //        마지막 요청의 입력 합계 (input + cache_read + cache_creation)
  systemPrompt: number; // System Prompt (Skill 목록 제외)
  instructions: number; // Instruction File (페르소나, MYAGENT.md)
  skills: number; //       Skill 목록
  tools: number; //        Tool 정의
  messages: number; //     대화 = 합계 − 고정 부분
  measured: boolean; //    고정 부분을 재 봤는지 (첫 메시지 전에는 false)
}

export interface CommandInfo {
  name: string; //        "/clear", "/add-item"
  description: string;
  icon: string;
  kind: 'command' | 'skill'; // command: 서버가 직접 처리(13장) / skill: 본문을 Model에게 넘김(14장)
}

export interface AgentState {
  id: string;
  name: string; //                       화면 탭 이름 (settings.json의 agents[].name)
  modelId: string;
  thinkingEnabled: boolean;
  effort: EffortName;
  usableEfforts: EffortName[]; //        지금 Model과 생각 설정에서 고를 수 있는 단계. 화면은 이것만 켜 둔다
  instructionFiles: string[];
  context: ContextUsage; //              Context Window 사용량 (교재 16장). 입력창의 미터가 그린다 //         지금 읽고 있는 Instruction File 경로 (교재 12장)
}

export type PermissionModeName = 'manual' | 'acceptEdits' | 'plan';
// manual     : 읽기가 아닌 Tool은 쓸 때마다 묻는다 (10장)
// acceptEdits: 편집 Tool은 묻지 않는다. 웹 검색 같은 다른 Tool은 manual처럼 묻는다
// plan       : 계획만 세운다. 읽기만 하라고 안내하고, 읽기가 아닌 Tool은 항상 허용한 것이라도 매번 묻는다
export const PERMISSION_MODES: readonly PermissionModeName[] = ['manual', 'acceptEdits', 'plan'];
export interface SetModeData { mode: PermissionModeName }

export interface McpServerStatus {
  name: string;
  state: 'connecting' | 'connected';
  tools: number;
  transport: 'http' | 'stdio';
  detail?: string; // 연결 대기 중일 때의 마지막 오류
  loginUrl?: string; // 로그인이 필요하면 그 주소(Google 등). 설정 화면이 "로그인" 버튼으로 보여 준다(이 PC에서만 열린다)
}

export interface SelectModelData extends AgentRef { modelId: string }
export interface SetThinkingData extends AgentRef { enabled: boolean }
export interface SetEffortData extends AgentRef { effort: EffortName }

// ── 대화 ──

export interface ChatSendData {
  text: string; //          이미지만 보낼 때는 빈 문자열
  images?: ImageInput[]; // 교재 17장: 첨부 이미지(최대 4장)
}

export interface ImageInput {
  mediaType: string; // image/png, image/jpeg, image/gif, image/webp
  data: string; //      Base64. 화면이 긴 변 1568px로 줄여 보낸다(Claude가 어차피 그 크기로 줄여 읽는다)
}

export interface ImageRef {
  id: string; //        서버가 보관한 이미지. 화면은 /images/{id}로 받아 그린다
  mediaType: string;
}

export type HistoryBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string; durationMs?: number } // durationMs가 없으면 아직 생각 중
  | {
      type: 'tool';
      id: string;
      name: string;
      input: string;
      result?: string;
      isError?: boolean;
      approval?: 'waiting' | 'denied'; // 교재 10장: Approval 대기 중이거나 사용자가 거부함
    };

export interface UsageLine {
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
}

export type SystemLevel = 'info' | 'error';

export type HistoryMessage =
  | { role: 'user'; id: string; text: string; images?: ImageRef[]; caller?: string; device?: string } // device: PC가 아닌 기기에서 보냈으면 그 이름. caller: 외부 에이전트가 맡긴 일이면 그 이름(교재 19.6절)
  | { role: 'assistant'; id: string; agentId: string; blocks: HistoryBlock[]; usage: UsageLine[]; stopReason?: string; expression?: Expression } // agentId: 화자. expression: 그 말을 할 때의 표정(웹 말풍선 얼굴·마스코트)
  | { role: 'system'; id: string; level: SystemLevel; text: string };

export interface ChatHistoryData {
  messages: HistoryMessage[];
  busy: boolean;
  queued: number;
  pendingPermission?: PermissionRequestData; // 답을 기다리는 질문. 새로 고치거나 새로 연결한 기기도 대화상자를 띄운다
}

// ── Permission (교재 10장) ──

export type ToolKindName = 'read' | 'edit' | 'other';
export type PermissionDecision = 'allow' | 'alwaysAllow' | 'deny';

export interface PermissionRisk {
  // 위험도 판정(교재 20.4절). 참고로 보일 뿐이고, 허용·거부는 언제나 사람이 정한다
  level: 0 | 1 | 2; //       0 낮음, 1 보통, 2 높음
  matchesRequest: number; // 이 Tool 호출이 사용자의 요청에 맞을 확률(0~1)
  reason: string; //         한 줄 이유(한국어)
  assessor: string; //       판정한 Model
}

export interface PermissionRiskData { toolUseId: string; risk: PermissionRisk }

export interface PermissionRequestData extends AgentRef { // agentId: 허락을 구하는 에이전트(보통 시안)
  risk?: PermissionRisk; // 판정이 끝났으면 들어 있다(새로 연결한 기기용)
  messageId: string;
  toolUseId: string;
  name: string;
  input: string;
  kind: ToolKindName;
}

export interface PermissionDecideData { toolUseId: string; decision: PermissionDecision }
export interface PermissionResolvedData { toolUseId: string; decision: PermissionDecision }

export interface ChatUserMessageData { id: string; text: string; images?: ImageRef[]; caller?: string; device?: string } // device: PC가 아닌 기기에서 보냈으면 그 이름

export interface ChatDeltaData extends AgentRef { // agentId: 화자
  messageId: string; // 이 조각이 속한 assistant 메시지
  kind: 'text' | 'thinking';
  text: string;
}
// 생각 시간: 화면은 생각 조각이 처음 온 때부터 다른 이벤트가 올 때까지를 직접 잰다.
// 서버도 같은 방식으로 재서 chat.history의 thinking 블록에 durationMs로 담는다(재접속한 기기용).

export interface ChatToolData extends AgentRef {
  messageId: string;
  phase: 'start' | 'end' | 'denied'; // denied: 사용자가 실행을 거부함 (교재 10장)
  toolUseId: string;
  name: string;
  input?: string; // start
  result?: string; // end
  isError?: boolean; // end
}

export interface ChatUsageData extends UsageLine, AgentRef {
  messageId: string; // costUsd는 공개 가격 기준 예상치
}

export interface HelperUsageData extends UsageLine {
  purpose: 'director' | 'risk' | 'expression' | 'mascot'; // 무엇에 쓴 호출인지 (대화방 차례 감독, 위험도 판정, 표정, 마스코트 대사)
}

export interface ChatSystemData { id: string; level: SystemLevel; text: string }

export interface ChatTurnEndData extends AgentRef {
  messageId: string;
  stopReason: string; // end_turn | max_tokens | refusal | error | ...
  error?: string;
}

export interface ChatStatusData { busy: boolean; queued: number } // queued: 대기열에 남은 메시지 수

// ── Mention (교재 15장) ──

export interface MentionQueryData { query: string }

export interface MentionItem {
  name: string; //  파일 또는 폴더 이름
  path: string; //  작업 폴더 기준 상대 경로 (구분자 /). 고르면 "@경로 "가 입력창에 들어간다. agent면 이름
  kind: 'folder' | 'file' | 'agent'; // agent: @노이, @시안 (그 에이전트가 먼저 말한다)
}

export interface MentionItemsData {
  query: string; //    어떤 쿼리에 대한 답인지 (늦게 온 옛 답을 버릴 때 쓴다)
  basePath: string; // 지금 보고 있는 폴더 ("" = 작업 폴더 맨 위)
  items: MentionItem[];
}

export interface ErrorData { message: string }
export interface WelcomeData {
  protocol: number;
  server: string;
  resumed?: boolean; // true면 이어받기: 화면 상태를 지우지 말고, 뒤따르는 놓친 이벤트만 적용한다. false·없음이면 상태 전체가 온다
  replayed?: number; // 이어받기로 다시 보내는 이벤트 수
  local?: boolean; //   이 연결이 서버 PC에서 온 것인지. 기기 추가·해제 버튼은 PC 화면에만 보인다
}

export * from './world-one.js';
