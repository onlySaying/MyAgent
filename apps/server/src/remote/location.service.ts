import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MessageType, type LocationRequestData, type LocationResponseData } from '@myagent/protocol';
import { ConnectionHub } from '../realtime/connection-hub.service.js';

// 주인님의 지금 위치입니다. (동선 정리의 출발점, 근처 찾기)
// 노이·시안이 필요할 때 서버가 켜져 있는 화면(이 PC·페어링한 기기)에 location.request를 보내고,
// 화면은 브라우저 위치 기능으로 바로 답한다. 브라우저 허락은 처음 한 번만(그 뒤로는 묻지 않는다). 주인님을 거치지 않는다.
//
// 여러 화면이 답하면 가장 정확한 것(보통 휴대폰 GPS, PC는 와이파이·IP라 수 km 오차)을 쓴다.
//   100m 안으로 정확한 답이 오면 바로, 아니면 최대 6초 기다렸다가 받은 것 중 가장 정확한 것
// 위치는 메모리에만 잠깐(3분) 둔다. 파일·대화 기록에 남기지 않는다.

const WAIT_MS = 10_000; // 휴대폰 GPS는 처음 잡을 때 몇 초 걸린다(5초로는 PC의 대략적인 위치만 오던 일이 있었다)
const GOOD_M = 100;
const CACHE_MS = 3 * 60_000;

export interface Here {
  lat: number;
  lng: number;
  accuracy: number;
  device?: string; // 답한 화면(기기 이름)
}

@Injectable()
export class LocationService {
  private readonly log = new Logger(LocationService.name);
  private readonly waiting = new Map<string, (r: LocationResponseData, device?: string) => void>();
  private last?: Here & { at: number };

  constructor(private readonly hub: ConnectionHub) {}

  async current(): Promise<Here | string> {
    if (this.last && Date.now() - this.last.at < CACHE_MS) return this.last;
    const targets = [...this.hub.all()].filter((c) => c.device && (c.local || c.pairedId));
    if (!targets.length) return '켜져 있는 화면이 없어 위치를 받을 수 없습니다.';
    const requestId = randomUUID();
    const got: Here[] = [];
    const errors: string[] = [];
    await new Promise<void>((resolve) => {
      let left = targets.length;
      const timer = setTimeout(resolve, WAIT_MS);
      this.waiting.set(requestId, (r, device) => {
        if (typeof r.lat === 'number' && typeof r.lng === 'number') got.push({ lat: r.lat, lng: r.lng, accuracy: r.accuracy ?? 99_999, device });
        else if (r.error) errors.push(`${device ?? '화면'}: ${r.error}`);
        left--;
        if (got.some((g) => g.accuracy <= GOOD_M) || left <= 0) {
          clearTimeout(timer);
          resolve();
        }
      });
      for (const c of targets) c.send<LocationRequestData>(MessageType.LocationRequest, { requestId });
    });
    this.waiting.delete(requestId);
    if (!got.length) return `위치를 받지 못했습니다${errors.length ? `(${[...new Set(errors)].join(', ')})` : ''}. 휴대폰 화면에서 위치 허락이 켜져 있는지 확인이 필요합니다.`;
    const best = got.sort((a, b) => a.accuracy - b.accuracy)[0];
    this.last = { ...best, at: Date.now() };
    this.log.log(`위치 받음(${best.device ?? '화면'}, 오차 약 ${Math.round(best.accuracy)}m, 답한 화면 ${got.length}개${errors.length ? `, 못 준 화면: ${errors.join(' / ')}` : ''})`);
    return best;
  }

  resolve(r: LocationResponseData, device?: string): void {
    this.waiting.get(r.requestId)?.(r, device);
  }
}
