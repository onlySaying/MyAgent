// 다른 기기인 척 접속합니다(실시간 동기화 B단계 시험용).
// 사용법: node scripts/fake-device.mjs <이름> <종류 pc|tablet|phone> <머무는 초> ["보낼 메시지"]
//   예: node scripts/fake-device.mjs iPhone phone 60 "지금 밖이야. 저녁 뭐 먹지?"
// 기기 id는 이름으로 고정한다(test-<이름>). 같은 이름으로 다시 붙으면 같은 기기다.

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const [name = 'iPhone', kind = 'phone', secs = '30', text] = process.argv.slice(2);
const deviceId = `test-${name.replace(/[^A-Za-z0-9]/g, '')}-device`;
const ws = new WebSocket(url);
let id = 0;
const send = (type, data) => ws.send(JSON.stringify({ type, id: ++id, data }));

ws.addEventListener('open', () => send('hello', { client: 'fake-device', deviceId, deviceName: name, deviceKind: kind }));
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type === 'presence.state') console.log(`[presence] ${m.data.devices.map((d) => `${d.name}(${d.kind})`).join(', ')}`);
  if (m.type === 'chat.history' && text) send('chat.send', { text });
  if (m.type === 'chat.delta' && m.data.kind === 'text') process.stdout.write(m.data.text);
  if (m.type === 'chat.turnEnd') console.log(`\n[turnEnd ${m.data.agentId}]`);
});
const ping = setInterval(() => send('ping'), 20_000);
setTimeout(() => {
  clearInterval(ping);
  ws.close();
}, Number(secs) * 1000);
