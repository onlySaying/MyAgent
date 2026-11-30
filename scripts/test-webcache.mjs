// 웹 페이지 캐시가 Redis에 남는지 시험합니다(실시간 동기화 E단계).
// 사용법: node scripts/test-webcache.mjs <URL>
//   노이에게 그 URL을 web_fetch로 읽게 하고, Tool 시작~끝 시간을 잰다. 허락 질문은 web_fetch만 허락한다.
//   서버를 다시 켠 뒤 한 번 더 실행하면, 두 번째는 Redis 캐시라서 페이지를 다시 받지 않는다.

const url = process.argv[2] ?? 'https://example.com';
const ws = new WebSocket('ws://127.0.0.1:55558/ws');
let started = false;
const starts = new Map();
ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', id: 1, data: { client: 'bench' } }));
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === 'chat.history' && !started) {
    started = true;
    ws.send(JSON.stringify({ type: 'chat.send', id: 2, data: { text: `@노이 web_fetch로 ${url} 열어서 페이지 제목만 한 줄로 알려 줘. 캐시 시험 중이야.` } }));
  }
  if (m.type === 'permission.request')
    ws.send(JSON.stringify({ type: 'permission.decide', id: 3, data: { toolUseId: m.data.toolUseId, decision: m.data.name === 'web_fetch' ? 'allow' : 'deny' } }));
  if (m.type === 'chat.tool' && m.data.name === 'web_fetch') {
    if (m.data.phase === 'start') starts.set(m.data.toolUseId, performance.now());
    if (m.data.phase === 'end') console.log(`web_fetch ${(performance.now() - starts.get(m.data.toolUseId)).toFixed(0)}ms`);
  }
  if (m.type === 'chat.delta' && m.data.kind === 'text') process.stdout.write(m.data.text);
  if (started && m.type === 'chat.status' && !m.data.busy && !m.data.queued) {
    console.log();
    ws.close();
  }
};
