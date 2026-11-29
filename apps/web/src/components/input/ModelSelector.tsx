import { useAgent, useApp } from '../../store'

// Model 선택기입니다. (교재 6.7절 ModelSelector)
// 12장부터 Model은 에이전트마다 따로 고르므로 agentId를 받습니다(노이는 Sonnet, 시안은 Opus처럼).
// 고르면 서버에 요청만 보내고, 화면은 서버가 방송한 settings.state로 바뀝니다.

export function ModelSelector({ agentId }: { agentId: string }) {
  const models = useApp((s) => s.settings?.models)
  const agent = useAgent(agentId)
  const selectModel = useApp((s) => s.selectModel)
  if (!models || !agent) return null

  const current = models.find((m) => m.id === agent.modelId)

  return (
    <select
      className="rounded-md border border-white/15 bg-[#151820] px-2 py-1 text-xs"
      value={agent.modelId}
      title={current?.description}
      onChange={(e) => selectModel(agentId, e.target.value)}
    >
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.displayName}
        </option>
      ))}
    </select>
  )
}
