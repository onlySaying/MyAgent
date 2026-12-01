import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AgentPaths } from './agent-paths.js';
import { Runtime } from './runtime.js';

// 작업 폴더의 설정 파일({작업 폴더}/.myagent/settings.json)입니다. (교재 8.2절 AgentSettings)
// 이 파일만 바꾸면 같은 서버 코드로 다른 분야의 비서를 만들 수 있습니다. 노이·시안도 여기서 시작합니다.

const McpServerSchema = z
  .object({
    // MCP Server 하나의 설정입니다. (교재 9.3절 McpServerSettings)
    // 교재는 HTTP(url)만 쓰지만, 많이 쓰는 MCP Server는 프로그램을 띄워 표준 입출력으로 대화하는 방식(stdio)이라 둘 다 받습니다.
    url: z.string().optional(), //                       HTTP: "http://localhost:55560/mcp"
    command: z.string().optional(), //                   stdio: "npx"
    args: z.array(z.string()).optional(), //             stdio: ["-y", "@modelcontextprotocol/server-filesystem", "C:/Notes"]
    env: z.record(z.string(), z.string()).optional(), // stdio: 환경 변수
    oauth: z.enum(['google']).optional(), //               HTTP: 로그인이 필요한 서버. "google"이면 ~/.myagent/google-oauth.json으로 Google 로그인(캘린더·Tasks)
    toolKinds: z.record(z.string(), z.enum(['read', 'edit', 'other'])).default({}),
    // Tool 분류(Tool 이름 → read, edit, other). 적지 않은 Tool은 other(늘 묻는다).
    // MCP Server가 스스로 밝히는 정보는 믿을 수 없으므로, Permission 판정에는 사용자가 여기 적은 분류만 씁니다.
    hiddenTools: z.array(z.string()).default([]),
    // 아예 등록하지 않을 Tool 이름(예: Gmail의 send_message). 묻기(other)로도 부족한, 에이전트가 쓰면 안 되는 Tool
  })
  .refine((s) => !!s.url !== !!s.command, { message: 'url과 command 중 하나만 적어야 합니다' });

export type McpServerSettings = z.infer<typeof McpServerSchema>;

const AgentProfileSchema = z.object({
  // 에이전트 한 명의 프로필입니다. (교재 8.3절 프로필을 12장에서 여러 명으로 늘림)
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, '영어 소문자로 시작하는 id여야 합니다'), // 프로토콜의 agentId. "noi", "sian"
  name: z.string(), //                   화면 탭 이름과 System Prompt 첫 문장에 쓰인다
  role: z.string().default('an AI assistant that helps users with tasks in their workspace'),
  // "You are {name}, {role}." 문장의 뒷부분. System Prompt가 영어라 영어로 적는다
  model: z.string().optional(), //       처음 고를 Model ID. 화면에서 바꾸면 ~/.myagent/ModelSettings.{id}.json에 저장된 것을 쓴다
  instructions: z.string().optional(), // 이 에이전트만 읽는 Instruction File(페르소나). .myagent 폴더 기준 경로 (교재 12장 확장)
  toolKinds: z.array(z.enum(['read', 'edit', 'other'])).default(['read', 'edit', 'other']),
  // 이 에이전트가 쓸 수 있는 Tool 분류. 노이는 파일을 고치지 않으므로 edit를 뺀다(고치는 일은 시안 담당)
});

export type AgentProfile = z.infer<typeof AgentProfileSchema>;

