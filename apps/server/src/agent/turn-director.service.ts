import { Injectable, Logger } from '@nestjs/common';
import { MessageType, type HelperUsageData } from '@myagent/protocol';
import { estimateCostUsd } from '../model/model.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { AgentSettings } from '../core/agent-settings.js';
import { MessageSpan } from '../conversation/conversation.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { AgentHub } from './agent-hub.service.js';

// 대화방의 "다음은 누구 차례인가"를 정합니다. (교재에는 없음. 18·21장 에이전트 협업의 단톡방 버전)
//
//   주인님 말 → 감독: "노이" → 노이 말 → 감독: "시안" → 시안 말 → 감독: "노이" → 노이 말 → 감독: "주인님" → 멈춤
//
// 판단은 보조 Model(Haiku)에 맡깁니다. 한 번에 단어 하나만 받으므로 아주 쌉니다.
// 20장에서 PC의 로컬 Model(Ollama)로 바꾸면 이 비용도 없어집니다.
// Model이 이상한 답을 해도 코드가 막습니다: 같은 사람 두 번 연속 금지, 한 메시지당 횟수 상한.

export interface RoomLine {
  speaker: string; // 'user' 또는 에이전트 id
  text: string;
}

export const USER = 'user';

export type DirectorStyle = 'lively' | 'economy';
export const DIRECTOR_STYLES: readonly DirectorStyle[] = ['lively', 'economy'];

const LIVELY_RULES = `This is a lively group chat: the user enjoys watching the characters banter, so do not hand the turn back too early.

Rules, in order:
- Right after the user speaks, pick who answers first. Usually the host. Pick another character if the user addressed them by name.
- If the user's last message was addressed to everyone ("you guys", "너희", both names) or asked something every character can answer, every character who has not answered it yet should speak.
- Work requests (creating or editing files, multi-step tasks) are done by the character whose role is doing the work. If work was asked for and nobody has done it yet, pick that character.
- If the last line mentions, teases, praises, calls, or talks about another character who has not reacted to it yet, pick that character, even if the line also ends with a question to the user. The question can wait one line.
- If a character just finished work, the other character reacts once.
- Pick user only when: a real decision or permission from the user is needed, the user's message was fully answered and nobody was mentioned, or the characters have already gone back and forth twice.`;

const ECONOMY_RULES = `Keep the chat short: every extra turn costs money. The host handles conversation; the other character speaks only when needed.

Rules, in order:
- Right after the user speaks, pick who answers first. Usually the host. Pick another character if the user addressed them by name.
- Work requests (creating or editing files, multi-step tasks) are done by the character whose role is doing the work. If work was asked for and nobody has done it yet, pick that character.
- Pick a non-host character only if they were addressed by name, directly asked something, or directly teased in the last line.
- Catching tasks in small talk: if the user's last message mentions, even in passing, a plan, appointment, deadline, errand, or something to send or reply to ("내일 병원 가야 하는데", "금요일까지 내야 해", "답장해야 하는데") and the worker character has not spoken since, pick the worker once after the host, so they can offer to put it in the calendar, tasks, or draft it. Not for vague moods or things already handled.
- Never pick a character just to double-check, confirm, or repeat an answer that was already given.
- After work is finished, the host may react once. Then pick user.
- Otherwise pick user.`;

@Injectable()
export class TurnDirector {
  static readonly MAX_AGENT_TURNS = 4;
  // 주인님 메시지 하나에 에이전트가 말할 수 있는 최대 횟수. 둘이 끝없이 수다 떨며 돈을 쓰지 않게.

