// 노드 여러 개 시험 + 측정 (실시간 동기화 D단계)
// 준비: core(55558), 게이트웨이 gw1(55561), gw2(55562)를 켠다
//   node apps/server/dist/main.js
//   node apps/server/dist/main.js --role gateway --node gw1 --port 55561
//   node apps/server/dist/main.js --role gateway --node gw2 --port 55562
// 사용법: node scripts/test-nodes.mjs [반복 수]   (Model을 부르지 않는 /memory Command만 쓴다)

const N = Number(process.argv[2] ?? 30);
const PORTS = { core: 55558, gw1: 55561, gw2: 55562 };
let pass = 0;
let failed = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name, port, hello = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const c = { name, ws, got: [], arrivals: new Map(), lastEventId: undefined, id: 0 };
  c.send = (type, data) => ws.send(JSON.stringify({ type, id: ++c.id, data }));
  c.ready = new Promise((resolve) => {
    ws.addEventListener('open', () => c.send('hello', { client: 'web', deviceId: `test-node-${name}-0001`, deviceName: name, deviceKind: 'pc', ...hello }));
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      m.at = performance.now();
      c.got.push(m);
      if (m.eventId) {
        c.lastEventId = m.eventId;
        c.arrivals.set(m.eventId, m.at);
      }
      if (m.type === 'chat.history' || (m.type === 'welcome' && m.data.resumed)) resolve();
    });
  });
  c.closed = new Promise((r) => ws.addEventListener('close', (e) => r(e.code)));
  c.close = () => ws.close();
  return c;
}

// 1. 노드마다 하나씩 붙는다
const A = client('A-core', PORTS.core);
const B = client('B-gw1', PORTS.gw1);
const C = client('C-gw2', PORTS.gw2);
await Promise.all([A.ready, B.ready, C.ready]);
const hist = (c) => c.got.find((m) => m.type === 'chat.history');
check('세 노드 모두 상태 전체를 받음(게이트웨이는 core에게 snapshot 부탁)', [A, B, C].every((c) => hist(c)));
check('세 기기의 대화방 말풍선 수가 같음', new Set([A, B, C].map((c) => hist(c).data.messages.length)).size === 1, [A, B, C].map((c) => hist(c).data.messages.length).join('/'));
check('게이트웨이의 welcome도 local=true(이 PC)', B.got.find((m) => m.type === 'welcome')?.data.local === true);

// 2. 접속 상태: Pub/Sub로 다른 노드에도 바로
await wait(800);
const names = (c) => (c.got.filter((m) => m.type === 'presence.state').at(-1)?.data.devices ?? []).map((d) => d.name).sort().join(',');
check('A(core)가 다른 노드의 기기까지 봄', ['A-core', 'B-gw1', 'C-gw2'].every((n) => names(A).includes(n)), names(A));
check('C(gw2)도 셋 다 봄', ['A-core', 'B-gw1', 'C-gw2'].every((n) => names(C).includes(n)), names(C));

// 3. 다른 노드에서 보낸 요청이 core에서 처리되고, 방송은 모두에게
const before = A.got.length;
C.send('chat.send', { text: '/memory' });
await wait(1500);
const sys = (c) => c.got.filter((m) => m.type === 'chat.system').at(-1);
check('gw2에서 보낸 Command를 core가 처리 → 세 노드 모두 같은 eventId로 받음', sys(A) && sys(A).eventId === sys(B)?.eventId && sys(B)?.eventId === sys(C)?.eventId, sys(A)?.eventId);
void before;

// 4. 그 요청에만 가는 답(replyTo)은 보낸 기기에만
B.send('mention.query', { query: 'data/' });
await wait(800);
check('gw1 기기의 mention.query 답은 그 기기에만', B.got.some((m) => m.type === 'mention.items') && !A.got.some((m) => m.type === 'mention.items') && !C.got.some((m) => m.type === 'mention.items'));
B.send('pair.list');
await wait(800);
check('기기 관리 요청도 core를 거쳐 답이 돌아옴', B.got.some((m) => m.type === 'pair.devices'));

// 5. 노드를 건너는 방송 지연: A가 /memory를 N번 → 같은 eventId가 A(core)·B·C에 도착한 시각 차이
const marks = [];
for (let i = 0; i < N; i++) {
  const start = A.got.length;
  A.send('chat.send', { text: '/memory' });
  while (!A.got.slice(start).some((m) => m.type === 'chat.status' && !m.data.busy)) await wait(5);
  await wait(30);
}
await wait(500);
for (const [id, tA] of A.arrivals) {
  const tB = B.arrivals.get(id);
  const tC = C.arrivals.get(id);
  if (tB !== undefined && tC !== undefined) marks.push({ b: tB - tA, c: tC - tA });
}
const pct = (arr, p) => {
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))];
};
const bs = marks.map((m) => m.b);
const cs = marks.map((m) => m.c);
console.log(`\n지연(같은 방 이벤트가 core 기기보다 늦게 도착한 시간, 이벤트 ${marks.length}개)`);
console.log(`  gw1: p50 ${pct(bs, 50).toFixed(2)}ms  p99 ${pct(bs, 99).toFixed(2)}ms  최대 ${Math.max(...bs).toFixed(2)}ms`);
console.log(`  gw2: p50 ${pct(cs, 50).toFixed(2)}ms  p99 ${pct(cs, 99).toFixed(2)}ms  최대 ${Math.max(...cs).toFixed(2)}ms\n`);
check('게이트웨이 기기도 모든 방 이벤트를 받음', marks.length === A.arrivals.size, `${marks.length}/${A.arrivals.size}`);

// 6. 노드를 건너는 이어받기: gw1이 죽은 셈 치고 B를 끊고, 그사이 방송이 생긴 뒤 gw2로 다시 붙는다
const bLast = B.lastEventId;
B.close();
await B.closed;
A.send('chat.send', { text: '/memory' });
await wait(1000);
const B2 = client('B-gw1', PORTS.gw2, { lastEventId: bLast });
await B2.ready;
const w = B2.got.find((m) => m.type === 'welcome');
check('gw1에서 끊긴 기기가 gw2로 붙어도 이어받기(Stream을 같이 읽으므로)', w?.data.resumed === true && w.data.replayed > 0, `replayed=${w?.data.replayed}`);

for (const c of [A, B2, C]) c.close();
console.log(`\n${pass}개 통과, ${failed}개 실패`);
