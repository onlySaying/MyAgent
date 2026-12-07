import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createClient } from 'redis';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const count = Number(process.argv[2] ?? 300);
const rounds = Number(process.argv[3] ?? 3);
const output = process.argv[4] ?? 'repeat.json';
const overlap = process.argv[5] === 'overlap';
assert(Number.isInteger(count) && count >= 1 && count <= 500);
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 5);
assert(/^[\w-]+\.json$/.test(output));
const url = new URL(process.env.BENCH_REDIS_URL || 'redis://127.0.0.1:6389/14');
assert(
  url.protocol === 'redis:' &&
    url.hostname === '127.0.0.1' &&
    /^\/[1-9]\d*$/.test(url.pathname),
);
const redis = createClient({
  url: url.href,
  socket: { reconnectStrategy: false },
});
redis.on('error', (e) => console.error(e.message));
const token = randomUUID(),
  gatewayName = 'bench-gw-' + token.slice(0, 18);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noi-sian-ws-'));
const workspace = path.join(dir, 'workspace'),
  home = path.join(dir, 'home');
fs.mkdirSync(path.join(home, '.myagent'), { recursive: true });
fs.mkdirSync(path.join(workspace, '.myagent'), { recursive: true });
fs.writeFileSync(
  path.join(workspace, '.myagent/settings.json'),
  JSON.stringify({
    agents: [
      { id: 'noi', name: '노이' },
      { id: 'sian', name: '시안' },
    ],
    mcpServers: {},
    proactive: { enabled: false },
  }),
);
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  HOST: '127.0.0.1',
  REDIS_URL: url.href,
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
const children = new Set(),
  sockets = new Set();
const entry = path.join(root, 'apps/server/dist/main.js');
const leaseKey = 'bench:ws:owner';
const port = async () => {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const p = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return p;
};
async function until(predicate, label, ms = 60000) {
  const deadline = performance.now() + ms;
  do {
    if (await predicate()) return;
    await sleep(10);
  } while (performance.now() < deadline);
  throw Error('Timeout: ' + label);
}
function launch(role, port, name) {
  const log = fs.openSync(path.join(dir, role + '.log'), 'a');
  const probe =
    "process.on('message', m => { if(m==='usage')process.send({rss:process.memoryUsage.rss(),cpu:process.cpuUsage()}); });";
  const child = fork(
    entry,
    [
      '--role',
      role,
      '--node',
      name,
      '--port',
      String(port),
      '--workspace',
      workspace,
    ],
    {
      cwd: root,
      env,
      windowsHide: true,
      stdio: ['ignore', log, log, 'ipc'],
      execArgv: [
        '--import',
        'data:text/javascript,' + encodeURIComponent(probe),
      ],
    },
  );
  fs.closeSync(log);
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}
async function ready(child, p, name) {
  await until(async () => {
    if (!children.has(child)) throw Error('Server exited: ' + name);
    try {
      const h = await (
        await fetch('http://127.0.0.1:' + p + '/health', {
          signal: AbortSignal.timeout(1500),
        })
      ).json();
      return h.ok && (!name || h.node === name);
    } catch {
      return false;
    }
  }, 'server health');
}
async function kill(child) {
  if (!children.has(child)) return;
  const done = once(child, 'exit');
  child.kill('SIGKILL');
  await done;
}
async function usage(child) {
  const answer = once(child, 'message', { signal: AbortSignal.timeout(10000) });
  child.send('usage');
  return (await answer)[0];
}
function bot(p, device, lastEventId) {
  const ws = new WebSocket('ws://127.0.0.1:' + p + '/ws');
  sockets.add(ws);
  const c = {
    ws,
    device,
    events: [],
    history: 0,
    cursor: lastEventId,
    resumed: false,
    closed: false,
  };
  let seq = 0;
  c.send = (type, data) => ws.send(JSON.stringify({ type, id: ++seq, data }));
  const heartbeat = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) c.send('ping', {});
  }, 20000);
  ws.on('open', () =>
    c.send('hello', {
      client: 'web',
      deviceId: device,
      deviceName: device,
      deviceKind: 'pc',
      lastEventId,
    }),
  );
  ws.on('message', (raw) => {
    const at = performance.now();
    const m = JSON.parse(raw);
    if (m.type === 'welcome') c.resumed = m.data.resumed === true;
    if (m.type === 'chat.history') c.history++;
    if (m.eventId) {
      c.cursor = m.eventId;
      c.events.push({ id: m.eventId, type: m.type, data: m.data, at });
    }
  });
  ws.on('error', (e) => {
    c.error = e.message;
  });
  ws.on('close', () => {
    c.closed = true;
    clearInterval(heartbeat);
    sockets.delete(ws);
  });
  return c;
}
async function command(sender, observer) {
  const start = observer.events.length;
  sender.send('chat.send', { text: '/memory' });
  await until(() => {
    const events = observer.events.slice(start);
    return (
      events.some((e) => e.type === 'chat.system') &&
      events.at(-1)?.type === 'chat.status' &&
      !events.at(-1).data.busy
    );
  }, 'core command');
}
function summary(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const q = (f) =>
    Number(sorted[Math.max(0, Math.ceil(sorted.length * f) - 1)].toFixed(2));
  return {
    n: sorted.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: q(1),
  };
}
const digest = (e) =>
  createHash('sha256')
    .update(JSON.stringify([e.type, e.data]))
    .digest('hex');
