import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UiMessage } from '../../store'

// Model의 답 하나입니다. 블록(생각, 글, Tool)을 순서대로 보여 주고, 끝에 Token 사용량을 붙입니다.

type Assistant = Extract<UiMessage, { role: 'assistant' }>

export function AssistantMessage({ message }: { message: Assistant }) {
  const total = message.usage.reduce(
    (a, u) => ({ cost: a.cost + u.costUsd, input: a.input + u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens, output: a.output + u.outputTokens }),
    { cost: 0, input: 0, output: 0 },
  )

  return (
    <div className="flex flex-col gap-2">
      {message.blocks.map((b, i) => {
        switch (b.type) {
          case 'thinking':
            return (
              <details key={i} className="text-sm text-white/45">
                <summary className="cursor-pointer select-none">생각</summary>
                <div className="mt-1 whitespace-pre-wrap border-l border-white/15 pl-3">{b.text}</div>
              </details>
            )
          case 'tool':
            return (
              <details key={i} className="rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-sm">
                <summary className="cursor-pointer select-none">
                  <span className="font-mono text-sky-300">{b.name}</span>{' '}
                  <span className="text-white/50">{b.result === undefined ? '실행 중…' : b.isError ? '실패' : '완료'}</span>
                </summary>
                <div className="mt-1 font-mono text-xs text-white/60 break-all">{b.input}</div>
                {b.result !== undefined && (
                  <div className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-xs text-white/50">{b.result}</div>
                )}
              </details>
            )
          case 'text':
            return (
              <div key={i} className="markdown leading-relaxed">
                <Markdown remarkPlugins={[remarkGfm]}>{b.text}</Markdown>
              </div>
            )
        }
      })}

      {message.error && <div className="text-sm text-red-300">오류: {message.error}</div>}
      {message.stopReason === 'refusal' && <div className="text-sm text-amber-300">안전 정책에 따라 답변이 중단되었습니다.</div>}
      {message.stopReason === 'max_tokens' && <div className="text-sm text-amber-300">답이 길이 한도에 닿아 끊겼습니다.</div>}

      {message.usage.length > 0 && (
        <div className="text-xs text-white/30">
          호출 {message.usage.length}회 · 입력 {total.input.toLocaleString()} · 출력 {total.output.toLocaleString()} Token · 약 ${total.cost.toFixed(4)}
        </div>
      )}
    </div>
  )
}
