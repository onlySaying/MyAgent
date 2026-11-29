import { parseInput, type ToolView } from './ToolBlock'

// web_fetch 렌더러: 읽은 주소를 제목에 붙이고, 무엇을 물었는지와 요약 결과를 보여 줍니다.

export const WebFetchView: ToolView = {
  title: (b) => {
    const url = String(parseInput(b).url ?? '')
    try {
      return new URL(url).hostname
    } catch {
      return url
    }
  },
  body: (b) => {
    const input = parseInput(b)
    return (
      <div className="flex flex-col gap-1 text-xs">
        <a className="break-all text-sky-300 hover:underline" href={String(input.url ?? '')} target="_blank" rel="noreferrer">
          {String(input.url ?? '')}
        </a>
        <div className="text-white/40">질문: {String(input.prompt ?? '')}</div>
        {b.result !== undefined ? (
          <div className="max-h-48 overflow-y-auto whitespace-pre-wrap text-white/60">{b.result}</div>
        ) : (
          <div className="text-white/40">읽는 중…</div>
        )}
      </div>
    )
  },
}
