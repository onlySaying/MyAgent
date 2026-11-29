import { useApp } from '../../store'

// 에이전트 탭입니다. (교재 6.4·8.3절 AgentTabBar, 12장에서 노이·시안 두 탭으로)
// 탭은 settings.json의 agents 순서대로 그립니다. 고른 탭은 이 기기에만 해당합니다(서버에 보내지 않음).
// 다른 탭의 에이전트가 일하는 중이거나 허락을 기다리면 점으로 알려 줍니다.

const ACCENT: Record<string, string> = { noi: 'border-pink-400', sian: 'border-cyan-400' }

export function AgentTabBar() {
  const agents = useApp((s) => s.settings?.agents)
  const activeId = useApp((s) => s.activeAgentId)
  const chats = useApp((s) => s.chats)
  const selectAgent = useApp((s) => s.selectAgent)
  const workspace = useApp((s) => s.settings?.workspace)

  return (
    <nav className="flex items-center justify-between gap-1 border-b border-white/10 px-4">
      <div className="flex items-center gap-1">
        {agents?.map((a) => {
          const chat = chats[a.id]
          const active = a.id === activeId
          return (
            <button
              key={a.id}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-sm ${
                active ? `${ACCENT[a.id] ?? 'border-sky-400'} font-medium text-white` : 'border-transparent text-white/50 hover:text-white/80'
              }`}
              onClick={() => selectAgent(a.id)}
            >
              {a.name}
              {chat?.pendingPermission ? (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="허락을 기다리는 중" />
              ) : chat?.busy ? (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" title="응답을 만드는 중" />
              ) : null}
            </button>
          )
        })}
      </div>
      {workspace && (
        <span className="truncate text-xs text-white/30" title="작업 폴더">
          {workspace}
        </span>
      )}
    </nav>
  )
}
