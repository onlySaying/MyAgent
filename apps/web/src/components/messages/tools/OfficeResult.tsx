import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ToolBlockData } from './ToolBlock'

// office Tool(PPT·Excel·Word·PDF 읽기·고치기)의 결과 카드입니다. 칩 안에 접지 않고 말풍선 아래에 바로 보인다.
//   - 미리보기: 페이지·슬라이드를 그림으로(가로로 넘겨 보기, 누르면 크게)
//   - 받기: 고친 파일 내려받기
//   - 바뀐 내용 요약·표(Excel)
// 서버 결과 글에서 "미리보기: /office/…", "받기: /office/…", "저장: …" 줄을 찾아 쓴다

export function OfficeResult({ block }: { block: ToolBlockData }) {
  if (!block.result || block.isError) return null
  const lines = block.result.split('\n')
  const previews = lines.filter((l) => l.startsWith('미리보기: ')).map((l) => l.slice(6).trim())
  const download = lines.find((l) => l.startsWith('받기: '))?.slice(4).trim()
  const saved = lines.find((l) => l.startsWith('저장: '))?.slice(4).trim()
  const summary = lines.filter((l) => !/^(미리보기|받기|저장): /.test(l)).join('\n').trim()

  return (
    <div className="w-full max-w-full rounded-2xl border border-white/10 bg-white/[0.04] p-2.5">
      {previews.length > 0 && (
        <div className="flex snap-x gap-2 overflow-x-auto pb-1">
          {previews.map((src, i) => (
            <a key={src} href={src} target="_blank" rel="noreferrer" className="shrink-0 snap-start" title={`${i + 1}쪽 크게 보기`}>
              <img src={src} alt={`미리보기 ${i + 1}쪽`} loading="lazy" className="h-40 rounded-lg border border-white/10 bg-white object-contain sm:h-52" />
            </a>
          ))}
        </div>
      )}
      {summary && (
        <div className="markdown mt-2 max-w-full overflow-x-auto px-1 text-sm leading-relaxed">
          <Markdown remarkPlugins={[remarkGfm]}>{summary}</Markdown>
        </div>
      )}
      {(download || saved) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 px-1 text-xs text-white/60">
          {download && (
            <a href={download} download className="rounded-full bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500">
              받기
            </a>
          )}
          {saved && <span>{saved}</span>}
        </div>
      )}
    </div>
  )
}
