import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { MessageType, type ChatHistoryData, type ClientEnvelope, type DeviceInfo } from '@myagent/protocol';
import { AgentRunner } from '../agent/agent-runner.service.js';
import { ConnectionHub } from './connection-hub.service.js';
import { Runtime } from '../core/runtime.js';
import { REDIS, type RedisClient } from './redis-client.js';
import { MessageRouter, type ClientLike } from './message-router.service.js';
import { COMMANDS_GROUP, COMMANDS_KEY, repliesKey, SNAPSHOT, type ClientMeta, type ReplyFields } from './node-link.js';

// core 쪽: 게이트웨이들이 넘긴 요청을 받아 처리합니다. (실시간 동기화 D단계)
//
//   XREADGROUP GROUP core <소비자> BLOCK 5000 STREAMS room:commands >
//   → MessageRouter.handle(가짜 연결, 메시지) → XACK
//
// "가짜 연결"(RemoteClient)은 MessageRouter가 보기에는 보통 연결과 같다. send()를 부르면 Redis의 replies:<게이트웨이>로 간다.
// 그래서 MessageRouter는 요청이 이 노드에서 왔는지 게이트웨이에서 왔는지 모른다. 방송은 원래대로 room:events로 간다.

type StreamReply = { messages: { id: string; message: Record<string, string> }[] }[] | null; // node-redis의 XREAD 답 모양(타입이 느슨해서 좁힌다)

class RemoteClient implements ClientLike {
  readonly teammate = undefined;

  constructor(
    private readonly redis: RedisClient,
    private readonly node: string,
    readonly id: string,
    readonly local: boolean,
    readonly pairedId: string | undefined,
    readonly device: DeviceInfo | undefined,
  ) {}

  send<T>(type: string, data?: T, replyTo?: number, eventId?: string): void {
    const f: ReplyFields = { conn: this.id, type, data: JSON.stringify(data ?? null) };
    if (replyTo !== undefined) f.replyTo = String(replyTo);
    if (eventId !== undefined) f.eventId = eventId;
    this.push(f);
  }

  close(code = 1000): void {
    this.push({ conn: this.id, type: '', data: 'null', close: String(code) });
  }

  private push(f: ReplyFields): void {
    void this.redis
      .xAdd(repliesKey(this.node), '*', { ...f }, { TRIM: { strategy: 'MAXLEN', strategyModifier: '~', threshold: 1000 } })
      .catch(() => undefined);
  }
}

@Injectable()
export class CommandConsumer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(CommandConsumer.name);
  private reader?: RedisClient;
  private stopped = false;

  constructor(
    @Inject(REDIS) private readonly redis: RedisClient | null,
    private readonly router: MessageRouter,
    private readonly runner: AgentRunner,
    private readonly hub: ConnectionHub,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.redis || Runtime.role !== 'core' || Runtime.isTeammate) return;
    try {
      await this.redis.xGroupCreate(COMMANDS_KEY, COMMANDS_GROUP, '$', { MKSTREAM: true });
    } catch (e) {
      if (!String((e as Error).message).includes('BUSYGROUP')) throw e; // 이미 있으면 그대로 쓴다
    }
    // XREADGROUP BLOCK 중에는 그 연결로 다른 명령을 못 보낸다. 읽기 전용 연결을 따로 연다
    this.reader = this.redis.duplicate();
    this.reader.on('error', () => undefined);
    await this.reader.connect();
    void this.loop();
    this.hub.broadcast<ChatHistoryData>(MessageType.ChatHistory, this.runner.history());
    // core가 다시 켜졌다. 게이트웨이에 붙어 있던 기기는 연결이 안 끊겨서, 죽기 직전 잃은 답 조각이 화면에 남아 있을 수 있다.
    // 지금 대화방 스냅숏을 방 이벤트로 한 번 흘려 모든 노드의 화면을 맞춘다
    this.log.log('게이트웨이 요청 대기: room:commands (소비자 그룹 core)');
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    this.reader?.destroy(); // BLOCK으로 기다리는 연결은 close()가 명령이 끝날 때까지(최대 5초) 기다린다. 바로 끊는다
  }

  private async loop(): Promise<void> {
    // 처음에는 '0'으로 이전에 받고 XACK하지 못한 것(core가 죽기 직전 받은 것)부터, 그다음 '>'로 새것
    let id = '0';
    while (!this.stopped) {
      try {
        const res = await this.reader!.xReadGroup(COMMANDS_GROUP, 'core-1', { key: COMMANDS_KEY, id }, { BLOCK: 5000, COUNT: 50 });
        const msgs = (res as unknown as StreamReply)?.[0]?.messages ?? [];
        if (id === '0' && msgs.length === 0) id = '>';
        for (const m of msgs) {
          this.handle(m.message as Record<string, string>);
          await this.redis!.xAck(COMMANDS_KEY, COMMANDS_GROUP, m.id);
        }
      } catch (e) {
        if (this.stopped) return;
        this.log.warn(`요청 읽기 실패: ${(e as Error).message}. 1초 뒤 다시 합니다.`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  private handle(f: Record<string, string>): void {
    let msg: ClientEnvelope;
    let meta: ClientMeta;
    try {
      msg = JSON.parse(f.msg) as ClientEnvelope;
      meta = JSON.parse(f.meta) as ClientMeta;
    } catch {
      return;
    }
    const client = new RemoteClient(this.redis!, f.node, f.conn, meta.local, meta.pairedId, meta.device);
    if (msg.type === SNAPSHOT) return this.router.snapshot(client, msg.id);
    this.router.handle(client, msg);
  }
}
