import { useAgent, useApp } from '../../store'

// 생각(Thinking) 토글입니다. (교재 6.8절 ThinkingToggle) 에이전트마다 따로입니다.
// 생각을 끌 수 없는 Model(Opus 5.5, Fable 5.2)이면 켜진 채로 잠깁니다.

export function ThinkingToggle({ agentId }: { agentId: string }) {
  const models = useApp((s) => s.settings?.models)
  const agent = useAgent(agentId)
  const setThinking = useApp((s) => s.setThinking)
  if (!models || !agent) return null

  const model = models.find((m) => m.id === agent.modelId)
  const locked = model?.thinking === 'alwaysOn'
  const on = agent.thinkingEnabled

  return (
    <button
      className={`rounded-md border px-2 py-1 text-xs ${on ? 'border-sky-500/60 text-sky-300' : 'border-white/15 text-white/50'} disabled:opacity-60`}
      disabled={locked}
      title={locked ? '이 Model은 생각을 끌 수 없습니다. 양은 Effort로 조절합니다.' : '생각 켜기/끄기'}
      onClick={() => setThinking(agentId, !on)}
    >
      생각 {on ? '켬' : '끔'}
    </button>
  )
}
