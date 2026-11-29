// MyAgent의 /mcp를 공식 MCP 클라이언트 SDK로 불러 봅니다. (교재 19.7절: 교재는 PowerShell로 JSON-RPC를 직접 보낸다)
// 사용법: node apps/server/scripts/mcp-remote-test.mjs ["맡길 일"]
//
// 다른 에이전트(Claude Code)가 하는 일을 그대로 흉내 냅니다.
//   initialize → tools/list → get_status → start_task → get_task_result를 끝날 때까지 반복
//   허락 질문(approval_required)이 오면 화면을 보고 사람이 답하라고 알리고 계속 기다린다(이 스크립트는 대신 승인하지 않는다)

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const prompt = process.argv[2] ?? '노이야, data/Items.csv에서 가장 싼 아이템이 뭔지 알려 줘. 파일은 고치지 마.';
const client = new Client({ name: 'mcp-remote-test', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:55558/mcp?caller=TestClient')));
console.log('서버:', client.getServerVersion());

const { tools } = await client.listTools();
console.log('Tool:', tools.map((t) => t.name).join(', '));

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text ?? '';
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

const status = await call('get_status');
console.log('상태:', JSON.stringify({ busy: status.busy, mode: status.mode, agents: status.agents.map((a) => `${a.name}:${a.model}`) }));

const { task_id } = await call('start_task', { prompt });
console.log('맡김:', task_id);

for (;;) {
  const r = await call('get_task_result', { task_id, wait_seconds: 20 });
  console.log(`  status=${r.status}${r.approval ? ` approval=${r.approval.tool} (${r.approval.tool_use_id})` : ''}`);
  if (r.status === 'approval_required') continue; // 사람이 화면이나 approve로 답할 때까지 기다린다
  if (['completed', 'failed', 'cancelled'].includes(r.status)) {
    console.log('\n결과:\n' + (r.result ?? r.error ?? ''));
    break;
  }
}

// 잘못된 요청 몇 가지: 서버가 명세대로 거절하는지
const post = (headers, body) => fetch('http://127.0.0.1:55558/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.status);
console.log('\n거절 확인:');
console.log('  Origin 헤더 →', await post({ origin: 'http://evil.example' }, { jsonrpc: '2.0', id: 1, method: 'ping' }), '(403이어야 함)');
console.log('  배열 본문 →', await post({}, [{ jsonrpc: '2.0', id: 1, method: 'ping' }]), '(400이어야 함)');
console.log('  알림 →', await post({}, { jsonrpc: '2.0', method: 'notifications/initialized' }), '(202여야 함)');
console.log('  GET →', (await fetch('http://127.0.0.1:55558/mcp')).status, '(405여야 함)');
await client.close();
