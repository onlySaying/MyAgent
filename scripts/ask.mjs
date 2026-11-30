// 노이·시안에게 메시지 하나를 보내고 답과 Tool 사용을 보여 줍니다(시험용).
// 사용법: node scripts/ask.mjs "메시지" [--deny]
//   허락 질문이 오면 기본은 내용만 보여 주고 거부한다(--deny와 같음). 실제로 바꾸는 일은 주인님이 화면에서 직접 허락한다.

const text = process.argv[2];
const ws = new WebSocket('ws://127.0.0.1:55558/ws');
let started = false;
let sent = false;
ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', id: 1, data: { client: 'bench' } }));
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === 'chat.history' && !sent) {
    sent = true;
    ws.send(JSON.stringify({ type: 'chat.send', id: 2, data: { text } }));
  }
  if (m.type === 'chat.status' && m.data.busy) started = true;
  if (m.type === 'chat.tool' && m.data.phase === 'start') console.log(`\n[Tool ${m.data.agentId}] ${m.data.name} ${String(m.data.input).slice(0, 160)}`);
  if (m.type === 'chat.tool' && m.data.phase === 'end') console.log(`[결과] ${m.data.isError ? '오류 ' : ''}${String(m.data.result ?? '').slice(0, 200).replace(/\n/g, ' ')}`);
  if (m.type === 'permission.request') {
    console.log(`\n[허락 질문] ${m.data.name} ${String(m.data.input).slice(0, 300)} → 시험이라 거부`);
    ws.send(JSON.stringify({ type: 'permission.decide', id: 3, data: { toolUseId: m.data.toolUseId, decision: 'deny' } }));
  }
  if (m.type === 'chat.delta' && m.data.kind === 'text') process.stdout.write(m.data.text);
  if (m.type === 'chat.turnEnd') process.stdout.write(`  ⟨${m.data.agentId}⟩\n`);
  if (started && m.type === 'chat.status' && !m.data.busy && !m.data.queued) ws.close();
};
