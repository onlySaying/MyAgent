// 방 이벤트 버스입니다. (실시간 동기화 A단계, docs/design/realtime-redis.md)
//
// 모든 방송(chat.delta, chat.tool, settings.state …)에 방 단위 번호(eventId)를 붙여 기록해 둡니다.
// 기기가 다시 연결하면서 "마지막으로 받은 번호"를 알려 주면, 그 뒤의 이벤트만 다시 보냅니다(이어받기).
// 기록에 그 번호가 없으면(너무 오래됐거나, 서버가 다시 켜졌거나, Redis가 잠깐 죽었으면) 지금처럼 상태 전체를 보냅니다.
//
// 구현은 둘입니다.
//   MemoryEventBus  서버 메모리의 링 버퍼. Redis가 없을 때
//   RedisEventBus   Redis Streams(room:events). 서버 밖에 남아서 D단계(노드 여러 개)의 바탕이 된다
//
// 화면으로 보내는 일은 버스를 거치지 않고 바로 합니다(ConnectionHub). Redis는 "기록"만 맡아서
// Redis가 느리거나 죽어도 답이 흘러나오는 속도에는 영향이 없습니다.

export interface RoomEvent {
  id: string; //   "1764480000000-3" (밀리초-그 밀리초 안의 순번). Redis Stream ID와 같은 모양
  type: string;
  data: unknown;
}

export interface EventBus {
  readonly kind: 'memory' | 'redis';
  readonly lastId: string; // 마지막으로 붙인 번호. 상태 전체를 보낼 때 같이 보내서, 기기가 다음 이어받기의 기준으로 쓴다
  append(type: string, data: unknown): RoomEvent; // 번호를 붙여 기록한다. 번호는 바로(동기로) 돌려준다
  since(lastId: string): Promise<RoomEvent[] | null>; // lastId 뒤의 이벤트. 이어받을 수 없으면 null
  close(): Promise<void>;
}

export const EVENT_BUS = Symbol('EVENT_BUS');

export const KEEP_EVENTS = 5000;
// 기록해 둘 이벤트 수. 답 하나가 조각(chat.delta) 수백 개라 몇 차례 분량이다. 측정해서 정한다(문서 7절)

export class EventIdGenerator {
  // 번호를 서버가 직접 만듭니다. Redis에 XADD한 뒤 돌아오는 번호를 기다리면 화면에 보내는 일이 늦어지기 때문입니다.
  // 방에 이벤트를 쓰는 것은 core 서버 하나뿐이라(D단계에서도) 번호가 겹치지 않습니다.
  private ms = 0;
  private seq = 0;
  last = '0-0';

  seed(lastId: string): void {
    // 서버를 다시 켰을 때 Redis에 남은 마지막 번호보다 커야 한다(Redis는 작은 번호의 XADD를 거절한다)
    const [ms, seq] = parse(lastId);
    this.ms = ms;
    this.seq = seq;
    this.last = lastId;
  }

  next(): string {
    const now = Date.now();
    if (now > this.ms) {
      this.ms = now;
      this.seq = 0;
    } else this.seq++; // 같은 밀리초이거나 시계가 뒤로 갔으면 순번을 올린다
    return (this.last = `${this.ms}-${this.seq}`);
  }
}

export function parse(id: string): [number, number] {
  const [ms, seq] = id.split('-');
  return [Number(ms) || 0, Number(seq) || 0];
}

export function compareIds(a: string, b: string): number {
  const [am, as] = parse(a);
  const [bm, bs] = parse(b);
  return am !== bm ? am - bm : as - bs;
}

export function isEventId(v: unknown): v is string {
  return typeof v === 'string' && /^\d{1,16}-\d{1,9}$/.test(v);
}

export function forReplay(events: RoomEvent[]): RoomEvent[] {
  // 다시 보낼 목록을 줄입니다.
  //  1. settings.state·presence.state는 뺀다. 이어받기 때 지금 것을 따로 보내기 때문이다
  //  2. 중간에 chat.history(/clear·/compact 뒤 전체 스냅숏)가 있으면 마지막 것부터만 보낸다. 그 앞은 덮어써진다
  //  3. 이어진 답 조각(같은 화자·말풍선·종류의 chat.delta)은 하나로 합친다. 조각마다 봉투가 붙어서 그대로 보내면
  //     상태 전체보다 커질 수 있다(측정: 조각 하나에 글자 몇 개, 봉투는 120B 안팎)
  let start = 0;
  for (let i = events.length - 1; i >= 0; i--)
    if (events[i].type === 'chat.history') {
      start = i;
      break;
    }
  const out: RoomEvent[] = [];
  for (const e of events.slice(start)) {
    if (e.type === 'settings.state' || e.type === 'presence.state') continue;
    const prev = out[out.length - 1];
    if (e.type === 'chat.delta' && prev?.type === 'chat.delta') {
      const a = prev.data as { agentId: string; messageId: string; kind: string; text: string };
      const b = e.data as typeof a;
      if (a.agentId === b.agentId && a.messageId === b.messageId && a.kind === b.kind) {
        out[out.length - 1] = { id: e.id, type: e.type, data: { ...a, text: a.text + b.text } }; // 번호는 마지막 조각의 것
        continue;
      }
    }
    out.push(e);
  }
  return out;
}

export class MemoryEventBus implements EventBus {
  // Redis 없이 서버 메모리에 최근 이벤트를 둡니다. 서버를 다시 켜면 비어서, 그 전 번호로는 이어받지 못하고 상태 전체를 보낸다.
  readonly kind = 'memory' as const;
  private readonly ids = new EventIdGenerator();
  private readonly ring: RoomEvent[] = [];

  get lastId(): string {
    return this.ids.last;
  }

  append(type: string, data: unknown): RoomEvent {
    const e = { id: this.ids.next(), type, data };
    this.ring.push(e);
    if (this.ring.length > KEEP_EVENTS) this.ring.splice(0, this.ring.length - KEEP_EVENTS);
    return e;
  }

  async since(lastId: string): Promise<RoomEvent[] | null> {
    if (lastId === this.lastId) return [];
    const i = this.ring.findIndex((e) => e.id === lastId);
    return i < 0 ? null : this.ring.slice(i + 1);
  }

  async close(): Promise<void> {}
}
