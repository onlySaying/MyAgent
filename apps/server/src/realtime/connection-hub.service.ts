import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { ClientConnection } from './client-connection.js';
import { EVENT_BUS, compareIds, type EventBus, type RoomEvent } from './event-bus.js';

@Injectable()
export class ConnectionHub implements OnApplicationShutdown {
  // 지금 연결된 모든 기기를 들고 있습니다.
  // 설정·대화처럼 모두가 함께 보는 상태가 바뀌면 여기서 모든 연결에 방송합니다(서버 권위 상태 복제).

  private readonly log = new Logger(ConnectionHub.name);
  private readonly connections = new Map<string, ClientConnection>();

  constructor(@Inject(EVENT_BUS) readonly events: EventBus) {}

  get count(): number {
    return this.connections.size;
  }

  add(c: ClientConnection): void {
    this.connections.set(c.id, c);
    this.log.log(`연결: ${c.remote} (총 ${this.connections.size})`);
  }

  remove(c: ClientConnection): void {
    this.connections.delete(c.id);
    this.log.log(`끊김: ${c.remote} (총 ${this.connections.size})`);
  }

  broadcast<T>(type: string, data?: T): void {
    // 방 이벤트로 번호를 붙여 기록하고(이어받기용), 화면(브라우저, iPad)에 바로 보냅니다.
    // Teammate 프로세스는 팀 메시지만 받으면 되므로 뺍니다(교재 18장).
    this.deliver(this.events.append(type, data));
  }

  deliver(e: RoomEvent): void {
    // 번호가 붙은 방 이벤트를 이 노드의 화면들에 보냅니다. core는 broadcast에서, 게이트웨이는 Redis에서 읽어 부른다(D단계)
    for (const c of this.connections.values()) {
      if (c.teammate) continue;
      if (c.pending) c.pending.push(e); // 이어받기·스냅숏 준비 중: 모아 두었다가 이어서 보낸다
      else if (c.live) {
        if (c.liveAfter) {
          if (compareIds(e.id, c.liveAfter) <= 0) continue;
          c.liveAfter = undefined; // XREAD delivers the remaining stream in ascending ID order.
        }
        c.send(e.type, e.data, undefined, e.id);
      }
    }
  }

  sendLocal<T>(type: string, data: T): void {
    // 방 이벤트가 아닌 것(접속 상태)을 이 노드의 화면들에만. 번호도 기록도 없다.
    // 노드마다 자기 기기들에게 따로 보낸다(방 Stream에 쓰는 건 core 하나뿐이어야 번호가 겹치지 않는다)
    for (const c of this.connections.values()) if (!c.teammate && c.live) c.send(type, data);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.events.close();
  }

  all(): IterableIterator<ClientConnection> {
    return this.connections.values();
  }
}
