import { useApp } from '../../store'

// 에이전트 탭입니다. 지금은 하나뿐이고, 18장(Agent Team)에서 팀원 탭이 늘어납니다. (교재 6.4·8.3절 AgentTabBar)
// 노이·시안 단계에서는 여기에 "노이", "시안" 탭이 생깁니다.

export function AgentTabBar() {
  const name = useApp((s) => s.settings?.profile.name ?? 'MyAgent')
  const workspace = useApp((s) => s.settings?.workspace)

  return (
    <nav className="flex items-center justify-between gap-1 border-b border-white/10 px-4">
      <span className="border-b-2 border-sky-400 px-3 py-1.5 text-sm font-medium">{name}</span>
      {workspace && (
        <span className="truncate text-xs text-white/30" title="작업 폴더">
          {workspace}
        </span>
      )}
    </nav>
  )
}
