import { MessageType, type ClientEnvelope, type ServerEnvelope } from '@myagent/protocol'
import { deviceIdentity } from './device'

// 서버와의 WebSocket 연결을 맡습니다. 프로토콜 규칙(protocol 패키지 주석)을 클라이언트 쪽에서 지킵니다.
//
// - 연결되면 hello를 보내고, 서버는 상태 전체(설정, 대화)로 답한다. 재접속해도 같다(재동기화).
// - 20초마다 ping. 서버는 60초 동안 아무 메시지가 없으면 연결을 끊는다.
// - 끊기면 0.5초, 1초, 2초 … 최대 10초 간격으로 다시 붙는다.
// - 서버 메시지의 seq가 건너뛰면 놓친 메시지가 있다는 뜻이므로 hello를 다시 보내 상태를 맞춘다.
// - 방송에 붙은 eventId(방 단위 번호)를 기억했다가, 다시 연결할 때 hello에 lastEventId로 보낸다.
//   서버가 그 뒤를 갖고 있으면 놓친 것만 오고(welcome.resumed = true), 아니면 상태 전체가 온다.
//   새로 고침하면 화면 상태가 없으므로 번호도 버린다(메모리에만 둔다).

export type ConnectionState = 'connecting' | 'open' | 'closed'

type Handler = (msg: ServerEnvelope) => void

export class RealtimeClient {
  private socket?: WebSocket
  private nextId = 0
  private lastSeq = 0
  private lastEventId?: string
  private retry = 0
  private heartbeat?: number
  private reconnectTimer?: number
  private stopped = false

  private readonly url: string
  private readonly onMessage: Handler
  private readonly onState: (s: ConnectionState) => void

  constructor(url: string, onMessage: Handler, onState: (s: ConnectionState) => void) {
    // Vite 설정(erasableSyntaxOnly)은 생성자 매개변수로 필드를 만드는 문법을 막아서, 필드를 따로 적는다.
    this.url = url
    this.onMessage = onMessage
    this.onState = onState
  }

  start(): void {
    this.stopped = false
    this.connect()
  }

  stop(): void {
    this.stopped = true
    clearInterval(this.heartbeat)
    clearTimeout(this.reconnectTimer)
    this.socket?.close()
  }

  send<T>(type: string, data?: T): number {
    const id = ++this.nextId
    const envelope: ClientEnvelope<T> = { type, id, data }
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(envelope))
    return id
  }

  private hello() {
    return { client: 'web', ...deviceIdentity(), ...(this.lastEventId ? { lastEventId: this.lastEventId } : {}) }
    // 기기 정보(id, 이름, 종류)를 같이 보내 기기 목록에 오른다(실시간 동기화 B단계)
  }

  private connect(): void {
    this.onState('connecting')
    const ws = new WebSocket(this.url)
    this.socket = ws

    ws.onopen = () => {
      this.retry = 0
      this.lastSeq = 0 // 연결마다 서버의 seq는 1부터 다시 시작한다
      this.onState('open')
      this.send(MessageType.Hello, this.hello())
      clearInterval(this.heartbeat)
      this.heartbeat = window.setInterval(() => this.send(MessageType.Ping), 20_000)
    }

    ws.onmessage = (ev) => {
      let msg: ServerEnvelope
      try {
        msg = JSON.parse(ev.data as string) as ServerEnvelope
      } catch {
        return
      }

      if (msg.seq !== this.lastSeq + 1 && this.lastSeq !== 0) {
        // 놓친 메시지가 있다. 이번 메시지는 버리고 상태 전체를 다시 받는다.
        console.warn(`seq gap ${this.lastSeq} → ${msg.seq}, resync`)
        this.lastSeq = msg.seq
        this.send(MessageType.Hello, this.hello())
        return
      }
      this.lastSeq = msg.seq
      this.onMessage(msg)
      if (msg.eventId) this.lastEventId = msg.eventId // 적용한 뒤에 기억한다
    }

    ws.onclose = (ev) => {
      clearInterval(this.heartbeat)
      this.onState('closed')
      if (this.stopped) return
      if (ev.code === 4401) {
        // 인증 없음·기기 해제(실시간 동기화 C단계). 다시 붙어도 소용없으니 코드를 넣는 페이지로
        location.assign('/pair')
        return
      }
      const delay = Math.min(10_000, 500 * 2 ** this.retry++)
      this.reconnectTimer = window.setTimeout(() => this.connect(), delay)
    }
  }
}

export function defaultSocketUrl(): string {
  // 화면을 내보낸 주소와 같은 곳의 /ws. 개발 중이면 Vite가 서버로 넘겨 준다.
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}
