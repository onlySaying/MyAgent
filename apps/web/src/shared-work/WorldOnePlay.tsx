import { memo, useState, type CSSProperties } from 'react'
import {
  courseWidth,
  courseDoor,
  courseFlag,
  hiddenBlock,
  terrain,
  type CourseArea,
  type CourseRunner,
  type CourseState,
} from '@myagent/protocol'
import type { Room } from './CoopStage'
import { speechSupported, useSpeech } from '../components/input/speech'
import { useCourseControls } from './use-course-controls'
import { post } from './work-api'
import './world-one.css'

const columns = 24,
  rows = 15
function box(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
): CSSProperties {
  return {
    left: (x * 100) / width + '%',
    top: (y * 100) / rows + '%',
    width: (w * 100) / width + '%',
    height: (h * 100) / rows + '%',
  }
}
const Landscape = memo(function Landscape({
  area,
  revealed,
}: {
  area: CourseArea
  revealed: boolean
}) {
  const width = courseWidth[area]
  return (
    <>
      {area === 'surface' && (
        <>
          <div className="course-castle" style={box(202, 8, 5, 5, width)}>
            <i />
            <b />
          </div>
          <div
            className="course-pole"
            style={box(courseFlag + 0.4, 2, 0.13, 10, width)}
          >
            <i />
          </div>
        </>
      )}
      {terrain[area].map(({ x, y, w, h, kind }, i) => (
        <div
          aria-hidden="true"
          key={i}
          className={'course-tile ' + kind}
          style={box(x, y, w, h, width)}
        >
          {kind === 'block' ? '?' : ''}
        </div>
      ))}
      {area === 'surface' && revealed && (
        <div
          className="course-tile spent"
          style={box(hiddenBlock.x, hiddenBlock.y, 1, 1, width)}
        />
      )}
    </>
  )
})
function Sprite({
  who,
  p,
  width,
}: {
  who: 'noi' | 'sian'
  p: CourseRunner
  width: number
}) {
  return (
    <img
      className="course-pawn"
      draggable={false}
      alt={who === 'noi' ? '노이' : '시안'}
      data-pawn={who}
      data-tile={Math.floor(p.x)}
      data-height={p.y.toFixed(2)}
      style={box(
        p.x - 0.77 + (p.finished ? (who === 'noi' ? -0.32 : 0.32) : 0),
        p.y - 1.65,
        1.54,
        1.65,
        width,
      )}
      src={
        '/stage/' +
        who +
        '-' +
        p.action +
        '-' +
        (p.facing < 0 ? 'l' : 'r') +
        '.webp'
      }
    />
  )
}
function location(p: CourseRunner) {
  if (p.finished) return '성 도착'
  if (p.area === 'cellar') return '지하 통로'
  return '지상 ' + Math.min(99, Math.round((p.x / courseDoor) * 100)) + '%'
}
export function WorldOnePlay({
  room,
  live,
  accountName,
}: {
  room: Room<CourseState>
  live: boolean
  accountName: string
}) {
  const s = room.state,
    own = s[room.role],
    other = room.role === 'noi' ? 'sian' : 'noi',
    buddy = s[other]
  const [msg, message] = useState(''),
    [draft, setDraft] = useState('')
  const scene = useCourseControls(
    room.id,
    live && !own.finished,
    own.seq,
    room.generation,
    message,
  )
  const mic = useSpeech((words) => {
    setDraft(words)
    void command(words)
  }, message)
  async function command(order: string) {
    if (!order.trim() || !live) return
    try {
      await post('/games/' + room.id + '/input', { order, generation: room.generation })
      message('')
      scene.current?.focus({ preventScroll: true })
    } catch (e) {
      message(e instanceof Error ? e.message : '명령을 전송하지 못했어요.')
    }
  }
  const width = courseWidth[own.area],
    visible = Math.min(columns, width)
  const camera = Math.max(0, Math.min(width - visible, own.x - visible * 0.39))
  const mine = room.role === 'noi' ? '노이' : '시안',
    theirs = other === 'noi' ? '노이' : '시안'
  const orderLabels = {
    help: '알아서 도와줘',
    follow: '따라와',
    wait: '기다려',
    cross: '출구로 가',
  }
  return (
    <section
      className="coop-play course-play"
      data-stage={room.id}
      data-course={s.course}
      data-role={room.role}
      data-clear={s.cleared}
      data-revision={s.revision}
    >
      <header>
        <h2>월드 1-1</h2>
        <div className="stage-player">
          {accountName} (나) · {mine}
          <br />
          <span>
            {room.ai ? 'AI 동료' : room.partner} · {theirs}
          </span>
        </div>
      </header>
      <div
        ref={scene}
        className={'stage-scene course-scene ' + own.area}
        tabIndex={0}
        role="group"
        aria-label="월드 1-1 게임판"
        aria-describedby="stage-key-help"
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Space"
      >
        {own.area === 'surface' && (
          <>
            <div className="stage-sun" />
            <div className="stage-hills" />
            <div className="stage-hills near" />
            <div className="stage-clouds" />
          </>
        )}
        <div
          key={own.area}
          className="course-track"
          style={{
            width: (width / columns) * 100 + '%',
            left:
              width < columns ? ((columns - width) / columns) * 50 + '%' : '0',
            transform: 'translateX(' + (-camera / width) * 100 + '%)',
          }}
        >
          <Landscape area={own.area} revealed={s.revealed} />
          {(['sian', 'noi'] as const)
            .filter((who) => s[who].area === own.area)
            .map((who) => (
              <Sprite
                key={who + '-' + s[who].area + '-' + s.falls}
                who={who}
                p={s[who]}
                width={width}
              />
            ))}
        </div>
      </div>
      <div className="course-status">
        <span>
          <b>노이</b> {location(s.noi)}
        </span>
        <span>
          <b>시안</b> {location(s.sian)}
        </span>
      </div>
      {s.cleared || own.finished || buddy.finished ? (
        <p className="stage-hint" role="status">
          {s.cleared
            ? '두 자매가 성에 도착했어요.'
            : (own.finished ? mine : theirs) +
              ' 도착 · 동료를 기다리는 중이에요.'}
        </p>
      ) : null}
      <p className="stage-sub" id="stage-key-help">
        <kbd>← →</kbd> 이동　<kbd>Space</kbd> 또는 <kbd>↑</kbd> 점프　
        <kbd>↓</kbd> 파이프 진입
      </p>
      {room.ai && !s.cleared && (
        <form
          className="stage-command"
          onSubmit={(e) => {
            e.preventDefault()
            void command(draft)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') scene.current?.focus()
          }}
        >
          <label htmlFor="sian-stage-order">시안에게 부탁하기</label>
          <div>
            <input
              id="sian-stage-order"
              value={mic.listening ? mic.interim : draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="예: 여기서 기다려"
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
            {Object.entries(orderLabels).map(([k, v]) => (
              <button
                key={k}
                type="button"
                disabled={!live}
                aria-pressed={s.order === k}
                onClick={() => void command(v)}
              >
                {v}
              </button>
            ))}
          </div>
        </form>
      )}
      {msg && <p role="alert">{msg}</p>}
    </section>
  )
}
