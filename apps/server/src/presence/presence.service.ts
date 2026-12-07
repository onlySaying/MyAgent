import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { DEVICE_KINDS, MessageType, type DeviceInfo, type DeviceKind, type PresenceStateData } from '@myagent/protocol';
import type { ClientConnection } from '../realtime/client-connection.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { PRESENCE_STORE, type PresenceStore } from './presence-store.js';
import { Runtime } from '../core/runtime.js';
import { REDIS, type RedisClient } from '../realtime/redis-client.js';

// 지금 어떤 기기가 붙어 있는지 관리하고, 바뀌면 모든 기기에 presence.state를 방송합니다. (실시간 동기화 B단계)
//
//   접속(hello에 deviceId)  → put(TTL 60초) → 목록이 바뀌었으면 방송
//   ping(20초마다)          → touch(TTL 연장). 15초 안에 다시 오면 건너뛴다
//   연결 닫힘               → 같은 기기의 다른 연결(탭)이 없으면 remove
//   15초마다                → 목록을 다시 읽어 바뀌었으면 방송(다른 노드가 죽어 키가 만료된 경우)
//
// 기기는 화면이 정한 deviceId(브라우저 localStorage)로 구분합니다. 같은 기기의 탭 둘은 기기 하나입니다.

const CHANNEL = 'presence:changed';
// 노드가 여럿이면(D단계) 한 노드에서 기기가 붙거나 나갈 때 다른 노드는 15초 뒤 확인 때까지 모른다.
// 그래서 Pub/Sub로 "바뀌었다"만 알리고, 받은 노드는 목록을 다시 읽는다.
// 여기는 Streams가 아니라 Pub/Sub가 맞다: 놓쳐도 15초 확인이 있으니 남겨 둘 필요가 없다(방 이벤트와 반대)
const TTL_SEC = 60;
const TOUCH_EVERY_MS = 15_000;
const SWEEP_MS = 15_000;

@Injectable()
export class PresenceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(PresenceService.name);
  private current: DeviceInfo[] = [];
  private sweeper?: NodeJS.Timeout;
  private warned = false;

  constructor(
    @Inject(PRESENCE_STORE) private readonly store: PresenceStore,
    private readonly hub: ConnectionHub,
    @Inject(REDIS) private readonly redis: RedisClient | null,
  ) {}

  // Pub/Sub channels span logical databases; keep independent deployments apart.
  private get channel() {
    const db = this.redis?.options?.database;
    return db ? CHANNEL + ':' + db : CHANNEL;
  }

  private sub?: RedisClient;

  async onApplicationBootstrap(): Promise<void> {
    // 서버가 죽었다 다시 켜지면, 그 전에 붙어 있던 기기의 키가 최대 60초 남는다. 우리 노드의 것은 바로 지운다
    const n = await this.store.clearNode(Runtime.node).catch(() => 0);
    if (n > 0) this.log.log(`지난 실행에서 남은 접속 ${n}개를 지웠습니다.`);
    this.sweeper = setInterval(() => void this.refresh(), SWEEP_MS);
    if (this.redis) {
      // 구독하는 연결은 다른 명령을 못 보내므로 따로 하나 연다
      this.sub = this.redis.duplicate();
      this.sub.on('error', () => undefined);
      await this.sub.connect();
      await this.sub.subscribe(this.channel, () => void this.refresh());
    }
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.sweeper);
    this.sub?.destroy(); // BLOCK으로 기다리는 연결은 close()가 명령이 끝날 때까지(최대 5초) 기다린다. 바로 끊는다
  }

  private notifyOthers(): void {
    if (this.redis) void this.redis.publish(this.channel, Runtime.node).catch(() => undefined);
  }

  state(): PresenceStateData {
    return { devices: this.current };
  }

  async join(client: ClientConnection, id: unknown, name: unknown, kind: unknown): Promise<void> {
    // hello에 기기 정보가 있을 때만(화면). 측정 스크립트·Teammate는 기기 목록에 넣지 않는다
    if (typeof id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return;
    const device: DeviceInfo = {
      id,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 32) : '기기',
      kind: DEVICE_KINDS.includes(kind as DeviceKind) ? (kind as DeviceKind) : 'other',
      since: new Date().toISOString(),
    };
    const existing = this.current.find((d) => d.id === id);
    if (existing) device.since = existing.since; // 같은 기기의 두 번째 탭이나 재접속이면 처음 붙은 시각을 그대로
    client.device = device;
    client.touchedAt = Date.now();
    await this.guard(() => this.store.put({ ...device, node: Runtime.node }, TTL_SEC));
    await this.refresh();
    this.notifyOthers();
  }

  touch(client: ClientConnection): void {
    if (!client.device || Date.now() - (client.touchedAt ?? 0) < TOUCH_EVERY_MS) return;
    client.touchedAt = Date.now();
    void this.guard(() => this.store.touch(client.device!.id, TTL_SEC));
  }

  async leave(client: ClientConnection): Promise<void> {
    const d = client.device;
    if (!d) return;
    for (const c of this.hub.all()) if (c !== client && c.device?.id === d.id) return; // 같은 기기의 다른 탭이 남아 있다
    await this.guard(() => this.store.remove(d.id));
    await this.refresh();
    this.notifyOthers();
  }

  private async refresh(): Promise<void> {
    const list = await this.guard(() => this.store.list());
    if (!list) return;
    const devices = list
      .map(({ id, name, kind, since }) => ({ id, name, kind, since }))
      .sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
    if (JSON.stringify(devices) === JSON.stringify(this.current)) return; // 바뀌었을 때만 방송
    this.current = devices;
    this.hub.sendLocal<PresenceStateData>(MessageType.PresenceState, this.state());
  }

  private async guard<T>(f: () => Promise<T>): Promise<T | undefined> {
    // Redis가 잠깐 죽어도 대화는 계속된다. 기기 목록만 그동안 멈춘다
    try {
      const r = await f();
      this.warned = false;
      return r;
    } catch (e) {
      if (!this.warned) this.log.warn(`접속 상태를 저장하지 못했습니다: ${(e as Error).message}`);
      this.warned = true;
      return undefined;
    }
  }
}
