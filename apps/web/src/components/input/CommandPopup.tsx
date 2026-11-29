import type { CommandInfo } from '@myagent/protocol'

// Command 팝업입니다. 입력창에 /를 치면 Command 목록이 뜹니다. (교재 13.6절)
// 목록은 서버가 settings.state에 담아 보낸 것을 씁니다. 새 Command를 서버에 등록하면 화면 코드는 고치지 않아도 여기 나타납니다.
//   ↑↓ 고르기 · Enter 바로 실행 · Tab 이름만 채우기(뒤에 지시를 붙일 때) · Esc 닫기

export function matchCommands(text: string, commands: CommandInfo[] | undefined): CommandInfo[] {
  // "/co" → /compact. 이름을 치는 중일 때(/로 시작하고 아직 띄어쓰기가 없을 때)만 보여 줍니다.
  if (!commands || !text.startsWith('/') || /\s/.test(text)) return []
  const typed = text.toLowerCase()
  return commands.filter((c) => c.name.toLowerCase().startsWith(typed))
}

export function CommandPopup({ items, selected, onPick }: { items: CommandInfo[]; selected: number; onPick: (c: CommandInfo) => void }) {
  if (items.length === 0) return null
  return (
    <ul className="mb-2 overflow-hidden rounded-xl border border-white/15 bg-[#151820] text-sm shadow-lg">
      {items.map((c, i) => (
        <li
          key={c.name}
          className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${i === selected ? 'bg-sky-600/30' : 'hover:bg-white/5'}`}
          onMouseDown={(e) => {
            e.preventDefault() // 입력창 focus를 잃지 않게
            onPick(c)
          }}
        >
          <span className="w-4 text-center text-white/50">{c.icon}</span>
          <span className="font-mono text-sky-300">{c.name}</span>
          <span className="truncate text-white/50">{c.description}</span>
        </li>
      ))}
    </ul>
  )
}
