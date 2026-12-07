import { describe, expect, it, vi } from 'vitest';
import type { ProviderRegistry } from '../provider/provider-registry.service.js';
import type { ConnectionHub } from '../realtime/connection-hub.service.js';
import type { AgentSettings } from '../core/agent-settings.js';
import type { AgentHub } from './agent-hub.service.js';
import { TurnDirector, handoffTarget } from './turn-director.service.js';
import { TagStreamFilter } from '../voice/emotion-tags.js';

const people = [
  { id: 'noi', profile: { name: '노이' } },
  { id: 'sian', profile: { name: '시안' } },
];
const group = {
  all: () => people,
  get: (id: string) => people.find((p) => p.id === id),
} as AgentHub;
const lines = [{ speaker: 'user', text: '노이야, 언니 코트 봤어?' }];

describe('단톡방 발언 순서', () => {
  it('한 사람의 답이 끝나면 감독을 다시 호출하지 않는다. 둘에게 물으면 둘의 순서를 받는다', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce('noi')
      .mockResolvedValueOnce('sian noi');
    const director = new TurnDirector(
      {
        helperProvider: { complete },
        helperModel: {},
      } as unknown as ProviderRegistry,
      group,
      {} as ConnectionHub,
      { data: { director: { style: 'economy' } } } as AgentSettings,
    );
    expect(await director.next(lines, 0)).toEqual(['noi']);
    expect(
      await director.next(
        [...lines, { speaker: 'noi', text: '언니한테 어울려요.' }],
        1,
      ),
    ).toEqual([]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(
      await director.next(
        [{ speaker: 'user', text: '둘 다 코트에서 어떤 부분이 좋아?' }],
        0,
      ),
    ).toEqual(['sian', 'noi']);
  });

  it('실제 인계 표시만 다른 자매에게 넘기고 화면에는 대사만 남긴다', () => {
    const message = '언니, 파일 받았어요.〔시안에게〕';
    expect(handoffTarget('noi', message)).toBe('sian');
    expect(
      handoffTarget('sian', '노이, 밖에서 본 거 얘기해 줘.〔노이에게〕'),
    ).toBe('noi');
    expect(
      handoffTarget('noi', '언니한테도 보여 주고 싶네요.'),
    ).toBeUndefined();
    expect(handoffTarget('noi', '〔시안에게〕는 예시야.')).toBeUndefined();
    const f = new TagStreamFilter();
    expect(
      f.push(message.slice(0, -3)) + f.push(message.slice(-3)) + f.flush(),
    ).toBe('언니, 파일 받았어요.');
  });
});
