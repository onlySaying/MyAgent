import { useEffect, useRef, useState } from 'react'
import { onServerMessage, sendMascot } from '../../store'
import { enqueueVoice, onSpeaking } from '../../voice-player'

// 웹 화면(아이폰·아이패드 포함)의 캐릭터 띠입니다. PC의 바탕화면 마스코트(Unity)를 휴대폰에서 대신한다.
// iOS는 다른 앱 위에 캐릭터를 띄울 수 없어서, 대화 화면 전체를 놀이터로 쓴다(PC 마스코트가 창 윗변에 서는 것처럼).
//   - 바닥(입력창 바로 위)과 말풍선 윗변(data-platform)이 발판이다. 말풍선 위로 뛰어오르고, 걷다가 끝에서 떨어진다
//   - 스크롤하면 서 있던 말풍선과 같이 움직이고, 말풍선이 화면 밖으로 나가면 떨어진다
//   - 끌어서 아무 말풍선 위에 내려놓을 수 있다
//   - 놀이터는 자리를 차지하지 않는다(투명, 캐릭터와 버튼만 손가락을 받는다). 대화 목록은 바닥 캐릭터 높이만큼 아래 여백을 둔다(--stage-h)
//   - 휴대폰 키보드가 올라오면 잠깐 숨는다(입력할 때 화면이 좁으니까)
//   - 노이·시안이 대화방에서 답하는 동안 그 캐릭터는 멈춰 서서 들썩인다(말하는 중)
//   - 그림: PC 마스코트와 같은 SD 동작 프레임(/characters/body/…)과 표정(/characters/{id}_{표정}.png)
//   - 행동: 서기·걷기·앉기, 노이는 가끔 순간이동. 알림이 오면 노이가 뛰어다닌다
//   - 손가락: 탭 = 쓰다듬기, 끌기 = 들어 올리기(옷덜미), 휙 놓기 = 던지기, 좌우로 마구 흔들기 = 어지러움
//   - 대사: 서버(Haiku)가 상황에 맞게 만든다(mascot.react → mascot.say). 4초 안에 답이 없으면 대사 파일(/mascot-data/lines.json)
// 움직임은 매 프레임 React 상태를 바꾸지 않고 요소의 style을 직접 고친다(휴대폰에서 가볍게)

type Id = 'noi' | 'sian'
type State = 'idle' | 'walk' | 'sit' | 'drag' | 'fall' | 'land' | 'gone'
interface Char {
  id: Id
  x: number // 띠 왼쪽에서 발 가운데까지(px)
  y: number // 바닥에서 발까지(px)
  vx: number
  vy: number
  state: State
  facing: 1 | -1
  since: number // 지금 상태가 시작된 시각(ms)
  next: number // 다음 행동을 고를 시각
  flail: boolean
  alarmUntil: number
  fromHand?: boolean // 지금 떨어지는 게 주인님이 놓거나 던져서인지(아니면 스스로 뛰어내린 것). 착지 대사가 달라진다
  talkUntil: number // 대화방에서 답을 쓰는 중(chat.delta)이면 멈춰 서서 들썩인다
  plat?: Element // 서 있는 말풍선(없으면 바닥)
}
interface Plat {
  el?: Element // 없으면 바닥
  left: number
  right: number
  y: number // 놀이터 바닥에서 발판 윗변까지(px)
}
interface Bubble {
  text: string
  face?: string
  until: number
}

