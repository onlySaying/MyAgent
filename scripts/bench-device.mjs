// 같은 질문을 PC와 폰에서 보냈을 때 답 길이·캐시를 비교합니다(실시간 동기화 B단계 측정).
// 사용법: node scripts/bench-device.mjs "질문"
//   1) PC(기기 정보 없음)로 보내고 답이 끝날 때까지  2) iPhone(phone)으로 같은 질문
//   에이전트별 출력 Token, 글자 수, 캐시 읽기 비율을 적는다.

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const text = process.argv[2] ?? '주말에 집에서 할 만한 거 추천해 줘';

function ask(hello) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const out = {};
    let sent = false;
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', id: 1, data: hello })));
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'chat.history' && !sent) {
        sent = true;
        ws.send(JSON.stringify({ type: 'chat.send', id: 2, data: { text } }));
      }
      const a = m.data?.agentId;
      if (m.type === 'chat.delta' && m.data.kind === 'text') (out[a] ??= { chars: 0, out: 0, input: 0, cacheRead: 0 }).chars += m.data.text.length;
      if (m.type === 'chat.usage') {
        const o = (out[a] ??= { chars: 0, out: 0, input: 0, cacheRead: 0 });
        o.out += m.data.outputTokens;
        o.input += m.data.inputTokens + m.data.cacheReadTokens + m.data.cacheWriteTokens;
        o.cacheRead += m.data.cacheReadTokens;
      }
      if (sent && m.type === 'chat.status' && !m.data.busy && !m.data.queued) {
        ws.close();
        resolve(out);
      }
    });
  });
}

const show = (label, r) => {
  for (const [a, o] of Object.entries(r))
    console.log(`${label.padEnd(7)} ${a.padEnd(5)} 답 ${String(o.chars).padStart(4)}자  출력 ${String(o.out).padStart(4)} Token  입력 ${o.input.toLocaleString()} (캐시 읽기 ${Math.round((o.cacheRead / o.input) * 100)}%)`);
};

show('PC', await ask({ client: 'bench' }));
show('iPhone', await ask({ client: 'bench', deviceId: 'test-iPhone-device', deviceName: 'iPhone', deviceKind: 'phone' }));
