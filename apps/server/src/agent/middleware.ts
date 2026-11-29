// Middleware Pipeline입니다. (교재 13.3절 AgentMiddleware, AgentPipeline, CommandMiddleware)
//
// 메시지가 대화(노이·시안의 Agentic Loop)에 닿기 전에 지나가는 관문들입니다. 관문마다 둘 중 하나를 합니다.
//   - 직접 처리하고 끝낸다(단락).  예: /clear면 기록을 지우고 끝. Model을 부르지 않는다
//   - 다음 관문으로 넘긴다.        예: Command가 아니면 next()
//
//   사용자 메시지 → CommandMiddleware ─ Command면 실행하고 끝
//                                     └ 아니면 next() → (14장 Skill 관문) → 대화(감독 + Agentic Loop)
//
// 새 기능이 필요하면 관문을 하나 더 끼우면 되고, 대화 쪽 코드는 건드리지 않습니다.
// NestJS·Express의 HTTP Middleware(app.use)와 같은 모양입니다.

import type { CommandContext } from '../command/agent-command.js';
import type { CommandRegistry } from '../command/command-registry.service.js';

export interface RoomInput {
  id: string;
  text: string;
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
  // 등록된 Command면 실행하고 끝냅니다. 대화로 보내지 않습니다(Model을 부르지 않습니다).
  constructor(
    private readonly commands: CommandRegistry,
    private readonly context: () => CommandContext, // 실행할 때의 방 상태(중지 신호 등)를 그때그때 받는다
  ) {}

  async invoke(input: RoomInput, next: Handler): Promise<void> {
    if (this.commands.has(input.text)) return this.commands.execute(input.text, this.context());
    return next(input);
  }
}
