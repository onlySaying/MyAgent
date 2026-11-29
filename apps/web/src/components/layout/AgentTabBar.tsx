import { useApp } from '../../store'
import { agentStyle } from '../agent-style'

// 대화방 막대입니다. 방에 있는 에이전트와 각자의 Model을 보여 줍니다. (교재 6.4·8.3절 AgentTabBar)
// 12장 처음에는 노이·시안 탭이 따로였지만, 둘이 한 방에서 주고받도록 방 하나로 바꿨습니다.
// 첫 번째 에이전트(노이)가 진행자라서 사용자 메시지를 받습니다.

export function AgentTabBar() {
  const agents = useApp((s) => s.settings?.agents)
  const models = useApp((s) => s.settings?.models)
  const workspace = useApp((s) => s.settings?.workspace)

  return (
    <nav className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-1.5">
      <div className="flex items-center gap-4 text-sm">
        {agents?.map((a, i) => (
          <span key={a.id} className="flex items-center gap-1.5" title={i === 0 ? '진행자: 사용자 메시지를 받습니다' : '진행자가 일을 맡깁니다'}>
            <span className={`h-2 w-2 rounded-full ${agentStyle(a.id).dot}`} />
            <span className={agentStyle(a.id).text}>{a.name}</span>
            <span className="text-xs text-white/30">{models?.find((m) => m.id === a.modelId)?.displayName}</span>
          </span>
        ))}
      </div>
      {workspace && (
        <span className="truncate text-xs text-white/30" title="작업 폴더">
          {workspace}
        </span>
      )}
    </nav>
  )
}
