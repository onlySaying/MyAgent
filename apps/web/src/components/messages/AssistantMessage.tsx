import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useAgent, useApp, type UiMessage } from '../../store'
import { Face } from '../Face'
import { agentStyle } from '../agent-style'
import { ThinkingBlock } from './ThinkingBlock'
import { OfficeResult } from './tools/OfficeResult'
import { MailTaskCard } from './tools/MailTaskCard'
import { RouteResult } from './tools/RouteResult'
import { ToolBlock } from './tools/ToolBlock'

// Model의 답 하나입니다. (교재 7.6절 AssistantMessage)
// 메신저 모양: 왼쪽에 그 말을 할 때의 표정 얼굴, 위에 이름, 글은 말풍선, 도구는 말풍선 아래 한 줄 칩.
// 같은 화자가 연달아 말하면(continued) 얼굴·이름을 생략해 한 사람의 말로 묶는다.
// 생각 블록과 Token·비용 줄은 개발자 보기에서만 보인다(평소 대화에는 방해만 돼서).
// 마크다운은 react-markdown이 그립니다. HTML을 그대로 넣지 않아서 Model의 답에 스크립트가 섞여도 실행되지 않습니다(교재의 XSS 주의).

type Assistant = Extract<UiMessage, { role: 'assistant' }>

export function AssistantMessage({ message, continued = false }: { message: Assistant; continued?: boolean }) {
  const devView = useApp((s) => s.devView)
  const speaker = useAgent(message.agentId)
  const style = agentStyle(message.agentId)
  const name = speaker?.name ?? (message.agentId?.startsWith('team:') ? `팀원 ${message.agentId.slice(5)} · 보고` : undefined)

  const blocks = devView ? message.blocks : message.blocks.filter((b) => b.type !== 'thinking')
  if (blocks.length === 0 && !devView) return null // 생각만 하고 아직 아무 말도 안 한 말풍선은 "입력 중" 표시가 대신한다

  const total = message.usage.reduce(
    (a, u) => ({
      cost: a.cost + u.costUsd,
      input: a.input + u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
      output: a.output + u.outputTokens,
    }),
    { cost: 0, input: 0, output: 0 },
  )

  return (
    <div className={`flex gap-2 ${continued ? '-mt-2' : ''}`}>
      <div className="w-9 shrink-0">{!continued && <Face agentId={message.agentId} expression={message.expression} name={name} size={36} />}</div>
      <div className="flex min-w-0 max-w-[85%] flex-col items-start gap-1.5">
        {!continued && name && <div className={`text-xs font-semibold ${style.text}`}>{name}</div>}
        {blocks.map((b, i) => {
          switch (b.type) {
            case 'thinking':
              return <ThinkingBlock key={i} block={b} />
            case 'tool':
              // office(PPT·Excel 등)는 결과 카드(미리보기·받기)를 칩 아래에 바로 보여 준다
              // route(동선)는 경로를 그린 지도 카드
              return b.name === 'office' || b.name === 'route' || b.name === 'mail_task' ? (
                <div key={i} className="flex w-full flex-col items-start gap-1.5">
                  <ToolBlock block={b} />
                  {b.name === 'mail_task' ? <MailTaskCard block={b} /> : b.name === 'office' ? <OfficeResult block={b} /> : <RouteResult block={b} />}
                </div>
              ) : (
                <ToolBlock key={i} block={b} />
              )
            case 'text':
              return (
                <div key={i} data-platform className="markdown max-w-full rounded-2xl rounded-tl-sm bg-white/[0.07] px-3.5 py-2 leading-relaxed">
                  <Markdown remarkPlugins={[remarkGfm]}>{b.text}</Markdown>
                </div>
              )
          }
        })}
        {devView && message.usage.length > 0 && (
          <div className="text-xs text-white/30">
            호출 {message.usage.length}회 · 입력 {total.input.toLocaleString()} · 출력 {total.output.toLocaleString()} Token · 약 ${total.cost.toFixed(4)}
          </div>
        )}
      </div>
    </div>
  )
}
