import { useApp } from '../../store'
import { Face } from '../Face'

// 대화가 비어 있을 때의 안내입니다. (교재 6.4절 EmptyState)

export function EmptyState() {
  const agents = useApp((s) => s.settings?.agents)
  return (
    <div className="mt-20 flex flex-col items-center text-center text-white/50">
      <div className="flex">
        {agents?.map((a, i) => <Face key={a.id} agentId={a.id} expression="happy" name={a.name} size={64} className={i > 0 ? '-ml-4' : ''} />)}
      </div>
      <div className="mt-4 text-xl font-semibold text-white/80">무슨 얘기 할까요?</div>
      <div className="mt-2 text-sm">수다도, 일정·할 일 챙기기도, 작업 폴더의 파일 일도 같이 해요.</div>
    </div>
  )
}