const ms = (n) => Math.round(n * 100) / 100;
async function ledger(start, end) {
  const rows = await redis.xRange('room:events', '(' + start, end);
  return rows.map((r) => ({
    id: r.id,
    type: r.message.type,
    data: JSON.parse(r.message.data),
  }));
}
function verify(expected, observed) {
  const hashes = new Map(expected.map((e) => [e.id, digest(e)]));
  const seen = new Set();
  let duplicate = 0,
    unexpected = 0,
    payloadMismatch = 0,
    outOfOrder = 0,
    prev = -1;
  const index = new Map(expected.map((e, i) => [e.id, i]));
  for (const e of observed) {
    if (seen.has(e.id)) duplicate++;
    seen.add(e.id);
    if (!hashes.has(e.id)) {
      unexpected++;
      continue;
    }
    if (hashes.get(e.id) !== digest(e)) payloadMismatch++;
    const i = index.get(e.id);
    if (i < prev) outOfOrder++;
    prev = i;
  }
  return {
    missing: expected.filter((e) => !seen.has(e.id)).length,
    duplicate,
    unexpected,
    payloadMismatch,
    outOfOrder,
  };
}
function aggregate(checks) {
  return Object.fromEntries(
    Object.keys(checks[0]).map((k) => [
      k,
      checks.reduce((sum, c) => sum + c[k], 0),
    ]),
  );
}
const result = {
  host: {
    cpu: os.cpus()[0].model.trim(),
    logicalCPUs: os.cpus().length,
    os: os.release(),
    node: process.version,
  },
  bots: count,
  rounds,
  overlap,
  offlineCommands: 8,
  trials: [],
};
const persist = () =>
  fs.writeFileSync(
    path.join(here, output),
    JSON.stringify(result, null, 2) + '\n',
  );
