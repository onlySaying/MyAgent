import { Injectable } from '@nestjs/common';
import {
  MessageType,
  PROTOCOL_VERSION,
  type ChatSendData,
  type ClientEnvelope,
  type EffortName,
  type ErrorData,
  type PermissionDecideData,
  type PermissionDecision,
  type PermissionModeName,
  PERMISSION_MODES,
  type SettingsState,
  type WelcomeData,
} from '@myagent/protocol';
import { EFFORT_ORDER } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ModelSettings } from '../model/model-settings.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { AgentPaths } from '../core/agent-paths.js';
import { AgentSettings } from '../core/agent-settings.js';
import { McpConnector } from '../mcp/mcp-connector.service.js';
import { AgentSession } from '../agent/agent-session.service.js';
import type { ClientConnection } from './client-connection.js';

const MODE_LABEL: Record<PermissionModeName, string> = { manual: '수동(매번 묻기)', acceptEdits: '편집 자동 허용', plan: '계획' };

@Injectable()
export class MessageRouter {
  // 클라이언트 메시지를 종류(type)에 따라 알맞은 기능으로 보냅니다.
  // 교재의 Blazor 부품들이 하던 "버튼을 누르면 Singleton을 바꾼다"를 여기서 메시지 하나로 받습니다.

  constructor(
    private readonly models: ModelRegistry,
    private readonly settings: ModelSettings,
    private readonly providers: ProviderRegistry,
    private readonly runner: AgentRunner,
    private readonly agent: AgentSettings,
    private readonly mcp: McpConnector,
    private readonly session: AgentSession,
  ) {}

  settingsState(): SettingsState {
    return {
      models: this.models.currentModels.map((m) => ({
        id: m.id, displayName: m.displayName, description: m.description, thinking: m.thinking,
        efforts: [...m.efforts], defaultEffort: m.defaultEffort, maxEffortWithoutThinking: m.maxEffortWithoutThinking,
      })),
      modelId: this.settings.current.id,
      thinkingEnabled: this.settings.isThinkingEnabled,
      effort: this.settings.effort,
      usableEfforts: this.settings.usableEfforts,
      authMode: this.providers.main.usesApiKey ? 'apiKey' : 'antLogin',
      profile: this.agent.data.agent,
      workspace: AgentPaths.rootPath,
      mcpServers: this.mcp.statuses(),
      permissionMode: this.session.permissionMode,
    };
  }

  handle(client: ClientConnection, msg: ClientEnvelope): void {
    const data = (msg.data ?? {}) as Record<string, unknown>;
    const fail = (message: string) => client.send<ErrorData>(MessageType.Error, { message }, msg.id);

    switch (msg.type) {
      case MessageType.Hello:
        // 처음 연결했거나 다시 연결했다. 서버가 아는 상태 전체를 보내 화면을 맞춘다(재동기화).
        client.send<WelcomeData>(MessageType.Welcome, { protocol: PROTOCOL_VERSION, server: 'MyAgent' }, msg.id);
        client.send(MessageType.SettingsState, this.settingsState(), msg.id);
        client.send(MessageType.ChatHistory, this.runner.history(), msg.id);
        return;

      case MessageType.Ping:
        client.send(MessageType.Pong, { utc: new Date().toISOString() }, msg.id);
        return;

      case MessageType.SettingsGet:
        client.send(MessageType.SettingsState, this.settingsState(), msg.id);
        return;

      case MessageType.SettingsSelectModel: {
        const model = typeof data.modelId === 'string' ? this.models.findById(data.modelId) : undefined;
        if (!model) return fail('Unknown modelId.');
        this.settings.select(model); // 바뀌면 onChanged가 모든 기기에 방송한다(RealtimeServer)
        return;
      }

      case MessageType.SettingsSetThinking:
        if (typeof data.enabled !== 'boolean') return fail('Expected { enabled: boolean }.');
        this.settings.setThinking(data.enabled);
        return;

      case MessageType.SettingsSetEffort:
        if (typeof data.effort !== 'string' || !(EFFORT_ORDER as string[]).includes(data.effort)) return fail('Unknown effort.');
        this.settings.setEffort(data.effort as EffortName);
        return;

      case MessageType.SettingsSetMode:
      case MessageType.SettingsCycleMode: {
        const current = this.session.permissionMode;
        const mode =
          msg.type === MessageType.SettingsCycleMode
            ? PERMISSION_MODES[(PERMISSION_MODES.indexOf(current) + 1) % PERMISSION_MODES.length]
            : (data.mode as PermissionModeName);
        if (!PERMISSION_MODES.includes(mode)) return fail('Unknown mode.');
        if (mode === this.session.permissionMode) return;
        this.session.setPermissionMode(mode); // 바뀌면 onModeChanged가 모든 기기에 새 설정을 방송한다
        this.runner.announce('info', `Permission Mode: ${MODE_LABEL[mode]}`);
        return;
      }

      case MessageType.ChatSend: {
        const text = (data as Partial<ChatSendData>).text;
        if (typeof text !== 'string') return fail('Expected { text: string }.');
        // 대기열에 넣고 바로 돌아온다. 진행 상황은 chat.* 방송으로 간다.
        const reason = this.runner.enqueue(text);
        if (reason) fail(reason);
        return;
      }

      case MessageType.ChatCancel:
        this.runner.cancel();
        return;

      case MessageType.PermissionDecide: {
        const { toolUseId, decision } = data as Partial<PermissionDecideData>;
        if (typeof toolUseId !== 'string' || !['allow', 'alwaysAllow', 'deny'].includes(decision as string))
          return fail('Expected { toolUseId, decision: allow | alwaysAllow | deny }.');
        this.runner.decide(toolUseId, decision as PermissionDecision);
        return;
      }

      default:
        return fail(`Unknown message type: ${msg.type}`);
    }
  }
}
