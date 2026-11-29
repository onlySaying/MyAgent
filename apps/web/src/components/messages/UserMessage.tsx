// 사용자 메시지입니다. (교재 7.5절 UserMessage)
// 서버가 차례가 온 메시지만 방송하므로, 대기 중인 메시지는 아직 여기 나타나지 않습니다.

export function UserMessage({ text }: { text: string }) {
  return (
    <div className="max-w-[85%] self-end whitespace-pre-wrap rounded-2xl rounded-br-sm bg-sky-700/40 px-4 py-2">
      {text}
    </div>
  )
}
