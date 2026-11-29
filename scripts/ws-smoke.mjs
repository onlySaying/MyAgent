// 프로토콜 확인용 테스트 클라이언트입니다. 화면 없이 서버와 메시지를 주고받아 봅니다.
// 사용법: node scripts/ws-smoke.mjs "보낼 메시지"   (메시지를 빼면 설정만 확인. 메시지는 진행자 노이가 받는다)

// Node.js 22+에는 브라우저와 같은 WebSocket이 기본으로 들어 있다.

const url = process.env.WS_URL ?? 'ws://127.0.0.1:55558/ws';
const text = process.argv[2];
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
      console.log(`[settings] auth=${m.data.authMode} mode=${m.data.permissionMode}`);
      for (const a of m.data.agents)
        console.log(`  [${a.id}] ${a.name} model=${a.modelId} thinking=${a.thinkingEnabled} effort=${a.effort} files=${a.instructionFiles.length}`);
      break;
    case 'chat.history':
      console.log(`[history] ${m.data.messages.length} messages, busy=${m.data.busy}`);
      if (text) send('chat.send', { text }); // 방의 진행자(노이)가 받는다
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
