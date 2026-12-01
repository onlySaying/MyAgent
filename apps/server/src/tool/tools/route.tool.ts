import { Controller, Get, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { AgentSession } from '../../agent/agent-session.service.js';
import { AgentPaths } from '../../core/agent-paths.js';
import { LocationService } from '../../remote/location.service.js';
import { AgentTool, ToolResult } from '../agent-tool.js';

// 동선 정리입니다. 카카오 API(장소 검색 + 카카오모빌리티 자동차 길찾기)를 부른다.
//   place: 장소 이름·주소 → 정확한 주소와 좌표
//   plan : 장소 여러 곳을 순서대로(오늘 일정의 장소 등) → 구간마다 거리, 차로 걸리는 시간, 택시비 예상
// 대중교통·도보 경로는 카카오가 공개 API로 주지 않아서 없다(차 기준 시간만. 대중교통은 대략 1.5~2배라고 안내).
//
// 키: ~/.myagent/kakao.json {"restApiKey": "…"} (저장소 밖. 주인님이 직접 넣는다)
// 장소 이름이 카카오로 나간다(일정 장소). 바꾸는 것은 없어서 read로 둔다.

const Input = z.object({
  action: z.enum(['place', 'plan']),
  query: z.string().optional().describe('place: place name or address, e.g. "강남역", "판교 카카오", or a category like "카페" with near=true'),
  near: z.boolean().optional().describe(`place: search around the user's current location (e.g. "근처 카페"). Returns up to 5 nearest`),
  stops: z.array(z.string()).optional().describe(`plan: 2+ places in visiting order, e.g. ["현재 위치", "강남역", "판교역"]. "현재 위치" = the user's location right now (fetched automatically)`),
});

const KEY_FILE = path.join(AgentPaths.userConfigDir, 'kakao.json');
// 지도 카드용 경로 파일(~/.myagent/routes/{id}.json → /routes/{id}.json). 최근 50개만 둔다
export const ROUTE_DIR = path.join(os.homedir(), '.myagent', 'routes');

interface Spot {
  name: string;
  address: string;
  x: string;
  y: string;
}

@Injectable()
export class RouteTool extends AgentTool<typeof Input> {
  readonly name = 'route';
  readonly kind = 'read' as const;
  readonly description = `Korean maps (Kakao). Plans travel between places.
- action "place": look up a place/address → exact address.
- action "plan": stops in order (2 or more) → for each leg: driving distance, driving time, taxi fare estimate. Use for "동선 정리", "몇 시에 출발해야 해?", schedules with locations.
"현재 위치" works as a stop (the user's device location is fetched automatically, no need to ask). place with near=true finds nearby places.
Driving only (no public transit API); say transit usually takes about 1.5-2x the driving time.`;
  readonly inputSchema = Input;

  constructor(private readonly location: LocationService) {
    super();
  }

  private async here(H: Record<string, string>, signal?: AbortSignal): Promise<Spot | string> {
    // 주인님 기기의 지금 위치 → 주소(카카오 좌표→주소)
    const h = await this.location.current();
    if (typeof h === 'string') return h;
    const j = (await (await fetch(`https://dapi.kakao.com/v2/local/geo/coord2address.json?x=${h.lng}&y=${h.lat}`, { headers: H, signal })).json()) as {
      documents?: { road_address?: { address_name: string; building_name?: string } | null; address?: { address_name: string } }[];
    };
    const d = j.documents?.[0];
    const addr = d?.road_address?.address_name ?? d?.address?.address_name ?? `${h.lat.toFixed(4)}, ${h.lng.toFixed(4)}`;
    return { name: '현재 위치', address: `${addr}${h.accuracy > 300 ? ` (오차 약 ${Math.round(h.accuracy / 1000)}km)` : ''}`, x: String(h.lng), y: String(h.lat) };
  }

  protected async run(args: z.infer<typeof Input>, _s: AgentSession, signal?: AbortSignal): Promise<ToolResult> {
    const key = readKey();
    if (!key) return ToolResult.error(`카카오 REST API 키가 없습니다. ${KEY_FILE}의 restApiKey에 넣어 주세요.`);
    const H = { authorization: `KakaoAK ${key}` };
    try {
      if (args.action === 'place') {
        if (!args.query) return ToolResult.error('query is required.');
        if (args.near) {
          const me = await this.here(H, signal);
          if (typeof me === 'string') return ToolResult.error(me);
          const near = (await (await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(args.query)}&x=${me.x}&y=${me.y}&radius=3000&sort=distance&size=5`, { headers: H, signal })).json()) as {
            documents?: { place_name: string; road_address_name: string; address_name: string; distance: string; phone: string }[];
          };
          if (!near.documents?.length) return ToolResult.success(`현재 위치(${me.address}) 3km 안에 "${args.query}"가 없습니다.`);
          const list = near.documents.map((d) => `- ${d.place_name} (${d.distance}m) ${d.road_address_name || d.address_name}${d.phone ? `, ${d.phone}` : ''}`);
          return ToolResult.success([`현재 위치: ${me.address}`, ...list].join('\n'));
        }
        const s = await find(args.query, H, signal);
        return s ? ToolResult.success(`${s.name} — ${s.address}`) : ToolResult.error(`"${args.query}"를 찾지 못했습니다.`);
      }
      const stops = args.stops ?? [];
      if (stops.length < 2) return ToolResult.error('plan needs at least 2 stops.');
      if (stops.length > 8) return ToolResult.error('Too many stops (max 8).');
      const spots: Spot[] = [];
      for (const q of stops) {
        if (/^(현재\s*위치|내\s*위치|지금\s*위치|여기|현위치)$/.test(q.trim())) {
          const me = await this.here(H, signal);
          if (typeof me === 'string') return ToolResult.error(me);
          spots.push(me);
          continue;
        }
        const s = await find(q, H, signal);
        if (!s) return ToolResult.error(`"${q}"를 찾지 못했습니다. 더 정확한 이름이나 주소로 다시.`);
        spots.push(s);
      }
      const lines: string[] = [];
      let totalMin = 0;
      const legs: { coords: [number, number][]; min: number; km: number }[] = [];
      for (let i = 0; i < spots.length - 1; i++) {
        const a = spots[i];
        const b = spots[i + 1];
        const r = await fetch(`https://apis-navi.kakaomobility.com/v1/directions?origin=${a.x},${a.y}&destination=${b.x},${b.y}&priority=RECOMMEND`, { headers: H, signal });
        if (!r.ok) return ToolResult.error(`길찾기 실패(${r.status}): ${(await r.text()).slice(0, 200)}`);
        const j = (await r.json()) as {
          routes?: { result_code: number; result_msg: string; summary?: { distance: number; duration: number; fare?: { taxi?: number; toll?: number } }; sections?: { roads?: { vertexes: number[] }[] }[] }[];
        };
        const route = j.routes?.[0];
        if (!route?.summary) {
          lines.push(`${i + 1}. ${a.name} → ${b.name}: 경로 없음(${route?.result_msg ?? '알 수 없음'})`);
          continue;
        }
        const min = Math.round(route.summary.duration / 60);
        // 지나는 길의 좌표(x,y,x,y…)를 [위도, 경도]로. 너무 많으면 솎는다
        const pts: [number, number][] = [];
        for (const sec of route.sections ?? []) for (const road of sec.roads ?? []) for (let k = 0; k + 1 < road.vertexes.length; k += 2) pts.push([road.vertexes[k + 1], road.vertexes[k]]);
        const step = Math.max(1, Math.ceil(pts.length / 400));
        legs.push({ coords: pts.filter((_, k) => k % step === 0 || k === pts.length - 1), min, km: route.summary.distance / 1000 });
        totalMin += min;
        const km = (route.summary.distance / 1000).toFixed(1);
        const taxi = route.summary.fare?.taxi ? `, 택시 약 ${route.summary.fare.taxi.toLocaleString()}원` : '';
        const toll = route.summary.fare?.toll ? `, 통행료 ${route.summary.fare.toll.toLocaleString()}원` : '';
        lines.push(`${i + 1}. ${a.name} → ${b.name}: 차로 약 ${min}분, ${km}km${taxi}${toll}`);
      }
      const id = randomUUID().slice(0, 8);
      fs.mkdirSync(ROUTE_DIR, { recursive: true });
      fs.writeFileSync(path.join(ROUTE_DIR, `${id}.json`), JSON.stringify({ stops: spots.map((s) => ({ name: s.name, lat: Number(s.y), lng: Number(s.x) })), legs }));
      const old = fs.readdirSync(ROUTE_DIR).map((f) => path.join(ROUTE_DIR, f)).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
      for (const f of old.slice(0, Math.max(0, old.length - 50))) fs.rmSync(f, { force: true });
      return ToolResult.success(
        `지도: /routes/${id}.json
(경로를 그린 지도가 이 결과 아래 화면에 자동으로 보인다. 지도 파일 주소는 말하지 마)
${spots.map((s, i) => `${String.fromCharCode(65 + i)}. ${s.name} (${s.address})`).join('\n')}\n\n${lines.join('\n')}\n합계: 차로 약 ${totalMin}분 (지금 교통 기준. 대중교통은 보통 1.5~2배)`,
      );
    } catch (e) {
      return ToolResult.error(e instanceof Error ? e.message : String(e));
    }
  }
}

// 지도 카드가 카카오맵을 띄울 JavaScript 키(카카오가 브라우저용으로 주는 키, 등록한 웹 주소에서만 동작).
// 없으면 화면은 OpenStreetMap으로 그린다. 이 주소도 기기 인증(main.ts) 뒤에 있다
@Controller()
export class MapConfigController {
  @Get('map-config')
  config(): { kakaoJsKey?: string } {
    try {
      const k = (JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) as { jsKey?: string }).jsKey?.trim();
      return k && /^[0-9a-f]{32}$/i.test(k) ? { kakaoJsKey: k } : {};
    } catch {
      return {};
    }
  }
}

function readKey(): string | undefined {
  try {
    const k = (JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) as { restApiKey?: string }).restApiKey?.trim();
    return k && /^[0-9a-f]{32}$/i.test(k) ? k : undefined; // 자리표시 글("여기에…")이면 없는 것으로
  } catch {
    return undefined;
  }
}

async function find(query: string, H: Record<string, string>, signal?: AbortSignal): Promise<Spot | undefined> {
  // 장소 이름(키워드) 먼저, 없으면 주소로
  const kw = (await (await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=1`, { headers: H, signal })).json()) as {
    documents?: { place_name: string; road_address_name: string; address_name: string; x: string; y: string }[];
  };
  const d = kw.documents?.[0];
  if (d) return { name: d.place_name, address: d.road_address_name || d.address_name, x: d.x, y: d.y };
  const ad = (await (await fetch(`https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(query)}&size=1`, { headers: H, signal })).json()) as {
    documents?: { address_name: string; x: string; y: string }[];
  };
  const a = ad.documents?.[0];
  return a ? { name: query, address: a.address_name, x: a.x, y: a.y } : undefined;
}
