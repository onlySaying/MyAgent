import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { diffLines } from 'diff';
import type { AssistantWorkspace } from './workspace.js';

const plain = new Set([
  '.txt',
  '.md',
  '.csv',
  '.tsv',
  '.log',
  '.json',
  '.yaml',
  '.yml',
  '.ts',
  '.js',
  '.cs',
  '.py',
  '.html',
  '.css',
]);
const office = new Set(['.pdf', '.docx', '.pptx']);
const maxBytes = 12 * 1024 * 1024;
const maxText = 240_000;

function xmlText(xml: string) {
  return xml
    .replace(/<\/(?:w:p|a:p)>/g, '\n')
    .replace(/<w:(?:tab|br)\b[^>]*\/>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(
      /&(amp|lt|gt|quot|apos);/g,
      (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e] ?? '',
    );
}
export async function documentText(file: string) {
  const ext = path.extname(file).toLowerCase();
  if (!plain.has(ext) && !office.has(ext)) throw Error('본문을 읽을 수 없는 형식이에요.');
  const st = await fs.stat(file);
  if (!st.isFile() || st.size > maxBytes) throw Error('본문 판독은 12 MB 이하 파일을 지원해요.');
  const bytes = await fs.readFile(file);
  let content: string;
  if (ext === '.pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 160) throw Error('160쪽이 넘는 PDF예요. 비교할 구간을 나눠 주세요.');
      const pages: string[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const text = await page.getTextContent();
        pages.push(text.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''));
        page.cleanup();
      }
      content = pages.join('\n');
    } finally {
      await task.destroy();
    }
    if (!content.trim()) throw Error('텍스트가 없는 스캔 PDF예요.');
  } else if (ext === '.docx' || ext === '.pptx') {
    let total = 0;
    const entries = unzipSync(bytes, {
      filter: (e) => {
        if (!(ext === '.docx' ? e.name === 'word/document.xml' : /^ppt\/slides\/slide\d+\.xml$/.test(e.name)))
          return false;
        total += e.originalSize;
        if (total > maxBytes) throw Error('압축을 푼 문서가 너무 커요.');
        return true;
      },
    });
    content = Object.keys(entries)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map((k) => xmlText(strFromU8(entries[k])))
      .join('\n');
    if (!content.trim()) throw Error('문서에 읽을 수 있는 본문이 없어요.');
  } else {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) content = new TextDecoder('utf-16le').decode(bytes);
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) content = new TextDecoder('utf-16be').decode(bytes);
    else {
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        content = new TextDecoder('euc-kr').decode(bytes);
      }
    }
  }
  content = content.replace(/\r\n?/g, '\n').trim();
  if (content.length > maxText) throw Error('문서 본문이 너무 길어요. 범위를 나눠 주세요.');
  return content;
}

export async function compareFiles(scope: AssistantWorkspace, before: string, after: string, offset: number) {
  const [oldText, newText] = await Promise.all([
    documentText(scope.resolve(before)),
    documentText(scope.resolve(after)),
  ]);
  const diff = diffLines(oldText, newText, { ignoreNewlineAtEof: true, timeout: 1500 });
  if (!diff) throw Error('변경 범위가 너무 커요. 문서를 나눠 비교해 주세요.');
  let oldLine = 1,
    newLine = 1;
  const changes = [];
  for (const part of diff) {
    if (part.added || part.removed) {
      const lines = part.value.trimEnd().split('\n');
      for (const [i, line] of lines.entries()) {
        const fragments = line.match(/[\s\S]{1,900}/g) ?? [''];
        for (const quote of fragments)
          changes.push({
            side: part.added ? '새 문서' : '이전 문서',
            line: (part.added ? newLine : oldLine) + i,
            quote,
          });
      }
    }
    if (!part.added) oldLine += part.count;
    if (!part.removed) newLine += part.count;
  }
  return {
    before,
    after,
    total: changes.length,
    changes: changes.slice(offset, offset + 10),
    next: offset + 10 < changes.length ? offset + 10 : null,
  };
}

export interface SearchOptions {
  folder: string;
  terms: string[];
  from?: string;
  until?: string;
  offset: number;
  recursive: boolean;
}
export async function findFiles(scope: AssistantWorkspace, opts: SearchOptions, signal?: AbortSignal) {
  const root = scope.resolve(opts.folder);
  const terms = opts.terms.map((t) => t.toLocaleLowerCase());
  const queue = [root],
    files: { file: string; mtime: number }[] = [];
  let limited = false;
  let visited = 0;
  for (let i = 0; i < queue.length && !limited; i++) {
    signal?.throwIfAborted();
    let entries;
    try {
      entries = await fs.readdir(queue[i], { withFileTypes: true });
    } catch (e) {
      if (!i) throw e;
      continue;
    }
    for (const entry of entries) {
      if (++visited > 6000) {
        limited = true;
        break;
      }
      if (
        entry.name.startsWith('.') ||
        entry.isSymbolicLink() ||
        ['node_modules', 'Library', 'AppData'].includes(entry.name)
      )
        continue;
      try {
        const file = scope.resolve(path.join(queue[i], entry.name));
        if (entry.isDirectory()) {
          if (opts.recursive) queue.push(file);
          continue;
        }
        if (!entry.isFile()) continue;
        const { mtimeMs } = await fs.stat(file);
        if ((opts.from && mtimeMs < Date.parse(opts.from)) || (opts.until && mtimeMs >= Date.parse(opts.until)))
          continue;
        files.push({ file, mtime: mtimeMs });
      } catch {
        continue;
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file));
  const hits = [];
  let skipped = 0,
    scanned = 0;
  for (const candidate of files.slice(opts.offset, opts.offset + 36)) {
    signal?.throwIfAborted();
    scanned++;
    const name = path.basename(candidate.file).toLowerCase();
    const ext = path.extname(name);
    let body = '',
      issue = '';
    if (plain.has(ext) || office.has(ext)) {
      try {
        body = await documentText(candidate.file);
      } catch (e) {
        issue = (e as Error).message;
        skipped++;
      }
    }
    const normalized = body.toLowerCase();
    const found = terms.filter((t) => normalized.includes(t) || name.includes(t));
    if (terms.length && !found.length) continue;
    const index = Math.max(0, normalized.indexOf(found.find((t) => normalized.includes(t)) ?? ''));
    hits.push({
      path: candidate.file,
      modified: new Date(candidate.mtime).toISOString(),
      matches: found.length,
      excerpt: body.slice(Math.max(0, index - 45), index + 125),
      issue: issue || undefined,
    });
    if (hits.length === 12) break;
  }
  return {
    hits: hits.sort((a, b) => b.matches - a.matches),
    next: opts.offset + scanned < files.length ? opts.offset + scanned : null,
    traversalLimited: limited,
    unreadable: skipped,
  };
}
