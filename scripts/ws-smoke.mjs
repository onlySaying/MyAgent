// 프로토콜 확인용 테스트 클라이언트입니다. 화면 없이 서버와 메시지를 주고받아 봅니다.
// 사용법: node scripts/ws-smoke.mjs "보낼 메시지" [에이전트 id]   (메시지를 빼면 설정만 확인, id를 빼면 첫 번째 에이전트)

// Node.js 22+에는 브라우저와 같은 WebSocket이 기본으로 들어 있다.

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const text = process.argv[2];
let agentId = process.argv[3]; // 프로토콜 v2: 대화 메시지에는 agentId가 붙는다
const ws = new WebSocket(url);
let id = 0;
let lastSeq = 0;
const send = (type, data) => ws.send(JSON.stringify({ type, id: ++id, data }));

ws.addEventListener('open', () => send('hello', { client: 'smoke' }));

ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.seq !== lastSeq + 1) console.log(`!! seq gap: ${lastSeq} → ${m.seq}`);
  lastSeq = m.seq;

  switch (m.type) {
    case 'settings.state':
      console.log(`[settings] auth=${m.data.authMode}`);
      for (const a of m.data.agents)
        console.log(`  [${a.id}] ${a.name} model=${a.modelId} thinking=${a.thinkingEnabled} effort=${a.effort} mode=${a.permissionMode} files=${a.instructionFiles.length}`);
      agentId ??= m.data.agents[0].id;
      break;
    case 'chat.history':
      console.log(`[history ${m.data.agentId}] ${m.data.messages.length} messages, busy=${m.data.busy}`);
      if (m.data.agentId !== agentId) break; // 에이전트마다 하나씩 온다. 보낼 에이전트의 기록이 오면 시작
      if (text) send('chat.send', { agentId, text });
      else ws.close();
      break;
    case 'chat.delta':
      process.stdout.write(m.data.kind === 'thinking' ? `\x1b[90m${m.data.text}\x1b[0m` : m.data.text);
      break;
    case 'chat.tool':
      console.log(`\n[tool ${m.data.phase}] ${m.data.name} ${m.data.phase === 'start' ? m.data.input : `(${(m.data.result ?? '').length}자)`}`);
      break;
    case 'chat.usage':
      console.log(`\n[usage] ${m.data.model} in=${m.data.inputTokens} cacheR=${m.data.cacheReadTokens} cacheW=${m.data.cacheWriteTokens} out=${m.data.outputTokens} ≈ $${m.data.costUsd.toFixed(4)}`);
      break;
    case 'chat.turnEnd':
      console.log(`[turnEnd] ${m.data.stopReason}${m.data.error ? ' ' + m.data.error : ''}`);
      ws.close();
      break;
    case 'error':
      console.log(`[error] ${m.data.message}`);
      break;
    default:
      console.log(`[${m.type}] seq=${m.seq}${m.replyTo ? ' replyTo=' + m.replyTo : ''}`);
  }
});

ws.addEventListener('close', () => process.exit(0));
ws.addEventListener('error', () => {
  console.error('연결 실패');
  process.exit(1);
});
