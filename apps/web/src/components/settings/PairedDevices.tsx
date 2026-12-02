import { useEffect, useState } from 'react'
import { useApp } from '../../store'

// 다른 기기 연결(실시간 동기화 C단계). 이 PC 화면에만 보입니다(서버도 PC 연결이 아니면 거절한다).
// "기기 추가" → 서버가 1회용 코드(8자, 30분)와 QR을 준다 → iPhone 카메라로 QR을 찍거나 /pair에 코드를 넣는다.

export function PairedDevices() {
  const local = useApp((s) => s.local)
  const paired = useApp((s) => s.paired)
  const pairCode = useApp((s) => s.pairCode)
  const { listPaired, createPairCode, revokePaired } = useApp.getState()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (local) listPaired()
  }, [local, listPaired])
  useEffect(() => {
    if (!pairCode) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [pairCode])

  if (!local) return null
  const left = pairCode ? Math.min(1800, Math.max(0, Math.round((Date.parse(pairCode.expiresAt) - now) / 1000))) : 0 // 서버와 이 기기의 시계 차이로 30:00을 넘지 않게

  return (
    <section className="mt-5">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">다른 기기 (iPhone·iPad)</h3>
        <button className="rounded-md bg-sky-600/80 px-2 py-1 text-xs hover:bg-sky-600" onClick={createPairCode}>
          기기 추가
        </button>
      </div>

      {pairCode && left > 0 && (
        <div className="mb-3 flex gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
          {pairCode.qrSvg && (
            <div className="h-32 w-32 shrink-0 rounded bg-white p-1" dangerouslySetInnerHTML={{ __html: pairCode.qrSvg }} />
            // 서버가 만든 SVG(qrcode 라이브러리). 사용자 입력이 들어가지 않는다
          )}
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-mono text-2xl tracking-[0.3em]">{pairCode.code}</span>
            <span className="text-xs text-white/50">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} 남음 · 한 번만 쓸 수 있음</span>
            {pairCode.url ? (
              <span className="break-all text-xs text-white/60">{pairCode.url}</span>
            ) : (
              <span className="text-xs text-amber-300/80">Tailscale을 찾지 못했습니다. 새 기기에서 https://(PC 이름).(tailnet).ts.net/pair 를 열고 코드를 넣으세요.</span>
            )}
          </div>
        </div>
      )}

      {paired.length === 0 ? (
        <p className="text-xs text-white/40">연결한 기기가 없습니다. 이 PC에서 연 화면은 기기 추가 없이 쓸 수 있습니다.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm">
          {paired.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2">
              <span>
                {d.name}
                <span className="ml-2 text-xs text-white/40">
                  {d.lastSeen ? `마지막 접속 ${new Date(d.lastSeen).toLocaleString()}` : '아직 접속 안 함'}
                </span>
              </span>
              <button
                className="rounded px-2 py-0.5 text-xs text-red-300 hover:bg-red-500/20"
                onClick={() => confirm(`${d.name} 연결을 해제할까요? 그 기기는 바로 끊기고, 다시 쓰려면 새 코드가 필요합니다.`) && revokePaired(d.id)}
              >
                해제
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
