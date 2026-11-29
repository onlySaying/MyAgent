import { useAgentState, useApp } from '../../store'

// 설정 패널입니다. (교재 6.5절 SettingsPanel)
// 교재는 여기서 API Key를 입력받지만, 우리는 `ant auth login`으로 로그인한 정보를 쓰므로 인증 상태만 보여 줍니다.

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useApp((s) => s.settings)
  const protocol = useApp((s) => s.protocol)
  const connection = useApp((s) => s.connection)
  const agent = useAgentState()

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

          <dt className="text-white/50">작업 폴더</dt>
          <dd className="break-all">{settings?.workspace}</dd>
        </dl>

        <h3 className="mt-5 mb-2 text-sm font-semibold">{agent?.name ?? ''} Instruction File</h3>
        {agent && agent.instructionFiles.length === 0 && (
          <p className="text-xs text-white/40">작업 폴더의 MYAGENT.md나 페르소나 파일이 없습니다.</p>
        )}
        <ul className="flex flex-col gap-1 text-xs">
          {agent?.instructionFiles.map((p) => (
            <li key={p} className="break-all font-mono text-white/70">{p}</li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-white/40">고치면 서버를 다시 켜지 않아도 다음 메시지부터 반영됩니다.</p>

        <h3 className="mt-5 mb-2 text-sm font-semibold">MCP Server</h3>
        {settings && settings.mcpServers.length === 0 && (
          <p className="text-xs text-white/40">작업 폴더 .myagent/settings.json의 mcpServers에 적으면 여기 나타납니다.</p>
        )}
        <ul className="flex flex-col gap-1.5 text-sm">
          {settings?.mcpServers.map((m) => (
            <li key={m.name} className="flex items-center justify-between gap-2" title={m.detail}>
              <span className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${m.state === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                <span className="font-mono">{m.name}</span>
                <span className="text-xs text-white/40">{m.transport}</span>
              </span>
              <span className="text-xs text-white/50">{m.state === 'connected' ? `Tool ${m.tools}개` : '연결 대기 중'}</span>
            </li>
          ))}
        </ul>

        <p className="mt-4 text-xs text-white/40">
          로그인이 만료되면 터미널에서 <code>ant auth login</code>을 다시 실행하세요. Model과 생각, Effort는 입력창 아래에서 바꿉니다.
        </p>
      </div>
    </div>
  )
}
