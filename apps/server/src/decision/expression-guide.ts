import type { Expression, MascotEvent } from '@myagent/protocol';

// 표정 그림이 실제로 어떻게 생겼는지(assets/characters/{id}_{표정}.png를 보고 적음).
// 표정을 고르는 보조 Model(마스코트 대사, 대화 말풍선 표정 판정)이 이름만 보고 고르면 그림과 상황이 어긋났다.
// 예: shocked는 눈가에 어두운 그림자가 드리운 "절망·공포" 얼굴이라 가벼운 놀람에 쓰면 과하다.
//     mischief는 노이가 "제가 안 했어요" 하며 딴청 부리는 얼굴이라 자랑할 때(proud)와 다르다.

export const FACE_LOOK: Record<'noi' | 'sian', Record<Expression, string>> = {
  noi: {
    neutral: 'calm, blank face, mouth closed',
    happy: 'eyes shut in a big open-mouthed laugh (very cheerful)',
    sulky: 'puffed cheeks, pouting, annoyed side glance',
    surprised: 'wide round eyes, small "o" mouth ("huh?!")',
    flustered: 'deep blush, wavy embarrassed mouth (caught off guard, praised, petted, teased)',
    worried: 'troubled eyebrows, small frown (uneasy, sorry, it hurts a little)',
    shocked: 'dark shadow over the eyes, horrified open mouth (only for real disaster or despair)',
    mischief: 'side-eye, lips pursed as if whistling, light blush ("it wasn\'t me~" after a prank)',
    proud: 'smug half-lidded grin, cheeky confidence (showing off)',
    sleepy: 'one eye closed, big yawn',
  },
  sian: {
    neutral: 'calm, composed, mouth closed',
    happy: 'rare eyes-closed open smile (genuinely pleased)',
    sulky: 'slight frown, displeased look',
    surprised: 'wide eyes, small open mouth',
    flustered: 'blush, eyes turned away, embarrassed',
    worried: 'concerned eyebrows, small frown',
    shocked: 'dark shadow over the eyes, horrified (only for real disaster)',
    mischief: 'one eyebrow raised, knowing look ("I know what you did")',
    proud: 'gentle, quietly satisfied smile',
    sleepy: 'eyes half closed, drowsy',
  },
};

export function faceGuide(agentId: string, allowed: readonly Expression[]): string {
  const look = FACE_LOOK[agentId === 'sian' ? 'sian' : 'noi'];
  return allowed.map((e) => `- ${e}: ${look[e]}`).join('\n');
}

// 마스코트 일마다 어울리는 표정만 고르게 한다(JSON Schema의 enum을 이 목록으로 좁힌다).
// 노이·시안이 성격이 달라서 같은 일에도 고를 수 있는 얼굴이 조금 다르다
export const EVENT_FACES: Record<MascotEvent, { noi: Expression[]; sian: Expression[] }> = {
  pet: { noi: ['happy', 'flustered', 'proud'], sian: ['flustered', 'happy', 'neutral', 'proud'] },
  grab: { noi: ['surprised', 'flustered', 'happy', 'worried'], sian: ['surprised', 'sulky', 'flustered', 'neutral'] },
  dizzy: { noi: ['worried', 'surprised', 'sulky'], sian: ['sulky', 'worried'] },
  thrown: { noi: ['surprised', 'happy', 'worried'], sian: ['surprised', 'sulky'] },
  landed: { noi: ['worried', 'sulky', 'proud', 'happy'], sian: ['neutral', 'sulky', 'worried'] },
  fell: { noi: ['flustered', 'worried', 'proud', 'mischief'], sian: ['neutral', 'flustered', 'worried'] },
  climb: { noi: ['proud', 'happy', 'mischief'], sian: ['neutral', 'proud'] },
  hang: { noi: ['happy', 'mischief', 'proud'], sian: ['neutral', 'proud', 'worried'] },
  teleport: { noi: ['mischief', 'proud', 'happy'], sian: ['neutral', 'mischief'] },
  idle: { noi: ['neutral', 'happy', 'mischief', 'proud', 'sulky', 'sleepy'], sian: ['neutral', 'proud', 'mischief', 'worried', 'sleepy'] },
  greet: { noi: ['happy', 'proud', 'neutral'], sian: ['neutral', 'proud', 'happy'] },
  banter: { noi: ['happy', 'mischief', 'proud', 'sulky', 'surprised', 'neutral'], sian: ['neutral', 'mischief', 'proud', 'sulky', 'worried'] },
  poke_head: { noi: ['surprised', 'sulky', 'flustered', 'happy'], sian: ['sulky', 'surprised', 'neutral'] },
  poke_body: { noi: ['flustered', 'surprised', 'happy', 'mischief'], sian: ['flustered', 'sulky', 'surprised'] },
  wave: { noi: ['happy', 'mischief', 'proud'], sian: ['neutral', 'happy', 'mischief'] },
  wake: { noi: ['sleepy', 'flustered', 'happy'], sian: ['sleepy', 'neutral', 'flustered'] },
};
