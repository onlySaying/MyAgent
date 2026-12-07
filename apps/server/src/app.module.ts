import { Controller, Get, Module } from '@nestjs/common';
import { CoopGames } from './shared-work/coop.service.js';
import { Meetings } from './shared-work/meetings.service.js';
import { Workboard } from './shared-work/workboard.service.js';
import { WorkboardController, WorkboardGuard } from './shared-work/workboard.controller.js';
import { PERSONAL_TOOLS } from './assistant/assistant-tools.js';
import { JobTool } from './assistant/job-tool.js';
import { JobWatch } from './assistant/job-watch.js';
import { AssistantWorkspace } from './assistant/workspace.js';
import { Followups } from './assistant/followups.js';
import { AgentHub } from './agent/agent-hub.service.js';
import { AgentRunner } from './agent/agent-runner.service.js';
import { TurnDirector } from './agent/turn-director.service.js';
import { AGENT_COMMANDS } from './command/agent-command.js';
import { CommandRegistry } from './command/command-registry.service.js';
import { ClearCommand } from './command/commands/clear.command.js';
import { CompactCommand } from './command/commands/compact.command.js';
import { StyleCommand } from './command/commands/style.command.js';
import { ChatStore } from './chat/chat-store.service.js';
import { AgenticLoop } from './agent/agentic-loop.service.js';
import { AuthConfig } from './auth/auth-config.service.js';
import { AgentSettings } from './core/agent-settings.js';
import { ModelRegistry } from './model/model-registry.service.js';
import { PromptBuilder } from './prompt/prompt-builder.service.js';
import { OfficeTool } from './tool/tools/office.tool.js';
import { PcContextTool, PcTool } from './tool/tools/pc.tool.js';
import { MailDraftTool, MailSendTool, MailTool } from './tool/tools/mail.tool.js';
import { RoutineTool } from './tool/tools/routine.tool.js';
import { WatchTool } from './tool/tools/watch.tool.js';
import { MapConfigController, RouteTool } from './tool/tools/route.tool.js';
import { LocationService } from './remote/location.service.js';
import { PushController, PushService } from './remote/push.service.js';
import { ProactiveService } from './proactive/proactive.service.js';
import { ProactiveCommand } from './command/commands/proactive.command.js';
import { ClaudeProvider } from './provider/claude/claude-provider.service.js';
import { MODEL_PROVIDERS } from './provider/model-provider.js';
import { ProviderRegistry } from './provider/provider-registry.service.js';
import { ConnectionHub } from './realtime/connection-hub.service.js';
import { MessageRouter } from './realtime/message-router.service.js';
import { RealtimeServer } from './realtime/realtime.server.js';
import { AGENT_TOOLS } from './tool/agent-tool.js';
import { ToolExecutor } from './tool/tool-executor.service.js';
import { ToolRegistry } from './tool/tool-registry.service.js';
import { McpConnector } from './mcp/mcp-connector.service.js';
import { PermissionSystem } from './security/permission-system.service.js';
import { EditFileTool, ListFilesTool, ReadFileTool, WriteFileTool } from './tool/tools/file-tools.js';
import { WebFetchTool } from './tool/tools/web-fetch.tool.js';
import { WebSearchTool } from './tool/tools/web-search.tool.js';
import { SkillTool } from './tool/tools/skill.tool.js';
import { TeamTool } from './tool/tools/team.tool.js';
import { MemoryNoteTool, RecallTool } from './tool/tools/memory.tools.js';
import { MemoryCommand } from './command/commands/memory.command.js';
import { AutoCompactCommand } from './command/commands/autocompact.command.js';
import { AlarmCommand } from './command/commands/alarm.command.js';
import { Compactor } from './agent/compactor.service.js';
import { AgentTeam } from './team/agent-team.service.js';
import { TeamLink } from './team/team-link.service.js';
import { RemoteTaskStore } from './remote/remote-task-store.service.js';
import { RiskAssessor } from './decision/risk-assessor.service.js';
import { MemoryDb } from './memory/memory-db.service.js';
import { MemoryRepository } from './memory/memory-repository.service.js';
import { AgentMcpController } from './remote/agent-mcp.controller.js';
import { SkillRegistry } from './skill/skill-registry.service.js';
import { MentionProvider } from './mention/mention-provider.service.js';
import { TokenTracker } from './token/token-tracker.service.js';
import { ImageController, ImageStore } from './image/image-store.service.js';
import { EVENT_BUS } from './realtime/event-bus.js';
import { createEventBus } from './realtime/redis-event-bus.js';
import { REDIS, createRedis, type RedisClient } from './realtime/redis-client.js';
import { MemoryPresenceStore, PRESENCE_STORE, RedisPresenceStore } from './presence/presence-store.js';
import { PresenceService } from './presence/presence.service.js';
import { DeviceAuth } from './auth/device-auth.service.js';
import { PairController } from './auth/pair.controller.js';
import { GoogleOAuth } from './auth/google-oauth.service.js';
import { GoogleOAuthController } from './auth/google-oauth.controller.js';
import { CharacterNotes } from './prompt/character-notes.service.js';
import { ExpressionJudge } from './decision/expression-judge.service.js';
import { MascotVoice } from './decision/mascot-voice.service.js';
import { TtsService } from './voice/tts.service.js';
import { MailTasks, MailTaskTool } from './remote/mail-tasks.js';
import { MailReplyController, MailReplyService, MailUiGuard } from './remote/mail-reply.js';
import { ReminderService } from './remote/reminder.service.js';
import { AffinityService } from './memory/affinity.service.js';
import { CommandConsumer } from './realtime/command-consumer.service.js';
import { Runtime } from './core/runtime.js';

