import { useApp } from '../../store'

// 생각(Thinking) 토글입니다. (교재 6.8절 ThinkingToggle)
// 생각을 끌 수 없는 Model(Opus 5.5, Fable 5.2)이면 켜진 채로 잠깁니다.

export function ThinkingToggle() {
  const settings = useApp((s) => s.settings)
  const setThinking = useApp((s) => s.setThinking)
  if (!settings) return null

  const model = settings.models.find((m) => m.id === settings.modelId)
  const locked = model?.thinking === 'alwaysOn'
  const on = settings.thinkingEnabled

  return (
    <button
      className={`rounded-md border px-2 py-1 text-xs ${on ? 'border-sky-500/60 text-sky-300' : 'border-white/15 text-white/50'} disabled:opacity-60`}
      disabled={locked}
      title={locked ? '이 Model은 생각을 끌 수 없습니다. 양은 Effort로 조절합니다.' : '생각 켜기/끄기'}
      onClick={() => setThinking(!on)}
    >
      생각 {on ? '켬' : '끔'}
    </button>
  )
}
