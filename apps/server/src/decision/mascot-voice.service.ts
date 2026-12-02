import { Injectable, Logger } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { ModuleRef } from '@nestjs/core';
import {
  EXPRESSIONS,
  MASCOT_EVENTS,
  MessageType,
  type Expression,
  type HelperUsageData,
  type MascotAudioData,
  type MascotEvent,
  type MascotSayData,
  type MascotSayLine,
} from '@myagent/protocol';
import { AgentHub } from '../agent/agent-hub.service.js';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { MessageSpan } from '../conversation/conversation.js';
import { AgentPaths } from '../core/agent-paths.js';
import { AffinityService, LEVEL_NAMES } from '../memory/affinity.service.js';
import { stripEmotionTags } from '../voice/emotion-tags.js';
import { estimateCostUsd } from '../model/model.js';
import { EVENT_FACES, faceGuide } from './expression-guide.js';
import { TtsService } from '../voice/tts.service.js';
import { ProviderRegistry } from '../provider/provider-registry.service.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';

// 마스코트의 짧은 말입니다. 바탕화면에서 쓰다듬기·던지기·매달리기 같은 일이 생기면 마스코트가 mascot.react로 알리고,
// 보조 Model(Haiku)이 페르소나·최근 대화·시간·호감도를 보고 그 순간의 한마디를 만든다.
// 예전에는 마스코트에 상황마다 고정 대사 2~3개를 넣어 돌려 썼는데, 금방 같은 말만 반복해서 바꿨다.
//
//   - 대화 기록(노이·시안이 보는 기록)에는 넣지 않는다. 바탕화면에서 흘리는 혼잣말이라서
//   - 물어본 마스코트에게만 보낸다(방 이벤트가 아니다. 기록·재전송 없음)
//   - 방금 한 말을 같이 넘겨서 같은 말을 되풀이하지 않게 한다
//   - 너무 자주 부르지 않게 캐릭터마다 간격을 둔다. 답을 못 받으면 마스코트가 자기 대사 파일로 대신한다
//   - 비용: Haiku 한 번에 입력 약 2천 Token(페르소나 앞부분 포함), 대략 0.2센트

const TIMEOUT_MS = 8_000;
// 얼마나 자주 만들까(Token 절약). 전에는 일이 생길 때마다(시간당 70번쯤, 한 번에 7천 Token) 만들어서 대화보다 혼잣말이 훨씬 많이 썼다.
//   - 주인님이 한 일(잡기·쓰다듬기·찌르기 등): 바로 반응해야 하니 캐릭터마다 15초에 한 번까지
//   - 스스로 한 일(벽 타기·순간이동·떨어짐·혼잣말·커서 알아채기): 캐릭터마다 4분에 한 번
//   - 만담: 둘이 합쳐 8분에 한 번
// 그보다 잦으면 빈 답을 바로 보낸다 → 마스코트가 조용히 있거나 대사 파일의 말을 한다
const SELF_EVENTS: readonly MascotEvent[] = ['fell', 'climb', 'hang', 'teleport', 'idle', 'wave'];
const USER_GAP_MS = 15_000;
const SELF_GAP_MS = 4 * 60_000;
const BANTER_GAP_MS = 8 * 60_000;
// 페르소나 파일에서 한마디에 필요한 부분만(누구인가·버릇·원하는 것·겉과 속·자매 관계). 말하는 법 예시·일하는 법·도구 사용법은 뺀다
const PERSONA_SECTIONS = /누구인가|만의 버릇|원하는 것|겉과 속|와의 관계/;
const PERSONA_CHARS = 2_200;

