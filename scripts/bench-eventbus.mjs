// 방 이벤트 기록 비용 측정 (실시간 동기화 A단계)
// 사용법: npm run build 후 node scripts/bench-eventbus.mjs
//   답 조각(chat.delta) N개를 같은 틱에 몰아서 append → 이벤트 루프를 얼마나 막는지(동기 시간)
//   Redis는 그 뒤 모두 Stream에 들어갈 때까지(XLEN 확인) 걸린 시간, 이어받기(since) 시간도 잰다
// 실제 서버의 room:events는 건드리지 않고 bench:events를 쓴다.

import { MemoryEventBus } from '../apps/server/dist/realtime/event-bus.js';
import { RedisEventBus } from '../apps/server/dist/realtime/redis-event-bus.js';
import { createClient } from 'redis';

const URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const KEY = 'bench:events';
const delta = (i) => ({ agentId: 'noi', messageId: 'm1', kind: 'text', text: `조각${i} ` });

async function run(name, bus, n, flushed) {
  const first = bus.lastId;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) bus.append('chat.delta', delta(i));
  const sync = performance.now() - t0;
  await flushed();
  const all = performance.now() - t0;
  const t1 = performance.now();
  const got = await bus.since(first);
  const read = performance.now() - t1;
  console.log(
    `${name.padEnd(6)} N=${String(n).padStart(5)}  append(동기) ${sync.toFixed(2).padStart(7)}ms  ` +
      `저장 완료 ${all.toFixed(2).padStart(7)}ms  이어받기 읽기 ${read.toFixed(2).padStart(7)}ms (${got?.length ?? 'null'}개)`,
  );
}

const admin = createClient({ url: URL });
await admin.connect();

for (const n of [100, 1000, 4000]) {
  const mem = new MemoryEventBus();
  mem.append('chat.status', {}); // 기준 번호
  await run('memory', mem, n, async () => {});

  await admin.del(KEY);
  const redis = await RedisEventBus.connect(URL, KEY);
  redis.append('chat.status', {});
  const target = n + 1;
  await run('redis', redis, n, async () => {
    while ((await admin.xLen(KEY)) < target) await new Promise((r) => setTimeout(r, 1));
  });
  await redis.close();
}
console.log(`Stream ${KEY} 메모리: ${(await admin.memoryUsage(KEY)).toLocaleString()} B (항목 ${await admin.xLen(KEY)}개)`);
await admin.del(KEY);
await admin.close();