let reserved = false;
try {
  await redis.connect();
  // Acquire only an empty, explicitly selected benchmark DB. Never flush a database.
  reserved =
    (await redis.eval(
      "if redis.call('DBSIZE')==0 then return redis.call('SET',KEYS[1],ARGV[1]) end return ''",
      { keys: [leaseKey], arguments: [token] },
    )) === 'OK';
  assert(
    reserved,
    'Benchmark database must be empty and exclusively reserved for this run',
  );
  result.redisVersion = (await redis.info('server')).match(
    /redis_version:([^\r\n]+)/,
  )[1];
  const corePort = await port();
  env.MYAGENT_CORE_PORT = String(corePort);
  const core = launch('core', corePort, 'bench-core-' + token);
  await ready(core, corePort);
  const gwPort = await port();
  let gw = launch('gateway', gwPort, gatewayName);
  await ready(gw, gwPort, gatewayName);
  const observer = bot(corePort, 'bench-observer-' + token);
  await until(() => observer.history, 'core initial history');
  let bots = [];
  for (let i = 0; i < count; i += 12) {
    const batch = Array.from({ length: Math.min(12, count - i) }, (_, j) =>
      bot(gwPort, 'bench-' + token + '-' + (i + j)),
    );
    bots.push(...batch);
    await until(() => batch.every((c) => c.history), 'first snapshot');
  }
  const index = await fetch('http://127.0.0.1:' + corePort + '/');
  result.webIndexServed =
    index.ok && (await index.text()).includes('type="module"');
  for (let k = 0; k < rounds; k++) {
    // Check the live fan-out path first and align every applied cursor.
    const offset = observer.events.length;
    for (let n = 0; n < 3; n++) await command(bots[0], observer);
    const live = observer.events.slice(offset),
      last = live.at(-1).id;
    await until(() => bots.every((c) => c.cursor === last), 'all warm cursors');
    const fanout = [];
    for (const b of bots)
      for (const expected of live) {
        const received = b.events.find((e) => e.id === expected.id);
        assert(received && digest(received) === digest(expected));
        fanout.push(received.at - expected.at);
      }
    const cursors = bots.map((c) => ({ device: c.device, cursor: c.cursor }));
    const before = { core: await usage(core), gateway: await usage(gw) };
    const killed = performance.now();
    await kill(gw);
    await until(
      () => bots.every((c) => c.closed),
      'gateway disconnected everyone',
    );
    const offStart = observer.events.length;
    for (let n = 0; n < result.offlineCommands; n++)
      await command(observer, observer);
    const missed = observer.events.slice(offStart);
    let end = missed.at(-1).id;
    await until(
      async () => Boolean((await redis.xRange('room:events', end, end)).length),
      'Redis commit',
    );
    let expected = await ledger(last, end);
    assert.equal(
      expected.filter((e) => e.type === 'chat.system').length,
      result.offlineCommands,
    );
    assert(
      expected.every(
        (e) =>
          ![
            'chat.history',
            'chat.delta',
            'settings.state',
            'presence.state',
          ].includes(e.type),
      ),
      'Unexpected command event types: ' +
        [...new Set(expected.map((e) => e.type))].join(','),
    );
    assert(Object.values(verify(expected, missed)).every((n) => n === 0));
    const restarting = performance.now();
    gw = launch('gateway', gwPort, gatewayName);
    await ready(gw, gwPort, gatewayName);
    const started = performance.now();
    bots = cursors.map((c) => bot(gwPort, c.device, c.cursor));
    const dispatchMs = ms(performance.now() - started);
    let receivingAtCommand = null;
    if (overlap) {
      await until(
        () => bots.some((c) => c.events.some((e) => e.id === end)),
        'first recovering bot',
      );
      receivingAtCommand = bots.filter((c) => c.cursor === end).length;
      assert(
        receivingAtCommand > 0 && receivingAtCommand < count,
        'No overlap observed',
      );
      await command(observer, observer);
      end = observer.cursor;
      await until(
        async () =>
          Boolean((await redis.xRange('room:events', end, end)).length),
        'overlap event commit',
      );
      expected = await ledger(last, end);
      assert(
        Object.values(verify(expected, observer.events.slice(offStart))).every(
          (n) => n === 0,
        ),
      );
    }
    let timeout = false;
    try {
      await until(
        () => bots.every((c) => c.events.some((e) => e.id === end)),
        'last replay frame',
        90000,
      );
    } catch {
      timeout = true;
    }
    const checks = bots.map((c) => verify(expected, c.events));
    const times = bots
      .map((c) => c.events.find((e) => e.id === end)?.at)
      .filter(Number.isFinite);
    const trial = {
      trial: k + 1,
      receivingAtCommand,
      eventsPerBot: expected.length,
      expectedDeliveries: expected.length * count,
      cursor: last,
      end,
      ledger: expected.map((e) => ({
        id: e.id,
        type: e.type,
        sha256: digest(e),
      })),
      recovered: times.length,
      resumed: bots.filter((b) => b.resumed).length,
      snapshots: bots.reduce((n, b) => n + b.history, 0),
      timeout,
      checks: aggregate(checks),
      dispatchMs,
      gatewayBootMs: ms(started - restarting),
      downBeforeRestartMs: ms(restarting - killed),
      replayMs: times.length ? summary(times.map((t) => t - started)) : null,
      outageToLastMs: times.length ? ms(Math.max(...times) - killed) : null,
      liveFanoutVsCoreMs: summary(fanout),
      before,
      after: { core: await usage(core), gateway: await usage(gw) },
    };
    result.trials.push(trial);
    persist();
    assert(
      !timeout &&
        trial.recovered === count &&
        trial.resumed === count &&
        !trial.snapshots &&
        Object.values(trial.checks).every((n) => n === 0),
      'Replay verification failed',
    );
    await command(bots[0], observer);
    const marker = observer.cursor;
    await until(
      () => bots.every((b) => b.cursor === marker),
      'post-recovery live command',
    );
    const tail = await ledger(end, marker);
    assert(
      bots.every((b) =>
        Object.values(verify([...expected, ...tail], b.events)).every(
          (n) => n === 0,
        ),
      ),
    );
    trial.liveAfterRecovery = tail.length * count;
    persist();
    console.log(
      JSON.stringify({
        trial: k + 1,
        recovered: times.length,
        delivery: trial.expectedDeliveries,
        ms: trial.replayMs,
        checks: trial.checks,
      }),
    );
  }
} catch (error) {
  result.error = error.message;
  persist();
  console.error('Local server logs:', dir);
  throw error;
} finally {
  for (const c of [...children]) await kill(c);
  for (const s of sockets) s.terminate();
  if (reserved && (await redis.get(leaseKey)) === token) {
    const keys = [
      leaseKey,
      'room:events',
      'room:events:boot',
      'room:commands',
      'replies:' + gatewayName,
      'presence:bench-observer-' + token,
      ...Array.from(
        { length: count },
        (_, i) => 'presence:bench-' + token + '-' + i,
      ),
    ];
    await redis.del(keys);
  }
  if (redis.isOpen) await redis.close();
}