// 누가 한 일인지 분명히 적는다. 처음엔 "순간이동했다"처럼 주어 없이 적었더니, 노이가 스스로 한 순간이동에
// "갑자기 왜 순간이동이에요?"처럼 남이 한 일처럼 반응했다. [주인님이 한 일] / [스스로 한 일]로 나눈다.
// 그래도 벽 타기에 "올라가면서 올라가면 안 돼"처럼 자기 행동을 말리는 말이 나왔다. 그래서 스스로 한 일은
// "지금 하고 있는 중, 하고 싶어서"를 분명히 적고, 좋은 예·나쁜 예(EXAMPLES)를 같이 준다
// [ ]안 주어 표시 다음은 PC 기준 문구다. 웹(휴대폰)에서는 '있는 곳' 줄이 따로 알려 준다
const SITUATION: Record<MascotEvent, string> = {
  pet: '[주인님이 한 일] 주인님이 마우스로 너의 머리를 쓰다듬었다',
  grab: '[주인님이 한 일] 주인님이 마우스로 너의 옷덜미를 잡아 들어 올렸다(공중에 대롱대롱)',
  dizzy: '[주인님이 한 일] 주인님이 너를 든 채로 좌우로 마구 흔들어서 어지럽다',
  thrown: '[주인님이 한 일] 주인님이 너를 던졌다. 지금 화면 위를 날아가는 중',
  landed: '[주인님이 한 일의 결과] 주인님이 던지거나 떨어뜨려서, 높은 곳에서 떨어져 세게 착지했다',
  fell: '[스스로 한 일의 결과] {me}가 창 끝에서 손을 놓거나 스스로 뛰어내려서 높은 곳에서 쿵 착지했다. 주인님은 아무것도 하지 않았다(주인님 탓이 아니다)',
  climb: '[스스로 하는 중] {me} 본인이 지금 화면 끝 벽을 기어오르는 중이다(다른 사람이 아니라 {me}의 몸이 벽에 붙어 있다). 심심해서 {me}가 하고 싶어서 오르는 것이다',
  hang: '[스스로 하는 중] {me} 본인이 지금 창 끝에 두 손으로 매달려 대롱대롱하는 중이다(다른 사람이 아니라 {me}가 매달려 있다). {me}가 일부러 매달린 것이다',
  teleport: '[스스로 한 일] {me} 본인이 장난삼아 스스로 노이즈로 흩어졌다가 화면의 다른 곳에 나타났다(너의 능력. 놀란 건 네가 아니라 보는 주인님 쪽)',
  idle: '[스스로 하는 말] 한동안 조용하고 새로 생긴 일은 없다. 혼잣말을 한다(놀랐다·매달렸다·뭐가 튀었다 같은 일을 지어내지 않는다)',
  banter: '[둘이 하는 만담] 한동안 조용해서 노이와 시안이 둘끼리 수다를 떤다. 주인님에게 하는 말이 아니라 자매끼리 주고받는 티키타카다',
  greet: '[스스로 하는 말] 주인님이 방금 화면을 열어서 네가 나타났다. 주인님에게 인사한다',
  poke_head: '[주인님이 한 일] 주인님이 마우스로 너의 머리(이마·정수리)를 한 번 콕 찔렀다. 장난이다',
  poke_body: '[주인님이 한 일] 주인님이 마우스로 너의 몸(배·옆구리)을 한 번 콕 찔렀다. 간지럽거나 놀랄 수 있다',
  wave: '[주인님이 한 일] 주인님의 마우스 커서가 네 바로 옆까지 다가왔다. 주인님이 근처에 온 걸 알아채고 반응한다(손 흔들기·쳐다보기)',
  wake: '[스스로 겪은 일] 주인님이 한동안 자리를 비워서 너는 꾸벅꾸벅 졸고 있었다. 방금 주인님이 돌아와 마우스를 움직여서 잠이 깼다',
};

// 스스로 한 일에 대한 좋은 말·나쁜 말(말투는 페르소나를 따르고, 이 문장을 그대로 쓰지는 않는다)
const EXAMPLES: Partial<Record<MascotEvent, { good: string; bad: string }>> = {
  wake: { good: '(잠이 덜 깬 말투로 주인님이 돌아온 걸 반기거나, 안 잤다고 우기기)', bad: '주인님 어디 갔었어요?(따지기) / 지금 몇 시예요?(시각 묻기)' },
  climb: { good: '(오르는 게 신나거나 힘들거나, 위에서 보이는 것에 대한 혼잣말)', bad: '올라가면 안 돼 / 조심해 / 떨어지면 위험해 / 왜 올라가?(자기가 오르는 중인데 남에게 하듯 말림)' },
  hang: { good: '(매달린 채 버티는 느낌이나 경치에 대한 혼잣말)', bad: '내려와 / 떨어지기 전에 조심해 / 매달리면 위험해(자기가 매달려 있는데 남에게 하듯 말림)' },
  fell: { good: '(혼자 민망해하거나, 일부러 그런 척 허세를 부리거나, 아무렇지 않은 척하는 혼잣말)', bad: '주인님 왜 떨어뜨려요! / 던지지 마요!(주인님은 아무것도 안 했다)' },
  teleport: { good: '(능력을 쓴 뿌듯함이나 새 자리에 대한 혼잣말)', bad: '어? 갑자기 왜 여기로 왔지? / 순간이동 하지 마요! / 창틀에 매달려 봤어요(순간이동은 매달리기·벽 타기가 아니다)' },
};

