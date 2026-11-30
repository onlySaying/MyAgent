import { Injectable, Logger } from '@nestjs/common';
import { MessageType, type MascotAffinityData } from '@myagent/protocol';
import { ConnectionHub } from '../realtime/connection-hub.service.js';
import { MemoryRepository } from './memory-repository.service.js';

// 호감도입니다. (꼬미의 호감도 6단계를 노이·시안에 맞게)
//   - 쓰다듬기(마스코트) +2, 그날 처음 대화하면 +5(함께한 날). 점수가 쌓이면 1~6단계
//   - 단계가 오르면 화면에 알리고, 노이·시안의 대화 중간 메모(CharacterNotes)에 지금 단계를 적는다.
//     그래서 같은 캐릭터라도 친해질수록 말투가 조금씩 풀린다(정해진 대사를 여는 꼬미와 다른 점)
// 저장은 SQLite(오래 남겨야 하는 데이터라 Redis가 아니다).

const LEVELS = [0, 20, 60, 150, 300, 600]; // 이 점수 이상이면 1·2·3·4·5·6단계
export const LEVEL_NAMES = ['낯가림', '익숙해짐', '친함', '믿음', '각별함', '가족'];

@Injectable()
export class AffinityService {
  private readonly log = new Logger(AffinityService.name);

  constructor(
    private readonly repo: MemoryRepository,
    private readonly hub: ConnectionHub,
  ) {}

  level(points: number): number {
    let l = 1;
    for (let i = 0; i < LEVELS.length; i++) if (points >= LEVELS[i]) l = i + 1;
    return l;
  }

  get(agentId: string): { points: number; days: number; pets: number; level: number } {
    const r = this.repo.affinity(agentId);
    return { ...r, level: this.level(r.points) };
  }

  pet(agentId: string): void {
    this.add(agentId, 2, { pet: true });
  }

  talked(agentIds: string[]): void {
    // 주인님이 말을 걸었다. 오늘 처음이면 함께한 날 +1, 점수 +5
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    for (const id of agentIds) if (this.repo.affinity(id).lastDay !== today) this.add(id, 5, { day: today });
  }

  private add(agentId: string, points: number, how: { pet?: boolean; day?: string }): void {
    const before = this.get(agentId);
    this.repo.addAffinity(agentId, points, how);
    const after = this.get(agentId);
    const leveledUp = after.level > before.level;
    this.hub.broadcast<MascotAffinityData>(MessageType.MascotAffinity, { agentId, level: after.level, points: after.points, leveledUp });
    if (leveledUp) this.log.log(`호감도: ${agentId} ${after.level}단계(${LEVEL_NAMES[after.level - 1]})`);
  }
}
