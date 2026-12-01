import {
  MessageType,
  type AgentState,
  type ChatDeltaData,
  type ChatAudioData,
  type ChatExpressionData,
  type MascotAlertData,
  type ReminderAction,
  type LocationRequestData,
  type LocationResponseData,
  type ReminderResolvedData,
  type ChatHistoryData,
  type ChatStatusData,
  type ChatSystemData,
  type ChatToolData,
  type ChatTurnEndData,
  type ChatUsageData,
  type ChatUserMessageData,
  type EffortName,
  type ErrorData,
  type HistoryBlock,
  type HistoryMessage,
  type ImageInput,
  type MentionItemsData,
  type PermissionDecision,
  type PermissionModeName,
  type PermissionRequestData,
  type PermissionResolvedData,
  type PermissionRiskData,
  type ServerEnvelope,
  type SettingsState,
  type WelcomeData,
  type PresenceStateData,
  type DeviceInfo,
  type PairCodeData,
  type PairDevicesData,
  type PairedDeviceInfo,
} from '@myagent/protocol'
import { create } from 'zustand'
import { RealtimeClient, defaultSocketUrl, type ConnectionState } from './net/realtime-client'
import { enqueueVoice } from './voice-player'

// 화면 전체가 함께 보는 상태입니다(zustand).
// 상태를 바꾸는 건 서버뿐이고, 화면은 서버가 보낸 메시지로 이 상태를 고칩니다(서버 권위).
// 사용자가 버튼을 누르면 서버에 "바꿔 달라"는 메시지만 보내고, 실제 변화는 서버의 방송으로 돌아옵니다.
//
// 대화방은 하나이고 노이와 시안의 말풍선이 함께 쌓입니다. 답 조각의 agentId가 화자라서 말풍선마다 이름과 색이 붙습니다.

export type UiMessage = HistoryMessage
// 화면 기록은 서버의 ChatStore와 같은 모양입니다. 그래서 재접속 때 받은 기록을 그대로 씁니다.

export type ThinkingBlock = Extract<HistoryBlock, { type: 'thinking' }> & { startedAt?: number }
// 생각 블록은 화면에서 시작 시각을 덧붙여 초시계를 돌립니다.

interface AppState {
  connection: ConnectionState
  protocol?: number
  settings?: SettingsState
  local: boolean // 이 화면이 서버 PC에서 열렸는지(실시간 동기화 C단계). 기기 추가·해제는 PC에서만
  paired: PairedDeviceInfo[] // 페어링한 기기(PC 화면에서만 받는다)
  pairCode?: PairCodeData // 방금 만든 1회용 코드
  listPaired: () => void
  createPairCode: () => void
  revokePaired: (id: string) => void
  devices: DeviceInfo[] // 지금 붙어 있는 기기(실시간 동기화 B단계). 서버가 presence.state로 알려 준다
  messages: UiMessage[]
  busy: boolean
  queued: number
  lastError?: string
  pendingPermission?: PermissionRequestData // 답을 기다리는 Permission 질문 (교재 10장). agentId가 묻는 에이전트
  mention?: MentionItemsData // @ 팝업 목록 (교재 15장). 이 기기만의 상태라 서버가 방송하지 않는다
  alerts: MascotAlertData[] // 일정·할 일 알림 카드(대화 목록 맨 아래). 이 기기에서 닫거나, 어느 기기에서든 처리하면 사라진다
  actReminder: (id: string, action: ReminderAction) => void
  dismissAlert: (id: string) => void
  devView: boolean // 개발자 보기: 모델·Context·Token·비용·생각을 보여 준다. 이 기기만의 설정(localStorage)
  setDevView: (on: boolean) => void
  view: string // 'room'(대화방) 또는 보고 있는 Teammate 이름 (교재 18장 탭). 이 기기만의 상태
  setView: (view: string) => void

  queryMention: (query: string) => void
  clearMention: () => void

  sendChat: (text: string, images?: ImageInput[]) => void
  cancel: () => void
  decide: (decision: PermissionDecision) => void
  selectModel: (agentId: string, modelId: string) => void
  setThinking: (agentId: string, enabled: boolean) => void
  setEffort: (agentId: string, effort: EffortName) => void
  setMode: (mode: PermissionModeName) => void
  cycleMode: () => void
  clearError: () => void
}

