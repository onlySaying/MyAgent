import { useEffect, useRef } from 'react'
import { useApp } from '../../store'
import { AssistantMessage } from './AssistantMessage'
import { EmptyState } from './EmptyState'

// 대화 목록입니다. 새 조각이 오면 맨 아래로 따라 내려갑니다. (교재 6.4절 ChatMessages)

export function ChatMessages() {
  const messages = useApp((s) => s.messages)
  const busy = useApp((s) => s.busy)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  return (
    <main className="flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
        {messages.length === 0 && <EmptyState />}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={`u-${m.id}`} className="self-end max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-sky-700/40 px-4 py-2">
              {m.text}
            </div>
          ) : (
            <AssistantMessage key={`a-${m.id}`} message={m} />
          ),
        )}

        {busy && <div className="text-sm text-white/40">응답을 만드는 중…</div>}
        <div ref={bottom} />
      </div>
    </main>
  )
}
