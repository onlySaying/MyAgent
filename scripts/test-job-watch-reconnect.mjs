// From the repo root: node scripts/test-job-watch-reconnect.mjs [output.json]
// Requires the server build, local Redis and an accessible public posting.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createClient } from 'redis';
import WebSocket, { WebSocketServer } from 'ws';
import { startModel } from './fixtures/job-watch-model.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myagent-jobwatch-'));
const work = path.join(temp, 'work');
const profile = path.join(temp, 'profile');
const token = randomUUID();
const device = 'test-watch-' + token;
const input = { action: 'watch', url: process.env.TEST_JOB_URL || 'https://job-boards.greenhouse.io/bluehole/jobs/8511473002', fields: ['deadline', 'required'] };
const command = JSON.stringify({ type: 'chat.send', id: 41, data: { text: '@시안 ' + input.url + ' 이 채용공고 마감과 자격 요건 변경 알림을 등록해줘.' } });
const sha = s => createHash('sha256').update(s).digest('hex');
const redis = createClient({ url: 'redis://127.0.0.1:6379', socket: { reconnectStrategy: false, connectTimeout: 2500 } });
redis.on('error', () => {});
const children = [], sockets = [], nodes = {}, trace = [];
let proxy, model, db, leased = false, index, fatal, start;
const mark = (event, data) => {
  const row = { ms: Math.round(performance.now() - start), event, ...data };
  trace.push(row);
  console.log(JSON.stringify(row));
};
async function until(label, test, timeout = 20000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    if (fatal) throw fatal;
    const result = await test();
    if (result) return result;
    await sleep(10);
  }
  throw Error('Timed out: ' + label);
}
async function takePort() {
  const probe = net.createServer();
  await new Promise((r, j) => probe.once('error', j).listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  return port;
}
async function launch(name, role, env) {
  const port = await takePort();
  const logFile = path.join(temp, name + '.log');
  const fd = fs.openSync(logFile, 'w');
  const child = spawn(process.execPath, [path.join(repo, 'apps/server/dist/main.js'), '--workspace', work, '--port', String(port), '--node', name, ...(role === 'gateway' ? ['--role', role] : [])],
    { cwd: repo, env, stdio: ['ignore', fd, fd], windowsHide: true });
  children.push(child);
  fs.closeSync(fd);
  await until(name + ' health', async () => {
    if (child.exitCode !== null) throw Error(name + ' exited (' + child.exitCode + ')');
    try { return (await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(800) })).ok; } catch { return false; }
  });
  nodes[name] = port;
}
function openSocket(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
  sockets.push(ws);
  ws.on('error', e => { fatal ??= e; });
  return ws;
}
function client(port, id, lastEventId, onMessage) {
  const ws = openSocket(port);
  const c = { ws, got: [] };
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', id: 1, data: { client: 'web', deviceKind: 'pc', deviceId: id, deviceName: 'job-watch-test', lastEventId } })));
  ws.on('message', bytes => {
    const m = JSON.parse(bytes);
    c.got.push(m);
    try { onMessage?.(m, ws); } catch (e) { fatal = e; }
  });
  ws.on('close', code => { c.closeCode = code; });
  return c;
}
const isToolEnd = m => m.type === 'chat.tool' && m.data.phase === 'end' && m.data.name === 'job_postings';
function resultId(m) {
  assert.ok(!m.data.isError, m.data.result);
  const result = JSON.parse(m.data.result);
  assert.equal(result.url, input.url);
  assert.deepEqual(result.fields, input.fields);
  return result.id;
}
function snapshot() {
  const count = db.prepare('SELECT count(*) AS n FROM job_watches').get().n;
  const watch = db.prepare('SELECT id,revision FROM job_watches WHERE url=?').get(input.url);
  return { count, ...(watch || {}) };
}