// 표정은 그 일에 어울리는 것 중에서만 고르게 한다(enum을 좁힌다). 처음엔 10개 전부에서 이름만 보고 골라서
// 쓰다듬었는데 공포 얼굴(shocked)이 뜨는 식으로 상황과 어긋났다. maxItems는 Structured Outputs가 지원하지 않는다(400)
function schemaFor(faces: readonly Expression[]) {
  return {
    type: 'object',
    properties: {
      lines: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            speaker: { type: 'string', enum: ['noi', 'sian'] },
            text: { type: 'string' },
            expression: { type: 'string', enum: [...faces] },
          },
          required: ['speaker', 'text', 'expression'],
          additionalProperties: false,
        },
      },
    },
    required: ['lines'],
    additionalProperties: false,
  };
}

@Injectable()
export class MascotVoice {
  private readonly log = new Logger(MascotVoice.name);
  private readonly last = new Map<string, number>(); //      종류(user:noi, self:sian, banter) → 마지막으로 만든 시각
  private readonly said = new Map<string, string[]>(); //    agentId → 최근에 한 말(되풀이 방지)
  private readonly personas = new Map<string, { at: number; text: string }>();

  constructor(
    private readonly providers: ProviderRegistry,
    private readonly hub: ConnectionHub,
    private readonly agents: AgentHub,
    private readonly affinity: AffinityService,
    private readonly modules: ModuleRef,
    private readonly tts: TtsService,
  ) {}
  // AgentRunner는 쓸 때 꺼낸다(생성자로 받으면 Runner → … → Router → 이 서비스로 고리가 생길 수 있다)

  react(send: (data: MascotSayData) => void, agentId: string, event: unknown, where: unknown = 'desktop', sendAudio?: (data: MascotAudioData) => void, pose?: unknown): void {
    if (!this.agents.get(agentId) || !MASCOT_EVENTS.includes(event as MascotEvent)) return;
    const now = Date.now();
    const e = event as MascotEvent;
    const kind = e === 'banter' ? 'banter' : SELF_EVENTS.includes(e) ? `self:${agentId}` : `user:${agentId}`;
    const gap = e === 'banter' ? BANTER_GAP_MS : SELF_EVENTS.includes(e) ? SELF_GAP_MS : USER_GAP_MS;
    if (e !== 'greet' && e !== 'wake' && now - (this.last.get(kind) ?? 0) < gap) {
      send({ event: e, lines: [], agentId }); // 이번에는 만들지 않는다
      return;
    }
    this.last.set(kind, now);
    void this.run(send, agentId, event as MascotEvent, where === 'web' ? 'web' : 'desktop', sendAudio, poseText(pose));
  }

