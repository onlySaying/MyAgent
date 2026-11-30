// 외부 작업 상태가 서버 재시작을 견디는지 시험합니다(실시간 동기화 E단계).
// 사용법:
//   node scripts/test-tasks.mjs start "프롬프트"     → task_id를 출력하고, 끝날 때까지 기다린다
//   node scripts/test-tasks.mjs start-nowait "프롬프트" → task_id만 출력(곧바로 서버를 끄는 시험용)
//   node scripts/test-tasks.mjs get <task_id>         → 상태와 결과
// /mcp로 JSON-RPC를 직접 보낸다(Claude Code가 하는 것과 같다).

const URL = 'http://127.0.0.1:55558/mcp';
let rpcId = 0;
async function call(name, args) {
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
  });
  const j = await r.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return JSON.parse(j.result.content[0].text);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'get') {
  console.log(JSON.stringify(await call('get_task_result', { task_id: arg, wait_seconds: 0 }), null, 1));
} else {
  const { task_id } = await call('start_task', { prompt: arg ?? '한 문장으로 인사만 해 줘' });
  console.log('task_id', task_id);
  if (cmd === 'start') {
    let r;
    do r = await call('get_task_result', { task_id, wait_seconds: 20 });
    while (r.status === 'queued' || r.status === 'running');
    console.log(r.status, String(r.result ?? r.error ?? '').slice(0, 120));
  }
}
