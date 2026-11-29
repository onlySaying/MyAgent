import { useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../../store'
import { EffortLevelSelector } from './EffortLevelSelector'
import { ModelSelector } from './ModelSelector'
import { ThinkingToggle } from './ThinkingToggle'

// 입력 영역입니다. Enter로 보내고 Shift+Enter로 줄을 바꿉니다. (교재 6.4·6.7~6.9절 ChatInput)
// 아래 줄에 Model 선택기, 생각 토글, Effort 선택기가 붙습니다.

export function ChatInput() {
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const sendChat = useApp((s) => s.sendChat)
  const busy = useApp((s) => s.busy)
  const connected = useApp((s) => s.connection === 'open')
  const canSend = connected && !busy && text.trim().length > 0

  const send = () => {
    if (!canSend) return
    sendChat(text.trim())
    setText('')
    area.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 입력 중(조합 중)에 누른 Enter는 글자를 확정하는 Enter라서 보내면 안 된다.
    // 교재 6.4절이 JS Interop으로 풀던 문제를 여기서는 isComposing 한 줄로 막는다.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="border-t border-white/10 px-4 py-3">
      <div className="mx-auto w-full max-w-3xl rounded-2xl border border-white/15 bg-white/5 p-2">
        <textarea
          ref={area}
          className="max-h-48 min-h-[44px] w-full resize-none bg-transparent px-2 py-1.5 outline-none placeholder:text-white/30"
          placeholder={connected ? '메시지를 입력하세요' : '서버에 연결하는 중…'}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-2">
            <ModelSelector />
            <ThinkingToggle />
            <EffortLevelSelector />
          </div>
          <button
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium disabled:opacity-30"
            disabled={!canSend}
            onClick={send}
          >
            보내기
          </button>
        </div>
      </div>
    </div>
  )
}
