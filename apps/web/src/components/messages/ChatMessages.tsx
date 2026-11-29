import { useEffect, useRef } from 'react'
import { useApp } from '../../store'
import { EmptyState } from './EmptyState'
import { MessageBubble } from './MessageBubble'

// 대화 목록입니다. (교재 7.5절 ChatMessages)
// 새 조각이 오면 맨 아래로 따라가되, 사용자가 위로 올려 읽는 중이면 끌어내리지 않습니다.

export function ChatMessages() {
  const messages = useApp((s) => s.messages)
  const busy = useApp((s) => s.busy)
  const queued = useApp((s) => s.queued)
  const scroller = useRef<HTMLElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages])

  return (
    <main
      ref={scroller}
      className="flex-1 overflow-y-auto"
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 // 바닥 근처에 있을 때만 따라간다
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
        {messages.length === 0 && <EmptyState />}
        {messages.map((m) => (
          <MessageBubble key={`${m.role}-${m.id}`} message={m} />
        ))}

        {busy && (
          <div className="flex items-center gap-2 text-sm text-white/40">
            <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
            응답을 만드는 중…{queued > 0 && ` (대기 ${queued}개)`}
          </div>
        )}
      </div>
    </main>
  )
}
