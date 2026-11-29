import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { ClientConnection } from './client-connection.js';
import { EVENT_BUS, type EventBus } from './event-bus.js';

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
    const e = this.events.append(type, data);
    for (const c of this.connections.values()) {
      if (c.teammate) continue;
      if (c.pending) c.pending.push(e); // 이어받기 준비 중: 모아 두었다가 이어서 보낸다
      else if (c.live) c.send(type, data, undefined, e.id);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.events.close();
  }

  all(): IterableIterator<ClientConnection> {
    return this.connections.values();
  }
}
