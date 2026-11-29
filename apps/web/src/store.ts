import {
  MessageType,
  type AgentRef,
  type AgentState,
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
//
// 12장부터 에이전트(노이, 시안)마다 대화가 따로입니다. 서버 메시지의 agentId를 보고 그 에이전트의 칸을 고칩니다.
// 지금 어느 탭을 보는지(activeAgentId)만은 서버가 아니라 이 기기가 정합니다. PC는 시안, iPad는 노이를 볼 수도 있으니까요.

export type UiMessage = HistoryMessage
// 화면 기록은 서버의 ChatStore와 같은 모양입니다. 그래서 재접속 때 받은 기록을 그대로 씁니다.

export type ThinkingBlock = Extract<HistoryBlock, { type: 'thinking' }> & { startedAt?: number }
// 생각 블록은 화면에서 시작 시각을 덧붙여 초시계를 돌립니다.

export interface AgentChat {
  // 에이전트 하나의 대화 화면 상태입니다.
  messages: UiMessage[]
  busy: boolean
  queued: number
  pendingPermission?: PermissionRequestData // 답을 기다리는 Permission 질문 (교재 10장)
}

const EMPTY_CHAT: AgentChat = { messages: [], busy: false, queued: 0 }

interface AppState {
  connection: ConnectionState
  protocol?: number
  settings?: SettingsState
  chats: Record<string, AgentChat>
  activeAgentId?: string
  lastError?: string

  selectAgent: (agentId: string) => void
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

const ACTIVE_KEY = 'myagent.activeAgent'

export const useApp = create<AppState>((set, get) => {
  // ── 에이전트 하나의 대화를 고치는 작은 도우미들 ──
  // zustand는 새 객체로 바꿔야 화면이 다시 그려집니다. 그래서 고칠 에이전트의 칸만 복사해서 바꿉니다.

  const chatOf = (agentId: string): AgentChat => get().chats[agentId] ?? EMPTY_CHAT

  const patchChat = (agentId: string, change: (c: AgentChat) => Partial<AgentChat>) => {
    const current = chatOf(agentId)
    set({ chats: { ...get().chats, [agentId]: { ...current, ...change(current) } } })
  }

  const updateAssistant = (agentId: string, id: string, change: (a: Assistant) => Assistant) => {
    patchChat(agentId, (c) => {
      const messages = [...c.messages]
      let i = messages.findIndex((m) => m.role === 'assistant' && m.id === id)
      if (i < 0) {
        messages.push({ role: 'assistant', id, blocks: [], usage: [] })
        i = messages.length - 1
      }
      messages[i] = change(messages[i] as Assistant)
      return { messages }
    })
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
    const agentId = (msg.data as Partial<AgentRef> | undefined)?.agentId ?? ''

    switch (msg.type) {
      case MessageType.Welcome:
        set({ protocol: (msg.data as WelcomeData).protocol })
        break

      case MessageType.SettingsState: {
        const settings = msg.data as SettingsState
        // 보던 탭이 없어졌거나 처음이면, 저장해 둔 탭 → 첫 번째 에이전트 순으로 고른다.
        const ids = settings.agents.map((a) => a.id)
        const wanted = get().activeAgentId ?? localStorage.getItem(ACTIVE_KEY) ?? undefined
        set({ settings, activeAgentId: wanted && ids.includes(wanted) ? wanted : ids[0] })
        break
      }

      case MessageType.ChatHistory: {
        const d = msg.data as ChatHistoryData
        patchChat(agentId, () => ({ messages: d.messages, busy: d.busy, queued: d.queued, pendingPermission: d.pendingPermission }))
        break
      }

      case MessageType.PermissionRequest: {
        const d = msg.data as PermissionRequestData
        patchChat(agentId, () => ({ pendingPermission: d }))
        updateAssistant(agentId, d.messageId, (a) => ({
          ...a,
          blocks: [...closeThinking(a.blocks), { type: 'tool', id: d.toolUseId, name: d.name, input: d.input, approval: 'waiting' }],
        }))
        break
      }

      case MessageType.PermissionResolved: {
        // 이 기기든 다른 기기든 누군가 답했다. 대화상자를 닫는다.
        const d = msg.data as PermissionResolvedData
        if (chatOf(agentId).pendingPermission?.toolUseId === d.toolUseId) patchChat(agentId, () => ({ pendingPermission: undefined }))
        break
      }

      case MessageType.ChatStatus: {
        const d = msg.data as ChatStatusData
        patchChat(agentId, () => ({ busy: d.busy, queued: d.queued }))
        break
      }

      case MessageType.ChatUserMessage: {
        const d = msg.data as ChatUserMessageData
        patchChat(agentId, (c) =>
          c.messages.some((m) => m.role === 'user' && m.id === d.id) ? {} : { messages: [...c.messages, { role: 'user', id: d.id, text: d.text }] },
        )
        break
      }

      case MessageType.ChatSystem: {
        const d = msg.data as ChatSystemData
        patchChat(agentId, (c) => ({ messages: [...c.messages, { role: 'system', id: d.id, level: d.level, text: d.text }] }))
        break
      }

      case MessageType.ChatDelta: {
        const d = msg.data as ChatDeltaData
        updateAssistant(agentId, d.messageId, (a) => {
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
        updateAssistant(agentId, d.messageId, (a) => {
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
        const { messageId, agentId: _a, ...line } = msg.data as ChatUsageData
        updateAssistant(agentId, messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), usage: [...a.usage, line] }))
        break
      }

      case MessageType.ChatTurnEnd: {
        const d = msg.data as ChatTurnEndData
        updateAssistant(agentId, d.messageId, (a) => ({ ...a, blocks: closeThinking(a.blocks), stopReason: d.stopReason }))
        break
      }

      case MessageType.Error:
        set({ lastError: (msg.data as ErrorData).message })
        break
    }
  }

  client = new RealtimeClient(defaultSocketUrl(), handle, (connection) => set({ connection }))
  client.start()

  // 지금 보는 에이전트에게 보내는 요청입니다. 모든 에이전트 요청에 agentId를 붙입니다.
  const toActive = (type: string, data: object = {}) => {
    const agentId = get().activeAgentId
    if (agentId) client?.send(type, { agentId, ...data })
  }

  return {
    connection: 'connecting',
    chats: {},
    selectAgent: (agentId) => {
      localStorage.setItem(ACTIVE_KEY, agentId) // 새로 고쳐도 보던 탭으로 돌아오게
      set({ activeAgentId: agentId })
    },
    sendChat: (text) => toActive(MessageType.ChatSend, { text }),
    cancel: () => toActive(MessageType.ChatCancel),
    decide: (decision) => {
      const p = useActiveChat.getState().pendingPermission
      if (p) client?.send(MessageType.PermissionDecide, { agentId: p.agentId, toolUseId: p.toolUseId, decision })
    },
    selectModel: (modelId) => toActive(MessageType.SettingsSelectModel, { modelId }),
    setThinking: (enabled) => toActive(MessageType.SettingsSetThinking, { enabled }),
    setEffort: (effort) => toActive(MessageType.SettingsSetEffort, { effort }),
    setMode: (mode) => toActive(MessageType.SettingsSetMode, { mode }),
    cycleMode: () => toActive(MessageType.SettingsCycleMode),
    clearError: () => set({ lastError: undefined }),
  }
})

// ── 지금 보는 에이전트를 꺼내는 Hook ──
// 부품들은 "어느 에이전트인가"를 몰라도 됩니다. 탭을 바꾸면 이 Hook들이 다른 에이전트의 값을 돌려줍니다.

const useActiveChat = {
  getState: (): AgentChat => {
    const s = useApp.getState()
    return (s.activeAgentId && s.chats[s.activeAgentId]) || EMPTY_CHAT
  },
}

export function useChat(): AgentChat {
  return useApp((s) => (s.activeAgentId && s.chats[s.activeAgentId]) || EMPTY_CHAT)
}

export function useAgentState(): AgentState | undefined {
  return useApp((s) => s.settings?.agents.find((a) => a.id === s.activeAgentId))
}
