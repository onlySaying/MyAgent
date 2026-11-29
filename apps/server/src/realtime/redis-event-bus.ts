import { Logger } from '@nestjs/common';
import { createClient } from 'redis';
import { EventIdGenerator, KEEP_EVENTS, MemoryEventBus, compareIds, type EventBus, type RoomEvent } from './event-bus.js';

// Redis Streams로 방 이벤트를 기록합니다. (실시간 동기화 A단계)
//
//   XADD room:events MAXLEN ~ 5000 <우리가 만든 번호> type <종류> data <JSON>
//   XRANGE room:events (<마지막 번호> +            ← 이어받기
//
// Redis 명령은 이 파일에만 있습니다(SQLite 때와 같은 원칙). 나머지 코드는 EventBus만 압니다.
//
// 이어받기를 거절하는 경우(null → 상태 전체):
//   - 그 번호가 Stream에 없다: MAXLEN에 밀려 지워졌거나, Redis를 비웠다
//   - 그 번호가 이 서버가 켜지기 전의 것이다: 서버가 죽기 직전의 답 조각은 SQLite에 저장되지 않았을 수 있어서
//     화면이 가진 것과 서버의 대화방이 다를 수 있다. 다시 켜졌으면 무조건 상태 전체
//   - 그 번호 뒤로 Redis에 쓰지 못한 이벤트가 있다: 기록에 구멍이 있다

type Client = ReturnType<typeof createClient>;

export class RedisEventBus implements EventBus {
  readonly kind = 'redis' as const;
  private readonly log = new Logger(RedisEventBus.name);
  private readonly ids = new EventIdGenerator();
  private bootId = '0-0'; //   이 서버가 켜질 때의 번호. 이보다 앞의 번호로는 이어받지 않는다
  private holeUntil = '0-0'; // 이 번호까지는 Redis에 못 쓴 것이 있을 수 있다
  private warned = false;

  private constructor(
    private readonly client: Client,
    private readonly key: string,
  ) {}

  static async connect(url: string, key = 'room:events'): Promise<RedisEventBus> {
    const client = createClient({
      url,
      disableOfflineQueue: true, // 끊겨 있는 동안의 명령은 쌓아 두지 않고 바로 실패시킨다(기록에 구멍이 났다고 적기 위해)
      socket: { connectTimeout: 1500, reconnectStrategy: (n) => Math.min(n * 500, 5000) },
    });
    const bus = new RedisEventBus(client, key);
    client.on('error', (e: Error) => bus.broken(e));
    await client.connect();
    const last = await client.xRevRange(key, '+', '-', { COUNT: 1 });
    // 남아 있는 마지막 번호 뒤에서 시작한다. 시계가 그보다 늦어도 번호는 커진다
    if (last.length > 0) bus.ids.seed(last[0].id);
    bus.bootId = bus.ids.next();
    return bus;
  }

  get lastId(): string {
    return this.ids.last;
  }

  append(type: string, data: unknown): RoomEvent {
    const e = { id: this.ids.next(), type, data };
    // 기다리지 않는다(화면에 보내는 일을 막지 않는다). 연결 하나로 보내므로 Redis에 들어가는 순서는 보낸 순서와 같다.
    // 같은 틱에 보낸 명령은 node-redis가 한 번에 묶어 보낸다(파이프라이닝). 답 조각이 몰려도 왕복은 적다.
    this.client
      .xAdd(this.key, e.id, { type, data: JSON.stringify(data) }, { TRIM: { strategy: 'MAXLEN', strategyModifier: '~', threshold: KEEP_EVENTS } })
      .catch((err: Error) => {
        this.holeUntil = e.id;
        this.broken(err);
      });
    return e;
  }

  async since(lastId: string): Promise<RoomEvent[] | null> {
    if (compareIds(lastId, this.bootId) < 0) return null; // 이 서버가 켜지기 전의 번호
    if (compareIds(lastId, this.holeUntil) <= 0) return null; // 그 뒤로 못 쓴 이벤트가 있었다
    if (lastId === this.lastId) return [];
    try {
      // 이 명령은 앞서 보낸 XADD들 뒤에 처리된다(같은 연결). 그래서 지금까지 붙인 번호는 모두 Stream에 있다
      const found = await this.client.xRange(this.key, lastId, lastId);
      if (found.length === 0) return null; // MAXLEN에 밀려 지워졌다
      const rows = await this.client.xRange(this.key, `(${lastId}`, '+');
      return rows.map((r) => ({ id: r.id, type: r.message.type, data: JSON.parse(r.message.data) as unknown }));
    } catch (e) {
      this.broken(e as Error);
      return null;
    }
  }

  private broken(e: Error): void {
    this.holeUntil = this.ids.last;
    if (this.warned) return;
    this.warned = true; // 다시 붙었다 끊기기를 반복해도 로그는 한 번만
    this.log.warn(`Redis 오류: ${e.message}. 이어받기를 잠시 못 하고, 재접속하는 기기에는 상태 전체를 보냅니다.`);
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined);
  }
}

export async function createEventBus(settingsUrl: string | undefined, isTeammate: boolean): Promise<EventBus> {
  // Redis가 있으면 RedisEventBus, 없거나 붙지 못하면 MemoryEventBus. 어느 쪽이든 노이·시안은 그대로 돈다.
  // Teammate 프로세스는 일회용이라 Redis를 쓰지 않는다(방도 따로라 같은 Stream에 쓰면 안 된다).
  const log = new Logger('EventBus');
  const env = process.env.REDIS_URL;
  const url = env === 'off' ? undefined : (env ?? settingsUrl);
  if (!url || isTeammate) return new MemoryEventBus();
  try {
    const bus = await RedisEventBus.connect(url);
    log.log(`방 이벤트: Redis Streams (${url}, room:events)`);
    return bus;
  } catch (e) {
    log.warn(`Redis(${url})에 붙지 못했습니다: ${(e as Error).message}. 서버 메모리로 대신합니다(docker compose up -d로 켤 수 있습니다).`);
    return new MemoryEventBus();
  }
}
