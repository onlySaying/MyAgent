import { useApp } from '../../store'
import { agentStyle } from '../agent-style'

// 대화방 막대입니다. 방에 있는 에이전트와 각자의 Model을 보여 줍니다. (교재 6.4·8.3절 AgentTabBar)
// 12장 처음에는 노이·시안 탭이 따로였지만, 둘이 한 방에서 주고받도록 방 하나로 바꿨습니다.
// 누가 말할지는 서버의 감독(TurnDirector)이 정합니다.
// 교재 18장: 팀이 있으면 "대화방" 옆에 Teammate 탭이 생깁니다. 누르면 그 Teammate 서버의 화면을 iframe으로 봅니다.

const STATUS: Record<string, { dot: string; label: string }> = {
  starting: { dot: 'bg-amber-400 animate-pulse', label: '시작 중' },
  working: { dot: 'bg-sky-400 animate-pulse', label: '일하는 중' },
  idle: { dot: 'bg-emerald-400', label: '대기' },
  exited: { dot: 'bg-white/30', label: '종료' },
}

export function AgentTabBar() {
  const agents = useApp((s) => s.settings?.agents)
  const models = useApp((s) => s.settings?.models)
  const workspace = useApp((s) => s.settings?.workspace)
  const team = useApp((s) => s.settings?.team)
  const view = useApp((s) => s.view)
  const setView = useApp((s) => s.setView)

  return (
    <nav className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-1.5">
      {team && (
        <div className="flex items-center gap-1 text-xs">
          <button
            className={`rounded px-2 py-1 ${view === 'room' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white'}`}
            onClick={() => setView('room')}
          >
            대화방
          </button>
          <span className="px-1 text-white/30">팀 {team.name}</span>
          {team.members.map((m) => (
            <button
              key={m.name}
              className={`flex items-center gap-1.5 rounded px-2 py-1 ${view === m.name ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white'}`}
              title={`${STATUS[m.status]?.label} · ${m.model} · :${m.port}`}
              onClick={() => setView(m.name)}
              disabled={m.status === 'exited'}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${STATUS[m.status]?.dot}`} />
              {m.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-4 text-sm">
        {agents?.map((a, i) => (
          <span key={a.id} className="flex items-center gap-1.5" title={i === 0 ? '진행자' : undefined}>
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
