import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';

// 정해 둔 일(반복 작업) 목록입니다. ("매일 저녁 9시에 오늘 한 일 정리해 줘", "금요일마다 다음 주 일정 훑어 줘")
// 노이·시안이 routine Tool로 넣고, ProactiveService가 1분마다 시각을 보고 그 시각이 되면 "알림"으로 대화방에 올린다.
// 모델을 부르는 것은 그때 한 번뿐이다(기다리는 동안에는 비용이 없다). ~/.myagent/routines.json

export interface Routine {
  id: string;
  label: string; //        화면에 보일 짧은 이름: "저녁 정리"
  instruction: string; //  그 시각에 노이·시안이 할 일(자세히)
  time: string; //         "HH:MM" (서울 시각)
  days: number[]; //       0=일 … 6=토. 빈 배열이면 매일
  who: 'noi' | 'sian'; //  먼저 말할 사람
  lastRun?: string; //     마지막으로 한 날(YYYY-MM-DD)
  created: string;
}

const FILE = path.join(AgentPaths.userConfigDir, 'routines.json');

export const RoutineStore = {
  all(): Routine[] {
    try {
      return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Routine[];
    } catch {
      return [];
    }
  },
  save(list: Routine[]): void {
    fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
  },
  add(r: Routine): void {
    this.save([...this.all(), r]);
  },
  remove(id: string): boolean {
    const list = this.all();
    const next = list.filter((r) => r.id !== id);
    this.save(next);
    return next.length !== list.length;
  },
  update(r: Routine): void {
    this.save(this.all().map((x) => (x.id === r.id ? r : x)));
  },
};

// 지금(서울) 해야 할 것: 요일이 맞고, 정한 시각이 지났고(2시간 안), 오늘 아직 안 했다
export function dueRoutines(day: string, weekday: number, hour: number, minute: number): Routine[] {
  const now = hour * 60 + minute;
  return RoutineStore.all().filter((r) => {
    const [h, m] = r.time.split(':').map(Number);
    const at = h * 60 + m;
    return r.lastRun !== day && (r.days.length === 0 || r.days.includes(weekday)) && now >= at && now - at < 120;
  });
}
