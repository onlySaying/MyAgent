import { Logger } from '@nestjs/common';
import { compareIds, type EventBus, type RoomEvent } from '../realtime/event-bus.js';
import type { RedisClient } from '../realtime/redis-client.js';

// 게이트웨이 쪽 방 이벤트 버스입니다. (실시간 동기화 D단계)
// 방 Stream(room:events)에 쓰는 건 core뿐이고, 게이트웨이는 읽기만 합니다.
//
//   XREAD BLOCK 0 STREAMS room:events <마지막으로 받은 번호>   ← 계속 따라 읽기(tail)
//   XRANGE room:events (<번호> +                                ← 기기의 이어받기
//
// Redis 연결이 잠깐 끊겨도 마지막으로 받은 번호부터 다시 읽으므로 이 게이트웨이의 기기들은 놓치는 게 없다.
// (MAXLEN에 밀릴 만큼 오래 끊기지 않는 한)

type Raw = { id: string; message: Record<string, string> };

export class RedisEventReader implements EventBus {
  readonly kind = 'redis' as const;
  private readonly log = new Logger(RedisEventReader.name);
  private last = '$'; // 처음엔 "지금부터"
  private tailConn?: RedisClient;
  private stopped = false;

  constructor(
    private readonly client: RedisClient,
    private readonly key = 'room:events',
  ) {}

  get lastId(): string {
    return this.last === '$' ? '0-0' : this.last;
  }

  append(): RoomEvent {
    throw new Error('게이트웨이는 방 이벤트를 쓰지 않습니다(core만 쓴다).');
  }

  async start(onEvent: (e: RoomEvent) => void): Promise<void> {
    // XREAD BLOCK 동안 그 연결은 다른 명령을 못 보낸다 → 따라 읽기 전용 연결
    this.tailConn = this.client.duplicate();
    this.tailConn.on('error', () => undefined);
    await this.tailConn.connect();
    const latest = await this.client.xRevRange(this.key, '+', '-', { COUNT: 1 });
    if (latest.length > 0) this.last = latest[0].id; // 켜진 뒤에 생긴 것부터
    void (async () => {
      while (!this.stopped) {
        try {
          const res = await this.tailConn!.xRead({ key: this.key, id: this.last }, { BLOCK: 5000, COUNT: 500 });
          for (const r of (res as unknown as { messages: Raw[] }[] | null)?.[0]?.messages ?? []) {
            this.last = r.id;
            onEvent(toEvent(r));
          }
        } catch (e) {
          if (this.stopped) return;
          this.log.warn(`방 이벤트 읽기 실패: ${(e as Error).message}. 1초 뒤 ${this.last}부터 다시 읽습니다.`);
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    })();
  }

  async since(lastId: string): Promise<RoomEvent[] | null> {
    try {
      const boot = await this.client.get(`${this.key}:boot`);
      if (!boot || compareIds(lastId, boot) < 0) return null; // core가 그 뒤에 다시 켜졌다 → 상태 전체
      const found = await this.client.xRange(this.key, lastId, lastId);
      if (found.length === 0) return null; // MAXLEN에 밀렸거나 없는 번호
      const rows = (await this.client.xRange(this.key, `(${lastId}`, '+')) as Raw[];
      return rows.map(toEvent);
    } catch {
      return null;
    }
  }

  async close(): Promise<void> {
    this.stopped = true;
    this.tailConn?.destroy(); // BLOCK으로 기다리는 연결은 close()가 명령이 끝날 때까지(최대 5초) 기다린다. 바로 끊는다
  }
}

function toEvent(r: Raw): RoomEvent {
  return { id: r.id, type: r.message.type, data: JSON.parse(r.message.data) as unknown };
}
