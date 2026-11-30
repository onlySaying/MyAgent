import { Injectable, Logger, type BeforeApplicationShutdown, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server } from 'node:http';
import { WebSocketServer } from 'ws';
import { MessageType } from '@myagent/protocol';
import { DeviceAuth } from '../auth/device-auth.service.js';
import { ClientConnection } from '../realtime/client-connection.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { PresenceService } from '../presence/presence.service.js';
import { GatewayLink } from './gateway-link.service.js';

// 게이트웨이 노드의 WebSocket(/ws)입니다. (실시간 동기화 D단계)
// 인증·Origin 검사·접속 상태는 core와 같고, 메시지는 hello와 ping만 직접 처리하고 나머지는 core로 넘깁니다.

const IDLE_TIMEOUT_MS = 60_000;

@Injectable()
export class GatewayServer implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown {
  private readonly log = new Logger(GatewayServer.name);
  private wss?: WebSocketServer;
  private sweeper?: NodeJS.Timeout;

  constructor(
    private readonly http: HttpAdapterHost,
    private readonly hub: ConnectionHub,
    private readonly link: GatewayLink,
    private readonly presence: PresenceService,
    private readonly auth: DeviceAuth,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.http.httpAdapter.getHttpServer() as Server;
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 * 1024 });

    this.wss.on('connection', (socket, req) => {
      if (!this.auth.originAllowed(req)) return socket.close(4403, 'origin');
      const who = this.auth.authorize(req);
      if (!who) return socket.close(4401, 'unauthorized');
      const client = new ClientConnection(socket, who.local ? (req.socket.remoteAddress ?? '?') : `${who.name}@${this.auth.clientIp(req)}`);
      client.local = who.local;
      if (!who.local) client.pairedId = who.deviceId;
      this.hub.add(client);
      this.link.register(client);

      socket.on('message', (raw) => {
        client.lastSeen = Date.now();
        const msg = ClientConnection.parse(raw);
        if (!msg) return client.send(MessageType.Error, { message: 'Malformed message.' });
        if (msg.type === MessageType.Hello) return void this.link.greet(client, msg);
        if (msg.type === MessageType.Ping) {
          this.presence.touch(client);
          return client.send(MessageType.Pong, { utc: new Date().toISOString() }, msg.id);
        }
        this.link.forward(client, msg); // 나머지는 core가 처리한다(대화, 설정, Permission 답, 기기 관리 …)
      });
      socket.on('close', () => {
        clearTimeout(client.snapshotTimer);
        this.hub.remove(client);
        this.link.unregister(client);
        void this.presence.leave(client);
      });
      socket.on('error', (e) => this.log.warn(`소켓 오류 ${client.remote}: ${e.message}`));
    });

    this.sweeper = setInterval(() => {
      const now = Date.now();
      for (const c of this.hub.all()) if (now - c.lastSeen > IDLE_TIMEOUT_MS) c.close(4000, 'idle');
    }, 15_000);
    this.log.log('WebSocket 대기 중: /ws (게이트웨이)');
  }

  beforeApplicationShutdown(): void {
    for (const c of this.hub.all()) c.terminate(); // HTTP 서버를 닫기 전에(RealtimeServer와 같은 이유)
    this.wss?.close();
  }

  onApplicationShutdown(): void {
    clearInterval(this.sweeper);
    this.wss?.close();
  }
}
