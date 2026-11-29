import { parseInput, type ToolView } from './ToolBlock'

// web_search 렌더러: 검색어를 제목에 붙이고, 결과(JSON 배열)를 링크 목록으로 보여 줍니다.

interface Result {
  title: string
  url: string
  page_age?: string | null
}

function parseResults(result?: string): Result[] | null {
  if (!result) return null
  try {
    const v: unknown = JSON.parse(result)
    return Array.isArray(v) ? (v as Result[]) : null
  } catch {
    return null // "No search results found." 같은 글이거나 화면용으로 잘린 결과
  }
}

export const WebSearchView: ToolView = {
  title: (b) => `"${String(parseInput(b).query ?? '')}"`,
  body: (b) => {
    const results = parseResults(b.result)
    if (b.result === undefined) return <div className="text-xs text-white/40">검색하는 중…</div>
    if (!results) return <div className="whitespace-pre-wrap text-xs text-white/50">{b.result}</div>
    return (
      <ul className="flex flex-col gap-1 text-xs">
        {results.map((r, i) => (
          <li key={i} className="truncate">
            <a className="text-sky-300 hover:underline" href={r.url} target="_blank" rel="noreferrer">
              {r.title}
            </a>
            {r.page_age && <span className="ml-2 text-white/30">{r.page_age}</span>}
          </li>
        ))}
      </ul>
    )
  },
}
