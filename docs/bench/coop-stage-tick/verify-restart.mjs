import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)),
  root = path.resolve(here, '../../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coop-crash-')),
  home = path.join(dir, 'profile'),
  workspace = path.join(dir, 'workspace');
for (const base of [home, workspace])
  fs.mkdirSync(path.join(base, '.myagent'), { recursive: true });
const finder = net.createServer().listen(0, '127.0.0.1');
await once(finder, 'listening');
const port = finder.address().port;
await new Promise((resolve) => finder.close(resolve));
const base = 'http://127.0.0.1:' + port;
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  HOST: '127.0.0.1',
  REDIS_URL: 'off',
  TTS_URL: 'http://127.0.0.1:1',
  STT_URL: 'http://127.0.0.1:1',
};
for (const key of [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'MYAGENT_TEAMMATE',
  'MYAGENT_ROLE',
])
  delete env[key];
const log = fs.openSync(path.join(dir, 'server.log'), 'a');
let child, db;
async function start() {
  child = spawn(
    process.execPath,
    [
      path.join(root, 'apps/server/dist/main.js'),
      '--workspace',
      workspace,
      '--port',
      String(port),
    ],
    { env, cwd: root, windowsHide: true, stdio: ['ignore', log, log] },
  );
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw Error('Core failed to start');
    try {
      if ((await fetch(base + '/health')).ok) return;
    } catch {}
    await sleep(50);
  }
  throw Error('Core health timeout');
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}
const api = (route, cookie, body) =>
  fetch(base + '/api/workboard/' + route, {
    method: body ? 'POST' : 'GET',
    headers: {
      cookie: cookie || '',
      'content-type': 'application/json',
      'x-myagent-work': 'board',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
try {
  await start();
  const cookies = [];
  for (const name of ['host', 'guest']) {
    const resp = await api('register', '', { name, password: randomUUID() });
    assert(resp.ok);
    cookies.push(resp.headers.get('set-cookie').split(';')[0]);
  }
  const id = randomUUID(),
    room = async (cookie) =>
      (await (await api('games', cookie)).json()).find((r) => r.id === id);
  assert(
    (await api('games', cookies[0], { id, mode: 'duo', peer: 'guest' })).ok,
  );
  db = new DatabaseSync(path.join(workspace, '.myagent/memory.db'), {
    readOnly: true,
  });
  const row = db.prepare('SELECT state FROM board_games WHERE id=?');
  const saved = () => JSON.parse(row.get(id).state);
  const generation = (await room(cookies[0])).generation;
  const move = (seq, gen) =>
    api('games/' + id + '/input', cookies[0], {
      seq,
      generation: gen,
      controls: { dir: 1, jump: false, down: false },
    });
  let seq = 0;
  for (let i = 0; i < 25; i++) {
    const response = await move(seq, generation);
    assert(response.ok);
    seq = (await response.json()).seq;
    if (saved().noi.seq > 0 && seq > saved().noi.seq) break;
    await sleep(100);
  }
  await stop();
  const durable = saved();
  assert(
    durable.noi.seq > 0 && seq > durable.noi.seq,
    'Test must kill between two checkpoints',
  );
  await start();
  const a = await room(cookies[0]),
    b = await room(cookies[1]);
  assert.deepEqual(a.state, durable);
  assert.equal(b.state.noi.seq, a.state.noi.seq);
  assert.notEqual(a.generation, generation);
  const stale = await move(a.state.noi.seq, generation);
  assert.equal(stale.status, 409);
  const fresh = await move(a.state.noi.seq, a.generation);
  assert(fresh.ok);
  const evidence = {
    lastAcknowledgedSeq: seq,
    sqliteSeq: durable.noi.seq,
    sqliteRevision: durable.revision,
    firstRestoredRevision: a.state.revision,
    hostSeq: a.state.noi.seq,
    guestSeq: b.state.noi.seq,
    previousGenerationStatus: stale.status,
    newGenerationSeq: (await fresh.json()).seq,
  };
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await stop();
  db?.close();
  fs.closeSync(log);
}
