// 마스코트 대사(mascot.react → mascot.say)를 확인합니다. 서버가 켜져 있어야 한다.
//   node scripts/test-mascot-voice.mjs [event ...]
// 같은 캐릭터는 3초 간격이 있어서 노이·시안을 번갈아 묻고, 사이에 3초씩 쉰다.
const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const events = process.argv.slice(2).length ? process.argv.slice(2) : ['pet', 'thrown', 'idle', 'hang', 'greet', 'dizzy'];
const ws = new WebSocket(url);
let id = 0;
const send = (type, data) => ws.send(JSON.stringify({ type, id: ++id, data }));
const started = new Map();
ws.addEventListener('open', async () => {
  send('hello', { client: 'mascot-test' });
  await new Promise((r) => setTimeout(r, 800));
  for (let i = 0; i < events.length; i++) {
    const agentId = i % 2 === 0 ? 'noi' : 'sian';
    started.set(events[i], Date.now());
    send('mascot.react', { agentId, event: events[i] });
    await new Promise((r) => setTimeout(r, 3200));
  }
  setTimeout(() => ws.close(), 6000);
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type !== 'mascot.say') return;
  const ms = Date.now() - (started.get(m.data.event) ?? Date.now());
  for (const l of m.data.lines) console.log(`[${m.data.event} ${ms}ms] ${l.agentId}(${l.expression}): ${l.text}`);
});
