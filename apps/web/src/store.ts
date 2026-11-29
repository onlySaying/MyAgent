import {
  MessageType,
  type ChatDeltaData,
  type ChatHistoryData,
  type ChatStatusData,
  type ChatToolData,
  type ChatTurnEndData,
  type ChatUsageData,
  type ChatUserMessageData,
  type EffortName,
  type ErrorData,
  type HistoryBlock,
  type ServerEnvelope,
  type SettingsState,
  type WelcomeData,
} from '@myagent/protocol'
import { create } from 'zustand'
import { RealtimeClient, defaultSocketUrl, type ConnectionState } from './net/realtime-client'

// 화면 전체가 함께 보는 상태입니다(zustand).
// 상태를 바꾸는 건 서버뿐이고, 화면은 서버가 보낸 메시지로 이 상태를 고칩니다(서버 권위).
// 사용자가 버튼을 누르면 서버에 "바꿔 달라"는 메시지만 보내고, 실제 변화는 서버의 방송으로 돌아옵니다.

export interface UsageLine {
  model: string
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  costUsd: number
}

export type UiMessage =
  | { role: 'user'; id: string; text: string }
  | { role: 'assistant'; id: string; blocks: HistoryBlock[]; usage: UsageLine[]; stopReason?: string; error?: string }

interface AppState {
  connection: ConnectionState
  protocol?: number
  settings?: SettingsState
  messages: UiMessage[]
  busy: boolean
  lastError?: string

  // 서버에 보내는 요청들
  sendChat: (text: string) => void
  selectModel: (modelId: string) => void
  setThinking: (enabled: boolean) => void
  setEffort: (effort: EffortName) => void
  clearError: () => void
}

let client: RealtimeClient | undefined

export const useApp = create<AppState>((set, get) => {
  const assistant = (messages: UiMessage[], id: string) => {
    // 그 사용자 메시지에 대한 assistant 메시지를 찾고, 없으면 만든다.
    let m = messages.find((x): x is Extract<UiMessage, { role: 'assistant' }> => x.role === 'assistant' && x.id === id)
    if (!m) {
      m = { role: 'assistant', id, blocks: [], usage: [] }
      messages.push(m)
    }
    return m
  }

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
        set({
          busy: d.busy,
          messages: d.messages.map((m) => (m.role === 'user' ? m : { ...m, usage: [] })),
        })
        break
      }

      case MessageType.ChatStatus:
        set({ busy: (msg.data as ChatStatusData).busy })
        break

      case MessageType.ChatUserMessage: {
        const d = msg.data as ChatUserMessageData
        if (!get().messages.some((m) => m.role === 'user' && m.id === d.id))
          set({ messages: [...get().messages, { role: 'user', id: d.id, text: d.text }] })
        break
      }

      case MessageType.ChatDelta: {
        const d = msg.data as ChatDeltaData
        const messages = [...get().messages]
        const a = assistant(messages, d.messageId)
        const last = a.blocks.at(-1)
        // 같은 종류 조각이 이어지면 마지막 블록에 붙이고, 아니면 새 블록을 연다
        if (last && last.type === d.kind) a.blocks = [...a.blocks.slice(0, -1), { ...last, text: last.text + d.text }]
        else a.blocks = [...a.blocks, { type: d.kind, text: d.text }]
        set({ messages })
        break
      }

      case MessageType.ChatTool: {
        const d = msg.data as ChatToolData
        const messages = [...get().messages]
        const a = assistant(messages, d.messageId)
        if (d.phase === 'start') a.blocks = [...a.blocks, { type: 'tool', id: d.toolUseId, name: d.name, input: d.input ?? '' }]
        else
          a.blocks = a.blocks.map((b) =>
            b.type === 'tool' && b.id === d.toolUseId ? { ...b, result: d.result, isError: d.isError } : b,
          )
        set({ messages })
        break
      }

      case MessageType.ChatUsage: {
        const d = msg.data as ChatUsageData
        const messages = [...get().messages]
        const a = assistant(messages, d.messageId)
        a.usage = [...a.usage, d]
        set({ messages })
        break
      }

      case MessageType.ChatTurnEnd: {
        const d = msg.data as ChatTurnEndData
        const messages = [...get().messages]
        const a = assistant(messages, d.messageId)
        a.stopReason = d.stopReason
        a.error = d.error
        set({ messages })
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
    sendChat: (text) => client?.send(MessageType.ChatSend, { text }),
    selectModel: (modelId) => client?.send(MessageType.SettingsSelectModel, { modelId }),
    setThinking: (enabled) => client?.send(MessageType.SettingsSetThinking, { enabled }),
    setEffort: (effort) => client?.send(MessageType.SettingsSetEffort, { effort }),
    clearError: () => set({ lastError: undefined }),
  }
})