try {
  await redis.connect();
  const version = (await redis.info('server')).match(/redis_version:([^\r\n]+)/)[1];
  for (let i = 15; i > 0; i--) {
    await redis.select(i);
    if (await redis.dbSize() === 0 && await redis.set('test:jobwatch:lease', token, { NX: true, EX: 300 })) {
      index = i;
      leased = true;
      break;
    }
  }
  assert.ok(leased, 'No available empty Redis test DB');
  for (const dir of [work, profile]) fs.mkdirSync(path.join(dir, '.myagent'), { recursive: true });
  fs.writeFileSync(path.join(work, '.myagent/settings.json'), JSON.stringify({
    agents: [{ id: 'noi', name: '노이' }, { id: 'sian', name: '시안' }], mcpServers: {}, proactive: { enabled: false }, riskCheck: false, director: { style: 'economy' },
  }));
  model = await startModel(input);
  const env = { ...process.env, USERPROFILE: profile, HOME: profile, MYAGENT_WORKSPACE: work, HOST: '127.0.0.1',
    REDIS_URL: 'redis://127.0.0.1:6379/' + index, ANTHROPIC_API_KEY: 'sk-ant-api03-test-only', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + model.address().port };
  for (const key of ['ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','MYAGENT_TEAMMATE']) delete env[key];
  fs.writeFileSync(path.join(profile, '.myagent/AuthConfig.json'), JSON.stringify({ claude_api_key: env.ANTHROPIC_API_KEY }));
  await launch('core', 'core', env);
  await launch('gw1', 'gateway', env);
  await launch('gw2', 'gateway', env);
  db = new DatabaseSync(path.join(work, '.myagent/memory.db'), { readOnly: true });

  // Hold every server-to-client frame after the first send. The observer can approve
  // the actual tool and see the commit, but cannot acknowledge anything for this client.
  proxy = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r, j) => proxy.once('listening', r).once('error', j));
  const held = [];
  let armed = false, downstream, upstream;
  proxy.on('connection', down => {
    downstream = down;
    sockets.push(down);
    upstream = openSocket(nodes.gw1);
    const pending = [];
    down.on('message', bytes => {
      const raw = bytes.toString();
      if (raw === command) armed = true;
      if (upstream.readyState === WebSocket.OPEN) upstream.send(raw);
      else pending.push(raw);
    });
    upstream.on('open', () => pending.forEach(raw => upstream.send(raw)));
    upstream.on('message', bytes => {
      if (armed) held.push(JSON.parse(bytes));
      else if (down.readyState === WebSocket.OPEN) down.send(bytes.toString());
    });
  });
  const approvals = new Set();
  const observer = client(nodes.core, device + '-observer', undefined, (m, ws) => {
    if (m.type !== 'permission.request') return;
    assert.equal(m.data.name, 'job_postings');
    assert.deepEqual(JSON.parse(m.data.input), input);
    approvals.add(m.data.toolUseId);
    ws.send(JSON.stringify({ type: 'permission.decide', id: 10 + approvals.size, data: { toolUseId: m.data.toolUseId, decision: 'allow' } }));
  });
  const first = client(proxy.address().port, device);
  await until('initial state on both sockets', () => [observer, first].every(c => c.got.some(m => m.type === 'chat.history')));
  observer.ws.send(JSON.stringify({ type: 'chat.send', id: 2, data: { text: '/memory' } }));
  await until('initial replay cursor', () => first.got.some(m => m.type === 'chat.system' && m.eventId));
  const cursor = first.got.filter(m => m.eventId).at(-1).eventId;
  const firstGateway = await (await fetch('http://127.0.0.1:' + nodes.gw1 + '/health')).json();
  assert.equal(firstGateway.node, 'gw1');
  const before = snapshot();
  assert.equal(before.count, 0);
  start = performance.now();
  mark('initial', { ...before, cursor });
  const firstIndex = first.got.length;
  first.ws.send(command);
  mark('sent', { gateway: 'gw1', sha256: sha(command) });
  const firstEnd = await until('committed tool result at GW1 relay', () => held.find(isToolEnd));
  const id = resultId(firstEnd);
  const saved = snapshot();
  assert.equal(saved.id, id);
  assert.equal(saved.count, 1);
  mark('committed_before_disconnect', { ...saved, eventId: firstEnd.eventId, toolUseId: firstEnd.data.toolUseId });
  downstream.terminate();
  upstream.terminate();
  await until('abrupt close', () => first.closeCode);
  assert.equal(first.closeCode, 1006);
  const received = first.got.slice(firstIndex).filter(m => m.type === 'chat.tool' || m.type === 'chat.turnEnd' || m.type === 'chat.delta');
  assert.equal(received.length, 0);
  mark('disconnected', { gateway: 'gw1', closeCode: first.closeCode, resultFramesAtClient: received.length, heldFirstResult: true });
  const second = client(nodes.gw2, device, cursor);
  const welcome = await until('GW2 resumed', () => second.got.find(m => m.type === 'welcome'));
  assert.ok(welcome.data.resumed && welcome.data.replayed > 0);
  assert.ok(welcome.data.server.endsWith('/gw2'));
  mark('resumed', { gateway: 'gw2', ...welcome.data });
  second.ws.send(command);
  mark('resent', { gateway: 'gw2', sha256: sha(command) });
  const retry = await until('new retry result on GW2', () => second.got.find(m => isToolEnd(m) && m.data.toolUseId !== firstEnd.data.toolUseId));
  assert.equal(resultId(retry), id);
  assert.notEqual(retry.data.messageId, firstEnd.data.messageId);
  assert.notEqual(retry.eventId, firstEnd.eventId);
  await until('retry settles', () => second.got.some(m => m.type === 'chat.turnEnd' && m.data.messageId === retry.data.messageId) || second.got.slice(second.got.indexOf(retry) + 1).some(m => m.type === 'chat.status' && !m.data.busy));
  assert.ok(second.got.some(m => m.eventId === firstEnd.eventId && isToolEnd(m)), 'replay missing original completion');
  assert.equal(observer.got.filter(isToolEnd).length, 2);
  const final = snapshot();
  assert.equal(final.count, 1);
  assert.equal(final.id, id);
  const stream = (await redis.xRange('room:commands', '-', '+')).filter(e => e.message.msg === command)
    .map(e => ({ streamId: e.id, gateway: e.message.node, deviceId: JSON.parse(e.message.meta).device?.id, sha256: sha(e.message.msg) }));
  assert.deepEqual(stream.map(m => m.gateway), ['gw1','gw2']);
  assert.ok(stream.every(m => m.deviceId === device));
  mark('verified', { ...final, eventId: retry.eventId, toolUseId: retry.data.toolUseId, observedExecutions: 2 });
  const proof = { recordedAt: new Date().toISOString(), redisVersion: version, redisDb: index, nodes, posting: input.url, fields: input.fields,
    postingTitle: JSON.parse(firstEnd.data.result).title, model: 'local deterministic tool selection', tool: 'real job_postings', storage: 'SQLite', delivery: 'WebSocket + Redis Streams', approvals: approvals.size, stream, trace };
  if (process.argv[2]) fs.writeFileSync(path.resolve(process.argv[2]), JSON.stringify(proof, null, 2) + '\n');
  console.log('PASS');
} catch (e) {
  console.error(e);
  console.error('Test node logs:', temp);
  const logFile = path.join(temp, 'core.log');
  if (fs.existsSync(logFile)) console.error(fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-20).join('\n'));
  process.exitCode = 1;
} finally {
  for (const ws of sockets) ws.terminate();
  proxy?.close();
  model?.closeAllConnections();
  model?.close();
  db?.close();
  await Promise.all(children.map(p => new Promise(resolve => {
    if (p.exitCode !== null || p.signalCode) return resolve();
    p.once('exit', resolve);
    p.kill();
  })));
  if (leased && await redis.get('test:jobwatch:lease') === token) {
    await redis.del(['room:events','room:events:boot','room:commands','replies:gw1','replies:gw2','presence:' + device,'presence:' + device + '-observer','test:jobwatch:lease']);
  }
  if (redis.isOpen) await redis.close();
  if (!process.exitCode && path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('myagent-jobwatch-')) {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

