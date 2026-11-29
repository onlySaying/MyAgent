import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server } from 'node:http';
import { WebSocketServer } from 'ws';
import { MessageType } from '@myagent/protocol';
import { McpConnector } from '../mcp/mcp-connector.service.js';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentTeam } from '../team/agent-team.service.js';
import { ClientConnection } from './client-connection.js';
import { ConnectionHub } from './connection-hub.service.js';
import { MessageRouter } from './message-router.service.js';
import { PresenceService } from '../presence/presence.service.js';

@Injectable()
export class RealtimeServer implements OnApplicationBootstrap, OnApplicationShutdown {
  // HTTP 서버의 /ws 주소에 WebSocket을 붙입니다. 교재의 Blazor(SignalR) 대신 직접 설계한 프로토콜입니다.

  private readonly log = new Logger(RealtimeServer.name);
  private wss?: WebSocketServer;
  private sweeper?: NodeJS.Timeout;

  static readonly IDLE_TIMEOUT_MS = 60_000;
  // 클라이언트는 20초마다 ping을 보낸다. 60초 동안 아무 메시지도 없으면 끊긴 것으로 보고 정리한다.

  constructor(
    private readonly http: HttpAdapterHost,
    private readonly hub: ConnectionHub,
    private readonly router: MessageRouter,
    private readonly mcp: McpConnector,
    private readonly agents: AgentHub,
    private readonly team: AgentTeam,
    private readonly presence: PresenceService,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.http.httpAdapter.getHttpServer() as Server;
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 * 1024 });
    // 메시지 하나의 최대 크기. 교재 17장: 이미지(5MB × 4장, Base64면 약 1.33배)가 들어가도록 32MB. 화면은 보통 줄여서 1MB 안쪽으로 보낸다

    this.wss.on('connection', (socket, req) => {
      const client = new ClientConnection(socket, req.socket.remoteAddress ?? '?');
      this.hub.add(client);

      socket.on('message', (raw) => {
        client.lastSeen = Date.now();
        const msg = ClientConnection.parse(raw);
        if (!msg) return client.send(MessageType.Error, { message: 'Malformed message.' });
        this.router.handle(client, msg);
      });
      socket.on('close', () => {
        this.hub.remove(client);
        this.team.detach(client);
        void this.presence.leave(client); // 같은 기기의 다른 탭이 없으면 기기 목록에서 뺀다
      });
      socket.on('error', (e) => this.log.warn(`소켓 오류 ${client.remote}: ${e.message}`));
    });

    const broadcastSettings = () => this.hub.broadcast(MessageType.SettingsState, this.router.settingsState());
    this.mcp.onChanged(broadcastSettings);
    this.agents.onModeChanged(broadcastSettings);
    this.agents.onContextChanged(broadcastSettings); // 교재 16장: 차례가 끝날 때마다 미터 값
    this.team.onChanged(broadcastSettings); //          교재 18장: 팀 탭
    for (const a of this.agents.all()) a.settings.onChanged(broadcastSettings); // Model 설정은 에이전트마다 따로
    // 서버 권위 상태 복제: 어느 기기에서 설정을 바꾸든, MCP Server가 붙거나 끊기든 모든 기기에 새 상태를 방송한다.

    this.sweeper = setInterval(() => {
      const now = Date.now();
      for (const c of this.hub.all()) if (now - c.lastSeen > RealtimeServer.IDLE_TIMEOUT_MS) c.close(4000, 'idle');
    }, 15_000);

    this.log.log('WebSocket 대기 중: /ws');
  }

  onApplicationShutdown(): void {
    clearInterval(this.sweeper);
    this.wss?.close();
  }
}
