import { Injectable } from '@nestjs/common';
import fs from 'node:fs';
import {
  MessageType,
  PROTOCOL_VERSION,
  type AgentState,
  type ChatSendData,
  type ClientEnvelope,
  type EffortName,
  type ErrorData,
  type HelloData,
  type PermissionDecideData,
  type PermissionDecision,
  type PermissionModeName,
  PERMISSION_MODES,
  type SettingsState,
  type WelcomeData,
  type PairCodeData,
  type PairDevicesData,
  type LocationResponseData,
} from '@myagent/protocol';
import { EFFORT_ORDER } from '../model/model.js';
import { ModelRegistry } from '../model/model-registry.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { CommandRegistry } from '../command/command-registry.service.js';
import { SkillRegistry } from '../skill/skill-registry.service.js';
import { MentionProvider } from '../mention/mention-provider.service.js';
import { TokenTracker } from '../token/token-tracker.service.js';
import { ImageStore } from '../image/image-store.service.js';
import { AgentTeam } from '../team/agent-team.service.js';
import { Runtime } from '../core/runtime.js';
import type { Agent } from '../agent/agent.js';
import { AgentPaths } from '../core/agent-paths.js';
import { McpConnector } from '../mcp/mcp-connector.service.js';
import { instructionPaths } from '../prompt/instruction-files.js';
import { ClientConnection } from './client-connection.js';
import { ReminderService } from '../remote/reminder.service.js';
import { LocationService } from '../remote/location.service.js';

// MessageRouter가 연결에게 바라는 것. 보통 연결(ClientConnection)과 게이트웨이를 거쳐 온 요청(RemoteClient, D단계)이 둘 다 맞춘다
export type ClientLike = Pick<ClientConnection, 'send' | 'close' | 'local' | 'pairedId' | 'device' | 'teammate' | 'app'> & { readonly id: string };
import { ConnectionHub } from './connection-hub.service.js';
import { compareIds, forReplay, isEventId } from './event-bus.js';
import { PresenceService } from '../presence/presence.service.js';
import { DeviceAuth } from '../auth/device-auth.service.js';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import QRCode from 'qrcode';
import { AffinityService } from '../memory/affinity.service.js';
import { MascotVoice } from '../decision/mascot-voice.service.js';
import { TtsService } from '../voice/tts.service.js';

const MODE_LABEL: Record<PermissionModeName, string> = { manual: '수동(매번 묻기)', acceptEdits: '편집 자동 허용', plan: '계획' };

// 어느 에이전트의 Model 설정인지 data.agentId로 정하는 종류들입니다. 대화·Mode·Permission은 방 전체라 agentId가 없습니다.
const AGENT_SCOPED = new Set<string>([MessageType.SettingsSelectModel, MessageType.SettingsSetThinking, MessageType.SettingsSetEffort]);

// 다시 읽어 달라는 짧은 말(문장 전체가 이것일 때만). 예: 다시 읽어줘, 한 번 더 말해 줘, 다시 들려줘
const REPLAY = /^(@\S+\s*)?(다시|한\s?번\s?더|또)\s*(읽어|말해|들려)\s*(줘|주세요|줄래|줄래요|봐)?[.!?~]*$/;

@Injectable()
export class MessageRouter {
  // 클라이언트 메시지를 종류(type)에 따라 알맞은 기능으로 보냅니다.
  // 교재의 Blazor 부품들이 하던 "버튼을 누르면 Singleton을 바꾼다"를 여기서 메시지 하나로 받습니다.
  // 12장부터 Model 설정은 agentId로 에이전트를 찾아 바꾸고, 대화와 Mode는 방(AgentRunner, AgentHub)에 보냅니다.

  constructor(
    private readonly models: ModelRegistry,
    private readonly providers: ProviderRegistry,
    private readonly agents: AgentHub,
    private readonly runner: AgentRunner,
    private readonly mcp: McpConnector,
    private readonly commands: CommandRegistry,
    private readonly skills: SkillRegistry,
    private readonly mentions: MentionProvider,
    private readonly tracker: TokenTracker,
    private readonly images: ImageStore,
    private readonly team: AgentTeam,
    private readonly hub: ConnectionHub,
    private readonly presence: PresenceService,
    private readonly auth: DeviceAuth,
    private readonly repo: MemoryRepository,
    private readonly affinity: AffinityService,
    private readonly reminders: ReminderService,
    private readonly voice: MascotVoice,
    private readonly location: LocationService,
    private readonly tts: TtsService,
  ) {
    this.team.onUnexpectedExit((name, code) =>
      // Teammate가 보고 없이 죽으면 그 사실을 보고처럼 방에 넣는다. 시안이 계속 기다리지 않고 판단할 수 있게.
      this.runner.enqueueTeamReport(name, `[system] Teammate process "${name}" exited unexpectedly (exit code ${code ?? '?'}) and will not report.`),
    );
  }