const H = 104 // 캐릭터 그림 높이(px). 프레임 352×400
const W = (H * 352) / 400
export const STAGE = 118 // 바닥 캐릭터가 차지하는 높이. 대화 목록이 이만큼 아래 여백을 둔다
const G = 2200 // 중력(px/s²)
const FRAMES = ['stand', 'walk1', 'walk2', 'walk3', 'walk4', 'sit', 'hang', 'flail', 'droop', 'land1', 'land2']
const NAMES: Record<Id, string> = { noi: '노이', sian: '시안' }
const COLORS: Record<Id, string> = { noi: '#ff8cc0', sian: '#73d9ff' }
const ASK_TIMEOUT = 4000
// 대사 파일로 말할 때의 얼굴(서버 expression-guide.ts EVENT_FACES 첫 번째, PC 마스코트 Faces와 같다)
const FALLBACK_FACE: Record<string, string> = {
  'noi.pet': 'happy', 'sian.pet': 'flustered', 'noi.grab': 'surprised', 'sian.grab': 'surprised',
  'noi.dizzy': 'worried', 'sian.dizzy': 'sulky', 'noi.thrown': 'surprised', 'sian.thrown': 'surprised',
  'noi.landed': 'worried', 'sian.landed': 'neutral', 'noi.fell': 'flustered', 'sian.fell': 'neutral', 'noi.teleport': 'mischief', 'noi.greet': 'happy',
}
const STORAGE = 'mascotStage2' // 목소리 붙기 전까지는 기본으로 숨김(토큰·메모리 절약). 켜기 버튼으로 다시 켠다

const src = (id: Id, frame: string, facing: number) => `/characters/body/${id}_${frame}_${facing < 0 ? 'l' : 'r'}.png`
const face = (id: Id, e: string) => `/characters/${id}_${e}.png`

