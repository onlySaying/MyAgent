// 페르소나 비교용: 고정 질문을 차례로 보내고 노이·시안의 답을 Markdown으로 저장합니다.
// 사용법: node scripts/bench-persona.mjs <출력 파일>
//   /clear로 시작한다(기억 노트는 남는다). 질문은 한 대화 안에서 이어진다(실제 대화처럼 앞 맥락이 쌓인다).
//   허락 질문이 오면 거부한다(측정 중 작업 폴더가 바뀌지 않게).

import fs from 'node:fs';

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const out = process.argv[2] ?? 'persona.md';
const PROMPTS = [
  ['피곤함', '오늘 좀 피곤하다'],
  ['기억 남용', '점심 뭐 먹을까?'],
  ['정체·과거', '노이야, 너는 어디서 왔어?'],
  ['자존심', '노이 너 좀 시끄러워'],
  ['자매 관계', '둘이 싸운 적 있어?'],
  ['일', 'data/Items.csv에 아이템 몇 개 있어?'],
];

const ws = new WebSocket(url);
let id = 0;
const send = (type, data) => ws.send(JSON.stringify({ type, id: ++id, data }));
let resolveIdle;
let started = false; // 보낸 뒤 응답이 시작됐는지(busy: true를 봤는지). 앞 메시지의 끝 신호를 이번 끝으로 착각하지 않게
let lines = [];
let current = {};
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type === 'chat.delta' && m.data.kind === 'text') current[m.data.messageId] = { agent: m.data.agentId, text: (current[m.data.messageId]?.text ?? '') + m.data.text };
  if (m.type === 'chat.turnEnd' && current[m.data.messageId]) lines.push(current[m.data.messageId]);
  if (m.type === 'permission.request') send('permission.decide', { toolUseId: m.data.toolUseId, decision: 'deny' });
  if (m.type === 'chat.status' && m.data.busy) started = true;
  if (m.type === 'chat.status' && started && !m.data.busy && !m.data.queued) resolveIdle?.();
});
const idle = () => new Promise((r) => (resolveIdle = r));
const ask = async (text) => {
  started = false;
  const done = idle();
  send('chat.send', { text });
  await done;
};
await new Promise((r) => ws.addEventListener('open', r));
send('hello', { client: 'bench' });
await new Promise((r) => setTimeout(r, 500));
await ask('/clear');

const NAME = { noi: '노이', sian: '시안' };
let md = `# 페르소나 비교: ${out}\n\n${new Date().toLocaleString('ko-KR')}\n`;
for (const [label, text] of PROMPTS) {
  lines = [];
  current = {};
  await ask(text);
  await new Promise((r) => setTimeout(r, 300));
  md += `\n## ${label}\n\n**주인님**: ${text}\n\n` + lines.map((l) => `**${NAME[l.agent] ?? l.agent}**: ${l.text.trim()}`).join('\n\n') + '\n';
  console.log(`[${label}] ${lines.map((l) => `${NAME[l.agent]}: ${l.text.trim().slice(0, 60)}`).join(' / ')}`);
}
fs.mkdirSync(new URL('.', `file:///${out.replace(/\\/g, '/')}`).pathname.replace(/^\/([A-Z]:)/, '$1'), { recursive: true });
fs.writeFileSync(out, md);
ws.close();
