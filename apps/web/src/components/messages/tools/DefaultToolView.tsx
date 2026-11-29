import type { ToolView } from './ToolBlock'

// 전용 렌더러가 없는 Tool은 입력과 결과 원문을 그대로 보여 줍니다.

export const DefaultToolView: ToolView = {
  title: () => '',
  body: (b) => (
    <>
      <div className="break-all font-mono text-xs text-white/60">{b.input}</div>
      {b.result !== undefined && (
        <div className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-xs text-white/50">{b.result}</div>
      )}
    </>
  ),
}