export function MascotStage() {
  const [shown, setShown] = useState(() => localStorage.getItem(STORAGE) === 'on')
  const [bubbles, setBubbles] = useState<Partial<Record<Id, Bubble>>>({})
  const stage = useRef<HTMLDivElement>(null)
  const els = useRef<Partial<Record<Id, HTMLImageElement>>>({})
  const chars = useRef<Record<Id, Char>>({
    noi: { id: 'noi', x: 80, y: 60, vx: 0, vy: 0, state: 'fall', facing: 1, since: 0, next: 0, flail: false, alarmUntil: 0, talkUntil: 0 },
    sian: { id: 'sian', x: 170, y: 60, vx: 0, vy: 0, state: 'fall', facing: -1, since: 0, next: 0, flail: false, alarmUntil: 0, talkUntil: 0 },
  })
  const lines = useRef<Record<string, string[]>>({})
  const lastLine = useRef<Record<string, string>>({})
  const duets = useRef<string[][]>([])
  const waiting = useRef<Partial<Record<Id, { what: string; at: number }>>>({})
  const lastAsk = useRef<Partial<Record<Id, number>>>({})

  // 휴대폰 키보드가 올라와 있으면(보이는 높이가 확 줄면) 숨는다
  const [keyboard, setKeyboard] = useState(false)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv || !matchMedia('(pointer: coarse)').matches) return
    const check = () => setKeyboard(window.innerHeight - vv.height > 150)
    vv.addEventListener('resize', check)
    return () => vv.removeEventListener('resize', check)
  }, [])
  const visible = shown && !keyboard
  useEffect(() => {
    // 대화 목록의 아래 여백(띠가 마지막 말풍선을 가리지 않게)
    document.documentElement.style.setProperty('--stage-h', visible ? `${STAGE}px` : '0px')
  }, [visible])

  const toggle = (on: boolean) => {
    setShown(on)
    localStorage.setItem(STORAGE, on ? 'on' : 'off')
  }

  // ── 말 ──
  const say = (id: Id, text: string, f?: string) => {
    const ms = Math.min(7000, Math.max(2800, 2500 + text.length * 80))
    setBubbles((b) => ({ ...b, [id]: { text, face: f, until: Date.now() + ms } }))
  }

  const pick = (key: string): string | undefined => {
    const pool = lines.current[key]
    if (!pool?.length) return undefined
    let line = pool[Math.floor(Math.random() * pool.length)]
    for (let i = 0; i < 8 && line === lastLine.current[key] && pool.length > 1; i++) line = pool[Math.floor(Math.random() * pool.length)]
    lastLine.current[key] = line
    return line
  }

  const fallback = (id: Id, what: string) => {
    if (what === 'banter' && duets.current.length) {
      const d = duets.current[Math.floor(Math.random() * duets.current.length)]
      say('noi', d[0], 'happy')
      if (d[1]) setTimeout(() => say('sian', d[1], 'neutral'), 2400)
      return
    }
    const h = new Date().getHours()
    const tod = h >= 5 && h < 11 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'night'
    const line = what === 'greet' ? (pick(`${id}.${tod}`) ?? pick(`${id}.idle`)) : what === 'idle' ? pick(`${id}.idle`) : pick(`${id}.${what}`)
    if (line) say(id, line, FALLBACK_FACE[`${id}.${what}`] ?? 'neutral') // 대사 파일의 말에도 상황에 맞는 얼굴
  }

  const react = (id: Id, what: string) => {
    // 서버에 물어본다. 방금 물어봤으면(던지기 → 착지처럼 연달아) 바로 대사 파일로
    const now = Date.now()
    if (now - (lastAsk.current[id] ?? 0) > 3000) {
      lastAsk.current[id] = now
      waiting.current[id] = { what, at: now }
      sendMascot('mascot.react', { agentId: id, event: what, where: 'web' })
    } else fallback(id, what)
  }

  // 프레임을 미리 받아 둔다(처음 걸을 때 깜빡이지 않게)
  useEffect(() => {
    for (const id of ['noi', 'sian'] as Id[]) for (const f of FRAMES) for (const d of [1, -1]) new Image().src = src(id, f, d)
  }, [])

  // ── 서버 메시지 ──
  useEffect(() => {
    fetch('/mascot-data/lines.json')
      .then((r) => (r.ok ? r.json() : {}))
      .then((j: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(j)) if (Array.isArray(v) && typeof v[0] === 'string') lines.current[k] = v as string[]
        if (Array.isArray(j.duet)) duets.current = (j.duet as unknown[]).filter((d): d is string[] => Array.isArray(d))
      })
      .catch(() => {})
    return onServerMessage((msg) => {
      const d = msg.data as Record<string, unknown> | undefined
      if (msg.type === 'mascot.say') {
        const ls = (d?.lines ?? []) as { agentId: Id; text: string; expression: string }[]
        const asker = (Object.keys(waiting.current) as Id[]).find((k) => waiting.current[k]?.what === d?.event)
        if (!asker) return // 이미 대사 파일로 말했다(늦은 답은 버린다)
        delete waiting.current[asker]
        // 만담은 3~4줄. 앞 줄을 읽을 시간만큼 기다렸다가 다음 줄
        let at = 0
        ls.forEach((l, i) => {
          if (l.agentId !== 'noi' && l.agentId !== 'sian') return
          if (i === 0) say(l.agentId, l.text, l.expression)
          else setTimeout(() => say(l.agentId, l.text, l.expression), at)
          at += Math.min(5500, Math.max(2200, 1600 + l.text.length * 120))
        })
      } else if (msg.type === 'mascot.audio') {
        // 방금 이 화면이 물어본 한마디의 목소리(서버가 물어본 기기에만 보낸다)
        if (d?.agentId === 'noi' || d?.agentId === 'sian') enqueueVoice(String(d.url), d.agentId)
      } else if (msg.type === 'chat.delta' || msg.type === 'chat.tool') {
        // 대화방에서 답하는 중: 그 캐릭터가 하던 걸 멈추고 선다
        const c = chars.current[d?.agentId as Id]
        if (c) c.talkUntil = Date.now() + 1500
      } else if (msg.type === 'mascot.alert') {
        // 일정·할 일 알림: 노이가 15초 동안 뛰어다니며 알린다
        const noi = chars.current.noi
        noi.alarmUntil = Date.now() + 15000
        const title = String(d?.title ?? '')
        say('noi', d?.when === 'soon' ? `주인님! ${d?.minutes}분 뒤에 '${title}'이에요!` : `'${title}' 시간이에요! 지금이요!`, 'surprised')
        navigator.vibrate?.(200)
      }
    })
  }, [])

  // 목소리가 나오는 동안 그 캐릭터가 멈춰 서서 들썩인다
  useEffect(() => {
    let timer = 0
    const off = onSpeaking((id) => {
      clearInterval(timer)
      if (id !== 'noi' && id !== 'sian') return
      const c = chars.current[id]
      c.talkUntil = Date.now() + 600
      timer = window.setInterval(() => (c.talkUntil = Date.now() + 600), 400)
    })
    return () => {
      off()
      clearInterval(timer)
    }
  }, [])

  // ── 움직임(매 프레임) ──
  useEffect(() => {
    if (!visible) return
    let raf = 0
    let last = performance.now()
    let nextIdle = Date.now() + 150_000 + Math.random() * 200_000
    const greet = setTimeout(() => react('noi', 'greet'), 2500)

    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000)
      last = t
      const width = stage.current?.clientWidth ?? 360
      height = stage.current?.clientHeight ?? 400
      const now = Date.now()
      if (now - platsAt > 150) refreshPlats() // 말풍선 목록은 가끔, 서 있는 발판의 위치는 매 프레임(스크롤 따라가기)
      for (const c of Object.values(chars.current)) {
        step(c, dt, now, width)
        draw(c, now)
      }
      // 늦은 답은 대사 파일로
      for (const id of Object.keys(waiting.current) as Id[]) {
        const w = waiting.current[id]
        if (w && now - w.at > ASK_TIMEOUT) {
          delete waiting.current[id]
          fallback(id, w.what)
        }
      }
      // 가끔 혼잣말(화면을 보고 있을 때만)
      if (now > nextIdle) {
        nextIdle = now + 150_000 + Math.random() * 210_000
        if (document.visibilityState === 'visible') react(Math.random() < 0.6 ? 'noi' : 'sian', Math.random() < 0.5 ? 'banter' : 'idle') // 절반은 둘이 만담
      }
      raf = requestAnimationFrame(tick)
    }

    // ── 발판(말풍선) ──
    let height = 400
    let platsAt = 0
    let plats: Plat[] = []
    const measure = (el: Element): Plat | undefined => {
      const sr = stage.current?.getBoundingClientRect()
      if (!sr || !el.isConnected) return undefined
      const r = el.getBoundingClientRect()
      const y = sr.bottom - r.top
      if (r.width < 70 || y < H * 0.6 || y > sr.height - 24) return undefined // 너무 좁거나, 바닥에 붙었거나, 화면 위로 나간 말풍선
      return { el, left: r.left - sr.left + 14, right: r.right - sr.left - 14, y }
    }
    const refreshPlats = () => {
      platsAt = Date.now()
      plats = []
      for (const el of document.querySelectorAll('[data-platform]')) {
        const p = measure(el)
        if (p) plats.push(p)
      }
    }
    const ground = (width: number): Plat => ({ left: W / 2, right: width - W / 2, y: 0 })
    const under = (c: Char, width: number): Plat => (c.plat && measure(c.plat)) || ground(width)

    const land = (c: Char, p: Plat, now: number) => {
      const impact = -c.vy
      c.y = p.y
      c.plat = p.el
      c.vx = c.vy = 0
      c.flail = false
      c.state = 'land'
      c.since = now
      c.next = now + 1500 + Math.random() * 2500
      if (impact > 1100) react(c.id, c.fromHand ? 'landed' : 'fell') // 스스로 뛰어내렸으면 주인님 탓을 하지 않는다
      c.fromHand = false
    }

    const jump = (c: Char, p: Plat, now: number) => {
      // 그 발판 위 한 점까지 포물선으로 뛴다. 꼭대기가 발판보다 40px 위
      const tx = Math.min(p.right, Math.max(p.left, c.x + (Math.random() - 0.5) * 120))
      const dy = p.y - c.y
      const vy = Math.sqrt(2 * G * (Math.max(dy, 0) + 40))
      const t = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * G * dy))) / G
      c.vx = (tx - c.x) / t
      c.vy = vy
      c.facing = c.vx >= 0 ? 1 : -1
      c.plat = undefined
      c.state = 'fall'
      c.since = now
    }

    const step = (c: Char, dt: number, now: number, width: number) => {
      if (c.state === 'drag' || c.state === 'gone') return
      if (c.state === 'fall') {
        const prevY = c.y
        c.vy -= G * dt
        c.x += c.vx * dt
        c.y += c.vy * dt
        if (c.x < W / 2) { c.x = W / 2; c.vx = Math.abs(c.vx) * 0.4 }
        if (c.x > width - W / 2) { c.x = width - W / 2; c.vx = -Math.abs(c.vx) * 0.4 }
        if (c.y > height - H * 0.4) { c.y = height - H * 0.4; c.vy = Math.min(0, c.vy) }
        if (Math.abs(c.vx) > 30) c.facing = c.vx > 0 ? 1 : -1
        if (c.vy <= 0) {
          // 내려오는 중에 지나친 발판 중 가장 높은 것에 선다
          let hit: Plat | undefined
          for (const p of plats) if (p.y <= prevY + 1 && p.y >= c.y && c.x >= p.left && c.x <= p.right && (!hit || p.y > hit.y)) hit = p
          if (hit) land(c, hit, now)
          else if (c.y <= 0) land(c, ground(width), now)
        }
        return
      }
      // 서 있는 중: 발판을 따라간다(스크롤). 발판이 사라졌거나 화면 밖으로 나가면 떨어진다
      const p = under(c, width)
      if (c.plat && !p.el) {
        c.plat = undefined
        c.state = 'fall'
        c.vx = c.vy = 0
        return
      }
      c.y = p.y
      const alarm = now < c.alarmUntil
      if (c.state === 'land' && now - c.since > 350) c.state = 'idle'
      if (now < c.talkUntil && !alarm) {
        if (c.state === 'walk' || c.state === 'sit') c.state = 'idle'
        c.next = Math.max(c.next, now + 2500) // 말하는 동안은 다른 행동을 고르지 않는다
        return
      }
      if (alarm && c.state !== 'walk') c.state = 'walk'
      if (c.state === 'walk') {
        c.x += c.facing * (alarm ? 150 : 42) * dt
        if (c.x < p.left || c.x > p.right) {
          if (p.el && !alarm && Math.random() < 0.5) {
            // 말풍선 끝에서 걸어 내려간다(떨어진다)
            c.plat = undefined
            c.state = 'fall'
            c.vx = c.facing * 60
            c.vy = 0
            return
          }
          c.x = Math.min(p.right, Math.max(p.left, c.x))
          c.facing = c.facing > 0 ? -1 : 1
        }
      }
      if (now >= c.next && !alarm) {
        c.next = now + 3000 + Math.random() * 5000
        const r = Math.random()
        const jumpy = c.id === 'noi' ? 0.35 : 0.18
        const reach = plats.filter((q) => q.el !== c.plat && Math.abs(q.y - c.y) < 320 && Math.abs((q.left + q.right) / 2 - c.x) < 260)
        if (c.id === 'noi' && r < 0.08) teleport(c, width)
        else if (r < jumpy && (reach.length > 0 || c.plat)) jump(c, reach.length > 0 && (Math.random() < 0.75 || !c.plat) ? reach[Math.floor(Math.random() * reach.length)] : ground(width), now)
        else if (r < 0.6) { c.state = 'walk'; c.facing = Math.random() < 0.5 ? 1 : -1 }
        else c.state = Math.random() < (c.id === 'sian' ? 0.45 : 0.25) ? 'sit' : 'idle'
        if ((c.state as State) !== 'fall') c.since = now // jump()가 바꿨을 수 있다
      }
    }

    const teleport = (c: Char, width: number) => {
      // 노이: 잡음처럼 사라졌다가 다른 자리에 나타난다
      c.state = 'gone'
      const el = els.current[c.id]
      el?.animate([{ opacity: 1, filter: 'none' }, { opacity: 0, filter: 'hue-rotate(90deg) blur(2px)' }], { duration: 350, fill: 'forwards' })
      setTimeout(() => {
        // 보이는 말풍선 위나 바닥 아무 데로
        const target = plats.length > 0 && Math.random() < 0.7 ? plats[Math.floor(Math.random() * plats.length)] : ground(width)
        c.x = target.left + Math.random() * Math.max(1, target.right - target.left)
        c.y = target.y + 30
        c.vx = c.vy = 0
        c.plat = undefined
        c.state = 'fall'
        el?.animate([{ opacity: 0, filter: 'hue-rotate(90deg) blur(2px)' }, { opacity: 1, filter: 'none' }], { duration: 300, fill: 'forwards' })
        react(c.id, 'teleport')
      }, 500)
    }

    const draw = (c: Char, now: number) => {
      const el = els.current[c.id]
      if (!el) return
      let frame = 'stand'
      const alarm = now < c.alarmUntil
      if (c.state === 'drag') frame = 'droop'
      else if (c.state === 'fall') frame = c.flail || c.vy < -300 ? 'flail' : 'stand'
      else if (c.state === 'land') frame = now - c.since < 170 ? 'land1' : 'land2'
      else if (c.state === 'sit') frame = 'sit'
      else if (c.state === 'walk') frame = `walk${(Math.floor(now / (alarm ? 70 : 140)) % 4) + 1}`
      const want = src(c.id, frame, c.facing)
      if (!el.src.endsWith(want)) el.src = want
      const bob = now < c.talkUntil && c.state === 'idle' ? Math.abs(Math.sin(now / 110)) * 3 : 0 // 말하는 중: 들썩들썩
      el.style.transform = `translate(${c.x - W / 2}px, ${-c.y - bob}px)`
    }

    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(greet)
    }
    // react·fallback은 ref만 쓰므로 한 번만 건다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  // 말풍선 시간이 지나면 지운다
  useEffect(() => {
    const t = setInterval(() => {
      setBubbles((b) => {
        const now = Date.now()
        let changed = false
        const next = { ...b }
        for (const k of Object.keys(next) as Id[]) if (next[k] && next[k]!.until < now) { delete next[k]; changed = true }
        return changed ? next : b
      })
    }, 500)
    return () => clearInterval(t)
  }, [])

  // ── 손가락(마우스) ──
  const touch = useRef<{ id: Id; startX: number; startY: number; lastX: number; lastY: number; lastT: number; vx: number; vy: number; moved: boolean; grabbedAt: number; grabSaid: boolean; flips: number; dir: number } | null>(null)

  const onDown = (id: Id) => (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    touch.current = { id, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), vx: 0, vy: 0, moved: false, grabbedAt: Date.now(), grabSaid: false, flips: 0, dir: 0 }
  }
  const onMove = (e: React.PointerEvent) => {
    const t = touch.current
    if (!t) return
    const c = chars.current[t.id]
    const rect = stage.current!.getBoundingClientRect()
    if (!t.moved && Math.hypot(e.clientX - t.startX, e.clientY - t.startY) > 8) {
      t.moved = true
      c.plat = undefined
      c.state = 'drag'
      c.since = Date.now()
    }
    if (!t.moved) return
    const now = performance.now()
    const dt = Math.max(1, now - t.lastT) / 1000
    const vx = (e.clientX - t.lastX) / dt
    const vy = -(e.clientY - t.lastY) / dt
    t.vx = t.vx * 0.5 + vx * 0.5
    t.vy = t.vy * 0.5 + vy * 0.5
    // 좌우로 빠르게 흔들면 어지러워한다
    const dir = Math.sign(vx)
    if (dir !== 0 && dir !== t.dir && Math.abs(vx) > 500) { t.flips++; t.dir = dir }
    if (t.flips > 5) { t.flips = 0; react(t.id, 'dizzy') }
    t.lastX = e.clientX
    t.lastY = e.clientY
    t.lastT = now
    // 손가락이 옷덜미(머리 위쪽)를 잡은 자리
    c.x = Math.min(rect.width - W / 2, Math.max(W / 2, e.clientX - rect.left))
    c.y = Math.min(rect.height - H * 0.4, Math.max(0, rect.bottom - e.clientY - H * 0.8))
    if (Math.abs(t.vx) > 60) c.facing = t.vx > 0 ? 1 : -1
    if (!t.grabSaid && Date.now() - t.grabbedAt > 600) { t.grabSaid = true; react(t.id, 'grab') }
  }
  const onUp = () => {
    const t = touch.current
    touch.current = null
    if (!t) return
    const c = chars.current[t.id]
    if (!t.moved) {
      // 탭 = 쓰다듬기(호감도 +2)
      react(t.id, 'pet')
      sendMascot('mascot.pet', { agentId: t.id })
      return
    }
    c.vx = Math.max(-1500, Math.min(1500, t.vx))
    c.vy = Math.max(-1500, Math.min(1500, t.vy))
    c.flail = Math.hypot(c.vx, c.vy) > 700
    c.fromHand = true
    c.state = 'fall'
    if (c.flail) react(t.id, 'thrown')
  }

  if (keyboard) return null
  if (!shown)
    return (
      <button className="absolute bottom-1 right-3 z-20 rounded-full bg-[#0f1115]/80 px-2.5 py-1 text-xs text-gray-400 ring-1 ring-white/10 hover:text-gray-200" onClick={() => toggle(true)}>
        노이·시안 부르기
      </button>
    )

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      <div className="mx-auto h-full w-full max-w-3xl px-2">
        <div ref={stage} className="relative h-full select-none" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <button className="pointer-events-auto absolute bottom-1 right-1 z-20 rounded-full px-2 py-0.5 text-xs text-gray-600 hover:text-gray-300" onClick={() => toggle(false)}>
            숨기기
          </button>
          {(['sian', 'noi'] as Id[]).map((id) => (
            <img
              key={id}
              ref={(el) => { els.current[id] = el ?? undefined }}
              src={src(id, 'stand', chars.current[id].facing)}
              alt={NAMES[id]}
              draggable={false}
              onPointerDown={onDown(id)}
              className="pointer-events-auto absolute bottom-0 left-0 cursor-grab"
              style={{ width: W, height: H, zIndex: id === 'noi' ? 11 : 10, touchAction: 'none', transform: `translate(${chars.current[id].x - W / 2}px, 0)` }}
            />
          ))}
          {(Object.keys(bubbles) as Id[]).map((id, i) => {
            const b = bubbles[id]!
            const c = chars.current[id]
            const width = Math.min(260, (stage.current?.clientWidth ?? 300) - 8)
            const left = Math.min(Math.max(4, c.x - width / 2), (stage.current?.clientWidth ?? 300) - width - 4)
            return (
              <div
                key={id}
                className="absolute z-30 flex items-start gap-2 rounded-xl bg-[#14171f]/95 px-2.5 py-2 text-[13px] leading-snug text-gray-100 shadow-lg ring-1 ring-white/10"
                style={{ width, left, bottom: Math.min(H + 6 + c.y + i * 62, (stage.current?.clientHeight ?? 400) - 80) }} // 둘이 같이 말하면 위아래로. 위로 넘치지 않게
              >
                {b.face && (
                  // 상반신 그림에서 얼굴 부분만(PC 마스코트 말풍선과 같은 자리)
                  <div className="h-9 w-9 shrink-0 rounded-full bg-no-repeat" style={{ backgroundImage: `url(${face(id, b.face)})`, backgroundSize: '180%', backgroundPosition: '50% 22%' }} />
                )}
                <div>
                  <div className="text-[11px] font-bold" style={{ color: COLORS[id] }}>{NAMES[id]}</div>
                  {b.text}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
