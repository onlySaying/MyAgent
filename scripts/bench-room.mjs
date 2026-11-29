// 대화방 토큰 측정 스크립트입니다. 정해진 문장을 보내고 노이·시안·감독의 Token과 비용을 모읍니다.
// 사용법: node scripts/bench-room.mjs <이름표> [반복 횟수=2] [대화 스타일]
//   예) node scripts/bench-room.mjs mention-before 2
//       node scripts/bench-room.mjs style-economy 2 economy   ← /style economy로 재고, 끝나면 /style lively로 되돌린다
// 결과: docs/bench/<이름표>.json, 화면에 표
//
// - 시나리오마다 먼저 /clear로 빈 대화에서 시작합니다(앞 시나리오의 기록이 섞이지 않게).
// - 허락 질문이 오면 자동으로 거부합니다. 측정 중에 파일이 바뀌지 않게.
// - 같은 문장을 바꾸기 전·후에 그대로 보내야 비교가 됩니다. 시나리오를 고치면 기준선도 다시 잽니다.

import fs from 'node:fs';
import path from 'node:path';

const SCENARIOS = [
  { id: 'S1-file-question', text: '@data/Items.csv 에서 가장 비싼 아이템을 알려 줘' },
  { id: 'S2-doc-summary', text: '@docs/GameDesign.md 핵심만 세 줄로 요약해 줘' },
  { id: 'S3-direct-sian', text: '@시안 @data/Items.csv 규칙에 어긋난 곳 있는지 봐 줘' },
  { id: 'S4-chat-only', text: '오늘 뭐 했어?' }, // Mention이 없는 대조군. 바꾼 뒤에도 비슷해야 한다
];

const label = process.argv[2];
const repeat = Number(process.argv[3] ?? 2);
const style = process.argv[4]; // lively | economy (없으면 서버의 지금 스타일 그대로)
if (!label) {
  console.error('사용법: node scripts/bench-room.mjs <이름표> [반복 횟수]');
  process.exit(1);
}

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const ws = new WebSocket(url);
let id = 0;
const send = (type, data) => ws.send(JSON.stringify({ type, id: ++id, data }));
let listener = () => {};
ws.addEventListener('message', (ev) => listener(JSON.parse(ev.data)));
await new Promise((r) => ws.addEventListener('open', r, { once: true }));

// 연결 직후 상태(설정, 기록)를 받는다
const names = {};
await new Promise((resolve) => {
  listener = (m) => {
    if (m.type === 'settings.state') for (const a of m.data.agents) names[a.id] = a.name;
    if (m.type === 'chat.history') resolve();
  };
  send('hello', { client: 'bench' });
});

function runOnce(text, timeoutMs = 240_000) {
  // 메시지 하나를 보내고 방이 다시 조용해질 때까지 모읍니다.
  return new Promise((resolve, reject) => {
    const r = { agents: {}, director: { calls: 0, input: 0, output: 0, cost: 0 }, denied: 0, order: [] };
    const agent = (aid) => (r.agents[aid] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, tools: [], text: '' });
    let sawBusy = false;
    const timer = setTimeout(() => reject(new Error(`시간 초과: ${text}`)), timeoutMs);
    listener = (m) => {
      const d = m.data ?? {};
      switch (m.type) {
        case 'chat.usage': {
          const a = agent(d.agentId);
          a.calls++;
          a.input += d.inputTokens;
          a.cacheRead += d.cacheReadTokens;
          a.cacheWrite += d.cacheWriteTokens;
          a.output += d.outputTokens;
          a.cost += d.costUsd;
          break;
        }
        case 'usage.helper':
          r.director.calls++;
          r.director.input += d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens;
          r.director.output += d.outputTokens;
          r.director.cost += d.costUsd;
          break;
        case 'chat.delta':
          if (d.kind === 'text') {
            const a = agent(d.agentId);
            if (!a.text) r.order.push(d.agentId);
            a.text += d.text;
          }
          break;
        case 'chat.tool':
          if (d.phase === 'start') agent(d.agentId).tools.push(d.name);
          break;
        case 'permission.request':
          r.denied++;
          send('permission.decide', { toolUseId: d.toolUseId, decision: 'deny' });
          break;
        case 'chat.status':
          if (d.busy) sawBusy = true;
          else if (sawBusy && d.queued === 0) {
            clearTimeout(timer);
            resolve(r);
          }
          break;
      }
    };
    send('chat.send', { text });
  });
}

if (style) await runOnce(`/style ${style}`);

const results = [];
for (const sc of SCENARIOS) {
  for (let i = 1; i <= repeat; i++) {
    await runOnce('/clear');
    const r = await runOnce(sc.text);
    const total = Object.values(r.agents).reduce((s, a) => s + a.cost, 0) + r.director.cost;
    results.push({ scenario: sc.id, run: i, ...r, totalCost: total });
    const who = r.order.map((x) => names[x] ?? x).join('→') || '(없음)';
    const tools = Object.entries(r.agents).map(([k, a]) => `${names[k] ?? k}:${a.tools.join(',') || '-'}`).join(' ');
    console.log(`${sc.id} #${i}  $${total.toFixed(4)}  화자 ${who}  감독 ${r.director.calls}회  Tool ${tools}`);
  }
}
await runOnce('/clear');
if (style) await runOnce('/style lively'); // 측정이 끝나면 기본 스타일로 되돌린다
ws.close();

// ── 요약: 시나리오별 평균 ──
const summary = SCENARIOS.map((sc) => {
  const rs = results.filter((r) => r.scenario === sc.id);
  const avg = (f) => rs.reduce((s, r) => s + f(r), 0) / rs.length;
  const sumAgents = (r, f) => Object.values(r.agents).reduce((s, a) => s + f(a), 0);
  return {
    scenario: sc.id,
    text: sc.text,
    avgCost: avg((r) => r.totalCost),
    avgModelCalls: avg((r) => sumAgents(r, (a) => a.calls)),
    avgDirectorCalls: avg((r) => r.director.calls),
    avgInputTokens: avg((r) => sumAgents(r, (a) => a.input + a.cacheRead + a.cacheWrite)),
    avgCacheReadTokens: avg((r) => sumAgents(r, (a) => a.cacheRead)),
    avgOutputTokens: avg((r) => sumAgents(r, (a) => a.output)),
    avgToolCalls: avg((r) => sumAgents(r, (a) => a.tools.length)),
  };
});

console.log('\n시나리오            평균비용   Model호출  감독  입력Token  캐시읽기  출력  Tool');
for (const s of summary)
  console.log(
    `${s.scenario.padEnd(18)}  $${s.avgCost.toFixed(4)}  ${s.avgModelCalls.toFixed(1).padStart(8)}  ${s.avgDirectorCalls.toFixed(1).padStart(4)}  ${Math.round(s.avgInputTokens).toString().padStart(9)}  ${Math.round(s.avgCacheReadTokens).toString().padStart(8)}  ${Math.round(s.avgOutputTokens).toString().padStart(4)}  ${s.avgToolCalls.toFixed(1)}`,
  );
const totalAvg = summary.reduce((s, x) => s + x.avgCost, 0);
console.log(`합계(시나리오 평균의 합) $${totalAvg.toFixed(4)}`);

const out = path.join('docs', 'bench', `${label}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ label, date: new Date().toISOString(), repeat, style: style ?? 'server-default', summary, results }, null, 2));
console.log(`저장: ${out}`);
