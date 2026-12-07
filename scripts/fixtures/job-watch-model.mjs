import http from 'node:http';
import { randomUUID } from 'node:crypto';

// Only language-model inference is substituted. Tool approval, page fetch, storage,
// gateway traffic and replay all go through the normal server.
export async function startModel(input) {
  const server = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (req.url.includes('/count_tokens')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ input_tokens: 120 }));
      }
      // The server may append a separate user-role time/context message after the command.
      const last = body.messages.filter(m => m.role === 'user').map(m => m.content).findLast(content =>
        JSON.stringify(content).includes(input.url) || (Array.isArray(content) && content.some(b => b.type === 'tool_result')));
      const receivedResult = Array.isArray(last) && last.some(b => b.type === 'tool_result');
      const chooseTool = body.tools?.some(t => t.name === 'job_postings') && last !== undefined && !receivedResult;
      const helperText = JSON.stringify(body.messages).includes('Pick the facial expression') ? '{"expression":"neutral"}' : 'USER';
      const message = {
        id: 'msg_' + randomUUID(), type: 'message', role: 'assistant', model: body.model,
        content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 0 },
      };
      const block = chooseTool ? { type: 'tool_use', id: 'toolu_' + randomUUID(), name: 'job_postings', input: {} } :
        { type: 'text', text: '' };
      const delta = chooseTool ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } :
        { type: 'text_delta', text: receivedResult ? '등록 결과를 확인했어요.' : helperText };
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const event = (type, data = {}) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n');
      event('message_start', { message });
      event('content_block_start', { index: 0, content_block: block });
      event('content_block_delta', { index: 0, delta });
      event('content_block_stop', { index: 0 });
      event('message_delta', { delta: { stop_reason: chooseTool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } });
      event('message_stop');
      res.end();
    } catch {
      res.writeHead(400).end();
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server;
}

