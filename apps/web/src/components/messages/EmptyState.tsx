// 대화가 비어 있을 때의 안내입니다. (교재 6.4절 EmptyState)

export function EmptyState() {
  return (
    <div className="mt-24 text-center text-white/50">
      <div className="text-2xl font-semibold text-white/80">무엇을 도와드릴까요?</div>
      <div className="mt-2 text-sm">웹 검색과 웹 페이지 읽기를 할 수 있어요. Enter로 보내고, Shift+Enter로 줄을 바꿉니다.</div>
    </div>
  )
}
