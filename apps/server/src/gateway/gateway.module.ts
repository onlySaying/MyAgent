import { Controller, Get, Module } from '@nestjs/common';
import { AgentSettings } from '../core/agent-settings.js';
import { Runtime } from '../core/runtime.js';
import { DeviceAuth } from '../auth/device-auth.service.js';
import { ImageController, ImageStore } from '../image/image-store.service.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { MemoryRepository } from '../memory/memory-repository.service.js';
import { PRESENCE_STORE, RedisPresenceStore } from '../presence/presence-store.js';
import { PresenceService } from '../presence/presence.service.js';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { EVENT_BUS } from '../realtime/event-bus.js';
import { REDIS, connectRedis, redisUrl, type RedisClient } from '../realtime/redis-client.js';
import { GatewayLink } from './gateway-link.service.js';
import { GatewayServer } from './gateway.server.js';
import { RedisEventReader } from './redis-event-reader.js';

// 게이트웨이 노드의 모듈입니다. (실시간 동기화 D단계)
// 노이·시안(AgentRunner, Model, Tool, MCP …)은 하나도 없습니다. 연결을 받고, Redis로 core와 이어 줄 뿐입니다.
// 게임 서버의 "게이트웨이(접속) 서버 / 게임 로직 서버" 분리와 같은 구조입니다.

@Controller()
class GatewayHealthController {
  constructor(private readonly hub: ConnectionHub) {}

  @Get('health')
  health() {
    return { ok: true, role: 'gateway', node: Runtime.node, clients: this.hub.count };
  }
}

@Module({
  controllers: [GatewayHealthController, ImageController],
  providers: [
    { provide: AgentSettings, useFactory: () => AgentSettings.load() },
    {
      // 게이트웨이는 Redis 없이는 할 일이 없다(core와 이어 줄 길이 Redis뿐). 붙지 못하면 켜지 않는다
      provide: REDIS,
      useFactory: async (settings: AgentSettings): Promise<RedisClient> => {
        const url = redisUrl(settings.data.redis?.url);
        if (!url) throw new Error('게이트웨이는 Redis가 있어야 합니다. settings.json의 redis.url을 적어 주세요.');
        return connectRedis(url);
      },
      inject: [AgentSettings],
    },
    { provide: EVENT_BUS, useFactory: (redis: RedisClient) => new RedisEventReader(redis), inject: [REDIS] },
    { provide: PRESENCE_STORE, useFactory: (redis: RedisClient) => new RedisPresenceStore(redis), inject: [REDIS] },
    MemoryDb, //          읽기 전용(기기 쿠키 확인, 이미지)
    MemoryRepository,
    DeviceAuth,
    ImageStore,
    ConnectionHub,
    PresenceService,
    GatewayLink,
    GatewayServer,
  ],
})
export class GatewayModule {}
