// 노이·시안이 답 안에 붙이는 감정 표시: 〔걱정〕 같은 꼴. 그 뒤 문장들을 그 감정의 참고 음성으로 읽는다(다음 표시까지).
//
// 왜: 참고 음성을 따라 하는 목소리 모델은 감정을 문장 내용이 아니라 참고 음성에서 가져온다.
//     참고 음성 하나로 모든 말을 읽으면 밋밋하거나, 걱정하는 말을 신나게 하는 식으로 내용과 어긋난다(듣는 사람이 인지부조화).
//     답을 쓰는 모델은 문장의 기분을 이미 알고 있으니 표시만 덧붙이게 한다(따로 판정 요청을 하지 않아 비용이 거의 없다).
//
// 화면·기록·다른 에이전트에게는 표시를 지운 글을 보낸다. 모델 자신의 대화 기록에는 남긴다(다음 답에서도 같은 형식을 쓰도록).

export const EMOTIONS = { 평온: 'calm', 밝음: 'happy', 걱정: 'sad', 투덜: 'angry', 놀람: 'surprised' } as const;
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

  push(text: string): string {
    const s = this.held + text;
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
}