  private readonly log = new Logger(TurnDirector.name);

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly agents: AgentHub,
    private readonly hub: ConnectionHub,
    settings: AgentSettings,
  ) {
    this.style = settings.data.director.style; // 처음 값은 settings.json의 director.style (없으면 lively)
  }

  style: DirectorStyle = 'lively';
  // 대화 스타일. /style 명령으로 바꿉니다(서버를 다시 켜지 않아도 됨).
  //   lively : 둘이 자유롭게 주고받는다(기본). 시안(Opus)이 자주 끼어들어 비용이 크다
  //   economy: 시안은 일이 있거나, 이름이 불리거나, 놀림·질문을 받았을 때만. 진행자가 아닌 에이전트는 메시지당 한 번만 말한다
  // 측정해 보니 비용을 가장 크게 움직이는 것이 "시안이 끼어드느냐"였습니다(docs/token-optimization.md 측정 1).

  async next(lines: readonly RoomLine[], turnsTaken: number, signal?: AbortSignal): Promise<string> {
    // 다음 화자(에이전트 id)나 USER(주인님 차례 = 멈춤)를 돌려줍니다.
    const last = lines.at(-1);
    if (!last) return USER;
    if (turnsTaken >= TurnDirector.MAX_AGENT_TURNS) return USER;

    const members = this.agents.all();
    if (members.length === 1) return last.speaker === members[0].id ? USER : members[0].id;
    // 에이전트가 하나뿐이면(Teammate 프로세스) 물을 것이 없다. 보조 Model을 부르지 않는다.
    const sinceUser = lines.slice(lines.findLastIndex((l) => l.speaker === USER || l.speaker === 'event') + 1); // 서버의 알림(먼저 말 걸기)도 한 차례의 시작
    const allowed = members
      .map((a) => a.id)
      .filter((id) => id !== last.speaker) // 같은 사람 두 번 연속은 없다
      .filter((id) => {
        // economy: 진행자가 아닌 에이전트는 주인님 메시지 하나에 한 번만 (코드로 막는 안전장치)
        if (this.style !== 'economy' || id === members[0].id) return true;
        return !sinceUser.some((l) => l.speaker === id);
      });
    if (allowed.length === 0) return USER;

    let answer = '';
    try {
      answer = await this.providers.helperProvider.complete(
        {
          model: this.providers.helperModel,
          maxTokens: 16,
          systemPrompt: this.systemPrompt(),
          messages: [new MessageSpan({ text: this.question(lines, turnsTaken, allowed) })],
          tools: [],
          thinking: false,
          onUsage: (u) => {
            // 감독 비용도 재야 합니다. 화면에는 안 보이고, 측정 스크립트가 usage.helper를 모읍니다.
            const model = this.providers.helperModel;
            this.hub.broadcast<HelperUsageData>(MessageType.UsageHelper, {
              purpose: 'director', model: model.id, ...u, costUsd: estimateCostUsd(model.price, u),
            });
          },
        },
        signal,
      );
    } catch (e) {
      if (signal?.aborted) throw e;
      this.log.warn(`차례 판단 실패, 주인님 차례로 둡니다: ${String(e)}`);
      return last.speaker === USER ? members[0].id : USER; // 판단을 못 해도 주인님 말에는 진행자가 답한다
    }

    const word = answer.trim().toLowerCase().replace(/[^a-z]/g, '');
    if (allowed.includes(word)) return word;
    if (word === USER) return last.speaker === USER ? members[0].id : USER; // 주인님 말 바로 뒤에는 누군가 답해야 한다
    return last.speaker === USER ? members[0].id : USER;
  }

  private systemPrompt(): string {
    const members = this.agents.all();
    const list = members.map((a, i) => `- ${a.id} (${a.profile.name}): ${a.profile.role}${i === 0 ? ' [host]' : ''}`).join('\n');
    return `You direct turn-taking in a group chat between the user and these characters:
${list}

Decide who speaks next. Answer with exactly one word: ${members.map((a) => a.id).join(', ')}, or user.

${this.style === 'economy' ? ECONOMY_RULES : LIVELY_RULES}`;
  }

  private question(lines: readonly RoomLine[], turnsTaken: number, allowed: string[]): string {
    const name = (id: string) =>
      id === USER ? 'user' : id === 'event' ? 'notice (server-triggered, not the user)' : id.startsWith('team:') ? `teammate ${id.slice(5)} (report)` : (this.agents.get(id)?.profile.name ?? id) + ` (${id})`;
    const recent = lines
      .slice(-12)
      .map((l) => `${name(l.speaker)}: ${l.text.length > 400 ? l.text.slice(0, 400) + '…' : l.text}`)
      .join('\n');
    return `Chat so far (most recent last):
${recent}

Characters have spoken ${turnsTaken} time(s) since the user's last message.
Who speaks next? One word from: ${[...allowed, USER].join(', ')}.`;
  }
}
