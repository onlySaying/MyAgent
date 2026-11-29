// 에이전트 탭입니다. 지금은 하나뿐이고, 18장(Agent Team)에서 팀원 탭이 늘어납니다. (교재 6.4절 AgentTabBar)
// 노이·시안 단계에서는 여기에 "노이", "시안" 탭이 생깁니다.

export function AgentTabBar() {
  return (
    <nav className="flex gap-1 border-b border-white/10 px-4">
      <span className="border-b-2 border-sky-400 px-3 py-1.5 text-sm font-medium">MyAgent</span>
    </nav>
  )
}
