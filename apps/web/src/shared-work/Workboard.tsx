import { useEffect, useRef, useState, type FormEvent } from 'react'

import { CoopStage, type Room } from './CoopStage'
import { Meetings, type Meeting } from './Meetings'
import { post } from './work-api'

type User = { id: string; name: string }
type Task = {
  id: string
  title: string
  ownerId: string | null
  ownerName: string | null
  completed: number | null
}
const base = '/api/workboard'
const field =
  'rounded-lg border border-white/20 bg-[#171e28] px-3 py-2 text-base'
const button =
  'rounded-lg bg-sky-200 px-4 py-2 font-semibold text-slate-950 hover:bg-sky-100 disabled:opacity-45'
export default function Workboard() {
  const [user, setUser] = useState<User | null>()
  const [tasks, setTasks] = useState<Task[]>([])
  const [live, setLive] = useState(false)
  const [view, setView] = useState(
    new URLSearchParams(location.search).get('view') ?? 'tasks',
  )
  const [rooms, setRooms] = useState<Room[]>([])
  const [gameLive, setGameLive] = useState(false)
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [meetingLive, setMeetingLive] = useState(false)
  const [register, setRegister] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState('')
  const createKey = useRef<{ title: string; id: string } | null>(null)
  const lock = useRef(false)

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function restore() {
      try {
        const res = await fetch(base + '/me', { cache: 'no-store' })
        if (!res.ok) throw Error()
        const data = await res.json()
        if (active) {
          setMessage('')
          setUser(data.user)
        }
      } catch {
        if (active) {
          setMessage('작업 서버에 다시 연결하는 중이에요.')
          timer = setTimeout(restore, 1800)
        }
      }
    }
    void restore()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (!user) return
    const source = new EventSource(base + '/updates?gameDeltas=1')
    let active = true
    source.onmessage = (event) => {
      if (active) {
        setTasks(JSON.parse(event.data))
        setLive(true)
      }
    }
    source.addEventListener('games', (e) => {
      if (active) {
        setRooms(JSON.parse((e as MessageEvent).data))
        setGameLive(true)
      }
    })
    source.addEventListener('game', (event) => {
      if (!active) return
      const next: Room = JSON.parse(event.data)
      setRooms((current) => {
        const i = current.findIndex((r) => r.id === next.id)
        if (i < 0) return [next, ...current]
        if (current[i].state.revision >= next.state.revision) return current
        return current.map((room, index) => (index === i ? next : room))
      })
    })
    source.addEventListener('meetings', (event) => {
      if (active) {
        setMeetings(JSON.parse((event as MessageEvent).data))
        setMeetingLive(true)
      }
    })
    const signedOut = () => {
      if (active) {
        source.close()
        setUser(null)
        setTasks([])
        setLive(false)
        setMessage('다시 로그인해 주세요.')
      }
    }
    source.addEventListener('signedout', signedOut)
    source.onerror = async () => {
      if (active) {
        setMeetingLive(false)
        setGameLive(false)
      }
      if (!active) return
      setLive(false)
      try {
        const res = await fetch(base + '/me', { cache: 'no-store' })
        if (res.ok && !(await res.json()).user) signedOut()
      } catch {
        /* EventSource reconnects and receives a fresh server snapshot. */
      }
    }
    return () => {
      active = false
      source.close()
      setRooms([])
      setGameLive(false)
      setMeetings([])
      setMeetingLive(false)
    }
  }, [user])

  async function act(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      await fn()
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : '작업 서버에 연결하지 못했어요.',
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void act(async () => {
      const res = await post(
        register ? '/register' : '/login',
        Object.fromEntries(data),
      )
      setUser(res.user)
    })
  }
  function create(event: FormEvent) {
    event.preventDefault()
    void act(async () => {
      if (createKey.current?.title !== title)
        createKey.current = { title, id: crypto.randomUUID() }
      await post('/tasks', createKey.current!)
      createKey.current = null
      setTitle('')
    })
  }
  function update(task: Task, action: 'claim' | 'complete') {
    void act(async () => {
      await post('/tasks/' + task.id + '/' + action)
      setMessage(action === 'claim' ? '작업을 맡았어요.' : '작업을 완료했어요.')
    })
  }

  return (
    <main className="h-full overflow-y-auto bg-[#10151d] text-[#ecf0f4]">
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-3">
        <a className="text-sm font-semibold text-sky-200" href="/">
          ‹ 노이·시안
        </a>
        {user && (
          <div className="flex items-center gap-4 text-sm">
            <strong data-account>{user.name}</strong>
            <button
              className="text-white/60"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await post('/logout')
                  setUser(null)
                  setTasks([])
                  setLive(false)
                })
              }
            >
              로그아웃
            </button>
          </div>
        )}
      </header>
      <section
        className={
          view === 'stage'
            ? 'mx-auto max-w-5xl px-4 py-6'
            : 'mx-auto max-w-2xl px-5 py-6'
        }
      >
        <div className="mb-5 flex items-center justify-between">
          <h1 className="text-2xl font-bold">
            {view === 'stage'
              ? '협동 스테이지'
              : view === 'meetings'
                ? '회의 조율'
                : '공유 작업'}
          </h1>
          {user && (
            <span
              data-live={live}
              role="status"
              className={
                live ? 'text-sm text-emerald-300' : 'text-sm text-amber-200'
              }
            >
              {live ? '● 연결됨' : '◌ 다시 연결 중'}
            </span>
          )}
        </div>
        {user === undefined && <p>작업 계정을 확인하는 중이에요.</p>}
        {user === null && (
          <form onSubmit={login} className="grid max-w-sm gap-3">
            <h2 className="font-semibold">
              {register ? '작업 계정 만들기' : '작업 계정 로그인'}
            </h2>
            <p className="text-sm text-slate-300" id="work-account-help">
              {register
                ? '계정 이름은 2~32자, 비밀번호는 8~128자로 정해 주세요. 함께 플레이할 때 이 이름이 상대에게 표시돼요.'
                : '처음이라면 아래 ‘새 계정 만들기’에서 내 이름과 비밀번호를 정해 주세요. 이미 가입했다면 그 계정으로 로그인하세요.'}
            </p>
            <label className="grid gap-1 text-sm">
              계정 이름
              <input
                className={field}
                required
                minLength={2}
                maxLength={32}
                name="name"
                aria-describedby="work-account-help"
                autoComplete="username"
              />
            </label>
            <label className="grid gap-1 text-sm">
              비밀번호
              <input
                className={field}
                type="password"
                required
                minLength={8}
                maxLength={128}
                name="password"
                autoComplete={register ? 'new-password' : 'current-password'}
              />
            </label>
            <button className={button} disabled={busy}>
              {register ? '계정 만들기' : '로그인'}
            </button>
            <button
              type="button"
              className="text-sm text-sky-200"
              onClick={() => {
                setRegister(!register)
                setMessage('')
              }}
            >
              {register ? '기존 계정으로 로그인' : '새 계정 만들기'}
            </button>
          </form>
        )}
        {user && (
          <>
            <nav aria-label="작업 공간" className="mb-3 flex gap-3 text-sm">
              {(
                [
                  ['tasks', '작업 목록'],
                  ['meetings', '회의 조율'],
                  ['stage', '협동 스테이지'],
                ] as const
              ).map(([key, title]) => (
                <button
                  key={key}
                  aria-pressed={view === key}
                  className={view === key ? 'text-sky-200' : 'text-white/60'}
                  onClick={() => {
                    setView(key)
                    setMessage('')
                    const url = new URL(location.href)
                    url.searchParams.set('view', key)
                    history.replaceState(null, '', url)
                  }}
                >
                  {title}
                </button>
              ))}
            </nav>
            {view === 'stage' ? (
              <CoopStage
                rooms={rooms}
                live={live && gameLive}
                accountName={user.name}
              />
            ) : view === 'meetings' ? (
              <Meetings meetings={meetings} live={live && meetingLive} />
            ) : (
              <>
                <form className="mb-5 flex gap-2" onSubmit={create}>
                  <input
                    aria-label="새 작업 이름"
                    placeholder="새 작업 이름"
                    className={field + ' min-w-0 flex-1'}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    maxLength={100}
                  />
                  <button
                    className={button}
                    disabled={!live || busy || !title.trim()}
                  >
                    추가
                  </button>
                </form>
                {!tasks.length && live && (
                  <p className="text-sm text-white/60">등록된 작업이 없어요.</p>
                )}
                <ul className="grid gap-3">
                  {tasks.map((task) => {
                    const finished = task.completed !== null,
                      mine = task.ownerId === user.id
                    return (
                      <li
                        key={task.id}
                        data-task={task.id}
                        data-owner={task.ownerId ?? ''}
                        data-completed={finished}
                        className="rounded-xl border border-white/15 bg-[#19232d] p-5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <h2 className="break-words text-xl font-semibold">
                            {task.title}
                          </h2>
                          <span
                            className={
                              'shrink-0 rounded-full px-3 py-1 text-sm ' +
                              (finished
                                ? 'bg-emerald-950 text-emerald-200'
                                : task.ownerId
                                  ? 'bg-sky-950 text-sky-200'
                                  : 'bg-slate-700 text-slate-100')
                            }
                          >
                            {finished
                              ? '완료'
                              : task.ownerId
                                ? '진행 중'
                                : '대기'}
                          </span>
                        </div>
                        <p className="mt-3 mb-4 text-base text-slate-300">
                          담당자　
                          <strong className="text-white">
                            {task.ownerName ?? '미정'}
                          </strong>
                        </p>
                        {!finished &&
                          (!task.ownerId ? (
                            <button
                              className={button}
                              disabled={!live || busy}
                              onClick={() => update(task, 'claim')}
                            >
                              맡기
                            </button>
                          ) : (
                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                className={button}
                                disabled={!live || busy || !mine}
                                onClick={() => update(task, 'complete')}
                              >
                                완료하기
                              </button>
                              {!mine && (
                                <span className="text-sm text-white/65">
                                  담당자만 완료할 수 있어요.
                                </span>
                              )}
                            </div>
                          ))}
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </>
        )}
        {message && (
          <p role="status" className="mt-4 text-sm text-amber-100">
            {message}
          </p>
        )}
      </section>
    </main>
  )
}
