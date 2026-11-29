import type { PermissionModeName } from '@myagent/protocol'
import { useAgentState, useApp } from '../../store'

// Permission Mode 선택기입니다. 입력창에서 Shift+Tab으로도 돌립니다. (교재 11.3절 ModeSwitcher)
// 눌러도 화면이 직접 Mode를 바꾸지 않습니다. 서버가 돌리고 모든 기기에 방송한 결과로 바뀝니다.

export const MODE_INFO: Record<PermissionModeName, { label: string; hint: string; style: string }> = {
  manual: { label: '수동', hint: '읽기가 아닌 Tool은 매번 묻습니다', style: 'border-white/15 text-white/60' },
  acceptEdits: { label: '편집 자동 허용', hint: '파일 쓰기·고치기는 묻지 않습니다. 웹 검색 등은 묻습니다', style: 'border-emerald-500/60 text-emerald-300' },
  plan: { label: '계획', hint: '읽기만 하고 계획을 세웁니다. 실행하려면 다른 Mode로 바꾸세요', style: 'border-violet-500/60 text-violet-300' },
}

export function ModeSwitcher() {
  const mode = useAgentState()?.permissionMode // 12장: Mode도 에이전트마다 따로
  const cycleMode = useApp((s) => s.cycleMode)
  if (!mode) return null

  const info = MODE_INFO[mode]
  return (
    <button className={`rounded-md border px-2 py-1 text-xs ${info.style}`} title={`${info.hint} (Shift+Tab으로 바꾸기)`} onClick={cycleMode}>
      {info.label}
    </button>
  )
}