let client: RealtimeClient | undefined

// 캐릭터 띠(MascotStage)가 듣는 서버 메시지. 상태(store)에 쌓을 필요가 없는 순간적인 것들(mascot.say, mascot.alert, chat.delta…)이라
// zustand 상태 대신 구독으로 넘긴다
type MascotListener = (msg: ServerEnvelope) => void
const mascotListeners = new Set<MascotListener>()
export function onServerMessage(listener: MascotListener): () => void {
  mascotListeners.add(listener)
  return () => mascotListeners.delete(listener)
}
export function sendMascot(type: string, data: Record<string, unknown>): void {
  client?.send(type, data)
}

type Assistant = Extract<UiMessage, { role: 'assistant' }>

export const useApp = create<AppState>((set, get) => {
  // ── 메시지 목록을 고치는 작은 도우미들 ──
  // zustand는 새 배열·새 객체로 바꿔야 화면이 다시 그려집니다. 그래서 고칠 메시지만 복사해서 바꿉니다.

  const updateAssistant = (agentId: string, id: string, change: (a: Assistant) => Assistant, create = true) => {
    const messages = [...get().messages]
    let i = messages.findIndex((m) => m.role === 'assistant' && m.id === id)
    if (i < 0) {
      if (!create) return // 끝 표시만 온 빈 말풍선은 만들지 않는다
      messages.push({ role: 'assistant', id, agentId, blocks: [], usage: [] })
      i = messages.length - 1
    }
    messages[i] = change(messages[i] as Assistant)
    set({ messages })
  }

  const closeThinking = (blocks: HistoryBlock[]): HistoryBlock[] =>
    // 다른 이벤트가 오면 열려 있던 생각을 닫고 걸린 시간을 적는다(서버 ChatStore와 같은 규칙).
    blocks.map((b) => {
      const t = b as ThinkingBlock
      return t.type === 'thinking' && t.durationMs === undefined && t.startedAt
        ? { type: 'thinking', text: t.text, durationMs: Date.now() - t.startedAt }
        : b
    })

  const handle = (msg: ServerEnvelope) => {
    for (const l of mascotListeners) l(msg)
    switch (msg.type) {
      case MessageType.Welcome: {
        const w = msg.data as WelcomeData
        set({ protocol: w.protocol, local: !!w.local })
        if (w.resumed) console.info(`이어받기: 놓친 이벤트 ${w.replayed ?? 0}개`) // 화면 상태는 그대로 두고 뒤따르는 이벤트만 적용한다
        break
      }

      case MessageType.SettingsState:
        set({ settings: msg.data as SettingsState })
        break

      case MessageType.PairCode:
        set({ pairCode: msg.data as PairCodeData })
        break

      case MessageType.PairDevices:
        set({ paired: (msg.data as PairDevicesData).devices })
        break

      case MessageType.PresenceState:
        set({ devices: (msg.data as PresenceStateData).devices })
        break

      case MessageType.ChatHistory: {
        const d = msg.data as ChatHistoryData
        set({ messages: d.messages, busy: d.busy, queued: d.queued, pendingPermission: d.pendingPermission })
        break
      }

      case MessageType.PermissionRequest: {
        const d = msg.data as PermissionRequestData
        set({ pendingPermission: d })
        updateAssistant(d.agentId, d.messageId, (a) => ({
          ...a,
          blocks: [...closeThinking(a.blocks), { type: 'tool', id: d.toolUseId, name: d.name, input: d.input, approval: 'waiting' }],
        }))
        break
      }

      case MessageType.PermissionRisk: {
        // 위험도 판정이 도착했다(교재 20.4절). 지금 떠 있는 질문이면 덧붙인다
        const d = msg.data as PermissionRiskData
        const p = get().pendingPermission
        if (p?.toolUseId === d.toolUseId) set({ pendingPermission: { ...p, risk: d.risk } })
        break
      }

      case MessageType.PermissionResolved: {
        // 이 기기든 다른 기기든 누군가 답했다. 대화상자를 닫는다.
        const d = msg.data as PermissionResolvedData
        if (get().pendingPermission?.toolUseId === d.toolUseId) set({ pendingPermission: undefined })
        break
      }

      case MessageType.ChatStatus: {
        const d = msg.data as ChatStatusData
        set({ busy: d.busy, queued: d.queued })
        break
      }

      case MessageType.ChatUserMessage: {
        const d = msg.data as ChatUserMessageData
        if (!get().messages.some((m) => m.role === 'user' && m.id === d.id))
          set({ messages: [...get().messages, { role: 'user', id: d.id, text: d.text, images: d.images, caller: d.caller, device: d.device }] })
        break
      }

      case MessageType.ChatSystem: {
        const d = msg.data as ChatSystemData
        set({ messages: [...get().messages, { role: 'system', id: d.id, level: d.level, text: d.text }] })
        break
      }

      case MessageType.ChatDelta: {
        const d = msg.data as ChatDeltaData
        updateAssistant(d.agentId, d.messageId, (a) => {
          const last = a.blocks.at(-1) as ThinkingBlock | HistoryBlock | undefined
          if (d.kind === 'thinking') {
            if (last?.type === 'thinking' && last.durationMs === undefined)
              return { ...a, blocks: [...a.blocks.slice(0, -1), { ...last, text: last.text + d.text }] }
            const fresh: ThinkingBlock = { type: 'thinking', text: d.text, startedAt: Date.now() }
            return { ...a, blocks: [...closeThinking(a.blocks), fresh] }
          }
          const blocks = closeThinking(a.blocks)
          const tail = blocks.at(-1)
          return tail?.type === 'text'
            ? { ...a, blocks: [...blocks.slice(0, -1), { ...tail, text: tail.text + d.text }] }
            : { ...a, blocks: [...blocks, { type: 'text', text: d.text }] }
        })
        break
      }

      case MessageType.ChatTool: {
        const d = msg.data as ChatToolData
        updateAssistant(d.agentId, d.messageId, (a) => {
          const exists = a.blocks.some((b) => b.type === 'tool' && b.id === d.toolUseId)
          const patch = (change: Partial<Extract<HistoryBlock, { type: 'tool' }>>) => ({
            ...a,
            blocks: a.blocks.map((b) => (b.type === 'tool' && b.id === d.toolUseId ? { ...b, ...change } : b)),
          })
          if (d.phase === 'start')
            return exists
              ? patch({ approval: undefined }) // Approval 대기였던 블록이 허락을 받아 실행을 시작함
              : { ...a, blocks: [...closeThinking(a.blocks), { type: 'tool', id: d.toolUseId, name: d.name, input: d.input ?? '' }] }
          if (d.phase === 'denied') return patch({ approval: 'denied' })
          return patch({ result: d.result, isError: d.isError })
        })
        break
      }

      case MessageType.ChatUsage: {
        const { messageId, agentId, ...line } = msg.data as ChatUsageData
        updateAssistant(agentId, messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), usage: [...a.usage, line] }))
        break
      }

      case MessageType.ChatTurnEnd: {
        const d = msg.data as ChatTurnEndData
        updateAssistant(d.agentId, d.messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), stopReason: d.stopReason }), false)
        break
      }

      case MessageType.MascotAlert: {
        const d = msg.data as MascotAlertData
        set({ alerts: [...get().alerts.filter((a) => a.id !== d.id), d] }) // "곧" 카드가 "지금" 카드로 바뀐다
        break
      }

      case MessageType.ReminderResolved: {
        const d = msg.data as ReminderResolvedData
        if (d.ok) set({ alerts: get().alerts.filter((a) => a.id !== d.id) })
        else set({ lastError: d.message ?? '알림을 처리하지 못했어요.' })
        break
      }

      case MessageType.LocationRequest: {
        // 서버가 지금 위치를 물었다(동선·근처 찾기). 주인님을 거치지 않고 바로 답한다
        // 브라우저 허락은 처음 한 번만 뜬다. 거절했거나 위치 기능이 없으면 이유를 돌려준다(서버가 다른 화면의 답을 쓴다)
        const { requestId } = msg.data as LocationRequestData
        const reply = (d: Omit<LocationResponseData, 'requestId'>) => client?.send(MessageType.LocationResponse, { requestId, ...d })
        if (!navigator.geolocation) reply({ error: '이 화면은 위치 기능이 없음' })
        else
          navigator.geolocation.getCurrentPosition(
            (p) => reply({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
            (e) => reply({ error: e.code === e.PERMISSION_DENIED ? '위치 허락 안 됨' : e.code === e.TIMEOUT ? '위치 시간 초과' : '위치를 못 찾음' }),
            { enableHighAccuracy: true, maximumAge: 30_000, timeout: 9_000 },
          )
        break
      }

      case MessageType.ChatAudio: {
        // 답의 한 문장 목소리. 누가 틀지는 서버가 정한 audience로(같은 PC에서 마스코트와 웹이 겹치지 않게)
        const d = msg.data as ChatAudioData
        const mine = d.audience === 'remote' ? !get().local : d.audience === 'local' && get().local
        if (mine) enqueueVoice(d.url, d.agentId, { messageId: d.messageId, seconds: d.seconds, last: d.last })
        break
      }

      case MessageType.ChatExpression: {
        // 그 말을 할 때의 표정 → 말풍선 얼굴. 서버가 기록에도 남겨서 다시 열어도 같은 얼굴이다
        const d = msg.data as ChatExpressionData
        updateAssistant(d.agentId, d.messageId, (a) => ({ ...a, expression: d.expression }), false)
        break
      }

      case MessageType.MentionItems:
        // 마지막으로 보낸 요청의 답만 받는다. 빨리 치면 옛 쿼리의 답이 늦게 올 수 있기 때문이다.
        if (msg.replyTo === mentionRequestId) set({ mention: msg.data as MentionItemsData })
        break

      case MessageType.Error:
        set({ lastError: (msg.data as ErrorData).message })
        break
    }
  }

  client = new RealtimeClient(defaultSocketUrl(), handle, (connection) => set({ connection }))
  client.start()

  return {
    connection: 'connecting',
    view: 'room',
    alerts: [],
    actReminder: (id, action) => client?.send(MessageType.ReminderAct, { id, action }),
    dismissAlert: (id) => set({ alerts: get().alerts.filter((a) => a.id !== id) }),
    devView: localStorage.getItem('myagent.devView') === '1',
    setDevView: (on) => {
      localStorage.setItem('myagent.devView', on ? '1' : '0')
      set({ devView: on })
    },
    setView: (view) => set({ view }),
    messages: [],
    devices: [],
    local: false,
    paired: [],
    listPaired: () => client?.send(MessageType.PairList),
    createPairCode: () => client?.send(MessageType.PairCreate),
    revokePaired: (id) => client?.send(MessageType.PairRevoke, { id }),
    busy: false,
    queued: 0,
    sendChat: (text, images) => client?.send(MessageType.ChatSend, images?.length ? { text, images } : { text }),
    cancel: () => client?.send(MessageType.ChatCancel),
    decide: (decision) => {
      const p = get().pendingPermission
      if (p) client?.send(MessageType.PermissionDecide, { toolUseId: p.toolUseId, decision })
    },
    selectModel: (agentId, modelId) => client?.send(MessageType.SettingsSelectModel, { agentId, modelId }),
    setThinking: (agentId, enabled) => client?.send(MessageType.SettingsSetThinking, { agentId, enabled }),
    setEffort: (agentId, effort) => client?.send(MessageType.SettingsSetEffort, { agentId, effort }),
    setMode: (mode) => client?.send(MessageType.SettingsSetMode, { mode }),
    cycleMode: () => client?.send(MessageType.SettingsCycleMode),
    clearError: () => set({ lastError: undefined }),
    queryMention: (query) => {
      mentionRequestId = client?.send(MessageType.MentionQuery, { query })
    },
    clearMention: () => {
      mentionRequestId = undefined
      set({ mention: undefined })
    },
  }
})

let mentionRequestId: number | undefined

export function useAgent(agentId: string | undefined): AgentState | undefined {
  // 에이전트 하나의 설정(Model, 생각, Effort, 이름)을 꺼냅니다.
  return useApp((s) => s.settings?.agents.find((a) => a.id === agentId))
}
