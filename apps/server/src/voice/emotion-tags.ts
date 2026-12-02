// 노이·시안이 답 안에 붙이는 감정 표시: 〔걱정〕 같은 꼴. 그 뒤 문장들을 그 감정의 참고 음성으로 읽는다(다음 표시까지).
//
// 왜: 참고 음성을 따라 하는 목소리 모델은 감정을 문장 내용이 아니라 참고 음성에서 가져온다.
//     참고 음성 하나로 모든 말을 읽으면 밋밋하거나, 걱정하는 말을 신나게 하는 식으로 내용과 어긋난다(듣는 사람이 인지부조화).
//     답을 쓰는 모델은 문장의 기분을 이미 알고 있으니 표시만 덧붙이게 한다(따로 판정 요청을 하지 않아 비용이 거의 없다).
//
// 화면·기록·다른 에이전트에게는 표시를 지운 글을 보낸다. 모델 자신의 대화 기록에는 남긴다(다음 답에서도 같은 형식을 쓰도록).

export const EMOTIONS = { 평온: 'calm', 밝음: 'happy', 걱정: 'sad', 투덜: 'angry', 놀람: 'surprised' } as const;
// 동작 표시: 〔춤〕 → 바탕화면 캐릭터가 춤춘다. 감정 표시처럼 화면에서는 지운다(대화와 캐릭터 동작을 잇는다)
export const ACTIONS = { 춤: 'dance', 달리기: 'run', 점프: 'jump', 타자: 'type', 메모: 'read_note' } as const;
export type Action = (typeof ACTIONS)[keyof typeof ACTIONS];
export type Emotion = (typeof EMOTIONS)[keyof typeof EMOTIONS];

const TAG = /〔\s*([^〕\s]{1,6})\s*〕\s?/g;

export function stripEmotionTags(s: string): string {
  return s.replace(TAG, '');
}

// 문장에서 표시를 떼어 낸다. 마지막 표시의 감정(없으면 undefined)과 표시를 지운 글
export function takeEmotion(s: string): { emotion?: Emotion; text: string } {
  let emotion: Emotion | undefined;
  for (const m of s.matchAll(TAG)) emotion = EMOTIONS[m[1] as keyof typeof EMOTIONS] ?? emotion;
  return { emotion, text: s.replace(TAG, '') };
}

// 흘러나오는 조각에서 표시를 지운다. 표시가 조각 경계에 걸려 잘리면(〔걱 + 정〕) 닫힐 때까지 잠깐 붙잡아 둔다
export class TagStreamFilter {
  private held = '';
  readonly actions: Action[] = []; // 지운 표시 중 동작(〔춤〕 등). 읽어 간 쪽이 비운다

  push(text: string): string {
    const s = this.held + text;
    this.collect(s);
    const open = s.lastIndexOf('〔');
    if (open >= 0 && s.indexOf('〕', open) < 0 && s.length - open <= 8) {
      this.held = s.slice(open);
      return stripEmotionTags(s.slice(0, open));
    }
    this.held = '';
    return stripEmotionTags(s);
  }

  flush(): string {
    const s = this.held;
    this.held = '';
    return stripEmotionTags(s);
  }

  // 닫힌 표시만 센다(조각에 걸쳐 열린 것은 다음 push에서). 같은 표시를 두 번 세지 않게 held 앞부분만 본다
  private collect(s: string): void {
    const open = s.lastIndexOf('〔');
    const closed = open >= 0 && s.indexOf('〕', open) < 0 ? s.slice(0, open) : s;
    for (const m of closed.matchAll(TAG)) {
      const a = ACTIONS[m[1] as keyof typeof ACTIONS];
      if (a) this.actions.push(a);
    }
  }
}
