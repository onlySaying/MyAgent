import { useApp } from '../../store'

// 맨 위 막대입니다. 이름, 연결 상태, 설정 버튼. (교재 6.4·6.5절 Header)

const STATE_LABEL = { open: '연결됨', connecting: '연결 중', closed: '끊김' } as const
const STATE_COLOR = { open: 'bg-emerald-400', connecting: 'bg-amber-400', closed: 'bg-red-500' } as const

export function Header({ onOpenSettings }: { onOpenSettings: () => void }) {
  const connection = useApp((s) => s.connection)
  const name = useApp((s) => s.settings?.profile.name ?? 'MyAgent')
  // 이름은 작업 폴더 settings.json의 프로필에서 온다(교재 8.3절). 작업 폴더를 바꾸면 화면 이름도 바뀐다.

  return (
    <header className="flex items-center justify-between border-b border-white/10 px-4 py-2">
      <div className="flex items-center gap-3">
        <span className="text-lg font-bold tracking-tight">{name}</span>
        <span className="flex items-center gap-1.5 text-xs text-white/60">
          <span className={`h-2 w-2 rounded-full ${STATE_COLOR[connection]}`} />
          {STATE_LABEL[connection]}
        </span>
      </div>
      <button
        className="rounded-md px-2 py-1 text-sm text-white/70 hover:bg-white/10 hover:text-white"
        onClick={onOpenSettings}
      >
        설정
      </button>
    </header>
  )
}