  settingsState(): SettingsState {
    return {
      models: this.models.currentModels.map((m) => ({
        id: m.id, displayName: m.displayName, description: m.description, thinking: m.thinking,
        efforts: [...m.efforts], defaultEffort: m.defaultEffort, maxEffortWithoutThinking: m.maxEffortWithoutThinking,
      })),
      authMode: this.providers.primary.usesApiKey ? 'apiKey' : 'antLogin',
      workspace: AgentPaths.rootPath,
      mcpServers: this.mcp.statuses(),
      permissionMode: this.agents.permissionMode,
      agents: this.agents.all().map((a) => this.agentState(a)),
      team: this.team.state(),
      role: Runtime.isTeammate ? 'teammate' : 'leader',
      commands: [
        // Command 뒤에 사용자가 부를 수 있는 Skill을 이어 붙입니다(14.5절). Skill은 이름에 /를 붙여 보여 줍니다.
        ...this.commands.list(),
        ...this.skills.userInvocable().map((s) => ({ name: `/${s.name}`, description: s.description, icon: '§', kind: 'skill' as const })),
      ],
    };
  }

  private agentState(a: Agent): AgentState {
    return {
      id: a.id,
      name: a.profile.name,
      modelId: a.settings.current.id,
      thinkingEnabled: a.settings.isThinkingEnabled,
      effort: a.settings.effort,
      usableEfforts: a.settings.usableEfforts,
      instructionFiles: instructionPaths(a.profile).map((f) => f.path).filter((p) => fs.existsSync(p)),
      context: this.tracker.usage(a),
    };
  }

