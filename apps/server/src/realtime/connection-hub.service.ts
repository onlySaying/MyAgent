import { Injectable, Logger } from '@nestjs/common';
import type { ClientConnection } from './client-connection.js';

@Injectable()
export class ConnectionHub {
  // 지금 연결된 모든 기기를 들고 있습니다.
  // 설정·대화처럼 모두가 함께 보는 상태가 바뀌면 여기서 모든 연결에 방송합니다(서버 권위 상태 복제).

  private readonly log = new Logger(ConnectionHub.name);
  private readonly connections = new Map<string, ClientConnection>();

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
    // 화면(브라우저, iPad)에만 보냅니다. Teammate 프로세스는 팀 메시지만 받으면 되므로 뺍니다(교재 18장).
    for (const c of this.connections.values()) if (!c.teammate) c.send(type, data);
  }

  all(): IterableIterator<ClientConnection> {
    return this.connections.values();
  }
}
