import fs from 'node:fs';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';

// 조건 알림 목록입니다. ("민수한테 메일 오면 알려 줘", "내일 비 오면 알려 줘")
// 노이·시안이 watch Tool로 넣고, ProactiveService가 5분마다 확인해서 맞으면 노이가 먼저 말한다.
// ~/.myagent/watches.json에 둔다(서버를 다시 켜도 남게).

export type Watch =
  | { id: string; kind: 'mail'; label: string; query: string; seen: string[]; created: string; once: boolean }
  | { id: string; kind: 'rain'; label: string; location: string; threshold: number; told: string[]; created: string; once: boolean };

const FILE = path.join(AgentPaths.userConfigDir, 'watches.json');

export const WatchStore = {
  all(): Watch[] {
    try {
      return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Watch[];
    } catch {
      return [];
    }
  },
  save(list: Watch[]): void {
    fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
  },
  add(w: Watch): void {
    this.save([...this.all(), w]);
  },
  remove(id: string): boolean {
    const list = this.all();
    const next = list.filter((w) => w.id !== id);
    this.save(next);
    return next.length !== list.length;
  },
  update(w: Watch): void {
    this.save(this.all().map((x) => (x.id === w.id ? w : x)));
  },
};
