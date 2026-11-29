import { useAgent } from '../../store'

// Context 사용률 미터입니다. (교재 16.2절 ContextMeter)
// 평소에는 사용률과 얇은 막대만, 마우스를 올리면 항목별 크기가 뜹니다.
// 에이전트마다 Model과 대화 기록이 달라서 노이·시안 미터가 따로 있습니다.
// 40% 이하 녹색, 70% 이하 주황, 넘으면 빨강. 주황·빨강이면 /compact를 쓸 때입니다(우리는 자동 요약이 없다).

const fmt = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString())

export function ContextMeter({ agentId }: { agentId: string }) {
  const agent = useAgent(agentId)
  const c = agent?.context
  if (!c) return null

  const percent = c.window > 0 ? (c.total / c.window) * 100 : 0
  const color = percent <= 40 ? 'text-emerald-400' : percent <= 70 ? 'text-amber-400' : 'text-red-400'
  const bar = percent <= 40 ? 'bg-emerald-400' : percent <= 70 ? 'bg-amber-400' : 'bg-red-400'
  const pct = (n: number) => (c.window > 0 ? `${((n / c.window) * 100).toFixed(1)}%` : '-')

  const rows: [string, number, string][] = [
    ['System', c.systemPrompt, 'bg-white/40'],
    ['지침', c.instructions, 'bg-sky-400'],
    ['Skills', c.skills, 'bg-violet-400'],
    ['Tools', c.tools, 'bg-orange-400'],
    ['대화', c.messages, 'bg-yellow-300'],
  ]

  return (
    <div className="group relative cursor-help">
      <div className="w-20">
        <div className="flex items-center justify-between text-[9px] uppercase tracking-widest text-white/40">
          <span>Context</span>
          <span className={`font-bold ${color}`}>{percent.toFixed(1)}%</span>
        </div>
        <div className="mt-0.5 h-0.5 w-full overflow-hidden rounded-sm bg-white/10">
          <div className={`h-full ${bar}`} style={{ width: `${Math.min(percent, 100).toFixed(1)}%` }} />
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-3 w-60 -translate-x-1/2 rounded border border-white/15 bg-[#111] p-3 font-mono text-[10px] text-white/70 opacity-0 shadow-2xl transition-opacity group-hover:opacity-100">
        <div className="mb-1.5 font-sans text-xs font-semibold">{agent.name}</div>
        {rows.map(([label, n, dot]) => (
          <div key={label} className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
              {label}
            </span>
            <span className="text-white/50">
              {fmt(n)} ({pct(n)})
            </span>
          </div>
        ))}
        <div className="my-1 h-px bg-white/10" />
        <div className="flex justify-between font-bold">
          <span>남은 공간</span>
          <span className="text-emerald-400">
            {fmt(Math.max(0, c.window - c.total))} ({pct(Math.max(0, c.window - c.total))})
          </span>
        </div>
        {!c.measured && <div className="mt-1.5 font-sans text-white/40">첫 메시지를 보내면 항목별로 잽니다.</div>}
      </div>
    </div>
  )
}
