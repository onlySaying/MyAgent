import { useEffect, useRef } from 'react'
import { useApp, type UiMessage } from '../../store'
import { Face } from '../Face'
import { EmptyState } from './EmptyState'
import { MessageBubble } from './MessageBubble'

// 대화 목록입니다. (교재 7.5절 ChatMessages)
// 새 조각이 오면 맨 아래로 따라가되, 사용자가 위로 올려 읽는 중이면 끌어내리지 않습니다.
// 답을 기다리는 동안은 "응답을 만드는 중…" 대신 메신저처럼 그 캐릭터 얼굴 + 점 세 개.

const visible = (m: UiMessage | undefined, devView: boolean) =>
  m?.role === 'assistant' && (devView || m.blocks.some((b) => b.type !== 'thinking'))

export function ChatMessages() {
  const messages = useApp((s) => s.messages)
  const busy = useApp((s) => s.busy)
  const queued = useApp((s) => s.queued)
  const devView = useApp((s) => s.devView)
  const agents = useApp((s) => s.settings?.agents)
  const scroller = useRef<HTMLElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages, busy])

  // 점 세 개를 띄울지, 누구 얼굴로 띄울지. 말풍선에 글이 흐르는 중이면 그 말풍선이 곧 "말하는 중"이라 띄우지 않는다
  const last = messages.at(-1)
  const open = last?.role === 'assistant' && !last.stopReason ? last : undefined
  const typingAs = busy && (!open || open.blocks.at(-1)?.type !== 'text') ? (open?.agentId ?? '') : undefined

  return (
    <main
      ref={scroller}
      className="flex-1 overflow-y-auto overscroll-contain"
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 // 바닥 근처에 있을 때만 따라간다
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 py-4">
        {messages.length === 0 && <EmptyState />}
        {messages.map((m, i) => {
          const prev = messages[i - 1]
          const continued = m.role === 'assistant' && visible(prev, devView) && prev.role === 'assistant' && prev.agentId === m.agentId
          return <MessageBubble key={`${m.role}-${m.id}`} message={m} continued={continued} />
        })}

        {typingAs !== undefined && (
          <div className="flex items-center gap-2" aria-label="답을 쓰는 중">
            <div className="flex w-9 shrink-0">
              {typingAs ? (
                <Face agentId={typingAs} size={36} />
              ) : (
                agents?.map((a, j) => <Face key={a.id} agentId={a.id} size={24} className={j > 0 ? '-ml-3 mt-3' : ''} />)
              )}
            </div>
            <div className="flex gap-1 rounded-2xl rounded-tl-sm bg-white/[0.07] px-3.5 py-3">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-white/70" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-white/70" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-white/70" />
            </div>
            {queued > 0 && <span className="text-xs text-white/40">보낼 차례 기다리는 메시지 {queued}개</span>}
          </div>
        )}
      </div>
    </main>
  )
}
