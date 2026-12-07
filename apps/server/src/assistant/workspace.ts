import { Injectable } from '@nestjs/common';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';

function inside(root: string, file: string) {
  const rel = path.relative(root, file);
  return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

@Injectable()
export class AssistantWorkspace {
  constructor(private readonly memory: MemoryDb) {}
  get db() {
    if (!this.memory.db || this.memory.readOnly) throw Error('이 작업은 주 서버에서만 사용할 수 있어요.');
    return this.memory.db;
  }
  get roots(): Record<string, string> {
    return {
      workspace: AgentPaths.rootPath,
      downloads: path.join(os.homedir(), 'Downloads'),
      documents: path.join(os.homedir(), 'Documents'),
      desktop: path.join(os.homedir(), 'Desktop'),
    };
  }
  addFolder(input: string) {
    if (!path.isAbsolute(input)) throw Error('폴더의 절대 경로가 필요해요.');
    const folder = fs.realpathSync(input);
    if (!fs.statSync(folder).isDirectory() || folder === path.parse(folder).root || this.privatePath(folder)) {
      throw Error('개인 작업 폴더 하나를 골라 주세요.');
    }
    this.db.prepare('INSERT OR IGNORE INTO assistant_folders(path) VALUES(?)').run(folder);
    return folder;
  }
  private privatePath(file: string) {
    return (
      file
        .split(/[\\/]/)
        .some((part) => part.startsWith('.') || /^(?:node_modules|AppData|\$Recycle\.Bin)$/i.test(part)) ||
      (process.platform === 'win32' &&
        [process.env.SystemRoot, process.env.ProgramFiles, process.env.ProgramData].some(
          (root) => root && inside(root, file),
        ))
    );
  }
  resolve(input: string): string {
    const roots = this.roots;
    const parts = input.replaceAll('\\', '/').split('/');
    const alias = Object.hasOwn(roots, parts[0]) ? parts.shift()! : undefined;
    const candidate = alias
      ? path.resolve(roots[alias], parts.join('/'))
      : path.resolve(roots.workspace, input);
    const full = fs.realpathSync(candidate);
    const extra = this.db.prepare('SELECT path FROM assistant_folders').all() as { path: string }[];
    const allowed = [...Object.values(roots), ...extra.map((x) => x.path)].some(
      (root) => fs.existsSync(root) && inside(fs.realpathSync(root), full),
    );
    if (!allowed || this.privatePath(full))
      throw Error('선택된 작업 폴더 밖이에요. 다른 폴더는 assistant_folder로 먼저 연결해 주세요.');
    return full;
  }
  checkpoint(name: string, note: string, paths: string[]) {
    const files = [...new Set(paths.map((p) => this.resolve(p)))];
    this.db
      .prepare(
        'INSERT INTO work_checkpoints(name,note,paths,saved) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET note=excluded.note, paths=excluded.paths, saved=excluded.saved',
      )
      .run(name, note, JSON.stringify(files), Date.now());
    return { name, note, files };
  }
  resume(name?: string) {
    const row = (
      name
        ? this.db.prepare('SELECT * FROM work_checkpoints WHERE name=?').get(name)
        : this.db.prepare('SELECT * FROM work_checkpoints ORDER BY saved DESC,rowid DESC LIMIT 1').get()
    ) as { name: string; note: string; paths: string; saved: number } | undefined;
    if (!row) throw Error('그 이름으로 저장한 작업이 없어요.');
    return {
      name: row.name,
      note: row.note,
      saved: new Date(row.saved).toISOString(),
      files: (JSON.parse(row.paths) as string[]).map((file) => {
        try {
          return { file: this.resolve(file), available: true };
        } catch {
          return { file, available: false };
        }
      }),
    };
  }
}
