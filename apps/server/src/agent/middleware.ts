// Middleware Pipeline입니다. (교재 13.3절 AgentMiddleware, AgentPipeline, CommandMiddleware)
//
// 메시지가 대화(노이·시안의 Agentic Loop)에 닿기 전에 지나가는 관문들입니다. 관문마다 둘 중 하나를 합니다.
//   - 직접 처리하고 끝낸다(단락).  예: /clear면 기록을 지우고 끝. Model을 부르지 않는다
//   - 다음 관문으로 넘긴다.        예: Command가 아니면 next()
//
//   사용자 메시지 → CommandMiddleware ─ Command면 실행하고 끝 / Skill이면 입력을 Skill 지시로 바꿔 next()
//                 → MentionMiddleware ─ @에이전트, @파일을 풀어 붙이고 next()
//                 → 대화(감독 + Agentic Loop)
//
// 새 기능이 필요하면 관문을 하나 더 끼우면 되고, 대화 쪽 코드는 건드리지 않습니다.
// NestJS·Express의 HTTP Middleware(app.use)와 같은 모양입니다.

import type { CommandContext } from '../command/agent-command.js';
import type { CommandRegistry } from '../command/command-registry.service.js';
import type { SkillRegistry } from '../skill/skill-registry.service.js';

export interface RoomInput {
  id: string;
  text: string; //       사용자가 친 그대로. 화면 말풍선에 보인다
  modelText?: string; // Model(노이·시안)에게 갈 글. Skill이면 Skill 지시로 바뀐다(14.4절). 없으면 text
  addressed?: string[]; // @노이, @시안으로 부른 에이전트 id. 이 순서로 먼저 말한다(MentionMiddleware)
  attachment?: string; //  @파일·폴더의 내용. 처음 말하는 에이전트에게만 붙인다(MentionMiddleware)
  taskId?: string; //       교재 19장: 외부 에이전트가 MCP로 맡긴 작업이면 그 id
  caller?: string; //       교재 19장: 맡긴 쪽 이름(ClaudeCode 등). 화면 말풍선에 [이름]으로
  device?: string; //       실시간 동기화 B단계: PC가 아닌 기기(iPhone 등)에서 보냈으면 그 이름
  fromMascot?: boolean; //  같은 PC의 바탕화면 마스코트에서 보냈다(기기 이름은 붙지만 목소리는 마스코트가 낸다)
  from?: string; //         교재 18장: Teammate의 보고면 그 Teammate 이름. 사용자 메시지가 아니다
  event?: string; //        서버가 먼저 말을 거는 일(아침 브리핑, 회의 전, 늦은 밤). 그 이름. 사용자 메시지가 아니다
  images?: { mediaType: string; data: string }[]; // 교재 17장: 첨부 이미지. 이것도 처음 말하는 에이전트에게만
}

export type Handler = (input: RoomInput) => Promise<void>;

export interface AgentMiddleware {
  invoke(input: RoomInput, next: Handler): Promise<void>;
}

export class AgentPipeline {
  private readonly middlewares: AgentMiddleware[] = [];
  private pipeline?: Handler;

  use(m: AgentMiddleware): this {
    this.middlewares.push(m);
    return this; // .use(A).use(B).run(C)처럼 이어 쓴다
  }

  run(terminal: Handler): this {
    // 맨 끝(대화)을 받아 뒤에서부터 잇습니다. A, B, C면 B의 next를 C로, A의 next를 B로 → A → B → C.
    this.pipeline = this.middlewares.reduceRight<Handler>((next, m) => (input) => m.invoke(input, next), terminal);
    return this;
  }

  execute(input: RoomInput): Promise<void> {
    if (!this.pipeline) throw new Error('run()으로 Pipeline을 조립해야 합니다.');
    return this.pipeline(input);
  }
}

export class CommandMiddleware implements AgentMiddleware {
  // 슬래시 입력을 가로챕니다. 순서가 중요합니다(같은 이름이면 Command가 이긴다).
  //   1) 등록된 Command면 실행하고 끝낸다(13장). Model을 부르지 않는다
  //   2) 사용자가 부를 수 있는 Skill이면 입력을 Skill 지시(본문 + ARGUMENTS)로 바꿔 다음으로 넘긴다(14.4절)
  //      Command와 달리 여기서 끝내지 않는다. Model이 지시를 읽고 일해야 하기 때문이다
  //   3) 둘 다 아니면 그대로 넘긴다("/docs 폴더를 보여 줘" 같은 보통 메시지)
  constructor(
    private readonly commands: CommandRegistry,
    private readonly skills: SkillRegistry,
    private readonly context: () => CommandContext, // 실행할 때의 방 상태(중지 신호 등)를 그때그때 받는다
  ) {}

  async invoke(input: RoomInput, next: Handler): Promise<void> {
    if (input.from) return next(input); // Teammate의 보고는 사용자의 명령이 아니다(교재 18장)
    if (this.commands.has(input.text)) return this.commands.execute(input.text, this.context());
    const instruction = input.text.startsWith('/') ? this.skills.instructionFromSlash(input.text) : undefined;
    if (instruction) return next({ ...input, modelText: instruction });
    // 화면 말풍선은 친 그대로(/add-item …), Model이 보는 글은 Skill 본문 + ARGUMENTS
    return next(input);
  }
}
