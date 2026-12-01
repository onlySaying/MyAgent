import { useEffect, useState } from 'react'

// 휴대폰 푸시 알림 켜기(웹 푸시). 화면을 꺼 둬도 아침 브리핑·조건 알림·일정 알림이 온다.
//   아이폰: 사파리에서는 안 되고, 홈 화면에 추가한 앱에서만 된다(iOS 16.4+). 버튼을 눌러야 허락 창이 뜬다(애플 규칙)
//   서비스 워커(/sw.js) 등록 → 서버 공개 키로 구독 → 구독을 서버에 저장(/push/subscribe)

type State = 'checking' | 'unsupported' | 'ios-browser' | 'off' | 'on' | 'denied' | 'busy'

const toKey = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const deviceName = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : 'PC')

export function PushToggle() {
  const [state, setState] = useState<State>('checking')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    void (async () => {
      const ios = /iPhone|iPad/.test(navigator.userAgent)
      const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return setState(ios && !standalone ? 'ios-browser' : 'unsupported')
      if (Notification.permission === 'denied') return setState('denied')
      const reg = await navigator.serviceWorker.getRegistration('/')
      const sub = await reg?.pushManager.getSubscription()
      setState(sub ? 'on' : 'off')
    })()
  }, [])

  const enable = async () => {
    setState('busy')
    setMsg('')
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') return setState(perm === 'denied' ? 'denied' : 'off')
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      await navigator.serviceWorker.ready
      const { publicKey } = (await (await fetch('/push/key')).json()) as { publicKey: string }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) })
      const r = await fetch('/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), name: deviceName() }) })
      if (!r.ok) throw new Error(`서버 저장 실패(${r.status})`)
      setState('on')
      setMsg('켜졌어요. 시험 알림을 눌러 확인해 보세요(앱을 닫거나 홈 화면으로 나간 뒤에 와요).')
    } catch (e) {
      setState('off')
      setMsg(`켜지 못했어요: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const disable = async () => {
    setState('busy')
    const reg = await navigator.serviceWorker.getRegistration('/')
    const sub = await reg?.pushManager.getSubscription()
    if (sub) {
      await fetch('/push/subscribe', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {})
      await sub.unsubscribe()
    }
    setState('off')
    setMsg('')
  }

  const test = async () => {
    const r = (await (await fetch('/push/test', { method: 'POST' })).json()) as { sent: number }
    setMsg(r.sent ? `${r.sent}개 기기로 보냈어요. 5초 안에 홈 화면으로 나가 보세요(보고 있으면 안 떠요).` : '구독한 기기가 없어요.')
  }

  return (
    <section className="mt-5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>
          휴대폰 알림
          <span className="block text-xs text-white/45">화면을 꺼 둬도 아침 브리핑·조건 알림·일정 알림이 와요.</span>
        </span>
        {state === 'on' ? (
          <span className="flex shrink-0 gap-1.5">
            <button className="rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20" onClick={() => void test()}>시험</button>
            <button className="rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20" onClick={() => void disable()}>끄기</button>
          </span>
        ) : state === 'off' ? (
          <button className="shrink-0 rounded-md bg-sky-600/80 px-2 py-1 text-xs hover:bg-sky-600" onClick={() => void enable()}>켜기</button>
        ) : state === 'busy' || state === 'checking' ? (
          <span className="text-xs text-white/40">…</span>
        ) : null}
      </div>
      {state === 'ios-browser' && <p className="mt-1 text-xs text-amber-300/80">아이폰은 사파리에서 공유 → "홈 화면에 추가"로 앱을 만든 뒤, 그 앱의 설정에서 켤 수 있어요.</p>}
      {state === 'unsupported' && <p className="mt-1 text-xs text-white/40">이 브라우저는 푸시 알림을 지원하지 않아요.</p>}
      {state === 'denied' && <p className="mt-1 text-xs text-amber-300/80">알림이 거절돼 있어요. 아이폰 설정 → 알림 → 노이시안에서 켜 주세요.</p>}
      {msg && <p className="mt-1 text-xs text-white/60">{msg}</p>}
    </section>
  )
}
