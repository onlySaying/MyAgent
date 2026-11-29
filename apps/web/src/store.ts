import {
  MessageType,
  type ChatDeltaData,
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
  type PermissionDecision,
  type PermissionModeName,
  type PermissionRequestData,
  type PermissionResolvedData,
  type ServerEnvelope,
  type SettingsState,
  type WelcomeData,
} from '@myagent/protocol'
import { create } from 'zustand'
import { RealtimeClient, defaultSocketUrl, type ConnectionState } from './net/realtime-client'

// 화면 전체가 함께 보는 상태입니다(zustand).
// 상태를 바꾸는 건 서버뿐이고, 화면은 서버가 보낸 메시지로 이 상태를 고칩니다(서버 권위).
// 사용자가 버튼을 누르면 서버에 "바꿔 달라"는 메시지만 보내고, 실제 변화는 서버의 방송으로 돌아옵니다.

export type UiMessage = HistoryMessage
// 화면 기록은 서버의 ChatStore와 같은 모양입니다. 그래서 재접속 때 받은 기록을 그대로 씁니다.

export type ThinkingBlock = Extract<HistoryBlock, { type: 'thinking' }> & { startedAt?: number }
// 생각 블록은 화면에서 시작 시각을 덧붙여 초시계를 돌립니다.

interface AppState {
  connection: ConnectionState
  protocol?: number
  settings?: SettingsState
  messages: UiMessage[]
  busy: boolean
  queued: number
  lastError?: string
  pendingPermission?: PermissionRequestData // 답을 기다리는 Permission 질문 (교재 10장)

  sendChat: (text: string) => void
  cancel: () => void
  decide: (decision: PermissionDecision) => void
  selectModel: (modelId: string) => void
  setThinking: (enabled: boolean) => void
  setEffort: (effort: EffortName) => void
  setMode: (mode: PermissionModeName) => void
  cycleMode: () => void
  clearError: () => void
}

let client: RealtimeClient | undefined

type Assistant = Extract<UiMessage, { role: 'assistant' }>

export const useApp = create<AppState>((set, get) => {
  // ── 메시지 목록을 고치는 작은 도우미들 ──
  // zustand는 새 배열·새 객체로 바꿔야 화면이 다시 그려집니다. 그래서 고칠 메시지만 복사해서 바꿉니다.

  const updateAssistant = (id: string, change: (a: Assistant) => Assistant) => {
    const messages = [...get().messages]
    let i = messages.findIndex((m) => m.role === 'assistant' && m.id === id)
    if (i < 0) {
      messages.push({ role: 'assistant', id, blocks: [], usage: [] })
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
    switch (msg.type) {
      case MessageType.Welcome:
        set({ protocol: (msg.data as WelcomeData).protocol })
        break

      case MessageType.SettingsState:
        set({ settings: msg.data as SettingsState })
        break

      case MessageType.ChatHistory: {
        const d = msg.data as ChatHistoryData
        set({ messages: d.messages, busy: d.busy, queued: d.queued, pendingPermission: d.pendingPermission })
        break
      }

      case MessageType.PermissionRequest: {
        const d = msg.data as PermissionRequestData
        set({ pendingPermission: d })
        updateAssistant(d.messageId, (a) => ({
          ...a,
          blocks: [...closeThinking(a.blocks), { type: 'tool', id: d.toolUseId, name: d.name, input: d.input, approval: 'waiting' }],
        }))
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
          set({ messages: [...get().messages, { role: 'user', id: d.id, text: d.text }] })
        break
      }

      case MessageType.ChatSystem: {
        const d = msg.data as ChatSystemData
        set({ messages: [...get().messages, { role: 'system', id: d.id, level: d.level, text: d.text }] })
        break
      }

      case MessageType.ChatDelta: {
        const d = msg.data as ChatDeltaData
        updateAssistant(d.messageId, (a) => {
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
        updateAssistant(d.messageId, (a) => {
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
        const { messageId, ...line } = msg.data as ChatUsageData
        updateAssistant(messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), usage: [...a.usage, line] }))
        break
      }

      case MessageType.ChatTurnEnd: {
        const d = msg.data as ChatTurnEndData
        updateAssistant(d.messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), stopReason: d.stopReason }))
        break
      }

      case MessageType.Error:
        set({ lastError: (msg.data as ErrorData).message })
        break
    }
  }

  client = new RealtimeClient(defaultSocketUrl(), handle, (connection) => set({ connection }))
  client.start()

  return {
    connection: 'connecting',
    messages: [],
    busy: false,
    queued: 0,
    sendChat: (text) => client?.send(MessageType.ChatSend, { text }),
    cancel: () => client?.send(MessageType.ChatCancel),
    decide: (decision) => {
      const p = get().pendingPermission
      if (p) client?.send(MessageType.PermissionDecide, { toolUseId: p.toolUseId, decision })
    },
    selectModel: (modelId) => client?.send(MessageType.SettingsSelectModel, { modelId }),
    setThinking: (enabled) => client?.send(MessageType.SettingsSetThinking, { enabled }),
    setEffort: (effort) => client?.send(MessageType.SettingsSetEffort, { effort }),
    setMode: (mode) => client?.send(MessageType.SettingsSetMode, { mode }),
    cycleMode: () => client?.send(MessageType.SettingsCycleMode),
    clearError: () => set({ lastError: undefined }),
  }
})
