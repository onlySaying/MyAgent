import { Injectable } from '@nestjs/common';
import { DIRECTOR_STYLES, TurnDirector, type DirectorStyle } from '../../agent/turn-director.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class StyleCommand implements AgentCommand {
  // 대화 스타일을 바꿉니다. 서버가 직접 처리하고 Model은 부르지 않습니다(13장 Command).
  //   /style            지금 스타일 보기
  //   /style lively     둘이 자유롭게 주고받기(기본)
  //   /style economy    시안은 필요할 때만. 비용 절약
  readonly name = '/style';
  readonly description = '대화 스타일: lively(자유롭게 주고받기) / economy(시안은 필요할 때만)';
  readonly icon = '⚙';

  constructor(private readonly director: TurnDirector) {}

  async run(args: string[], ctx: CommandContext): Promise<void> {
    const wanted = args[0]?.toLowerCase();
    if (!wanted) return ctx.notify('info', `지금 대화 스타일: ${this.director.style}`);
    if (!(DIRECTOR_STYLES as string[]).includes(wanted))
      return ctx.notify('error', `알 수 없는 스타일입니다: ${wanted} (lively, economy 중 하나)`);
    this.director.style = wanted as DirectorStyle;
    ctx.notify(
      'info',
      wanted === 'economy'
        ? '대화 스타일: economy. 시안은 일이 있거나 불렸을 때만 말합니다.'
        : '대화 스타일: lively. 노이와 시안이 자유롭게 주고받습니다.',
    );
  }
}
