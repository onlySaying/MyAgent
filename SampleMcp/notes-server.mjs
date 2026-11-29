// 연습용 MCP Server: 메모를 적고 읽는 Tool 두 개(note_list, note_add)를 내놓습니다. (교재 9.2절 NotesServer)
// 실행: node SampleMcp/notes-server.mjs   → http://localhost:55560/mcp
// 메모는 이 폴더의 notes.json에 저장합니다.
//
// MCP가 실제로 무엇을 주고받는지 보이도록 SDK 없이 JSON-RPC 2.0을 직접 처리합니다.
// 대화 순서:
//   1) initialize                  → 서로 버전과 할 수 있는 일을 알린다
//   2) notifications/initialized   → (알림, 답 없음) 준비 끝
//   3) tools/list                  → Tool 목록(이름, 설명, 입력 Schema)
//   4) tools/call                  → Tool 실행. 결과는 content 배열의 text 블록
// 메시지 모양: { "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { ... } }
//   id가 없으면 알림(답하지 않는다), 있으면 같은 id로 result나 error를 돌려준다.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 55560);
const NOTES_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'notes.json');

const TOOLS = [
  {
    name: 'note_list',
    description: 'Lists all saved notes with their numbers.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'note_add',
    description: 'Saves a new note. Returns the note number.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The note text' } },
      required: ['text'],
    },
  },
];

const loadNotes = () => (fs.existsSync(NOTES_PATH) ? JSON.parse(fs.readFileSync(NOTES_PATH, 'utf8')) : []);

function callTool(name, args) {
  const notes = loadNotes();
  const result = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

  switch (name) {
    case 'note_list':
      return result(notes.length === 0 ? '(no notes)' : notes.map((n, i) => `${i + 1}. ${n}`).join('\n'));
    case 'note_add': {
      if (typeof args?.text !== 'string' || !args.text) return result('text is required', true);
      notes.push(args.text);
      fs.writeFileSync(NOTES_PATH, JSON.stringify(notes, null, 2));
      return result(`Added note #${notes.length}`);
    }
    default:
      return result(`Unknown tool: ${name}`, true);
  }
}

function handle(message) {
  if (message.id === undefined) return null; // 알림: 답하지 않는다

  const { method, params = {} } = message;
  let result;
  switch (method) {
    case 'initialize':
      result = {
        protocolVersion: params.protocolVersion ?? '2026-07-28',
        capabilities: { tools: {} },
        serverInfo: { name: 'notes', version: '1.0.0' },
      };
      break;
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools: TOOLS };
      break;
    case 'tools/call':
      result = callTool(params.name, params.arguments);
      break;
    default:
      return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${method}` } };
      // -32601: JSON-RPC의 "없는 메서드" 번호
  }
  return { jsonrpc: '2.0', id: message.id, result };
}

http
  .createServer((req, res) => {
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405).end(); // Stream과 MCP Session은 쓰지 않는다
    if (req.headers.origin) return res.writeHead(403).end();
    // 웹 페이지가 브라우저를 통해 보낸 요청(Origin 헤더가 있음)은 거절한다. 악성 사이트가 내 PC의 서버를 부르는 것을 막는다.

    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      console.log(`← ${message.method}${message.id !== undefined ? ` (id ${message.id})` : ' (알림)'}`);

      const response = handle(message);
      if (!response) return res.writeHead(202).end();
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response));
    });
  })
  .listen(PORT, '127.0.0.1', () => console.log(`NotesServer: http://localhost:${PORT}/mcp (끄려면 Ctrl+C)`));
