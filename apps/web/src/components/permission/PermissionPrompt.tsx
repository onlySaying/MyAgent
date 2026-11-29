import { useEffect } from 'react'
import type { PermissionRisk } from '@myagent/protocol'
import { useAgent, useApp } from '../../store'
import { agentStyle } from '../agent-style'
import { CodeBlock } from '../messages/tools/CodeBlock'
import { permissionSummary } from './permission-summary'

// Permission Prompt입니다. 채팅 목록과 입력창 사이에 뜹니다. (교재 10.2절 PermissionPrompt: 1/2/3 단축키)
//   1 허용 · 2 항상 허용(이 Tool은 서버가 켜져 있는 동안 묻지 않음) · 3 거부
// 질문은 서버가 들고 있어서, 페이지를 새로 고치거나 다른 기기에서 열어도 그대로 뜹니다.
// 여러 기기에 동시에 뜨면 가장 먼저 누른 쪽의 결정을 따르고 나머지는 닫힙니다.

export function PermissionPrompt() {
  const pending = useApp((s) => s.pendingPermission)
  const asker = useAgent(pending?.agentId) // 누가 묻는가 (노이가 맡긴 일이면 시안)
  const decide = useApp((s) => s.decide)

  useEffect(() => {
    if (!pending) return
    const onKey = (e: KeyboardEvent) => {
      // 입력창에 글을 쓰는 중이면 단축키를 쓰지 않는다(숫자를 치려던 것일 수 있다).
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') && (t as HTMLTextAreaElement).value) return
      if (e.key === '1') decide('allow')
      else if (e.key === '2') decide('alwaysAllow')
      else if (e.key === '3' || e.key === 'Escape') decide('deny')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey) // 대화상자가 닫히면 단축키도 정리
  }, [pending, decide])

  if (!pending) return null

  let input: Record<string, unknown> = {}
  try {
    input = JSON.parse(pending.input || '{}') as Record<string, unknown>
  } catch {
    /* 원문 표시 */
  }
  const path = typeof input.path === 'string' ? input.path : undefined

  return (
    <div className="border-t border-amber-500/30 bg-amber-950/20 px-4 py-3">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
        <div className="text-sm">
          {asker && <span className={`mr-2 font-semibold ${agentStyle(asker.id).text}`}>{asker.name}</span>}
          <span className="font-semibold text-amber-200">허락이 필요합니다</span>
          <span className="ml-2 text-white/80">{permissionSummary(pending.name, pending.input)}</span>
        </div>

        <RiskLine risk={pending.risk} />

        {pending.name === 'write_file' && typeof input.content === 'string' && <CodeBlock code={input.content} filePath={path} tone="add" />}
        {pending.name === 'edit_file' && (
          <>
            <CodeBlock code={String(input.old_string ?? '')} filePath={path} tone="remove" />
            <CodeBlock code={String(input.new_string ?? '')} filePath={path} tone="add" />
          </>
        )}
        {!['write_file', 'edit_file'].includes(pending.name) && (
          <div className="break-all font-mono text-xs text-white/50">{pending.input}</div>
        )}

        <div className="flex flex-wrap gap-2">
          <button className="rounded-md bg-sky-600 px-3 py-1.5 text-sm" onClick={() => decide('allow')}>
            <kbd className="mr-1 text-white/60">1</kbd> 허용
          </button>
          <button className="rounded-md border border-white/20 px-3 py-1.5 text-sm" onClick={() => decide('alwaysAllow')}>
            <kbd className="mr-1 text-white/50">2</kbd> 항상 허용
          </button>
          <button className="rounded-md border border-red-500/40 px-3 py-1.5 text-sm text-red-200" onClick={() => decide('deny')}>
            <kbd className="mr-1 text-red-300/60">3</kbd> 거부
          </button>
        </div>
      </div>
    </div>
  )
}

const RISK = [
  { label: '낮음', style: 'border-emerald-500/40 text-emerald-300' },
  { label: '보통', style: 'border-amber-500/40 text-amber-300' },
  { label: '높음', style: 'border-red-500/50 text-red-300' },
] as const

function RiskLine({ risk }: { risk?: PermissionRisk }) {
  // 위험도 판정(교재 20.4절). 참고용이다. 판정이 "낮음"이어도 자동으로 허용하지 않고, 판정이 없어도 대화상자는 그대로 쓴다.
  if (!risk) return <div className="text-xs text-white/30">위험도 판정 중…</div>
  const r = RISK[risk.level]
  return (
    <div className={`self-start rounded-md border px-2 py-1 text-xs ${r.style}`}>
      위험도 {r.label} · 요청과 맞음 {Math.round(risk.matchesRequest * 100)}% · {risk.reason}
      <span className="ml-1 text-white/30">({risk.assessor} 판정, 참고용)</span>
    </div>
  )
}
