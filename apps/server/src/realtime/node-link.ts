// core ↔ 게이트웨이가 Redis로 주고받는 모양입니다. (실시간 동기화 D단계, docs/design/realtime-redis.md 3절)
//
//   게이트웨이 → core : XADD room:commands * node <게이트웨이> conn <연결 id> msg <ClientEnvelope JSON> meta <연결 정보 JSON>
//                       core는 소비자 그룹(core)으로 XREADGROUP → 처리 → XACK
//   core → 게이트웨이 : XADD replies:<게이트웨이> * conn <연결 id> type … data … replyTo … (그 요청에만 가는 답)
//   방 이벤트         : room:events (core만 쓰고, 게이트웨이는 XREAD로 읽기만)
//
// 왜 요청은 소비자 그룹인가: core가 잠깐 죽었다 살아나도 처리 안 된 요청(XACK 안 된 것)이 Stream에 남는다.
// 게이트웨이가 여럿이어도 요청은 core 한 곳에서 순서대로 처리된다.

import type { DeviceInfo } from '@myagent/protocol';

export const COMMANDS_KEY = 'room:commands';
export const COMMANDS_GROUP = 'core';
export const repliesKey = (node: string) => `replies:${node}`;
export const SNAPSHOT = 'gateway.snapshot'; // 게이트웨이가 처음 붙은 기기를 위해 core에게 상태 전체를 달라고 하는 요청

export interface ClientMeta {
  local: boolean;
  pairedId?: string;
  device?: DeviceInfo;
}

export interface ReplyFields {
  conn: string;
  type: string;
  data: string; //   JSON
  replyTo?: string;
  eventId?: string;
  close?: string; // 있으면 이 연결을 그 코드로 닫는다(기기 해제 등)
}
