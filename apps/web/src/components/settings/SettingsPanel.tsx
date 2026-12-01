import { useApp } from '../../store'
import { agentStyle } from '../agent-style'
import { EffortLevelSelector } from '../input/EffortLevelSelector'
import { ModelSelector } from '../input/ModelSelector'
import { ThinkingToggle } from '../input/ThinkingToggle'
import { PairedDevices } from './PairedDevices'
import { PushToggle } from './PushToggle'

// 설정 패널입니다. (교재 6.5절 SettingsPanel)
// 교재는 여기서 API Key를 입력받지만, 우리는 `ant auth login`으로 로그인한 정보를 쓰므로 인증 상태만 보여 줍니다.

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useApp((s) => s.settings)
  const protocol = useApp((s) => s.protocol)
  const connection = useApp((s) => s.connection)
  const local = useApp((s) => s.local)
  const devView = useApp((s) => s.devView)
  const setDevView = useApp((s) => s.setDevView)

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="w-[min(92vw,520px)] max-h-[90vh] overflow-y-auto rounded-xl border border-white/10 bg-[#151820] p-5" onClick={(e) => e.stopPropagation()}>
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

        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
          <input type="checkbox" className="mt-1" checked={devView} onChange={(e) => setDevView(e.target.checked)} />
          <span className="text-sm">
            개발자 보기
            <span className="block text-xs text-white/45">대화 화면에 모델·Context, 생각, Tool 원래 이름, Token·비용을 보여 줍니다. 이 기기에만 적용돼요.</span>
          </span>
        </label>

        <PushToggle />

        {settings?.agents.map((a) => (
          // 에이전트마다 Model·생각·Effort와 읽고 있는 Instruction File(교재 12장)
          <section key={a.id} className="mt-5">
            <h3 className={`mb-2 text-sm font-semibold ${agentStyle(a.id).text}`}>{a.name}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <ModelSelector agentId={a.id} />
              <ThinkingToggle agentId={a.id} />
              <EffortLevelSelector agentId={a.id} />
            </div>
            <ul className="mt-2 flex flex-col gap-0.5 text-xs">
              {a.instructionFiles.map((p) => (
                <li key={p} className="break-all font-mono text-white/50">{p}</li>
              ))}
            </ul>
          </section>
        ))}
        <p className="mt-2 text-xs text-white/40">Instruction File은 고치면 서버를 다시 켜지 않아도 다음 메시지부터 반영됩니다.</p>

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
              {m.loginUrl && local ? (
                // 로그인이 필요한 MCP Server(Google 캘린더 등). 이 PC에서만 열린다
                <a className="rounded bg-sky-600/80 px-2 py-0.5 text-xs hover:bg-sky-600" href={m.loginUrl} target="_blank" rel="noreferrer">
                  Google 로그인
                </a>
              ) : (
                <span className="text-xs text-white/50">{m.state === 'connected' ? `Tool ${m.tools}개` : m.detail ?? '연결 대기 중'}</span>
              )}
            </li>
          ))}
        </ul>

        <PairedDevices />

        <p className="mt-4 text-xs text-white/40">
          로그인이 만료되면 터미널에서 <code>ant auth login</code>을 다시 실행하세요. Model과 생각, Effort는 입력창 아래에서 바꿉니다.
        </p>
      </div>
    </div>
  )
}
