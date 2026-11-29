import type { HistoryBlock } from '@myagent/protocol'
import type { ReactNode } from 'react'
import { DefaultToolView } from './DefaultToolView'
import { DelegateView } from './DelegateView'
import { EditFileView, ListFilesView, ReadFileView, WriteFileView } from './FileToolViews'
import { WebFetchView } from './WebFetchView'
import { WebSearchView } from './WebSearchView'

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
  delegate_task: DelegateView,
}

export function ToolBlock({ block }: { block: ToolBlockData }) {
  const view = RENDERERS[block.name] ?? DefaultToolView
  const status =
    block.approval === 'waiting' ? 'Approval 대기' : block.approval === 'denied' ? '거부됨'
    : block.result === undefined ? '실행 중…' : block.isError ? '실패' : '완료'
  const statusColor =
    block.approval === 'waiting' ? 'text-amber-300' : block.approval === 'denied' ? 'text-red-300'
    : block.result === undefined ? 'text-amber-300' : block.isError ? 'text-red-300' : 'text-white/40'

  return (
    <details className="rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-sm">
      <summary className="cursor-pointer select-none truncate">
        <span className="font-mono text-sky-300">{block.name}</span>
        <span className="text-white/60"> {view.title(block)}</span>
        <span className={`ml-2 text-xs ${statusColor}`}>{status}</span>
      </summary>
      <div className="mt-2">{view.body(block)}</div>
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
