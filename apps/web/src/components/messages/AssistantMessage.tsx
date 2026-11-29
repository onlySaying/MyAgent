import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useAgent, type UiMessage } from '../../store'
import { agentStyle } from '../agent-style'
import { ThinkingBlock } from './ThinkingBlock'
import { ToolBlock } from './tools/ToolBlock'

// Model의 답 하나입니다. 블록(생각, 글, Tool)을 순서대로 보여 주고, 끝에 Token 사용량을 붙입니다. (교재 7.6절 AssistantMessage)
// 마크다운은 react-markdown이 그립니다. HTML을 그대로 넣지 않아서 Model의 답에 스크립트가 섞여도 실행되지 않습니다(교재의 XSS 주의).

type Assistant = Extract<UiMessage, { role: 'assistant' }>

export function AssistantMessage({ message }: { message: Assistant }) {
  const total = message.usage.reduce(
    (a, u) => ({
      cost: a.cost + u.costUsd,
      input: a.input + u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
      output: a.output + u.outputTokens,
    }),
    { cost: 0, input: 0, output: 0 },
  )

  const speaker = useAgent(message.agentId)
  const style = agentStyle(message.agentId)

  return (
    <div className={`flex flex-col gap-2 border-l-2 pl-3 ${style.border}`}>
      {(speaker || message.agentId?.startsWith('team:')) && (
        <div className={`text-xs font-semibold ${style.text}`}>{speaker?.name ?? `팀원 ${message.agentId.slice(5)} · 보고`}</div>
      )}
      {/* 화자 이름. 노이와 시안의 말풍선이 한 방에 섞이므로 누가 말하는지 표시한다 */}
      {message.blocks.map((b, i) => {
        switch (b.type) {
          case 'thinking':
            return <ThinkingBlock key={i} block={b} />
          case 'tool':
            return <ToolBlock key={i} block={b} />
          case 'text':
            return (
              <div key={i} className="markdown leading-relaxed">
                <Markdown remarkPlugins={[remarkGfm]}>{b.text}</Markdown>
              </div>
            )
        }
      })}

      {message.usage.length > 0 && (
        <div className="text-xs text-white/30">
          호출 {message.usage.length}회 · 입력 {total.input.toLocaleString()} · 출력 {total.output.toLocaleString()} Token · 약 ${total.cost.toFixed(4)}
        </div>
      )}
    </div>
  )
}
