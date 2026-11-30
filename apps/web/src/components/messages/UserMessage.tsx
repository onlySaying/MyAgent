import type { ImageRef } from '@myagent/protocol'

// 사용자 메시지입니다. (교재 7.5절 UserMessage, 17.3절 이미지)
// 서버가 차례가 온 메시지만 방송하므로, 대기 중인 메시지는 아직 여기 나타나지 않습니다.
// 이미지는 서버가 보관한 것을 /images/{id}로 받아 그립니다. 누르면 새 탭에서 크게 봅니다.

export function UserMessage({ text, images, caller, device }: { text: string; images?: ImageRef[]; caller?: string; device?: string }) {
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1.5 self-end">
      {caller && (
        // 교재 19.6절: 외부 에이전트(Claude Code 등)가 MCP로 맡긴 일이면 누가 보냈는지 표시한다
        <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">[{caller}]</span>
      )}
      {images && images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {images.map((img) => (
            <a key={img.id} href={`/images/${img.id}`} target="_blank" rel="noreferrer">
              <img src={`/images/${img.id}`} alt="첨부 이미지" className="max-h-48 max-w-60 rounded-lg border border-white/10 object-cover" />
            </a>
          ))}
        </div>
      )}
      {text && <div data-platform className="whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-sky-600/50 px-3.5 py-2 leading-relaxed">{text}</div>}
      {device && <span className="text-[10px] text-white/40">{device}에서 보냄</span>}
      {/* 실시간 동기화 B단계: PC가 아닌 기기에서 보냈으면 어디서 보냈는지 */}
    </div>
  )
}
