import { useEffect, useState } from 'react'
import type { ThinkingBlock as Thinking } from '../../store'

// 생각 블록입니다. 생각하는 동안 초시계가 돌고, 끝나면 걸린 시간을 보여 줍니다. (교재 7.8절 ThinkingBlock)
// 내용은 접혀 있고 눌러서 펼칩니다. 모델이 보내는 건 생각 원문이 아니라 요약입니다.

export function ThinkingBlock({ block }: { block: Thinking }) {
  const running = block.durationMs === undefined
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [running])

  const ms = block.durationMs ?? (block.startedAt ? now - block.startedAt : 0)
  const label = running ? `생각 중… ${(ms / 1000).toFixed(1)}초` : `${(ms / 1000).toFixed(1)}초 동안 생각함`

  return (
    <details className="text-sm text-white/45">
      <summary className="cursor-pointer select-none">{label}</summary>
      <div className="mt-1 whitespace-pre-wrap border-l border-white/15 pl-3">{block.text}</div>
    </details>
  )
}
