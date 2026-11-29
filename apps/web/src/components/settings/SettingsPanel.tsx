import { useApp } from '../../store'

// 설정 패널입니다. (교재 6.5절 SettingsPanel)
// 교재는 여기서 API Key를 입력받지만, 우리는 `ant auth login`으로 로그인한 정보를 쓰므로 인증 상태만 보여 줍니다.

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useApp((s) => s.settings)
  const protocol = useApp((s) => s.protocol)
  const connection = useApp((s) => s.connection)

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="w-[min(92vw,420px)] rounded-xl border border-white/10 bg-[#151820] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">설정</h2>
          <button className="text-white/60 hover:text-white" onClick={onClose}>닫기</button>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-white/50">인증</dt>
          <dd>{settings?.authMode === 'apiKey' ? 'API Key (~/.myagent/AuthConfig.json)' : 'ant 로그인 (ant auth login)'}</dd>

          <dt className="text-white/50">서버</dt>
          <dd>{location.host} · {connection === 'open' ? '연결됨' : connection === 'connecting' ? '연결 중' : '끊김'}</dd>

          <dt className="text-white/50">프로토콜</dt>
          <dd>v{protocol ?? '?'}</dd>
        </dl>

        <p className="mt-4 text-xs text-white/40">
          로그인이 만료되면 터미널에서 <code>ant auth login</code>을 다시 실행하세요. Model과 생각, Effort는 입력창 아래에서 바꿉니다.
        </p>
      </div>
    </div>
  )
}
