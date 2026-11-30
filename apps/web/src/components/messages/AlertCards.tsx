import { useApp } from '../../store'

// 일정·할 일 알림 카드입니다. 대화 목록 맨 아래에 뜬다(노이가 띠에서 뛰어다니며 알리는 것과 함께).
//   할 일: [완료] [10분 뒤]   일정: [확인] [10분 뒤]
// [완료]는 Google Tasks에서 완료 처리(서버가 직접), [10분 뒤]는 서버가 10분 뒤에 다시 알린다. 어느 기기에서 눌러도 모든 기기의 카드가 닫힌다.

export function AlertCards() {
  const alerts = useApp((s) => s.alerts)
  const act = useApp((s) => s.actReminder)
  const dismiss = useApp((s) => s.dismissAlert)
  if (alerts.length === 0) return null
  return (
    <>
      {alerts.map((a) => {
        const label = a.kind === 'event' ? '일정' : '할 일'
        const time = new Date(a.at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
        return (
          <div key={a.id} data-platform className="self-center w-full max-w-sm rounded-2xl border border-amber-300/30 bg-amber-950/30 p-3" role="alert">
            <div className="flex items-start gap-2">
              <span className="text-xl leading-none">⏰</span>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-amber-200/80">
                  {a.when === 'soon' ? `${a.minutes}분 뒤` : '지금'} · {label} · {time}
                </div>
                <div className="truncate font-semibold">{a.title}</div>
              </div>
              <button className="text-white/40 hover:text-white" onClick={() => dismiss(a.id)} aria-label="닫기">✕</button>
            </div>
            <div className="mt-2.5 flex gap-2">
              {a.kind === 'task' ? (
                <button className="flex-1 rounded-lg bg-amber-500/80 px-3 py-1.5 text-sm font-medium text-black hover:bg-amber-400" onClick={() => act(a.id, 'done')}>
                  완료
                </button>
              ) : (
                <button className="flex-1 rounded-lg bg-amber-500/80 px-3 py-1.5 text-sm font-medium text-black hover:bg-amber-400" onClick={() => dismiss(a.id)}>
                  확인
                </button>
              )}
              <button className="flex-1 rounded-lg border border-white/20 px-3 py-1.5 text-sm hover:bg-white/10" onClick={() => act(a.id, 'snooze')}>
                10분 뒤
              </button>
            </div>
          </div>
        )
      })}
    </>
  )
}