  handle(client: ClientLike, msg: ClientEnvelope): void {
    const data = (msg.data ?? {}) as Record<string, unknown>;
    const fail = (message: string) => client.send<ErrorData>(MessageType.Error, { message }, msg.id);

    if (AGENT_SCOPED.has(msg.type)) {
      const agent = this.agents.get(data.agentId);
      if (!agent) return fail(`Unknown agentId: ${String(data.agentId)}`);
      return this.handleAgent(agent, msg, data, fail);
    }

    switch (msg.type) {
      case MessageType.Hello:
        if (!(client instanceof ClientConnection)) return; // hello는 연결을 받은 노드가 직접 처리한다(게이트웨이는 snapshot만 부탁한다)
        if ((data as Partial<HelloData>).client === 'teammate') {
          // Teammate 프로세스가 접속했다(교재 18장). 토큰이 맞으면 팀 연결로 받고, 아니면 끊는다.
          if (!this.team.attach(client, data as unknown as HelloData)) {
            fail('Unknown teammate or bad token.');
            client.close(4001, 'unauthorized');
          }
          return;
        }
        void this.greet(client, msg.id, data as Partial<HelloData>);
        return;

      case MessageType.Ping:
        if (client instanceof ClientConnection) this.presence.touch(client); // 접속 상태 TTL 연장(게이트웨이 기기의 ping은 게이트웨이가 받는다)
        client.send(MessageType.Pong, { utc: new Date().toISOString() }, msg.id);
        return;

      case MessageType.SettingsGet:
        client.send(MessageType.SettingsState, this.settingsState(), msg.id);
        return;

      case MessageType.SettingsSetMode:
      case MessageType.SettingsCycleMode: {
        const current = this.agents.permissionMode;
        const mode =
          msg.type === MessageType.SettingsCycleMode
            ? PERMISSION_MODES[(PERMISSION_MODES.indexOf(current) + 1) % PERMISSION_MODES.length]
            : (data.mode as PermissionModeName);
        if (!PERMISSION_MODES.includes(mode)) return fail('Unknown mode.');
        if (mode === current) return;
        this.agents.setPermissionMode(mode); // 바뀌면 onModeChanged가 모든 기기에 새 설정을 방송한다
        this.runner.announce('info', `Permission Mode: ${MODE_LABEL[mode]}`);
        return;
      }

      case MessageType.ChatSend: {
        const text = (data as Partial<ChatSendData>).text;
        if (typeof text !== 'string') return fail('Expected { text: string, images? }.');
        const images = this.images.validate((data as Partial<ChatSendData>).images);
        if (typeof images === 'string') return fail(images);
        // 대기열에 넣고 바로 돌아온다. 진행 상황은 chat.* 방송으로 간다.
        const d = client.device;
        // "다시 읽어줘": 노이·시안에게 묻지 않고 마지막 답의 목소리를 그대로 다시 튼다(물어본 기기에서)
        if (REPLAY.test(text.trim()) && images.length === 0) {
          const audience = client.app === 'mascot' ? 'mascot' : d && d.kind !== 'pc' ? 'remote' : 'local';
          if (!this.tts.replay(audience)) fail('다시 읽을 목소리가 없어요(목소리 서버가 꺼져 있었거나 아직 답이 없어요).');
          return;
        }
        this.affinity.talked(this.agents.all().map((a) => a.id)); // 오늘 처음 말 걸면 함께한 날 +1
        const meta = d && d.kind !== 'pc' ? { device: d.name } : {};
        // 바탕화면 마스코트는 기기 종류가 'other'로 붙지만 같은 PC다. 이름표는 그대로, 목소리는 마스코트가 내게 한다
        const reason = this.runner.enqueue(text, images, client.app === 'mascot' ? { ...meta, fromMascot: true } : meta);
        // PC가 아닌 기기에서 보냈으면 기기 이름을 붙인다. 노이·시안이 "폰이니 짧게"를 판단하고, 말풍선에도 보인다
        if (reason) fail(reason);
        return;
      }

      case MessageType.PairCreate:
      case MessageType.PairRevoke:
      case MessageType.PairList:
        // 기기 추가·해제는 이 PC 화면에서만. 폰을 잃어버려도 그 폰으로 기기를 늘리거나 PC를 해제하지 못한다
        if (!client.local) return fail('기기 관리는 서버 PC에서만 할 수 있습니다.');
        void this.pair(client, msg, data, fail);
        return;

      case MessageType.MascotPet:
        // 마스코트에서 머리를 쓰다듬었다. 이 PC의 마스코트만(밖의 기기가 점수를 올리지 못하게)
        // 이 PC의 마스코트나, 페어링한 기기(아이폰·아이패드 웹 화면의 캐릭터)만. 밖의 낯선 기기가 점수를 올리지 못하게
        if (!(client.local || client.pairedId) || typeof data.agentId !== 'string' || !this.agents.get(data.agentId)) return;
        this.affinity.pet(data.agentId);
        return;

      case MessageType.MascotReact:
        // 마스코트에서 일이 생겼다 → 짧은 한마디를 만들어 그 마스코트에게만 돌려준다. 이 PC의 마스코트만(밖에서 Token을 쓰게 하지 않게)
        if (!(client.local || client.pairedId) || typeof data.agentId !== 'string') return; // 페어링한 기기의 웹 캐릭터도
        this.voice.react((say) => client.send(MessageType.MascotSay, say), data.agentId, data.event, data.where, (audio) => client.send(MessageType.MascotAudio, audio), (data as { pose?: unknown }).pose);
        return;

      case MessageType.ReminderAct:
        // 알림 카드의 [완료]·[10분 뒤]. 이 PC나 페어링한 기기만
        if (!(client.local || client.pairedId) || typeof data.id !== 'string' || (data.action !== 'done' && data.action !== 'snooze')) return;
        void this.reminders.act(data.id, data.action);
        return;

      case MessageType.LocationResponse:
        // 위치 요청(location.request)에 화면이 답했다. 이 PC나 페어링한 기기만
        if (!(client.local || client.pairedId) || typeof data.requestId !== 'string') return;
        this.location.resolve(data as unknown as LocationResponseData, client.device ? `${client.device.name}(${client.device.kind})` : undefined);
        return;

      case MessageType.ChatCancel:
        this.runner.cancel();
        return;

      case MessageType.TeamReport: {
        // Teammate의 보고. 토큰을 확인한 Teammate 연결에서 온 것만 받는다(화면에서 보낸 가짜 보고는 무시).
        const name = client.teammate && client instanceof ClientConnection ? this.team.reported(client) : undefined;
        if (!name || typeof data.text !== 'string') return fail('Only teammates can report.');
        this.runner.enqueueTeamReport(name, data.text);
        return;
      }

      case MessageType.MentionQuery:
        // 묻은 기기에만 답한다(replyTo). 화면마다 입력 중인 글자가 다르므로 방송하지 않는다.
        if (typeof data.query !== 'string') return fail('Expected { query: string }.');
        client.send(MessageType.MentionItems, this.mentions.query(data.query), msg.id);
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

  private async pair(client: ClientLike, msg: ClientEnvelope, data: Record<string, unknown>, fail: (m: string) => void): Promise<void> {
    if (msg.type === MessageType.PairCreate) {
      const c = await this.auth.createCode();
      const qrSvg = c.url ? await QRCode.toString(c.url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : undefined;
      client.send<PairCodeData>(MessageType.PairCode, { ...c, qrSvg }, msg.id);
      return;
    }
    if (msg.type === MessageType.PairRevoke) {
      if (typeof data.id !== 'string' || !this.repo.revokePairedDevice(data.id)) return fail('없는 기기입니다.');
      for (const c of this.hub.all()) if (c.pairedId === data.id) c.close(4401, 'revoked'); // 그 기기의 연결은 바로 끊는다
    }
    client.send<PairDevicesData>(MessageType.PairDevices, { devices: this.repo.pairedDevices() }, msg.id);
  }

  snapshot(client: ClientLike, replyTo: number | undefined): void {
    // 게이트웨이에 처음 붙은 기기를 위한 상태 전체(D단계). 접속 상태는 게이트웨이가 직접 보낸다(Redis에서 읽을 수 있다)
    client.send<WelcomeData>(MessageType.Welcome, { protocol: PROTOCOL_VERSION, server: 'MyAgent', resumed: false, local: client.local }, replyTo);
    client.send(MessageType.SettingsState, this.settingsState(), replyTo);
    client.send(MessageType.ChatHistory, this.runner.history(), replyTo, this.hub.events.lastId);
    // 스냅숏과 같은 순간의 번호. 게이트웨이는 이 번호보다 뒤의 방 이벤트만 이 기기에 이어서 보낸다
  }

  private async greet(client: ClientConnection, replyTo: number | undefined, hello: Partial<HelloData>): Promise<void> {
    // 처음 연결했거나 다시 연결했다(실시간 동기화 A단계).
    //   lastEventId가 있고 서버가 그 뒤의 기록을 갖고 있으면 → 이어받기: 지금 설정 + 놓친 이벤트만
    //   아니면 → 상태 전체(설정 + 대화방 스냅숏). 스냅숏에 지금 번호를 붙여서 다음 재접속 때 이어받을 수 있게 한다
    client.app = typeof hello.client === 'string' ? hello.client.slice(0, 32) : undefined;
    await this.presence.join(client, hello.deviceId, hello.deviceName, hello.deviceKind);
    // 기기 목록에 먼저 넣는다(다른 기기에는 방송으로). 이 기기에는 아래에서 지금 목록을 보낸다
    const lastEventId = hello.lastEventId;
    const events = this.hub.events;
    if (isEventId(lastEventId)) {
      client.pending = []; // Redis에서 읽는 동안 새로 생기는 방송은 모아 둔다
      const missed = await events.since(lastEventId).catch(() => null);
      const buffered = client.pending;
      client.pending = undefined;
      if (missed) {
        const replay = forReplay(missed);
        client.send<WelcomeData>(MessageType.Welcome, { protocol: PROTOCOL_VERSION, server: 'MyAgent', resumed: true, replayed: replay.length, local: client.local }, replyTo);
        if (missed.some((e) => e.type === MessageType.SettingsState)) client.send(MessageType.SettingsState, this.settingsState(), replyTo);
        // 놓친 사이 설정이 바뀌었을 때만 지금 설정을 보낸다(하나에 3KB라 놓친 대화보다 클 때가 많다)
        client.send(MessageType.PresenceState, this.presence.state(), replyTo); // 기기 목록은 작아서 늘 지금 것
        let last = missed.length > 0 ? missed[missed.length - 1].id : lastEventId;
        for (const e of replay) client.send(e.type, e.data, undefined, e.id);
        for (const e of buffered) if (compareIds(e.id, last) > 0) client.send(e.type, e.data, undefined, (last = e.id));
        // 읽는 동안 온 것 중 아직 안 보낸 것만. 여기서부터 끝까지 await가 없어서 그사이 방송이 끼어들지 않는다
        client.live = true;
        return;
      }
    }
    client.send<WelcomeData>(MessageType.Welcome, { protocol: PROTOCOL_VERSION, server: 'MyAgent', resumed: false, local: client.local }, replyTo);
    client.send(MessageType.SettingsState, this.settingsState(), replyTo);
    client.send(MessageType.PresenceState, this.presence.state(), replyTo);
    client.send(MessageType.ChatHistory, this.runner.history(), replyTo, events.lastId);
    client.live = true; // 스냅숏과 같은 순간부터 방송을 받는다(동기 코드라 그사이 빠지는 방송이 없다)
  }

  private handleAgent(agent: Agent, msg: ClientEnvelope, data: Record<string, unknown>, fail: (m: string) => void): void {
    switch (msg.type) {
      case MessageType.SettingsSelectModel: {
        const model = typeof data.modelId === 'string' ? this.models.findById(data.modelId) : undefined;
        if (!model) return fail('Unknown modelId.');
        agent.settings.select(model); // 바뀌면 onChanged가 모든 기기에 방송한다(RealtimeServer)
        return;
      }

      case MessageType.SettingsSetThinking:
        if (typeof data.enabled !== 'boolean') return fail('Expected { agentId, enabled: boolean }.');
        agent.settings.setThinking(data.enabled);
        return;

      case MessageType.SettingsSetEffort:
        if (typeof data.effort !== 'string' || !(EFFORT_ORDER as string[]).includes(data.effort)) return fail('Unknown effort.');
        agent.settings.setEffort(data.effort as EffortName);
        return;

    }
  }
}
