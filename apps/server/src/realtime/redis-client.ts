import { Logger } from '@nestjs/common';
import { createClient } from 'redis';

// Redis 연결 하나를 서버 전체가 함께 씁니다(방 이벤트, 접속 상태). 없으면 null이고, 쓰는 쪽이 메모리 구현으로 대신합니다.
//   settings.json redis.url, 환경 변수 REDIS_URL이 있으면 그것(REDIS_URL=off면 끔)
//   Teammate 프로세스는 일회용이라 Redis를 쓰지 않는다(방도 따로라 같은 키에 쓰면 안 된다)

export type RedisClient = ReturnType<typeof createClient>;
export const REDIS = Symbol('REDIS');

export function redisUrl(settingsUrl: string | undefined): string | undefined {
  const env = process.env.REDIS_URL;
  return env === 'off' ? undefined : (env ?? settingsUrl);
}

export async function connectRedis(url: string): Promise<RedisClient> {
  let connectedOnce = false;
  const client = createClient({
    url,
    disableOfflineQueue: true, // 끊겨 있는 동안의 명령은 쌓아 두지 않고 바로 실패시킨다(기록에 구멍이 났다고 알 수 있게)
    socket: {
      connectTimeout: 1500,
      // 한 번 붙은 뒤 끊기면 계속 다시 붙는다. 하지만 처음부터 안 붙으면 바로 포기한다(→ 메모리로 대신).
      // 처음에도 다시 시도하게 두었더니 Docker가 꺼진 채 PC를 켜면 connect()가 끝나지 않아 서버가 아예 켜지지 않았다
      reconnectStrategy: (n) => (connectedOnce ? Math.min(n * 500, 5000) : new Error('Redis에 처음부터 붙지 못했습니다')),
    },
  });
  client.on('error', () => undefined); // 오류는 쓰는 쪽(EventBus 등)이 자기 리스너로 기록한다. 리스너가 없으면 Node가 프로세스를 죽인다
  await client.connect();
  connectedOnce = true;
  return client;
}

export async function createRedis(settingsUrl: string | undefined, isTeammate: boolean): Promise<RedisClient | null> {
  const log = new Logger('Redis');
  const url = redisUrl(settingsUrl);
  if (!url || isTeammate) return null;
  try {
    const client = await connectRedis(url);
    log.log(`연결됨: ${url}`);
    return client;
  } catch (e) {
    log.warn(`${url}에 붙지 못했습니다: ${(e as Error).message}. 서버 메모리로 대신합니다(docker compose up -d로 켤 수 있습니다).`);
    return null;
  }
}
