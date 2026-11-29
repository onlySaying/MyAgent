import { CodeBlock } from './CodeBlock'
import { parseInput, type ToolView } from './ToolBlock'

// 파일 Tool 렌더러입니다. (교재 8.5절 ToolBlock에 CodeBlock 연결)

const pathOf = (b: Parameters<ToolView['title']>[0]) => String(parseInput(b).path ?? '')

export const ReadFileView: ToolView = {
  // 읽은 파일의 내용을 코드로 보여 줍니다.
  title: (b) => pathOf(b),
  body: (b) =>
    b.result === undefined ? (
      <div className="text-xs text-white/40">읽는 중…</div>
    ) : b.isError ? (
      <div className="text-xs text-red-300">{b.result}</div>
    ) : (
      <CodeBlock code={b.result} filePath={pathOf(b)} />
    ),
}

export const ListFilesView: ToolView = {
  title: (b) => pathOf(b) || '(작업 폴더)',
  body: (b) =>
    b.result === undefined ? (
      <div className="text-xs text-white/40">보는 중…</div>
    ) : (
      <ul className="font-mono text-xs text-white/70">
        {b.result.split('\n').map((line, i) => (
          <li key={i} className={line.endsWith('/') ? 'text-sky-300' : ''}>
            {line}
          </li>
        ))}
      </ul>
    ),
}

export const WriteFileView: ToolView = {
  // 새로 쓴 내용 전체를 보여 줍니다.
  title: (b) => pathOf(b),
  body: (b) => (
    <div className="flex flex-col gap-1">
      <CodeBlock code={String(parseInput(b).content ?? '')} filePath={pathOf(b)} tone="add" />
      {b.result !== undefined && <div className={`text-xs ${b.isError ? 'text-red-300' : 'text-white/40'}`}>{b.result}</div>}
    </div>
  ),
}

export const EditFileView: ToolView = {
  // 무엇을 무엇으로 바꿨는지 위아래로 보여 줍니다(빨강: 지운 것, 초록: 넣은 것).
  title: (b) => pathOf(b),
  body: (b) => {
    const input = parseInput(b)
    return (
      <div className="flex flex-col gap-1">
        <CodeBlock code={String(input.old_string ?? '')} filePath={pathOf(b)} tone="remove" />
        <CodeBlock code={String(input.new_string ?? '')} filePath={pathOf(b)} tone="add" />
        {b.result !== undefined && <div className={`text-xs ${b.isError ? 'text-red-300' : 'text-white/40'}`}>{b.result}</div>}
      </div>
    )
  },
}
