import { agentStyle, faceUrl } from './agent-style'

// 동그란 얼굴 하나. 표정 그림이 없는 화자(팀원 등)는 이름 첫 글자.
export function Face({ agentId, expression, name, size = 32, className = '' }: { agentId?: string; expression?: string; name?: string; size?: number; className?: string }) {
  const url = faceUrl(agentId, expression)
  const style = agentStyle(agentId)
  return (
    <div
      className={`shrink-0 overflow-hidden rounded-full border border-white/10 bg-white/90 ${className}`}
      style={{ width: size, height: size, ...(url ? { backgroundImage: `url(${url})`, backgroundSize: '175%', backgroundPosition: '50% 24%' } : {}) }}
      title={name}
      aria-label={name}
    >
      {!url && <div className={`flex h-full w-full items-center justify-center bg-[#1d2129] text-xs font-semibold ${style.text}`}>{name?.slice(0, 1) ?? '?'}</div>}
    </div>
  )
}
