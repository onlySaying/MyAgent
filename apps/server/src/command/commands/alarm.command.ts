import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MessageType, type MascotAlertData } from '@myagent/protocol';
import { ConnectionHub } from '../../realtime/connection-hub.service.js';
import { ReminderService } from '../../remote/reminder.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class AlarmCommand implements AgentCommand {
  // 일정·할 일 알림을 다룹니다. Model을 부르지 않습니다.
  //   /alarm         지금 캘린더·Tasks를 바로 확인(1분 기다리지 않고)
  //   /alarm test    가짜 알림 하나(마스코트가 뛰어다니는지 시험). Google 계정에는 아무것도 만들지 않는다
  readonly name = '/alarm';
  readonly description = '일정 알림: /alarm(지금 확인) · /alarm test(마스코트 알림 시험)';
  readonly icon = '⏰';

  constructor(
    private readonly modules: ModuleRef,
    private readonly hub: ConnectionHub,
  ) {}
  // ReminderService는 실행할 때 꺼낸다. 생성자로 받으면 ReminderService → AgentRunner → Command 목록 → 이 Command로
  // 고리가 생겨 서버가 켜지지 않았다(Nest의 CircularDependencyException)

  async run(args: string[], ctx: CommandContext): Promise<void> {
    if (args[0] === 'test') {
      this.hub.broadcast<MascotAlertData>(MessageType.MascotAlert, { kind: 'task', title: '알림 시험', at: new Date().toISOString(), when: 'soon', minutes: 10 });
      return ctx.notify('info', '⏰ 알림 시험을 보냈습니다(마스코트가 켜져 있으면 노이가 뛰어다닙니다).');
    }
    await this.modules.get(ReminderService, { strict: false }).tick();
    ctx.notify('info', '캘린더와 할 일을 지금 확인했습니다. 10분 안에 시작하는 것이 있으면 알림이 갑니다.');
  }
}