const SettingsSchema = z.object({
  agents: z
    .array(AgentProfileSchema)
    .min(1)
    .default([{ id: 'main', name: 'MyAgent' }].map((a) => AgentProfileSchema.parse(a)))
    .refine((list) => new Set(list.map((a) => a.id)).size === list.length, { message: 'agents의 id가 겹칩니다' }),
  // 에이전트 목록. 첫 번째가 화면의 기본 탭이다
  ports: z.object({ agent: z.number().int().default(55558) }).prefault({}),
  helperModel: z.string().optional(),
  // 보조 호출(웹 검색, 페이지 요약)에 쓸 Model ID. 적지 않으면 대화를 맡은 회사의 작은 Model
  mcpServers: z.record(z.string(), McpServerSchema).default({}),
  autoCompact: z
    .object({ threshold: z.number().int().min(0).default(200_000) })
    .prefault({}),
  // 자동 요약 기준(Token). 에이전트 한 명의 입력이 이만큼을 넘으면 차례가 끝난 뒤 그 에이전트의 기록만 요약한다. 0이면 끈다
  redis: z.object({ url: z.string() }).optional(),
  // Redis 주소(실시간 동기화). 예: { "url": "redis://127.0.0.1:6379" }. 없거나 붙지 못하면 서버 메모리로 대신한다
  // 환경 변수 REDIS_URL이 있으면 그것을 쓰고, REDIS_URL=off면 끈다
  riskCheck: z.boolean().default(true),
  // Permission Prompt에 위험도 판정을 함께 보일지(교재 20.4절). 보조 Model(Haiku)을 한 번 더 부른다
  director: z
    .object({ style: z.enum(['lively', 'economy']).default('lively') }) // 대화방 스타일의 처음 값. /style 명령으로 바꿀 수 있다
    .prefault({}),
  mention: z
    .object({
      // @ Mention 목록 규칙(교재 15.1절). 기본 제외 목록(점 폴더, bin, obj, node_modules)에 더해 뺄 것
      exclude: z.array(z.string()).default([]), //           뺄 폴더 이름. 예: ["Archive"]
      excludeExtensions: z.array(z.string()).default([]), // 뺄 확장자. 예: [".log"]
    })
    .prefault({}),
  // 연결할 MCP Server 목록(이름 → 설정)
  proactive: z
    .object({
      enabled: z.boolean().default(true), //      노이·시안이 먼저 말 걸기(ProactiveService) 전체
      briefing: z.string().regex(/^\d{1,2}:\d{2}$/).default('08:30'), // 아침 브리핑 시각(서울). 이 뒤 처음 화면이 켜져 있을 때 하루 한 번
      location: z.string().default('서울'), //   브리핑 날씨 지역
      newsTopics: z.array(z.string()).default(['IT', '게임', '경제']), // 브리핑 관심 분야 뉴스(IT·과학·경제·스포츠·연예·건강·세계는 분야 피드, 그 밖은 검색어)
      lateNight: z.boolean().default(true), //    새벽 1~5시에 PC를 쓰면 시안이 잔소리
      gaps: z.boolean().default(true), //         일정 사이가 1시간 넘게 비면 노이가 알림
    })
    .prefault({}),
});

export type AgentSettingsData = z.infer<typeof SettingsSchema>;

export class AgentSettings {
  // Nest DI로 넣어 주는 설정 객체입니다. 서버 시작 때 한 번 읽습니다(main.ts).

  constructor(readonly data: AgentSettingsData) {}

  static load(): AgentSettings {
    const file = path.join(AgentPaths.configDir, 'settings.json');
    if (!fs.existsSync(file)) return new AgentSettings(SettingsSchema.parse({}));

    // 사람이 고치는 파일이라 // 주석과 끝의 쉼표를 허락합니다(교재의 ReadCommentHandling, AllowTrailingCommas).
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/^﻿/, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,(\s*[}\]])/g, '$1');

    const parsed = SettingsSchema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error(`settings.json 형식 오류: ${parsed.error.message}`);
    return new AgentSettings(AgentSettings.forRuntime(parsed.data));
  }

  private static forRuntime(data: AgentSettingsData): AgentSettingsData {
    // Teammate로 실행 중이면 작업 폴더 설정(MCP, Mention 등)은 그대로 쓰고, 에이전트만 그 Teammate 한 명으로 바꿉니다(교재 18장).
    // 페르소나(노이·시안)는 읽지 않습니다. Teammate의 역할은 Team Lead가 보내는 첫 메시지가 정합니다.
    const t = Runtime.teammate;
    if (!t) return data;
    return {
      ...data,
      agents: [
        {
          id: t.name.toLowerCase(),
          name: t.name,
          role: `a teammate in agent team "${t.team}", working on a task delegated by the team leader`,
          model: t.model ?? 'claude-sonnet-5-5',
          toolKinds: ['read', 'edit', 'other'],
        },
      ],
    };
  }
}
