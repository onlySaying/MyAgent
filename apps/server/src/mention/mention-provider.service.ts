import { Injectable } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import type { MentionItem, MentionItemsData } from '@myagent/protocol';
import { AgentPaths } from '../core/agent-paths.js';
import { AgentSettings } from '../core/agent-settings.js';
import { AgentHub } from '../agent/agent-hub.service.js';

// @ Mention에 쓸 작업 폴더의 폴더와 파일 목록입니다. (교재 15.1절 MentionProvider)
//
// 경로는 모두 작업 폴더 기준 상대 경로이고 구분자는 /입니다. 8장의 파일 Tool이 받는 경로와 같은 모양이라,
// Mention으로 넣은 경로를 Model이 그대로 read_file에 넘길 수 있습니다.
// Claude Code는 파일을 멘션하면 내용 전체를 넣지만, 우리는 경로 글자만 넣습니다. 필요하면 Model이 read_file로 읽습니다.
//
// 교재는 화면(Blazor)과 서버가 같은 프로세스라 화면이 이 함수를 바로 부르지만,
// 우리 화면은 iPad일 수도 있으므로 mention.query 메시지로 묻고 mention.items로 답합니다.
//
//   빼는 것                       예                           정하는 곳
//   점으로 시작하는 폴더와 파일    .git, .myagent, .gitignore   코드(늘 뺀다)
//   흔한 빌드 산출물              bin, obj, node_modules       코드(기본 제외 목록)
//   그 작업 폴더에만 있는 것       큰 이미지 폴더, .log          settings.json의 mention.exclude, mention.excludeExtensions

const MAX_RESULTS = 30; // 전체 검색은 30개를 채우면 멈춘다. 파일이 수천 개인 폴더에서도 팝업이 늦지 않게

@Injectable()
export class MentionProvider {
  private readonly excludedFolders: Set<string>;
  private readonly excludedExtensions: Set<string>;

  constructor(
    settings: AgentSettings,
    private readonly agents: AgentHub,
  ) {
    const m = settings.data.mention;
    this.excludedFolders = new Set(['bin', 'obj', 'node_modules', ...m.exclude].map((s) => s.toLowerCase()));
    this.excludedExtensions = new Set(m.excludeExtensions.map((s) => s.toLowerCase()));
  }

  query(text: string): MentionItemsData {
    // 마지막 @ 뒤의 글자(쿼리)에 따라 무엇을 보여 줄지 정합니다(교재 15.2절의 표).
    //   "" 또는 "d" (한 글자)    작업 폴더 맨 위 목록(한 글자 필터)
    //   "Items" (두 글자 이상)   작업 폴더 전체 검색
    //   "docs/Game" (/ 있음)     마지막 / 앞 폴더 안에서, 뒤 글자로 필터
    const slash = text.lastIndexOf('/');
    if (slash >= 0) {
      const basePath = text.slice(0, slash);
      return { query: text, basePath, items: this.list(basePath, text.slice(slash + 1)) };
    }
    const people = this.people(text); // @노이, @시안이 맨 앞에 온다
    if (text.length >= 2) return { query: text, basePath: '', items: [...people, ...this.search(text)] };
    return { query: text, basePath: '', items: [...people, ...this.list('', text)] };
  }

  private people(text: string): MentionItem[] {
    const q = text.toLowerCase();
    return this.agents
      .all()
      .filter((a) => a.profile.name.startsWith(text) || a.id.startsWith(q))
      .map((a) => ({ name: a.profile.name, path: a.profile.name, kind: 'agent' as const }));
  }

  private list(basePath: string, filter: string): MentionItem[] {
    // 한 폴더의 바로 아래만. "@docs/"면 docs 안의 폴더와 파일.
    const full = AgentPaths.resolveInside(basePath || '.');
    // @../처럼 작업 폴더 밖을 가리키면 null이라 빈 목록이다. 파일 Tool과 같은 함수로 확인하니 규칙을 고칠 곳도 한 곳이다.
    if (!full || !isDir(full)) return [];
    const items: MentionItem[] = [];
    for (const e of readDir(full)) {
      if (!this.visible(e)) continue;
      if (filter && !e.name.toLowerCase().includes(filter.toLowerCase())) continue;
      items.push({ name: e.name, path: join(basePath, e.name), kind: e.isDirectory() ? 'folder' : 'file' });
    }
    return items.sort(compare);
  }

  private search(filter: string): MentionItem[] {
    // 작업 폴더 전체에서 이름에 filter가 든 것. 폴더를 하나씩 내려가며(재귀) 찾다가 30개를 채우면 멈춘다.
    const items: MentionItem[] = [];
    const needle = filter.toLowerCase();
    const walk = (full: string, basePath: string): void => {
      const entries = readDir(full).filter((e) => this.visible(e));
      for (const e of entries.filter((x) => x.isDirectory())) {
        const rel = join(basePath, e.name);
        if (e.name.toLowerCase().includes(needle)) items.push({ name: e.name, path: rel, kind: 'folder' });
        if (items.length >= MAX_RESULTS) return;
        walk(path.join(full, e.name), rel); // 하위 폴더도 찾는다
        if (items.length >= MAX_RESULTS) return;
      }
      for (const e of entries.filter((x) => x.isFile())) {
        if (!e.name.toLowerCase().includes(needle)) continue;
        items.push({ name: e.name, path: join(basePath, e.name), kind: 'file' });
        if (items.length >= MAX_RESULTS) return;
      }
    };
    walk(AgentPaths.rootPath, '');
    return items.sort(compare);
  }

  private visible(e: fs.Dirent): boolean {
    if (e.name.startsWith('.')) return false; // .git, .myagent처럼 점으로 시작하는 것은 늘 뺀다
    if (e.isDirectory()) return !this.excludedFolders.has(e.name.toLowerCase());
    if (e.isFile()) return !this.excludedExtensions.has(path.extname(e.name).toLowerCase());
    return false; // 링크 등은 뺀다
  }
}

function readDir(full: string): fs.Dirent[] {
  // 권한이 없는 폴더를 만나도 오류 없이 건너뛴다(교재의 IgnoreInaccessible).
  try {
    return fs.readdirSync(full, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isDir(full: string): boolean {
  try {
    return fs.statSync(full).isDirectory();
  } catch {
    return false;
  }
}

const join = (basePath: string, name: string) => (basePath ? `${basePath}/${name}` : name);

function compare(a: MentionItem, b: MentionItem): number {
  // 폴더 먼저, 그다음 이름순(대소문자 무시)
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}
