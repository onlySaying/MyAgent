import type { MentionItemsData } from '@myagent/protocol'

// @ Mention 팝업입니다. (교재 15.2절 MentionPopup)
// Command 팝업(입력 맨 앞의 /)과 달리 문장 중간에서도 뜹니다. 입력의 마지막 @ 뒤 글자(쿼리)를 봅니다.
//   ↑↓ 고르기 · Enter 경로 넣기 · Tab 폴더면 안으로(파일이면 Enter와 같음) · ← 위 폴더로 · Esc 닫기
// 고르면 "@쿼리"가 "@경로 "로 바뀝니다. 끝의 공백 덕분에 바로 이어 쓸 수 있고, 팝업도 다시 뜨지 않습니다.
// @는 남깁니다. 보내면 서버가 작은 파일은 내용을, 폴더는 목록을 첨부합니다. @노이·@시안은 말할 사람을 정합니다.

export function mentionQuery(text: string): { at: number; query: string } | undefined {
  // 마지막 @와 그 뒤 글자. 뒤에 공백이 있으면 Mention을 다 쓴 것이라 팝업을 닫는다.
  const at = text.lastIndexOf('@')
  if (at < 0) return undefined
  const query = text.slice(at + 1)
  if (/\s/.test(query)) return undefined
  return { at, query }
}

export function MentionPopup({ data, selected, onPick }: { data: MentionItemsData; selected: number; onPick: (index: number) => void }) {
  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-white/15 bg-[#151820] text-sm shadow-lg">
      <div className="border-b border-white/10 px-3 py-1.5 text-xs text-white/40">
        {data.basePath ? `📁 ${data.basePath}  (← 위로)` : '작업 폴더'}
      </div>
      {data.items.length === 0 ? (
        <div className="px-3 py-2 text-white/40">항목이 없습니다</div>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {data.items.map((item, i) => (
            <li
              key={item.path}
              ref={(el) => {
                if (i === selected) el?.scrollIntoView({ block: 'nearest' }) // 고른 항목이 보이게
              }}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${i === selected ? 'bg-sky-600/30' : 'hover:bg-white/5'}`}
              onMouseDown={(e) => {
                e.preventDefault()
                onPick(i)
              }}
            >
              <span className="w-4 text-center">{item.kind === 'agent' ? '👤' : item.kind === 'folder' ? '📁' : '📄'}</span>
              <span>{item.name}</span>
              <span className="truncate text-xs text-white/30">{item.path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
