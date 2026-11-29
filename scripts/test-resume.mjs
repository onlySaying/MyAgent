// 이어받기 시험 + 측정 (실시간 동기화 A단계)
// 사용법: node scripts/test-resume.mjs "보낼 메시지"
//   Git Bash에서 /로 시작하는 Command를 보낼 때는 MSYS_NO_PATHCONV=1을 붙인다(경로로 바뀌는 것을 막음)
//   1. 기기 A가 접속해 상태 전체를 받고 마지막 eventId를 기억한 뒤 끊는다(폰 화면이 잠김)
//   2. 기기 B가 메시지를 보내고 노이·시안의 답이 끝날 때까지 기다린다(A는 이것을 놓친다)
//   3. A가 lastEventId로 다시 접속 → 받은 바이트, 그리고 비교용으로 처음 접속(상태 전체) 바이트
//   4. 이어받은 답 글자가 상태 전체의 새 말풍선 글자와 같은지 확인한다

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const text = process.argv[2] ?? '/style';

function session(hello, { onMessage, until, timeout = 3000 } = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const got = [];
    let bytes = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      ws.close();
      resolve({ got, bytes });
    };
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', id: 1, data: hello })));
    ws.addEventListener('message', (ev) => {
      bytes += Buffer.byteLength(ev.data);
      const m = JSON.parse(ev.data);
      got.push(m);
      onMessage?.(m, ws);
      if (until?.(m)) setTimeout(finish, 300);
    });
    setTimeout(finish, timeout);
  });
}

const lastId = (got) => got.filter((m) => m.eventId).at(-1)?.eventId;

// 1. A: 처음 접속
const a = await session({ client: 'bench' }, { until: (m) => m.type === 'chat.history' });
const aHistory = a.got.find((m) => m.type === 'chat.history').data;
const aLast = lastId(a.got);
console.log(`A 접속: 상태 전체 ${a.bytes.toLocaleString()} B, 말풍선 ${aHistory.messages.length}개, lastEventId ${aLast}`);

// 2. B: 메시지를 보내고 답이 끝날 때까지
let sent = false;
const b = await session(
  { client: 'bench' },
  {
    onMessage: (m, ws) => {
      if (m.type === 'chat.history' && !sent) {
        sent = true;
        ws.send(JSON.stringify({ type: 'chat.send', id: 2, data: { text } }));
      }
    },
    until: (m) => sent && m.type === 'chat.status' && !m.data.busy && !m.data.queued,
    timeout: text.startsWith('/') ? 4000 : 180_000, // Command는 금방 끝난다(Model을 부르지 않음)
  },
);
const live = b.got.filter((m) => m.eventId && m.type !== 'chat.history');
console.log(`B: "${text}" → 방송 ${live.length}개 (chat.delta ${live.filter((m) => m.type === 'chat.delta').length}개), ${b.bytes.toLocaleString()} B`);

// 3. A가 이어받기 / 비교용 상태 전체
const r = await session({ client: 'bench', lastEventId: aLast });
const welcome = r.got.find((m) => m.type === 'welcome').data;
const f = await session({ client: 'bench' }, { until: (m) => m.type === 'chat.history' });
const fHistory = f.got.find((m) => m.type === 'chat.history').data;
console.log(`A 재접속(이어받기): resumed=${welcome.resumed} replayed=${welcome.replayed} → ${r.bytes.toLocaleString()} B`);
console.log(`비교(상태 전체):    ${f.bytes.toLocaleString()} B, 말풍선 ${fHistory.messages.length}개`);
const types = {};
for (const m of r.got) types[m.type] = (types[m.type] ?? 0) + 1;
console.log('  이어받기로 받은 종류:', JSON.stringify(types));

// 4. 맞는지: 이어받은 답 조각 글자 == 상태 전체에서 새로 생긴 말풍선의 text 블록 글자
const replayText = r.got.filter((m) => m.type === 'chat.delta' && m.data.kind === 'text').map((m) => m.data.text).join('');
const newMsgs = fHistory.messages.slice(aHistory.messages.length);
const snapText = newMsgs.flatMap((m) => (m.role === 'assistant' ? m.blocks.filter((x) => x.type === 'text').map((x) => x.text) : [])).join('');
console.log(`일치 확인: 이어받은 답 ${replayText.length}자, 스냅숏 새 답 ${snapText.length}자 → ${replayText === snapText ? 'OK' : '다름!'}`);
console.log(`마지막 번호: 이어받기 ${lastId(r.got)} / 상태 전체 ${lastId(f.got)}`);