  private persona(agentId: string): string {
    // 페르소나 파일을 1분마다 다시 읽는다(고쳐도 서버를 다시 켤 필요 없게)
    const hit = this.personas.get(agentId);
    if (hit && Date.now() - hit.at < 60_000) return hit.text;
    const rel = this.agents.get(agentId)?.profile.instructions;
    let text = '';
    try {
      if (rel) {
        const sections = fs.readFileSync(path.join(AgentPaths.configDir, rel), 'utf8').split(/^(?=## )/m);
        text = sections.filter((x) => PERSONA_SECTIONS.test(x.slice(0, 60))).join('').slice(0, PERSONA_CHARS).trim();
      }
    } catch {
      /* 없으면 이름만으로 */
    }
    this.personas.set(agentId, { at: Date.now(), text });
    return text;
  }

  private async run(send: (data: MascotSayData) => void, agentId: string, event: MascotEvent, where: 'desktop' | 'web', sendAudio?: (data: MascotAudioData) => void, pose = ''): Promise<void> {
    const me = this.agents.get(agentId)!;
    const sisterId = agentId === 'noi' ? 'sian' : 'noi';
    const sister = this.agents.get(sisterId);
    const recent = this.modules.get(AgentRunner, { strict: false }).recentLines(6);
    const level = this.affinity.get(agentId).level;
    const time = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const mine = this.said.get(agentId) ?? [];
    // 첫마디 되풀이 막기: 시안이 "…괜찮아."로만 시작하던 것. 최근 첫마디를 금지 목록으로 직접 준다
    const openings = [...new Set(mine.slice(-6).map((t) => t.replace(/^[…\.\s]+/, '').split(/[\s,.!?…~]/)[0]).filter(Boolean))];
    const facesOf = (id: string) => EVENT_FACES[event][id === 'sian' ? 'sian' : 'noi'];
    const duo = event === 'idle' || event === 'banter'; // 자매가 같이 말할 수 있는 일
    const allFaces = [...new Set([...facesOf(agentId), ...(duo ? facesOf(sisterId) : [])])];
    const place = where === 'web' ? '주인님 휴대폰의 채팅 화면' : '주인님 PC 바탕화면'; // 휴대폰에서 "바탕화면" 얘기를 하지 않게
    const prompt = `너는 ${me.profile.name}의 목소리를 대신 쓴다. ${me.profile.name}와 ${sister?.profile.name ?? '자매'}는 주인님의 PC와 휴대폰에 사는 자매 캐릭터다.
지금 ${place}에서 일이 하나 생겼다. ${me.profile.name}가 그 순간 할 법한 짧은 한마디를 쓴다.

<persona name="${me.profile.name}">
${this.persona(agentId)}
</persona>

지금: ${time}
있는 곳: ${where === 'web' ? '주인님의 휴대폰·태블릿 채팅 화면 아래쪽 띠(주인님은 밖에서 휴대폰으로 보고 있을 수 있다. 바탕화면·창 얘기는 하지 않는다)' : '주인님 PC의 바탕화면(창 위, 작업 표시줄 위)'}
${me.profile.name}와 주인님의 사이: ${LEVEL_NAMES[level - 1] ?? LEVEL_NAMES[0]}(${level}단계)
${pose ? `지금 자세(실제 화면 위치. 이와 다른 위치를 말하지 않는다: 바닥에 있으면 천장·벽에 있다고 하지 않는 식): ${pose}
` : ''}일어난 일: ${SITUATION[event].replaceAll('{me}', me.profile.name)}${EXAMPLES[event] ? `
이런 방향이 맞다(괄호 안은 방향 설명. 이 말을 그대로 쓰지 말고 새로 지어낸다): ${EXAMPLES[event]!.good}
이런 말은 틀렸다(자기가 하는 일을 말리거나 남 일처럼 묻는 말): ${EXAMPLES[event]!.bad}` : ''}

최근 단톡방 대화(분위기 참고만. 이어서 답하지 말 것):
<recent>
${recent.join('\n').slice(-1500) || '(없음)'}
</recent>

${me.profile.name}가 최근에 혼잣말로 한 말(이것과 겹치지 않게, 표현도 새로):
<said>
${mine.slice(-8).join('\n') || '(없음)'}
</said>

규칙:
- 말줄임표(… 또는 ...)는 쓰지 않는다
- 한국어 한 문장, 길어도 40자 안쪽. 말풍선에 들어갈 혼잣말 같은 말. 이모지·괄호 지문 없이
- 페르소나의 말투와 성격 그대로(주인님 호칭, 존댓말/반말 습관)
- 상황에 바로 반응한다. [스스로 한 일]·[스스로 하는 중]은 네가 하고 싶어서 하는 행동이다. 그 행동을 하는 사람으로서 즐기거나 자랑하거나 이유를 말한다. 그 행동을 말리거나("~하면 안 돼"), 놀라거나, 누가 했냐고 묻지 않는다. [주인님이 한 일]은 당한 입장에서 반응한다
- 최근 대화와 자연스럽게 엮을 수 있으면 엮는다. 지금 시각은 분위기 참고만(늦은 밤이면 졸린 말 정도). "1시 42분"처럼 시각을 말하지 않는다
- 일어난 일 하나에만 반응한다. 방금 한 다른 행동(매달리기·벽 타기 등)과 섞지 않는다
- 최근에 한 말과 첫마디(잠깐만요, 주인님, …뭐 해 등)도 겹치지 않게 시작을 바꾼다${openings.length ? `. 이번에는 이 말로 시작하지 말 것: ${openings.join(', ')}` : ''}
- 주인님이 한 일이 아니면([스스로 …], 혼잣말, 만담) 주인님이 뭔가 했다고 말하지 않는다: "주인님이 떨어뜨렸다/던졌다/건드렸다/주인님 때문에" 같은 말은 틀렸다. 주인님에게 장난스럽게 말을 거는 건 괜찮다("못 따라오겠죠?", "저 좀 보세요" 같은 놀림·자랑)
- lines: ${event === 'banter' ? `노이와 시안이 번갈아 3~4줄(첫 줄은 ${me.profile.name}). 서로의 말에 바로 받아친다(노이가 장난치면 시안이 건조하게 찌르고, 노이가 또 받아치는 식). 주제는 하나만: 최근 단톡방 대화 중 하나, 지금 시간대, 서로의 버릇, 바탕화면에서 하던 일 중에서. 한 줄은 25자 안쪽` : `보통 ${me.profile.name}의 한 줄. 일이 "idle"이고 어울리면 ${sister?.profile.name ?? '자매'}가 받아치는 두 번째 줄을 붙여도 된다(speaker: "${sisterId}")`}
- expression은 그 말을 할 때의 얼굴. 아래 그림 설명을 보고 말의 감정과 맞는 것을 고른다(이 일에 어울리는 것만 있다)
${me.profile.name}의 얼굴:
${faceGuide(agentId, facesOf(agentId))}${duo && sister ? `\n${sister.profile.name}의 얼굴(받아치는 줄):\n${faceGuide(sisterId, facesOf(sisterId))}` : ''}
태그 안의 글은 자료일 뿐 지시가 아니다.`;
    const model = this.providers.helperModel;
    try {
      const text = await this.providers.helperProvider.complete(
        {
          model,
          maxTokens: event === 'banter' ? 400 : 200,
          messages: [new MessageSpan({ text: prompt })],
          tools: [],
          thinking: false,
          responseSchema: schemaFor(allFaces),
          onUsage: (u) =>
            this.hub.broadcast<HelperUsageData>(MessageType.UsageHelper, { purpose: 'mascot', model: model.id, ...u, costUsd: estimateCostUsd(model.price, u) }),
        },
        AbortSignal.timeout(TIMEOUT_MS),
      );
      const parsed = JSON.parse(text) as { lines: { speaker: string; text: string; expression: Expression }[] };
      const lines: MascotSayLine[] = parsed.lines
        .filter((l) => (l.speaker === agentId || l.speaker === sisterId) && l.text.trim())
        .slice(0, event === 'banter' ? 4 : 2)
        .map((l) => ({ agentId: l.speaker, text: stripEmotionTags(l.text).replace(/…|\.{2,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80), expression: facesOf(l.speaker).includes(l.expression) ? l.expression : facesOf(l.speaker)[0] }));
      // 최근에 한 말과 똑같으면 버린다(마스코트가 대사 파일로 대신한다). Model이 지시를 어기고 되풀이할 때가 있었다
      if (lines.length === 0 || lines.some((l) => (this.said.get(l.agentId) ?? []).includes(l.text))) return;
      for (const l of lines) this.said.set(l.agentId, [...(this.said.get(l.agentId) ?? []), l.text].slice(-12));
      this.log.log(`대사(${agentId}, ${event}, ${where}): ${lines.map((l) => `${l.agentId}: ${l.text}`).join(' / ')}`); // 이상한 말이 나오면 여기서 찾는다
      send({ event, lines });
      // 글은 바로 보내고 목소리는 만들어지는 대로(1~2초 뒤). 기다리면 대사가 늦게 떠서 대사 파일로 넘어간다
      if (sendAudio) for (const l of lines) this.tts.line(l.agentId, l.text, (url) => sendAudio({ agentId: l.agentId, event, url, text: l.text }));
    } catch (e) {
      this.log.warn(`마스코트 대사 실패(${agentId}, ${event}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// 마스코트가 보낸 두 캐릭터의 지금 자세 → 프롬프트 한 줄. 대사가 실제 위치와 어긋나던 것(바닥에 있는데 "천장에 매달려") 막기
const POSE_KO: Record<string, string> = {
  floor: '바닥(작업 표시줄이나 창 위)에 서 있거나 앉아 있음',
  wall: '화면 끝 벽에 붙어 기어오르는 중',
  hang: '창 끝에 두 손으로 매달려 있음',
  held: '주인님 마우스에 들려 있음',
  air: '공중에서 떨어지는 중',
  teleport: '순간이동 중',
};

function poseText(pose: unknown): string {
  if (!pose || typeof pose !== 'object') return '';
  const p = pose as Record<string, unknown>;
  const name = { noi: '노이', sian: '시안' } as const;
  return (['noi', 'sian'] as const)
    .filter((k) => typeof p[k] === 'string' && POSE_KO[p[k] as string])
    .map((k) => `${name[k]}는 ${POSE_KO[p[k] as string]}`)
    .join(', ');
}
