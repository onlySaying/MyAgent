import { randomUUID } from 'node:crypto';
import type { WebSocket, RawData } from 'ws';
import type { ClientEnvelope, DeviceInfo, ServerEnvelope } from '@myagent/protocol';

export class ClientConnection {
  // WebSocket 연결 하나입니다. 기기 하나(브라우저 탭, iPad, Unity, Unreal)가 연결 하나입니다.

  readonly id = randomUUID();
  private nextSeq = 0;
  // 이 연결에 보낸 메시지 번호. 1부터 올라간다. 클라이언트는 번호가 건너뛰면 놓친 메시지가 있다고 판단한다.

  teammate?: string;
  // Teammate 프로세스의 연결이면 그 이름(교재 18장). 토큰을 확인한 뒤에만 채운다. 화면용 방송(chat.* 등)은 받지 않는다.

  lastSeen = Date.now();

  app?: string; //       hello의 client 값('web', 'mascot', 'bench' …). 표정 판정은 'mascot'이 있을 때만
  local = false; //      서버 PC에서 온 연결(실시간 동기화 C단계). 기기 추가·해제는 이 연결만 할 수 있다
  pairedId?: string; //  밖에서 페어링한 기기로 들어왔으면 그 id. 해제하면 이 연결을 끊는다
  device?: DeviceInfo; // 화면이 hello에서 알려 준 기기(실시간 동기화 B단계). 측정 스크립트·Teammate는 없다
  touchedAt?: number; //  접속 상태 TTL을 마지막으로 늘린 시각

  live = false;
  // 방송을 받을지. hello에 답해 상태를 맞춘 뒤에 켠다. 그 전의 방송은 곧 올 상태 전체(또는 이어받기)에 들어 있다
  // Redis의 실시간 읽기가 재생/스냅숏 끝 번호를 따라잡을 때까지 적용한다.
  liveAfter?: string;
  snapshotTimer?: NodeJS.Timeout; // 게이트웨이(D단계): core의 상태 전체를 기다리는 시간 제한
  pending?: { id: string; type: string; data: unknown }[];
  // 이어받기를 준비하는 동안(Redis에서 읽는 중) 온 방송을 모아 둔다. 다 보낸 뒤 이어서 보낸다
  // 마지막으로 메시지를 받은 시각. 하트비트가 끊긴 연결을 정리할 때 쓴다.

  constructor(
    private readonly socket: WebSocket,
    readonly remote: string,
  ) {}

  get isOpen(): boolean {
    return this.socket.readyState === this.socket.OPEN;
  }

  send<T>(type: string, data?: T, replyTo?: number, eventId?: string): void {
    // Node.js는 한 스레드에서 돌기 때문에(C#과 다른 점) 보내기 순서가 섞이지 않습니다. 잠금이 필요 없습니다.
    if (!this.isOpen) return;
    const envelope: ServerEnvelope<T> = {
      type,
      seq: ++this.nextSeq,
      ...(replyTo !== undefined ? { replyTo } : {}),
      ...(eventId !== undefined ? { eventId } : {}),
      data,
    };
    this.socket.send(JSON.stringify(envelope));
  }

  static parse(raw: RawData): ClientEnvelope | null {
    // 형식이 틀린 메시지는 null. 부르는 쪽이 오류를 알린다.
    try {
      const v = JSON.parse(raw.toString()) as unknown;
      if (v && typeof v === 'object' && typeof (v as ClientEnvelope).type === 'string') return v as ClientEnvelope;
    } catch {
      /* 무시 */
    }
    return null;
  }

  terminate(): void {
    // 닫기 인사 없이 바로 끊는다(서버를 끌 때). 클라이언트는 끊긴 것을 보고 다시 붙는다
    this.socket.terminate();
  }

  close(code = 1000, reason = 'bye'): void {
    if (this.isOpen) this.socket.close(code, reason);
  }
}
