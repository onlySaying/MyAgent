import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ProactiveService } from '../../proactive/proactive.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class ProactiveCommand implements AgentCommand {
  // 노이·시안이 먼저 말 걸기를 시각을 기다리지 않고 바로 시험합니다.
  //   /brief          아침 브리핑(오늘 일정·날씨·밤사이 메일)
  //   /brief night    늦은 밤 잔소리
  //   /brief gap      빈 시간 알림(오늘 일정에서 1시간 넘게 빈 곳)
  readonly name = '/brief';
  readonly description = '먼저 말 걸기 시험: /brief(아침 브리핑) · /brief night(늦은 밤) · /brief gap(빈 시간)';
  readonly icon = '🔔';

  constructor(private readonly modules: ModuleRef) {}
  // AlarmCommand와 같은 이유로 실행할 때 꺼낸다(ProactiveService → AgentRunner → Command 목록 고리)

  async run(args: string[], ctx: CommandContext): Promise<void> {
    const what = args[0] === 'night' ? 'night' : args[0] === 'gap' ? 'gap' : 'briefing';
    ctx.notify('info', await this.modules.get(ProactiveService, { strict: false }).trigger(what));
  }
}
