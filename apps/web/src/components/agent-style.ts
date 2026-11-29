// 에이전트마다의 색입니다. 말풍선 이름, 방 막대, 허락 대화상자에 같은 색을 씁니다.
// settings.json에 없는 id면 기본색을 씁니다.

const STYLES: Record<string, { text: string; dot: string; border: string }> = {
  noi: { text: 'text-pink-300', dot: 'bg-pink-400', border: 'border-pink-400/40' },
  sian: { text: 'text-cyan-300', dot: 'bg-cyan-400', border: 'border-cyan-400/40' },
}
const DEFAULT = { text: 'text-sky-300', dot: 'bg-sky-400', border: 'border-sky-400/40' }

export const agentStyle = (agentId: string | undefined) => (agentId && STYLES[agentId]) || DEFAULT
