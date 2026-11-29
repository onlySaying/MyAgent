import { Injectable } from '@nestjs/common';
import { Compactor } from '../../agent/compactor.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class CompactCommand implements AgentCommand {
  // 대화를 요약 하나로 바꿔 Context를 줄입니다. (교재 13.4·13.5절 CompactCommand)
  // 쌓인 메모지(대화 기록)를 모두 읽고 핵심만 추린 한 장짜리 요약본을 만든 뒤, 원래 메모지는 버리는 것입니다.
  // 노이와 시안은 기록이 따로라서 각자 자기 Model로 자기 기록을 요약합니다. 요약하는 일은 Compactor가 합니다(자동 요약과 같은 코드).
  // 수동 /compact는 화면도 비웁니다. 자동 요약은 화면을 그대로 둡니다.

  readonly name = '/compact';
  readonly description = '대화를 요약해 Context를 줄입니다. 뒤에 요약 지시를 붙일 수 있습니다';
  readonly icon = '⇲';

  constructor(private readonly compactor: Compactor) {}

  async run(args: string[], ctx: CommandContext): Promise<void> {
    const targets = ctx.agents.all().filter((a) => !a.session.conversation.isEmpty);
    if (targets.length === 0) return ctx.notify('info', '요약할 대화가 없습니다.');

    const instruction = args.length > 0 ? args.join(' ') : undefined;
    // "/compact 가격 작업 위주로" → 추가 지시 "가격 작업 위주로"

    const results: string[] = [];
    for (const agent of targets) {
      ctx.notify('info', `${agent.profile.name}의 대화를 요약하고 있습니다…`);
      const r = await this.compactor.compact(agent, ctx.signal, instruction);
      if ('error' in r) return ctx.notify('error', r.error);
      results.push(`${agent.profile.name} ${r.chars.toLocaleString()}자`);
    }

    ctx.resetRoom('compact'); // 화면을 비우고, 요약으로 이어 간다고 알린다
    ctx.notify('info', `이전 대화를 요약했습니다(${results.join(', ')}). 요약을 바탕으로 이어서 대화합니다.`);
  }
}
