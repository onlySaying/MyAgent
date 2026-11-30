// 에이전트마다의 색입니다. 말풍선 이름, 방 막대, 허락 대화상자에 같은 색을 씁니다.
// settings.json에 없는 id면 기본색을 씁니다.

const STYLES: Record<string, { text: string; dot: string; border: string }> = {
  noi: { text: 'text-pink-300', dot: 'bg-pink-400', border: 'border-pink-400/40' },
  sian: { text: 'text-cyan-300', dot: 'bg-cyan-400', border: 'border-cyan-400/40' },
}
const DEFAULT = { text: 'text-sky-300', dot: 'bg-sky-400', border: 'border-sky-400/40' }

const TEAMMATE = { text: 'text-amber-200', dot: 'bg-amber-300', border: 'border-amber-300/30' } // 팀원 보고(교재 18장)

export const agentStyle = (agentId: string | undefined) =>
  agentId?.startsWith('team:') ? TEAMMATE : (agentId && STYLES[agentId]) || DEFAULT

// 말풍선·머리 줄의 얼굴. 표정 그림(/characters/{id}_{표정}.png, 상반신)을 동그랗게 잘라 얼굴만 보이게 한다
const HAS_FACE = new Set(['noi', 'sian'])
export const faceUrl = (agentId: string | undefined, expression = 'neutral') =>
  agentId && HAS_FACE.has(agentId) ? `/characters/${agentId}_${expression}.png` : undefined
