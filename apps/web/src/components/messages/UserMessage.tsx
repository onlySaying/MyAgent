import type { ImageRef } from '@myagent/protocol'

// 사용자 메시지입니다. (교재 7.5절 UserMessage, 17.3절 이미지)
// 서버가 차례가 온 메시지만 방송하므로, 대기 중인 메시지는 아직 여기 나타나지 않습니다.
// 이미지는 서버가 보관한 것을 /images/{id}로 받아 그립니다. 누르면 새 탭에서 크게 봅니다.

export function UserMessage({ text, images }: { text: string; images?: ImageRef[] }) {
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1.5 self-end">
      {images && images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {images.map((img) => (
            <a key={img.id} href={`/images/${img.id}`} target="_blank" rel="noreferrer">
              <img src={`/images/${img.id}`} alt="첨부 이미지" className="max-h-48 max-w-60 rounded-lg border border-white/10 object-cover" />
            </a>
          ))}
        </div>
      )}
      {text && <div className="whitespace-pre-wrap rounded-2xl rounded-br-sm bg-sky-700/40 px-4 py-2">{text}</div>}
    </div>
  )
}
