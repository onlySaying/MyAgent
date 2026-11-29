import { Inject, Injectable } from '@nestjs/common';
import type { CommandInfo } from '@myagent/protocol';
import { AGENT_COMMANDS, type AgentCommand, type CommandContext } from './agent-command.js';

@Injectable()
export class CommandRegistry {
  // Command를 등록하고 이름으로 실행합니다. (교재 13.1절 CommandRegistry)
  // 교재는 [AgentCommand] 어트리뷰트를 Reflection으로 찾지만, 우리는 app.module의 AGENT_COMMANDS 목록에서 받습니다.

  private readonly commands = new Map<string, AgentCommand>();

  constructor(@Inject(AGENT_COMMANDS) commands: AgentCommand[]) {
    for (const c of commands) this.commands.set(c.name.toLowerCase(), c); // 대소문자를 구분하지 않는다
  }

  list(): CommandInfo[] {
    // 이름순 목록. 화면의 Command 팝업이 그린다(13.6절).
    return [...this.commands.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ name: c.name, description: c.description, icon: c.icon, kind: 'command' as const }));
  }

  has(input: string): boolean {
    // 입력의 첫 낱말이 등록된 Command인가. "/compact 가격 위주로" → "/compact"
    // "/docs 폴더를 보여 줘"처럼 /로 시작하는 보통 메시지는 Command가 아니다.
    const name = input.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    return name.startsWith('/') && this.commands.has(name);
  }

  async execute(input: string, ctx: CommandContext): Promise<void> {
    const [name = '', ...args] = input.trim().split(/\s+/);
    const command = this.commands.get(name.toLowerCase());
    if (!command) return ctx.notify('error', `알 수 없는 Command입니다: ${name}`);
    await command.run(args, ctx);
  }
}
