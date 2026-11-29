import type { EffortName } from '@myagent/protocol'
import { useAgent, useApp } from '../../store'

// Effort Level 선택기입니다. (교재 6.9절 EffortLevelSelector) 에이전트마다 따로입니다.
// 서버가 보낸 usableEfforts에 없는 단계는 끕니다(예: Sonnet에서 생각을 끄면 high까지만).

const LABEL: Record<EffortName, string> = { low: '낮음', medium: '보통', high: '높음', extrahigh: '매우 높음', max: '최대' }

export function EffortLevelSelector({ agentId }: { agentId: string }) {
  const models = useApp((s) => s.settings?.models)
  const agent = useAgent(agentId)
  const setEffort = useApp((s) => s.setEffort)
  if (!models || !agent) return null

  const model = models.find((m) => m.id === agent.modelId)
  if (!model || model.efforts.length === 0) return null

  return (
    <div className="flex overflow-hidden rounded-md border border-white/15 text-xs">
      {model.efforts.map((e) => {
        const usable = agent.usableEfforts.includes(e)
        const active = agent.effort === e
        return (
          <button
            key={e}
            className={`px-2 py-1 ${active ? 'bg-sky-600/60 text-white' : 'text-white/60 hover:bg-white/10'} disabled:opacity-25`}
            disabled={!usable}
            onClick={() => setEffort(agentId, e)}
          >
            {LABEL[e]}
          </button>
        )
      })}
    </div>
  )
}
