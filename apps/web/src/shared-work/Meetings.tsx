import { useEffect, useRef, useState, type FormEvent } from 'react'
import { speechSupported, useSpeech } from '../components/input/speech'
import { post } from './work-api'

export type Meeting = {
  id: string
  title: string
  peer: string
  ownVersion: number
  revision: number
  confirmed: string | null
  slots: { time: string; mine: boolean; peer: boolean }[]
}
const field =
  'min-w-0 rounded-lg border border-white/20 bg-[#171e28] px-3 py-2 text-sm'
const button =
  'rounded-lg bg-sky-200 px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40'
const shortDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const label = (time: string) => shortDate.format(new Date(time + ':00+09:00'))
type Stamp = Pick<Meeting, 'revision' | 'ownVersion'>
function Conversation({ m, live }: { m: Meeting; live: boolean }) {
  const [agent, setAgent] = useState<'noi' | 'sian'>('noi'),
    [draft, setDraft] = useState(''),
    [reply, setReply] = useState(''),
    [replyRevision, setReplyRevision] = useState<number | null>(null),
    [busy, setBusy] = useState(false)
  const draftStamp = useRef<Stamp | null>(null),
    lock = useRef(false),
    active = useRef(true)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    active.current = true
    const t = setInterval(() => setNow(Date.now()), 10000)
    return () => {
      active.current = false
      clearInterval(t)
    }
  }, [])
  const url = '/meetings/' + m.id
  function stamp() {
    return { revision: m.revision, ownVersion: m.ownVersion }
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current || !live) return
    lock.current = true
    setBusy(true)
    setReplyRevision(null)
    setReply('')
    try {
      await fn()
    } catch (e) {
      if (active.current)
        setReply(e instanceof Error ? e.message : '다시 시도해 주세요.')
    } finally {
      lock.current = false
      if (active.current) setBusy(false)
    }
  }
  function say(text: string, version: Stamp) {
    if (!text.trim()) return
    void run(async () => {
      const res = await post(url + '/say', { agent, text, ...version })
      if (active.current) {
        setReplyRevision(res.revision)
        setReply((agent === 'noi' ? '노이　' : '시안　') + res.reply)
        setDraft('')
        draftStamp.current = null
      }
    })
  }
  const speech = useSpeech((text) => {
    setDraft(text)
    say(text, draftStamp.current ?? stamp())
  }, setReply)
  async function readFile(file?: File) {
    if (!file) return
    const version = stamp()
    await run(async () => {
      if (file.size > 4 * 1024 * 1024)
        throw Error('4MB 이하의 WAV 파일을 선택해 주세요.')
      const r = await fetch('/api/workboard' + url + '/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav', 'x-myagent-work': 'board' },
        body: file,
      })
      const data = await r.json()
      if (!r.ok) throw Error(data.message || '음성을 읽지 못했어요.')
      if (active.current) {
        draftStamp.current = version
        setDraft(data.text)
        setReply('받아쓴 말을 확인한 뒤 보내세요.')
      }
    })
  }
  const name = agent === 'noi' ? '노이' : '시안'
  return (
    <section
      data-meeting={m.id}
      data-revision={m.revision}
      data-confirmed={m.confirmed ?? ''}
      className="rounded-xl border border-white/15 bg-[#19232d] p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{m.title}</h2>
        <span className="text-sm text-slate-300">
          {m.peer} 님과 조율 · 한국 시간
        </span>
      </div>
      {m.confirmed && (
        <p className="mt-2 text-emerald-200" role="status">
          회의 확정　{label(m.confirmed)}
        </p>
      )}
      <ul className="my-3 grid gap-2">
        {m.slots.map((s) => (
          <li
            key={s.time}
            data-slot={s.time}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-[#0f1821] p-2"
          >
            <strong className="text-sm">{label(s.time)}</strong>
            <span className="text-xs text-slate-300">
              {s.mine && s.peer
                ? '둘 다 가능'
                : s.mine
                  ? '나만 가능'
                  : m.peer + ' 님만 가능'}
            </span>
            <button
              className={button + ' ml-auto'}
              disabled={
                busy ||
                !live ||
                !s.mine ||
                !s.peer ||
                !!m.confirmed ||
                Date.parse(s.time + ':00+09:00') <= now
              }
              onClick={() =>
                void run(async () => {
                  await post(url + '/confirm', {
                    time: s.time,
                    revision: m.revision,
                  })
                  setReply('공유 회의에 확정했어요.')
                })
              }
            >
              확정
            </button>
          </li>
        ))}
      </ul>
      {!m.slots.length && (
        <p className="my-3 text-sm text-slate-300">
          가능한 요일과 시간을 먼저 말해 주세요.
        </p>
      )}
      <form
        className="grid gap-2 border-t border-white/10 pt-3"
        onSubmit={(e) => {
          e.preventDefault()
          say(draft, draftStamp.current ?? stamp())
        }}
      >
        <div className="flex items-center gap-2">
          {(['noi', 'sian'] as const).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={agent === a}
              disabled={busy || speech.listening}
              className={
                'rounded-full border px-3 py-1 text-sm ' +
                (agent === a
                  ? 'border-sky-200 text-sky-200'
                  : 'border-white/20 text-slate-300')
              }
              onClick={() => {
                setAgent(a)
                setReply('')
              }}
            >
              {a === 'noi' ? '노이' : '시안'}
            </button>
          ))}
          <label className="ml-auto cursor-pointer text-xs text-sky-200">
            음성 메모 (WAV)
            <input
              aria-label="음성 메모"
              type="file"
              accept="audio/wav,.wav"
              className="sr-only"
              disabled={busy || !live || speech.listening}
              onChange={(e) => {
                const f = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                void readFile(f)
              }}
            />
          </label>
        </div>
        <div className="flex gap-2">
          <input
            aria-label="회의 시간 말하기"
            className={field + ' flex-1'}
            placeholder={name + '에게 “화요일 오후 세 시만 가능해”'}
            maxLength={500}
            value={speech.listening ? speech.interim : draft}
            readOnly={speech.listening}
            onChange={(e) => {
              if (!draft || !e.target.value) draftStamp.current = stamp()
              setDraft(e.target.value)
            }}
          />
          {speechSupported && (
            <button
              type="button"
              className="text-sm text-sky-200"
              disabled={busy || !live}
              onClick={() => {
                if (speech.listening) speech.stop()
                else {
                  draftStamp.current = stamp()
                  speech.start()
                }
              }}
            >
              {speech.listening ? '말 끝내기' : '마이크'}
            </button>
          )}
          <button
            className={button}
            disabled={busy || !live || !draft.trim() || speech.listening}
          >
            보내기
          </button>
        </div>
      </form>
      {reply && (replyRevision === null || m.revision <= replyRevision) && (
        <p
          role="status"
          data-meeting-reply
          className="mt-2 text-sm text-amber-100"
        >
          {reply}
        </p>
      )}
    </section>
  )
}
export function Meetings({
  meetings,
  live,
}: {
  meetings: Meeting[]
  live: boolean
}) {
  const [id, select] = useState(''),
    [creating, setCreating] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const formKey = useRef<{ title: string; peer: string; id: string } | null>(
    null,
  )
  const chosen = meetings.find((x) => x.id === id) ?? meetings[0]
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget),
      title = String(data.get('title')).trim(),
      peer = String(data.get('peer')).trim()
    if (formKey.current?.title !== title || formKey.current.peer !== peer)
      formKey.current = { title, peer, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const res = await post('/meetings', formKey.current)
      select(res.id)
      setCreating(false)
      formKey.current = null
    } catch (e) {
      setError(e instanceof Error ? e.message : '생성에 실패했어요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-3">
      {chosen && (
        <div className="flex items-center gap-2">
          <label className="text-sm text-slate-300">
            회의{' '}
            <select
              className={field}
              aria-label="참여 중인 회의"
              value={chosen.id}
              onChange={(e) => select(e.target.value)}
            >
              {meetings.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title} · {x.peer}
                </option>
              ))}
            </select>
          </label>
          <button
            className="ml-auto text-sm text-sky-200"
            onClick={() => setCreating(!creating)}
          >
            {creating ? '닫기' : '새 회의'}
          </button>
        </div>
      )}
      {(!chosen || creating) && (
        <form onSubmit={create} className="grid gap-2">
          <label className="grid gap-1 text-sm">
            회의 이름
            <input name="title" required maxLength={80} className={field} />
          </label>
          <label className="grid gap-1 text-sm">
            함께할 계정 이름
            <input name="peer" required maxLength={32} className={field} />
          </label>
          <button className={button} disabled={!live || busy}>
            조율 시작
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {chosen && <Conversation key={chosen.id} m={chosen} live={live} />}
    </div>
  )
}
