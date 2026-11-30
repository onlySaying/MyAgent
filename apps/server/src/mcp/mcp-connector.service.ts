import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Client, StreamableHTTPClientTransport, type Tool, type Transport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { McpServerStatus } from '@myagent/protocol';
import { AgentPaths } from '../core/agent-paths.js';
import { AgentSettings, type McpServerSettings } from '../core/agent-settings.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';
import { McpProxyTool, mcpToolName } from './mcp-proxy.tool.js';
import { GoogleOAuth } from '../auth/google-oauth.service.js';

@Injectable()
export class McpConnector implements OnApplicationBootstrap, OnApplicationShutdown {
  // 설정 파일의 MCP Server에 백그라운드에서 연결하고, 받은 Tool을 ToolRegistry에 등록합니다. (교재 9.3절 McpConnector)
  // 서버가 아직 켜져 있지 않으면 몇 초 간격으로 다시 시도합니다. 웹 서버는 연결을 기다리지 않고 바로 뜹니다.
  // 교재는 JSON-RPC를 직접 짠 McpClient를 쓰지만, 여기서는 공식 MCP SDK(@modelcontextprotocol/client v2)를 씁니다.

  static readonly RETRY_MS = 3_000;

  private readonly log = new Logger(McpConnector.name);
  private readonly clients = new Map<string, Client>();
  private readonly status = new Map<string, McpServerStatus>();
  private readonly listeners = new Set<() => void>();
  private stopped = false;

  constructor(
    private readonly settings: AgentSettings,
    private readonly registry: ToolRegistry,
    private readonly google: GoogleOAuth,
  ) {}

  onApplicationBootstrap(): void {
    for (const [name, server] of Object.entries(this.settings.data.mcpServers)) {
      this.setStatus(name, { name, state: 'connecting', tools: 0, transport: server.url ? 'http' : 'stdio' });
      void this.connect(name, server); // 서버마다 따로. 한 서버가 늦어도 다른 서버의 Tool은 먼저 등록된다
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.clients.values()].map((c) => c.close()));
  }

  statuses(): McpServerStatus[] {
    return [...this.status.values()];
  }

  onChanged(listener: () => void): void {
    // 연결 상태가 바뀌면 화면에 방송하려고 RealtimeServer가 구독합니다.
    this.listeners.add(listener);
  }

  private async connect(name: string, server: McpServerSettings): Promise<void> {
    let loggedWaiting = false;

    while (!this.stopped) {
      if (server.oauth === 'google' && !this.google.loggedIn) {
        // 로그인 전에는 붙어 봐야 거절당한다. 설정 화면에 로그인 버튼을 띄우고, 로그인이 끝날 때까지 기다린다(3초마다 두드리지 않는다)
        this.setStatus(name, {
          name, state: 'connecting', tools: 0, transport: 'http',
          detail: this.google.configured ? 'Google 로그인이 필요합니다' : '~/.myagent/google-oauth.json이 없습니다',
          loginUrl: this.google.configured ? this.google.loginUrl : undefined,
        });
        if (!loggedWaiting) this.log.log(`[MCP] ${name}: Google 로그인을 기다립니다 (${this.google.loginUrl})`);
        loggedWaiting = true;
        await new Promise<void>((resolve) => {
          const off = this.google.onLogin(() => {
            off();
            resolve();
          });
        });
        continue;
      }
      const client = new Client(
        { name: 'myagent', version: '0.1.0' },
        {
          listChanged: {
            // 서버가 "Tool 목록이 바뀌었다"고 알려 오면 그 서버의 Tool을 다시 등록합니다.
            tools: { onChanged: (err, tools) => (err ? this.log.warn(`[MCP] ${name} 목록 갱신 실패: ${err.message}`) : this.register(name, server, tools ?? [])) },
          },
        },
      );

      try {
        await client.connect(this.transport(server));
        const { tools } = await client.listTools();
        this.clients.set(name, client);
        this.register(name, server, tools);
        client.onclose = () => this.onClosed(name, server);
        this.log.log(`[MCP] ${name} 연결됨, Tool ${tools.length - server.hiddenTools.filter((h) => tools.some((t) => t.name === h)).length}개 등록${server.hiddenTools.length ? ` (숨김: ${server.hiddenTools.join(', ')})` : ''}`);
        return;
      } catch (e) {
        await client.close().catch(() => {});
        const message = e instanceof Error ? e.message : String(e);
        this.setStatus(name, { name, state: 'connecting', tools: 0, transport: server.url ? 'http' : 'stdio', detail: message });
        if (!loggedWaiting) {
          // 처음 실패했을 때만 알립니다. 서버를 기다리는 동안 같은 로그가 쌓이지 않게.
          this.log.log(`[MCP] ${name} 연결 대기 중: ${message}`);
          loggedWaiting = true;
        }
        await new Promise((r) => setTimeout(r, McpConnector.RETRY_MS));
      }
    }
  }

  private transport(server: McpServerSettings): Transport {
    if (server.url && server.oauth === 'google')
      // 요청마다 토큰을 붙이고, 401이면 한 번 갱신해서 다시 보낸다(MCP SDK의 AuthProvider)
      return new StreamableHTTPClientTransport(new URL(server.url), {
        authProvider: { token: () => this.google.token(), onUnauthorized: async () => void (await this.google.refresh()) },
      });
    if (server.url) return new StreamableHTTPClientTransport(new URL(server.url));
    return new StdioClientTransport({
      command: server.command!,
      args: server.args,
      env: server.env,
      cwd: AgentPaths.rootPath,
      stderr: 'ignore', // MCP Server가 stderr에 찍는 로그가 우리 서버 로그를 덮지 않게
    });
  }

  private register(name: string, server: McpServerSettings, tools: Tool[]): void {
    const client = this.clients.get(name);
    if (!client) return;
    const proxies = tools
      .filter((t) => !server.hiddenTools.includes(t.name)) // 숨긴 Tool은 에이전트에게 보이지도 않게
      .map((t) => new McpProxyTool(client, name, t, server.toolKinds[t.name] ?? 'other'));
    this.registry.replaceGroup(mcpToolName(name, ''), proxies);
    this.setStatus(name, { name, state: 'connected', tools: proxies.length, transport: server.url ? 'http' : 'stdio' });
  }

  private onClosed(name: string, server: McpServerSettings): void {
    // 연결이 끊기면 그 서버의 Tool을 빼고 다시 연결을 시도합니다.
    if (this.stopped) return;
    this.clients.delete(name);
    this.registry.replaceGroup(mcpToolName(name, ''), []);
    this.log.log(`[MCP] ${name} 연결이 끊겼습니다. 다시 연결합니다.`);
    void this.connect(name, server);
  }

  private setStatus(name: string, s: McpServerStatus): void {
    // 바뀌었을 때만 알린다. 서버를 기다리는 동안 3초마다 같은 "연결 대기 중"으로 설정 전체(3KB)를 방송하고 있었다.
    // 방 이벤트를 기록하면서 드러났다: Stream 5000칸이 4시간쯤이면 이 방송으로 차서 이어받을 대화가 밀려난다
    if (JSON.stringify(this.status.get(name)) === JSON.stringify(s)) return;
    this.status.set(name, s);
    for (const l of this.listeners) l();
  }
}
