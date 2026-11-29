import type { SystemLevel } from '@myagent/protocol'

// 시스템 안내입니다. 오류, 중지 알림처럼 Model의 답이 아닌 것을 보여 줍니다. (교재 7.7절 SystemMessage)

export function SystemMessage({ level, text }: { level: SystemLevel; text: string }) {
  const style = level === 'error' ? 'border-red-500/30 bg-red-950/40 text-red-200' : 'border-white/10 bg-white/5 text-white/60'
  return <div className={`self-center rounded-lg border px-3 py-1.5 text-sm ${style}`}>{text}</div>
}
