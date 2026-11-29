import type { DeviceInfo } from '@myagent/protocol';
import type { RedisClient } from '../realtime/redis-client.js';

// 접속 상태(Presence) 저장소입니다. (실시간 동기화 B단계, docs/design/realtime-redis.md 2절)
//
//   SET presence:{deviceId} {"name":"iPhone",...} EX 60     ← 접속, 그리고 ping(20초)마다 EXPIRE로 늘림
//   SCAN presence:* + MGET                                 ← 목록
//
// 키가 만료되면 끊긴 것입니다. 연결이 정상으로 닫히면 바로 지우지만, 서버(노드)가 죽으면 지울 주체가 없습니다.
// 그래도 60초 뒤 Redis가 저절로 지웁니다. 서버 메모리 방식으로는 이것이 안 된다는 것이 Redis를 쓰는 이유입니다(D단계: 노드 여럿).
//
// Redis 명령은 이 파일에만 있습니다.

export interface DeviceRecord extends DeviceInfo {
  node: string; // 이 기기가 붙은 서버(노드). 지금은 'core' 하나. 서버가 다시 켜지면 자기 노드의 남은 키를 지운다
}

export interface PresenceStore {
  readonly kind: 'memory' | 'redis';
  put(rec: DeviceRecord, ttlSec: number): Promise<void>;
  touch(id: string, ttlSec: number): Promise<void>;
  remove(id: string): Promise<void>;
  list(): Promise<DeviceRecord[]>;
  clearNode(node: string): Promise<number>;
}

export const PRESENCE_STORE = Symbol('PRESENCE_STORE');

export class MemoryPresenceStore implements PresenceStore {
  readonly kind = 'memory' as const;
  private readonly map = new Map<string, { rec: DeviceRecord; until: number }>();

  async put(rec: DeviceRecord, ttlSec: number): Promise<void> {
    this.map.set(rec.id, { rec, until: Date.now() + ttlSec * 1000 });
  }
  async touch(id: string, ttlSec: number): Promise<void> {
    const e = this.map.get(id);
    if (e) e.until = Date.now() + ttlSec * 1000;
  }
  async remove(id: string): Promise<void> {
    this.map.delete(id);
  }
  async list(): Promise<DeviceRecord[]> {
    const now = Date.now();
    for (const [id, e] of this.map) if (e.until < now) this.map.delete(id); // Redis의 만료를 흉내 낸다
    return [...this.map.values()].map((e) => e.rec);
  }
  async clearNode(): Promise<number> {
    return 0; // 메모리는 서버가 다시 켜지면 어차피 비어 있다
  }
}

export class RedisPresenceStore implements PresenceStore {
  readonly kind = 'redis' as const;
  private static readonly PREFIX = 'presence:';

  constructor(private readonly client: RedisClient) {}

  private key(id: string): string {
    return RedisPresenceStore.PREFIX + id;
  }

  async put(rec: DeviceRecord, ttlSec: number): Promise<void> {
    await this.client.set(this.key(rec.id), JSON.stringify(rec), { expiration: { type: 'EX', value: ttlSec } });
  }

  async touch(id: string, ttlSec: number): Promise<void> {
    await this.client.expire(this.key(id), ttlSec);
  }

  async remove(id: string): Promise<void> {
    await this.client.del(this.key(id));
  }

  private async keys(): Promise<string[]> {
    // KEYS는 Redis 전체를 멈추므로 쓰지 않는다. SCAN으로 조금씩 훑는다(키가 적어 보통 한 번에 끝난다)
    const out: string[] = [];
    for await (const batch of this.client.scanIterator({ MATCH: `${RedisPresenceStore.PREFIX}*`, COUNT: 100 })) out.push(...batch);
    return out;
  }

  async list(): Promise<DeviceRecord[]> {
    const keys = await this.keys();
    if (keys.length === 0) return [];
    const values = await this.client.mGet(keys); // 그사이 만료된 키는 null
    return values.flatMap((v) => (v ? [JSON.parse(v) as DeviceRecord] : []));
  }

  async clearNode(node: string): Promise<number> {
    const stale = (await this.list()).filter((r) => r.node === node);
    for (const r of stale) await this.remove(r.id);
    return stale.length;
  }
}
