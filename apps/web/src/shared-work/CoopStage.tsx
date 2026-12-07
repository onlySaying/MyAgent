import { useEffect, useRef, useState, type FormEvent } from 'react'
import { speechSupported, useSpeech } from '../components/input/speech'
import { post } from './work-api'
import { useStageKeyboard } from './use-stage-keyboard'
import { WorldOnePlay } from './WorldOnePlay'
import type { CourseState } from '@myagent/protocol'
import './coop-stage.css'
type Pawn = {
  x: number
  from: number
  facing: number
  at: number
  seq: number
  action: 'walk' | 'jump' | 'idle'
}
type Order = 'switch' | 'cross' | 'follow' | 'wait' | 'help'
type State = {
  noi: Pawn
  sian: Pawn
  cleared: boolean
  latched: boolean
  falls: number
  order: Order
  revision: number
}
export type Room<S = State | CourseState> = {
  id: string
  generation?: string
  role: 'noi' | 'sian'
  partner: string
  ai: boolean
  state: S
}
const orders: Record<Order, string> = {
  switch: '스위치 누르고 있어',
  cross: '다리를 건너가',
  follow: '나를 따라와',
  wait: '여기서 기다려',
  help: '알아서 도와줘',
}
function Actor({ who, p }: { who: 'noi' | 'sian'; p: Pawn }) {
  const [anim, setAnim] = useState(false)
  useEffect(() => {
    if (!p.seq || p.action === 'idle') return
    setAnim(true)
    const end = setTimeout(() => setAnim(false), 230)
    return () => clearTimeout(end)
  }, [p.seq, p.action])
  const pose = anim ? p.action : 'idle'
  return (
    <div
      className={'stage-actor ' + who}
      style={{
        left:
          (p.x === 15
            ? who === 'noi'
              ? 92
              : 96
            : p.x === 0
              ? 4
              : (p.x + 0.5) * 6.25) + '%',
      }}
      data-pawn={who}
      data-tile={p.x}
    >
      <div
        key={p.seq}
        className={p.action === 'jump' && anim ? 'stage-hop' : ''}
      >
        <img
          draggable={false}
          alt={who === 'noi' ? '노이' : '시안'}
          src={
            '/stage/' +
            who +
            '-' +
            pose +
            '-' +
            (p.facing < 0 ? 'l' : 'r') +
            '.webp'
          }
        />
      </div>
    </div>
  )
}
function Play({
  room,
  live,
  accountName,
}: {
  room: Room<State>
  live: boolean
  accountName: string
}) {
  const { state: s, role } = room,
    p = s[role],
    bridge = s.latched || s.noi.x === 3 || s.sian.x === 3
  const [msg, setMsg] = useState(''),
    [draft, setDraft] = useState('')
  const scene = useStageKeyboard(live && !s.cleared, p.facing, async (move) => {
    await send({ move, seq: p.seq })
  })
  async function send(body: object) {
    if (!live || s.cleared) return
    try {
      await post('/games/' + room.id + '/input', body)
      setMsg('')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '다시 시도해 주세요.')
    }
  }
  async function command(v: string) {
    scene.current?.focus({ preventScroll: true })
    await send({ order: v })
  }
  const mic = useSpeech((text) => {
    setDraft(text)
    void command(text)
  }, setMsg)
  const hint = s.cleared
    ? '두 자매가 출구에 도착했어요.'
    : s.latched
      ? '작은 틈은 점프로 넘고, 둘 다 출구에 도착하세요.'
      : bridge
        ? '한 명이 발판을 지키는 동안 다른 한 명이 건너가 레버를 밟으세요.'
        : '한 명이 분홍 발판에 서면 다리가 나타나요.'
  return (
    <div
      className="coop-play"
      data-stage={room.id}
      data-role={role}
      data-clear={s.cleared}
      data-bridge={bridge}
      data-latched={s.latched}
    >
      <header>
        <div>
          <p className="stage-kicker">STAGE 01</p>
          <h2>구름 우체국</h2>
        </div>
        <div className="stage-player">
          {accountName} (나) · {role === 'noi' ? '노이' : '시안'}
          <br />
          <span>
            {room.ai
              ? 'AI 동료 · 시안'
              : room.partner + ' · ' + (role === 'noi' ? '시안' : '노이')}
          </span>
        </div>
      </header>
      <div
        className="stage-scene"
        role="group"
        tabIndex={0}
        aria-label="구름 우체국 게임판"
        aria-describedby="stage-key-help"
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp Space"
        ref={scene}
      >
        <div className="stage-clouds" />
        <div className="stage-sun" />
        <div className="stage-hills" />
        <div className="stage-hills near" />
        <div className="stage-flag" style={{ left: '96%' }}>
          ✉
        </div>
        <div className="stage-terrain">
          {Array.from({ length: 16 }, (_, i) => (
            <div
              key={i}
              className={
                i === 12
                  ? 'void'
                  : i >= 5 && i <= 7
                    ? bridge
                      ? 'bridge on'
                      : 'bridge'
                    : 'ground' +
                      (i === 3 ? ' pad' : '') +
                      (i === 9 ? ' lever' : '')
              }
            >
              {i === 3 ? (
                <i data-on={bridge} />
              ) : i === 9 ? (
                <b data-on={s.latched} />
              ) : null}
            </div>
          ))}
        </div>
        <Actor who="sian" p={s.sian} />
        <Actor who="noi" p={s.noi} />
      </div>
      <p className="stage-hint" role="status">
        {hint}
      </p>
      <p className="stage-sub" id="stage-key-help">
        <kbd>←</kbd> <kbd>→</kbd> 이동 (길게 눌러 걷기)　<kbd>Space</kbd> 또는{' '}
        <kbd>↑</kbd> 점프 {s.falls > 0 && '체크포인트 복귀 ' + s.falls + '회'}
      </p>
      {room.ai && !s.cleared && (
        <form
          className="stage-command"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              scene.current?.focus({ preventScroll: true })
            }
          }}
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) void command(draft)
          }}
        >
          <label htmlFor="sian-stage-order">시안에게 부탁하기</label>
          <div>
            <input
              id="sian-stage-order"
              value={mic.listening ? mic.interim : draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="예: 스위치 누르고 있어"
            />
            {speechSupported && (
              <button
                type="button"
                disabled={!live}
                onClick={mic.listening ? mic.stop : mic.start}
              >
                {mic.listening ? '말 끝내기' : '마이크'}
              </button>
            )}
            <button disabled={!live || !draft.trim()}>전달</button>
          </div>
          <div className="stage-orders">
            {(Object.keys(orders) as Order[]).map((o) => (
              <button
                type="button"
                disabled={!live}
                key={o}
                aria-pressed={s.order === o}
                onClick={() => void command(orders[o])}
              >
                {orders[o]}
              </button>
            ))}
          </div>
        </form>
      )}
      {msg && <p role="alert">{msg}</p>}
    </div>
  )
}
export function CoopStage({
  rooms,
  live,
  accountName,
}: {
  rooms: Room[]
  live: boolean
  accountName: string
}) {
  const [mode, modeSet] = useState<'ai' | 'duo'>('ai'),
    [id, sel] = useState(''),
    [newGame, createForm] = useState(false),
    [err, setErr] = useState(''),
    [working, wait] = useState(false)
  const key = useRef<{ mode: string; peer: string; id: string } | null>(null),
    room = rooms.find((r) => r.id === id) ?? rooms[0]
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (working) return
    const peer = String(new FormData(e.currentTarget).get('peer') ?? '').trim()
    if (!key.current || key.current.mode !== mode || key.current.peer !== peer)
      key.current = { id: crypto.randomUUID(), mode, peer }
    wait(true)
    try {
      const res = await post('/games', key.current)
      sel(res.id)
      createForm(false)
      key.current = null
      setErr('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : '시작하지 못했어요.')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="coop-stage">
      {room && (
        <div className="stage-rooms">
          <select
            aria-label="스테이지 선택"
            value={room.id}
            onChange={(e) => {
              sel(e.target.value)
              createForm(false)
            }}
          >
            {rooms.map((r, i) => (
              <option key={r.id} value={r.id}>
                {rooms.length - i}. {r.partner}{' '}
                {r.state.cleared ? '(완료)' : ''}
              </option>
            ))}
          </select>
          <button onClick={() => createForm(!newGame)}>
            {newGame ? '닫기' : '새 스테이지'}
          </button>
        </div>
      )}
      {(!room || newGame) && (
        <form className="stage-start" onSubmit={create}>
          <h2>월드 1-1</h2>
          <p>파이프와 계단을 넘어 두 자매가 함께 성에 도착하세요.</p>
          <label>
            함께할 상대
            <select
              value={mode}
              onChange={(e) => modeSet(e.target.value as 'ai' | 'duo')}
            >
              <option value="ai">AI 동료 시안</option>
              <option value="duo">다른 계정의 플레이어</option>
            </select>
          </label>
          {mode === 'duo' && (
            <label>
              상대 계정 이름
              <input name="peer" required maxLength={32} />
            </label>
          )}
          <p className="stage-sub">
            {mode === 'duo'
              ? '두 사람 모두 작업 계정이 필요해요. 상대가 가입한 이름을 입력하면 서로의 계정 이름이 게임에 표시돼요. 방을 만든 사람은 노이, 초대받은 사람은 시안을 조작해요.'
              : '내 계정 하나로 시작해요. 내가 노이를 조작하고 시안은 AI 동료로 함께해요.'}
          </p>
          <button disabled={!live || working}>스테이지 시작</button>
        </form>
      )}
      {err && <p role="alert">{err}</p>}
      {room &&
        !newGame &&
        ('course' in room.state ? (
          <WorldOnePlay
            key={room.id}
            room={{ ...room, state: room.state }}
            live={live}
            accountName={accountName}
          />
        ) : (
          <Play
            key={room.id}
            room={{ ...room, state: room.state }}
            live={live}
            accountName={accountName}
          />
        ))}
    </div>
  )
}
