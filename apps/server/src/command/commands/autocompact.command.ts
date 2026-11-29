import { Injectable } from '@nestjs/common';
import { Compactor } from '../../agent/compactor.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class AutoCompactCommand implements AgentCommand {
  // 자동 요약 기준을 보거나 바꿉니다(Claude Code의 /autocompact와 같은 생각). Model을 부르지 않습니다.
  //   /autocompact          지금 기준
  //   /autocompact 150000   15만 Token을 넘으면 요약
  //   /autocompact 150k     같은 뜻
  //   /autocompact off      끄기
  readonly name = '/autocompact';
  readonly description = '자동 요약 기준(Token) 보기·바꾸기. 예: /autocompact 150k, /autocompact off';
  readonly icon = '⏲';

  constructor(private readonly compactor: Compactor) {}

  async run(args: string[], ctx: CommandContext): Promise<void> {
    const arg = args[0]?.toLowerCase();
    if (!arg) return ctx.notify('info', this.describe());
    if (arg === 'off' || arg === '0') this.compactor.threshold = 0;
    else {
      const m = /^(\d+(?:\.\d+)?)(k)?$/.exec(arg);
      if (!m) return ctx.notify('error', '숫자(예: 150000, 150k)나 off를 적어 주세요.');
      const n = Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
      if (n < 5000) return ctx.notify('error', '기준이 너무 낮습니다. 5000 Token 이상으로 정해 주세요(지침과 Tool만으로도 1만 Token 가까이 됩니다).');
      this.compactor.threshold = n;
    }
    ctx.notify('info', this.describe());
  }

  private describe(): string {
    const t = this.compactor.threshold;
    return t > 0
      ? `자동 요약: 입력이 ${t.toLocaleString()} Token을 넘고 지난 요약 뒤로 ${Math.round(t * 0.25).toLocaleString()} Token 넘게 늘어난 에이전트는 차례가 끝난 뒤 요약합니다(화면은 그대로).`
      : '자동 요약: 꺼짐. 길어지면 /compact로 직접 요약하세요.';
  }
}
