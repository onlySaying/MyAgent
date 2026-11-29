// 재접속 때 서버가 보내는 양을 잽니다. (실시간 동기화 A단계, 바꾸기 전·후 측정)
// 사용법: node scripts/bench-reconnect.mjs [lastEventId]
//   lastEventId를 주면 이어받기를 요청한다(서버가 지원하면 놓친 것만 온다)
// hello를 보내고 1.5초 동안 받은 메시지의 종류별 개수와 바이트(UTF-8)를 적는다.

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const lastEventId = process.argv[2];
const ws = new WebSocket(url);
const stats = new Map();
let total = 0;
let last;

ws.addEventListener('open', () =>
  ws.send(JSON.stringify({ type: 'hello', id: 1, data: { client: 'bench', ...(lastEventId ? { lastEventId } : {}) } })),
);
ws.addEventListener('message', (ev) => {
  const bytes = Buffer.byteLength(ev.data);
  const m = JSON.parse(ev.data);
  total += bytes;
  const s = stats.get(m.type) ?? { n: 0, bytes: 0 };
  s.n++;
  s.bytes += bytes;
  stats.set(m.type, s);
  if (m.eventId) last = m.eventId;
  if (m.type === 'welcome') console.log('welcome', JSON.stringify(m.data));
  if (m.type === 'chat.history') console.log(`history: ${m.data.messages.length} messages`);
});
setTimeout(() => {
  for (const [type, s] of stats) console.log(`${type.padEnd(16)} ${String(s.n).padStart(4)}개 ${s.bytes.toLocaleString().padStart(10)} B`);
  console.log(`합계 ${total.toLocaleString()} B${last ? `, 마지막 eventId ${last}` : ''}`);
  ws.close();
}, 1500);
