import { Injectable } from '@nestjs/common';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class ClearCommand implements AgentCommand {
  // 대화를 처음부터 다시 시작합니다. (교재 13.2절 ClearCommand)
  // 지울 곳이 두 군데입니다.
  //   - 대화 기록(Conversation): Model에게 매번 보내는 기록. 노이·시안 둘 다 비워야 이전 대화를 잊는다
  //   - 화면 기록(ChatStore)과 방의 대화(room): resetRoom이 비우고 모든 기기에 빈 화면을 보낸다
  readonly name = '/clear';
  readonly description = '대화를 처음부터 다시 시작합니다 (노이·시안 모두)';
  readonly icon = '↺';

  async run(_args: string[], ctx: CommandContext): Promise<void> {
    for (const a of ctx.agents.all()) a.session.conversation.clear();
    ctx.resetRoom('clear');
    ctx.notify('info', '대화를 비웠습니다. 지금 대화는 잊지만, 기억 노트(/memory)는 남고 지난 대화도 필요하면 찾아봅니다.');
  }
}
