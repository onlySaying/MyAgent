import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { MessageType, PROTOCOL_VERSION, type ClientEnvelope, type HelloData, type PresenceStateData, type WelcomeData } from '@myagent/protocol';
import { Runtime } from '../core/runtime.js';
import type { ClientConnection } from '../realtime/client-connection.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { EVENT_BUS, compareIds, forReplay, isEventId, type RoomEvent } from '../realtime/event-bus.js';
import { COMMANDS_KEY, repliesKey, SNAPSHOT, type ClientMeta } from '../realtime/node-link.js';
import { REDIS, type RedisClient } from '../realtime/redis-client.js';
import { PresenceService } from '../presence/presence.service.js';
import type { RedisEventReader } from './redis-event-reader.js';

// 게이트웨이와 core를 잇습니다. (실시간 동기화 D단계)
//   - 방 이벤트: room:events를 따라 읽어 이 노드의 기기들에 보낸다(ConnectionHub.deliver)
//   - 요청: 기기가 보낸 메시지를 room:commands에 넣는다. 답은 replies:<이 노드>로 돌아온다
//   - hello: 접속 상태는 여기서 직접, 이어받기도 Redis에서 직접. 처음 붙은 기기만 core에게 상태 전체(snapshot)를 부탁한다

type StreamReply = { messages: { id: string; message: Record<string, string> }[] }[] | null; // node-redis의 XREAD 답 모양(타입이 느슨해서 좁힌다)
const SNAPSHOT_TIMEOUT_MS = 10_000;

@Injectable()
export class GatewayLink implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(GatewayLink.name);
  private readonly conns = new Map<string, ClientConnection>();
  private repliesConn?: RedisClient;
  private stopped = false;
  private lastSettings?: RoomEvent; // 방 Stream에서 본 마지막 settings.state(이어받기 때 설정이 바뀌었으면 보낸다)

  constructor(
    @Inject(REDIS) private readonly redis: RedisClient,
    @Inject(EVENT_BUS) private readonly reader: RedisEventReader,
    private readonly hub: ConnectionHub,
    private readonly presence: PresenceService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.reader.start((e) => {
      if (e.type === MessageType.SettingsState) this.lastSettings = e;
      this.hub.deliver(e);
    });
    this.repliesConn = this.redis.duplicate();
    this.repliesConn.on('error', () => undefined);
    await this.repliesConn.connect();
    void this.readReplies();
    this.log.log(`게이트웨이 ${Runtime.node}: room:events 따라 읽기, 요청은 room:commands → core`);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    this.repliesConn?.destroy(); // BLOCK으로 기다리는 연결은 close()가 명령이 끝날 때까지(최대 5초) 기다린다. 바로 끊는다
  }

  register(c: ClientConnection): void {
    this.conns.set(c.id, c);
  }

  unregister(c: ClientConnection): void {
    this.conns.delete(c.id);
  }

  forward(c: ClientConnection, msg: ClientEnvelope): void {
    const meta: ClientMeta = { local: c.local, pairedId: c.pairedId, device: c.device };
    void this.redis
      .xAdd(COMMANDS_KEY, '*', { node: Runtime.node, conn: c.id, msg: JSON.stringify(msg), meta: JSON.stringify(meta) }, { TRIM: { strategy: 'MAXLEN', strategyModifier: '~', threshold: 10_000 } })
      .catch((e: Error) => c.send(MessageType.Error, { message: `core에 전달하지 못했습니다: ${e.message}` }, msg.id));
  }

  async greet(c: ClientConnection, msg: ClientEnvelope): Promise<void> {
    const hello = (msg.data ?? {}) as Partial<HelloData>;
    await this.presence.join(c, hello.deviceId, hello.deviceName, hello.deviceKind);

    if (isEventId(hello.lastEventId)) {
      c.pending = [];
      const missed = await this.reader.since(hello.lastEventId);
      const buffered = c.pending;
      c.pending = undefined;
      if (missed) {
        const replay = forReplay(missed);
        c.send<WelcomeData>(MessageType.Welcome, { protocol: PROTOCOL_VERSION, server: `MyAgent/${Runtime.node}`, resumed: true, replayed: replay.length, local: c.local }, msg.id);
        const settings = [...missed].reverse().find((e) => e.type === MessageType.SettingsState);
        if (settings) c.send(MessageType.SettingsState, settings.data, msg.id); // 놓친 사이 바뀐 설정은 Stream 안에 있다
        c.send<PresenceStateData>(MessageType.PresenceState, this.presence.state(), msg.id);
        let last = missed.length > 0 ? missed[missed.length - 1].id : hello.lastEventId;
        for (const e of replay) c.send(e.type, e.data, undefined, e.id);
        for (const e of buffered) if (compareIds(e.id, last) > 0) c.send(e.type, e.data, undefined, (last = e.id));
        c.liveAfter = last;
        c.live = true;
        return;
      }
    }

    // 처음 붙었거나 이어받을 수 없다 → core에게 상태 전체를 부탁한다. 그사이 방송은 모아 둔다
    c.pending = [];
    c.snapshotTimer = setTimeout(() => c.close(1013, 'core did not answer'), SNAPSHOT_TIMEOUT_MS);
    this.forward(c, { type: SNAPSHOT, id: msg.id });
  }

  private async readReplies(): Promise<void> {
    let last = '$';
    while (!this.stopped) {
      try {
        const res = await this.repliesConn!.xRead({ key: repliesKey(Runtime.node), id: last }, { BLOCK: 5000, COUNT: 200 });
        for (const r of (res as unknown as StreamReply)?.[0]?.messages ?? []) {
          last = r.id;
          this.route(r.message);
        }
      } catch (e) {
        if (this.stopped) return;
        this.log.warn(`답 읽기 실패: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  private route(f: Record<string, string>): void {
    const c = this.conns.get(f.conn);
    if (!c) return; // 그사이 끊긴 기기
    if (f.close) return c.close(Number(f.close), 'closed by core');
    const data = JSON.parse(f.data) as unknown;
    const replyTo = f.replyTo !== undefined ? Number(f.replyTo) : undefined;

    if (f.type === MessageType.ChatHistory && c.pending && f.eventId) {
      // 상태 전체가 왔다. 스냅숏 번호(eventId)보다 뒤의 모아 둔 방송만 이어서 보내고 방송을 켠다
      clearTimeout(c.snapshotTimer);
      c.send(f.type, data, replyTo, f.eventId);
      c.send<PresenceStateData>(MessageType.PresenceState, this.presence.state(), replyTo);
      let last = f.eventId;
      for (const e of c.pending) if (compareIds(e.id, last) > 0) c.send(e.type, e.data, undefined, (last = e.id));
      c.pending = undefined;
      c.liveAfter = last;
      c.live = true;
      return;
    }
    c.send(f.type, data, replyTo, f.eventId);
  }
}
