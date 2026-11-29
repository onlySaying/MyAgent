import { Injectable } from '@nestjs/common';
import { MemoryRepository } from '../../memory/memory-repository.service.js';
import type { AgentCommand, CommandContext } from '../agent-command.js';

@Injectable()
export class MemoryCommand implements AgentCommand {
  // 기억 노트를 사람이 직접 보고 지웁니다. Model을 부르지 않습니다(13장 Command).
  //   /memory              노트 목록
  //   /memory forget 3     3번 노트 지우기
  readonly name = '/memory';
  readonly description = '노이·시안이 기억하는 노트 보기 (/memory forget 번호 로 지우기)';
  readonly icon = '✎';

  constructor(private readonly repo: MemoryRepository) {}

  async run(args: string[], ctx: CommandContext): Promise<void> {
    if (args[0] === 'forget') {
      const id = Number(args[1]);
      if (!Number.isInteger(id)) return ctx.notify('error', '지울 노트 번호를 적어 주세요. 예: /memory forget 3');
      const ok = this.repo.forgetNote(id);
      return ctx.notify(ok ? 'info' : 'error', ok ? `노트 #${id}를 지웠습니다.` : `노트 #${id}가 없습니다.`);
    }
    const notes = this.repo.notes();
    if (notes.length === 0) return ctx.notify('info', '아직 기억 노트가 없습니다. 노이나 시안에게 "기억해 둬"라고 말하면 적어 둡니다.');
    const names: Record<string, string> = Object.fromEntries(ctx.agents.all().map((a) => [a.id, a.profile.name]));
    ctx.notify('info', `기억 노트 ${notes.length}개\n` + notes.map((n) => `#${n.id} ${n.text} (${names[n.savedBy] ?? n.savedBy})`).join('\n'));
  }
}
