import { useState } from 'react'
import { useApp } from '../../store'
import { setVoiceEnabled, voiceEnabled } from '../../voice-player'
import { Face } from '../Face'

// 맨 위 막대입니다. (교재 6.4·6.5절 Header)
// 메신저처럼 한 줄: 두 얼굴 + 이름 + 지금 상태 + 설정. 휴대폰 375px에도 한 줄로 들어가게.
// 연결 상태는 끊겼을 때만 아래 띠로 알린다. 접속 기기 목록은 넓은 화면(PC)에서만.

const KIND_ICON = { pc: '🖥', tablet: '▭', phone: '📱', other: '•' } as const

export function Header({ onOpenSettings }: { onOpenSettings: () => void }) {
  const connection = useApp((s) => s.connection)
  const devices = useApp((s) => s.devices)
  const agents = useApp((s) => s.settings?.agents)
  const status = useStatus()
  const myId = localStorage.getItem('myagent.deviceId')
  const [voice, setVoice] = useState(voiceEnabled)

  return (
    <>
      <header className="flex items-center gap-2 border-b border-white/10 px-3 py-2" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <div className="flex items-center">
          {agents?.map((a, i) => (
            <Face key={a.id} agentId={a.id} name={a.name} size={30} className={i > 0 ? '-ml-2.5 ring-2 ring-[#0f1115]' : ''} />
          ))}
        </div>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold">{agents?.map((a) => a.name).join('·') || '노이·시안'}</span>
          <span className="flex items-center gap-1 text-xs text-white/50">
            <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </span>
        </div>
        {devices.length > 1 && (
          // 실시간 동기화 B단계: 지금 붙어 있는 기기. 이 기기는 밝게. 좁은 화면에서는 숨긴다
          <span className="ml-2 hidden items-center gap-1.5 text-xs text-white/50 sm:flex" title="접속 중인 기기">
            {devices.map((d) => (
              <span key={d.id} className={`rounded-full border px-2 py-0.5 ${d.id === myId ? 'border-white/30 text-white/80' : 'border-white/10'}`}>
                {KIND_ICON[d.kind]} {d.name}
              </span>
            ))}
          </span>
        )}
        <a href="/workboard" className="ml-auto rounded-md px-2 py-1 text-sm text-sky-200 hover:bg-white/10">공유 작업</a>
        <button
          className="flex h-9 w-9 items-center justify-center rounded-full text-lg text-white/70 hover:bg-white/10 hover:text-white"
          onClick={() => {
            setVoiceEnabled(!voice)
            setVoice(!voice)
          }}
          aria-label={voice ? '목소리 끄기' : '목소리 켜기'}
          title={voice ? '목소리 끄기 (이 기기)' : '목소리 켜기 (이 기기)'}
        >
          {voice ? '🔊' : '🔇'}
        </button>
        <button
          className="flex h-9 w-9 items-center justify-center rounded-full text-lg text-white/70 hover:bg-white/10 hover:text-white"
          onClick={onOpenSettings}
          aria-label="설정"
          title="설정"
        >
          ⚙
        </button>
      </header>
      {connection !== 'open' && (
        <div className={`px-3 py-1 text-center text-xs ${connection === 'closed' ? 'bg-red-950/70 text-red-200' : 'bg-amber-950/60 text-amber-200'}`}>
          {connection === 'closed' ? '서버와 연결이 끊겼어요. 다시 연결하는 중…' : '서버에 연결하는 중…'}
        </div>
      )}
    </>
  )
}

// 지금 누가 무엇을 하는지. 답을 만드는 중이면 마지막 말풍선의 화자와, 그 말풍선의 마지막 블록으로 판단한다
function useStatus(): { dot: string; label: string } {
  const busy = useApp((s) => s.busy)
  const last = useApp((s) => s.messages.at(-1))
  const agents = useApp((s) => s.settings?.agents)
  if (!busy) return { dot: 'bg-emerald-400', label: '대기 중' }
  if (last?.role === 'assistant' && !last.stopReason) {
    const name = agents?.find((a) => a.id === last.agentId)?.name ?? '누군가'
    const tail = last.blocks.at(-1)
    if (tail?.type === 'tool') return { dot: 'bg-amber-400 animate-pulse', label: `${name} 일하는 중` }
    return { dot: 'bg-sky-400 animate-pulse', label: tail?.type === 'text' ? `${name} 말하는 중` : `${name} 생각하는 중` }
  }
  return { dot: 'bg-sky-400 animate-pulse', label: '생각하는 중' }
}
