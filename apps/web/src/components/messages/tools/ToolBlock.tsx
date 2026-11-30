import type { HistoryBlock } from '@myagent/protocol'
import type { ReactNode } from 'react'
import { useApp } from '../../../store'
import { DefaultToolView } from './DefaultToolView'
import { EditFileView, ListFilesView, ReadFileView, WriteFileView } from './FileToolViews'
import { WebFetchView } from './WebFetchView'
import { WebSearchView } from './WebSearchView'
import { toolLabel } from './tool-label'

// 모든 Tool의 공통 껍데기입니다. (교재 7.9절 ToolBlock과 Tool 렌더러)
// 제목 줄(이름, 상태)은 같고, 펼쳤을 때의 내용만 Tool마다 다른 렌더러가 그립니다.
// 새 Tool을 만들면 RENDERERS에 한 줄 더하면 되고, 없으면 기본 렌더러(입력과 결과 원문)를 씁니다.

export type ToolBlockData = Extract<HistoryBlock, { type: 'tool' }>

export interface ToolView {
  title: (b: ToolBlockData) => string // 제목 줄에 붙일 짧은 설명
  body: (b: ToolBlockData) => ReactNode //  펼쳤을 때의 내용
}

const RENDERERS: Record<string, ToolView> = {
  web_search: WebSearchView,
  web_fetch: WebFetchView,
  read_file: ReadFileView,
  list_files: ListFilesView,
  write_file: WriteFileView,
  edit_file: EditFileView,
}

export function ToolBlock({ block }: { block: ToolBlockData }) {
  // 평소에는 말풍선 아래 한 줄 칩("✓ 할 일 목록 확인"). 누르면 펼쳐서 입력·결과를 본다.
  // 개발자 보기에서는 원래 Tool 이름과 전용 렌더러의 설명을 함께 보여 준다.
  const devView = useApp((s) => s.devView)
  const view = RENDERERS[block.name] ?? DefaultToolView
  const waiting = block.approval === 'waiting'
  const denied = block.approval === 'denied'
  const running = !waiting && !denied && block.result === undefined
  const icon = waiting ? '?' : denied ? '✕' : running ? '' : block.isError ? '!' : '✓'
  const tone =
    waiting ? 'border-amber-400/40 text-amber-200' : denied || block.isError ? 'border-red-400/40 text-red-200'
    : running ? 'border-sky-400/40 text-sky-200' : 'border-white/10 text-white/55'
  const suffix = waiting ? ' · 허락 기다리는 중' : denied ? ' · 거부됨' : running ? ' 중…' : block.isError ? ' · 실패' : ''

  return (
    <details className="group max-w-full self-start text-xs">
      <summary className={`inline-flex max-w-full cursor-pointer select-none items-center gap-1.5 rounded-full border bg-white/[0.03] px-2.5 py-1 ${tone}`}>
        {running ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" /> : <span>{icon}</span>}
        <span className="truncate">
          {devView ? <span className="font-mono">{block.name}</span> : toolLabel(block)}
          {devView && <span className="text-white/50"> {view.title(block)}</span>}
          {suffix}
        </span>
      </summary>
      <div className="mt-1.5 rounded-md border border-white/10 bg-white/5 px-3 py-2 text-sm">{view.body(block)}</div>
    </details>
  )
}

export function parseInput(b: ToolBlockData): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(b.input || '{}')
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