@Controller()
class HealthController {
  constructor(private readonly hub: ConnectionHub) {}

  @Get('health')
  health() {
    // 서버가 살아 있는지 확인하는 주소입니다.
    return { ok: true, clients: this.hub.count };
  }
}

@Module({
  controllers: [WorkboardController, MailReplyController, HealthController, ImageController, AgentMcpController, PairController, GoogleOAuthController, MapConfigController, PushController],
  providers: [
    // 서비스 등록입니다. 교재 Program.cs의 Builder.Services.AddSingleton<...>()에 해당합니다.
    // Nest는 @Injectable() 클래스를 기본으로 하나만 만들어 함께 씁니다(Singleton).

    CoopGames, Meetings, Workboard, WorkboardGuard, AssistantWorkspace, Followups, JobWatch, JobTool, ...PERSONAL_TOOLS,
    AuthConfig, //                                         ── Auth Module ──
    { provide: AgentSettings, useFactory: () => AgentSettings.load() },
    // 작업 폴더 설정. main.ts가 작업 폴더를 정한 뒤에 만들어지므로 그 폴더의 settings.json을 읽는다

    AgentHub, //                                           ── Agent Module ──
    // 노이·시안처럼 에이전트마다 따로 가지는 상태(AgentSession, ModelSettings)는
    // DI에 등록하지 않고 AgentHub가 settings.json의 agents 수만큼 만든다(교재 12장 확장).
    AgenticLoop,
    MailTasks, MailTaskTool, MailReplyService, MailUiGuard,
    ReminderService, // 일정·할 일 알림(Google 캘린더·Tasks, 1분마다)
    ProactiveService, // 먼저 말 걸기(아침 브리핑, 늦은 밤, 빈 시간)
    LocationService, // 지금 위치(화면에 물어본다, 허락은 브라우저에서 한 번)
    PushService, // 휴대폰 푸시 알림(웹 푸시)
    AffinityService, // 호감도(쓰다듬기·함께한 날)
    ExpressionJudge, // 마스코트 표정 판정(Haiku, 마스코트가 붙어 있을 때만)
    MascotVoice, // 마스코트 짧은 말(Haiku, 마스코트가 물어볼 때만)
    TtsService, // 노이·시안의 목소리(GPT-SoVITS 목소리 서버가 켜져 있을 때만)
    CharacterNotes, // 로어북 + 작가 노트(캐릭터 챗 기법)
    Compactor, //    대화 요약: 수동 /compact와 자동 요약이 같이 쓴다
    TurnDirector, // 대화방의 다음 화자를 정한다(보조 Model)

    PromptBuilder, //                                      ── Prompt Module ──

    ModelRegistry, //                                      ── Model Module ──

    ClaudeProvider, //                                     ── Provider Module ──
    { provide: MODEL_PROVIDERS, useFactory: (claude: ClaudeProvider) => [claude], inject: [ClaudeProvider] },
    // "모든 Provider" 목록입니다. 20장에서 OpenAIProvider를 여기 더합니다.
    ProviderRegistry,

    ReadFileTool, //                                       ── Tool Module ──
    ListFilesTool,
    WriteFileTool,
    EditFileTool,
    WebSearchTool,
    WebFetchTool,
    SkillTool, //    교재 14장: Model이 Skill 본문을 불러오는 Tool
    TeamTool, //     교재 18장: 팀 만들기·Teammate 띄우기
    RecallTool, //   장기 기억: 지난 대화 검색
    MemoryNoteTool, // 장기 기억: 주인님에 대한 노트
    OfficeTool, // PPT·Excel·Word·PDF 읽기·고치기(Claude API Agent Skills)
    PcTool, // PC 조작(열기·소리·화면 보기)
    MailTool, // Gmail 찾기·읽기(기본 API)
    MailDraftTool, // Gmail 답장 초안
    MailSendTool, // Gmail 보내기(보낼 때마다 허락)
    RoutineTool, // 정해 둔 일(반복 작업)
    PcContextTool, // 지금 보고 있는 창(글자만)
    WatchTool, // 조건 알림(새 메일, 비)
    RouteTool, // 동선 정리(카카오 장소 검색·자동차 길찾기)
    {
      provide: AGENT_TOOLS,
      useFactory: (...tools) => tools,
      inject: [JobTool, ...PERSONAL_TOOLS, ReadFileTool, ListFilesTool, WriteFileTool, EditFileTool, WebSearchTool, WebFetchTool, SkillTool, TeamTool, RecallTool, MemoryNoteTool, OfficeTool, PcTool, MailTool, MailTaskTool, MailDraftTool, MailSendTool, RoutineTool, PcContextTool, WatchTool, RouteTool],
    },
    // "모든 Tool" 목록입니다. 새 Tool은 위에 클래스를 더하고 inject 배열에도 넣으면 됩니다.
    ToolRegistry,
    ToolExecutor,

    ClearCommand, //                                       ── Command Module ── (교재 13장)
    CompactCommand,
    StyleCommand,
    MemoryCommand,
    AutoCompactCommand,
    AlarmCommand,
    ProactiveCommand,
    { provide: AGENT_COMMANDS, useFactory: (...commands) => commands, inject: [ClearCommand, CompactCommand, StyleCommand, MemoryCommand, AutoCompactCommand, AlarmCommand, ProactiveCommand] },
    // "모든 Command" 목록입니다. 새 Command는 위에 클래스를 더하고 inject 배열에도 넣으면 됩니다(Tool과 같은 방식).
    CommandRegistry,

    MemoryDb, //                                           ── Memory Module ── (대화 저장: memory.db, 설계 docs/design/memory-db.md)
    MemoryRepository, //  SQL은 이 계층에만

    RemoteTaskStore, //                                    ── Remote Module ── (교재 19장: MyAgent를 MCP Server로. /mcp는 AgentMcpController)

    AgentTeam, //                                          ── Team Module ── (교재 18장: Team Lead는 AgentTeam, Teammate는 TeamLink)
    TeamLink,

    ImageStore, //                                         ── Image Module ── (교재 17장: 첨부 이미지 보관, /images/{id})

    TokenTracker, //                                       ── Token Module ── (교재 16장: Context 사용량)

    MentionProvider, //                                    ── Mention Module ── (교재 15장: @ 팝업의 파일 목록)

    SkillRegistry, //                                      ── Skill Module ── (교재 14장: .myagent/skills/*/SKILL.md를 시작할 때 읽음)

    McpConnector, //                                       ── MCP Module ── (설정 파일의 MCP Server에 백그라운드로 연결)

    RiskAssessor, //                                       ── Decision ── (교재 20.4절: Permission Prompt의 위험도 판정)
    PermissionSystem, //                                   ── Security Module ── (교재 10장)

    {
      // 방 이벤트 기록(실시간 동기화 A단계). Redis에 붙어 보고 안 되면 메모리. 비동기 Provider라 Nest가 붙을 때까지 기다린다
      provide: EVENT_BUS,
      useFactory: (redis: RedisClient | null) => createEventBus(redis),
      inject: [REDIS],
    },
    {
      // Redis 연결 하나를 방 이벤트·접속 상태가 함께 쓴다. 없거나 붙지 못하면 null → 각자 메모리로
      provide: REDIS,
      useFactory: (settings: AgentSettings) => createRedis(settings.data.redis?.url, Runtime.isTeammate),
      inject: [AgentSettings],
    },
    {
      provide: PRESENCE_STORE, // 접속 상태(실시간 동기화 B단계)
      useFactory: (redis: RedisClient | null) => (redis ? new RedisPresenceStore(redis) : new MemoryPresenceStore()),
      inject: [REDIS],
    },
    PresenceService,
    CommandConsumer, // 게이트웨이가 넘긴 요청 처리(실시간 동기화 D단계, Redis가 있을 때만)
    GoogleOAuth, //  Google 로그인(캘린더·Tasks MCP)
    DeviceAuth, //   밖에서 접속하는 기기의 인증(실시간 동기화 C단계)
    ConnectionHub, //                                      ── Realtime Module (교재의 Blazor 대신) ──
    ChatStore, //    대화방은 하나 (노이와 시안의 말풍선이 함께 쌓인다)
    AgentRunner,
    MessageRouter,
    RealtimeServer,
  ],
})
export class AppModule {}
