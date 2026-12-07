import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
import type { AssistantWorkspace } from './workspace.js';

interface Move {
  from: string;
  to: string;
  identity: string;
}
function identity(file: string) {
  try {
    const s = fs.lstatSync(file, { bigint: true });
    if (!s.isFile()) throw Error('일반 파일만 정리할 수 있어요.');
    return [s.dev, s.ino, s.size, s.mtimeNs].join(':');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
function location(root: string, rel: string) {
  const parts = rel.replaceAll('\\', '/').split('/');
  if (
    parts.some(
      (p) =>
        !p ||
        p.startsWith('.') ||
        /[<>:"|?*\x00-\x1f]|[ .]$/.test(p) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p),
    )
  )
    throw Error('다운로드 안의 일반 상대 경로를 사용해 주세요.');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    if (fs.existsSync(dir) && (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink()))
      throw Error('연결된 폴더나 파일을 경유할 수 없어요.');
  }
  return path.join(root, ...parts);
}
export function planMoves(scope: AssistantWorkspace, pairs: { from: string; to: string }[]) {
  const root = scope.resolve('downloads');
  const paths = new Set<string>();
  const moves: Move[] = pairs.map((pair) => {
    const from = location(root, pair.from),
      to = location(root, pair.to);
    for (const f of [from, to]) {
      const key = f.toLowerCase();
      if (paths.has(key)) throw Error('계획에 같은 경로가 두 번 있어요.');
      paths.add(key);
    }
    if (path.extname(from).toLowerCase() !== path.extname(to).toLowerCase())
      throw Error('파일 확장자를 유지해 주세요.');
    const stamp = identity(from);
    if (!stamp || identity(to)) throw Error('원본이 없거나 같은 이름의 대상 파일이 있어요.');
    return { ...pair, identity: stamp };
  });
  const id = randomUUID();
  scope.db
    .prepare('INSERT INTO download_plans(id,moves,created) VALUES(?,?,?)')
    .run(id, JSON.stringify(moves), Date.now());
  return { id, moves: pairs };
}
export async function applyMoves(scope: AssistantWorkspace, id: string, undo: boolean) {
  const row = scope.db.prepare('SELECT moves FROM download_plans WHERE id=?').get(id) as
    { moves: string } | undefined;
  if (!row) throw Error('정리 계획을 찾지 못했어요.');
  const root = scope.resolve('downloads');
  const applied: string[] = [],
    errors: string[] = [];
  for (const move of JSON.parse(row.moves) as Move[]) {
    try {
      const from = location(root, undo ? move.to : move.from),
        to = location(root, undo ? move.from : move.to);
      const src = identity(from),
        dst = identity(to);
      if (src === null && dst === move.identity) {
        applied.push(to);
        continue;
      }
      if (src !== move.identity || (dst !== null && dst !== move.identity))
        throw Error('원본이 바뀌었거나 대상 이름이 사용 중이에요.');
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (process.platform === 'win32' && dst === null) {
        // File.Move on Windows renames without replacing an existing destination, including on FAT.
        // File names are passed as environment data. No user input is interpolated into the command.
        await execute(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "$ErrorActionPreference='Stop'; [IO.File]::Move($env:MYAGENT_MOVE_FROM,$env:MYAGENT_MOVE_TO)",
          ],
          { windowsHide: true, env: { ...process.env, MYAGENT_MOVE_FROM: from, MYAGENT_MOVE_TO: to } },
        );
      } else {
        if (dst === null) fs.linkSync(from, to);
        fs.unlinkSync(from);
      }
      applied.push(to);
    } catch (e) {
      errors.push(move.from + ' → ' + move.to + ' · ' + (e as Error).message);
    }
  }
  return { id, applied, errors };
}
