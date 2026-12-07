import 'reflect-metadata';
import fs from 'node:fs';

import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import type { PcTool } from '../tool/tools/pc.tool.js';
import type { GoogleOAuth } from '../auth/google-oauth.service.js';
import { AssistantWorkspace } from './workspace.js';
import { Followups } from './followups.js';
import { applyMoves, planMoves } from './downloads.js';
import { compareFiles, documentText, findFiles } from './documents.js';
import { CheckpointTool, PurchaseTool, ReplyWatchTool, ResumeTool, PERSONAL_TOOLS } from './assistant-tools.js';
import { AgentSession } from '../agent/agent-session.service.js';
import { ToolRegistry } from '../tool/tool-registry.service.js';

const home = AgentPaths.rootPath;
let tmp: string, files: AssistantWorkspace, db: MemoryDb, follow: Followups;
const google = { token: async () => 'fixture-token' } as GoogleOAuth;
const agent = (id: string) =>
  new AgentSession({
    id,
    name: id,
    role: 'assistant',
    toolKinds: id === 'noi' ? ['read', 'other'] : ['read', 'edit', 'other'],
  } as ConstructorParameters<typeof AgentSession>[0]);
const call = (t: CheckpointTool | ReplyWatchTool | PurchaseTool, input: object, id = 'noi') =>
  t.execute(JSON.stringify(input), agent(id));

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(process.cwd(), 'assistant-test-'));
  AgentPaths.initialize(tmp);
  db = new MemoryDb();
  files = new AssistantWorkspace(db);
  follow = new Followups(files, google);
  fs.mkdirSync(path.join(tmp, 'downloads'));
  vi.spyOn(files, 'roots', 'get').mockReturnValue({ workspace: tmp, downloads: path.join(tmp, 'downloads') });
});
afterEach(() => {
  db.onApplicationShutdown();
  AgentPaths.initialize(home);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (path.dirname(tmp) !== process.cwd() || !path.basename(tmp).startsWith('assistant-test-'))
    throw Error('Unexpected fixture directory');
  fs.rmSync(tmp, { recursive: true, force: true });
});

it('restores Noi’s checkpoint for Sian after reopening SQLite, including moved-file status', async () => {
  fs.writeFileSync(path.join(tmp, 'next.txt'), '목록');
  const saved = await call(new CheckpointTool(files), {
    action: 'save',
    name: '벽타기',
    note: '왼팔 프레임 확인',
    paths: ['next.txt', 'downloads'],
  });
  expect(saved.isSuccess).toBe(true);
  db.onApplicationShutdown();
  db = new MemoryDb();
  files = new AssistantWorkspace(db);
  fs.unlinkSync(path.join(tmp, 'next.txt'));
  const result = JSON.parse((await call(new CheckpointTool(files), { action: 'resume' }, 'sian')).content);
  const open = vi.fn().mockResolvedValue({ isSuccess: true, content: '열었어요' });
  const reopened = await new ResumeTool(files, { execute: open } as unknown as PcTool).execute(
    '{}',
    agent('sian'),
  );
  expect(JSON.parse(reopened.content).results.map((r: { opened: boolean }) => r.opened)).toEqual([false, true]);
  expect(JSON.parse(open.mock.calls[0][0]).target).toBe(path.join(tmp, 'downloads'));
  expect(result.note).toBe('왼팔 프레임 확인');
  expect(result.files.map((f: { available: boolean }) => f.available)).toEqual([false, true]);
});
it('both agents receive all personal tools through their actual capability filter', () => {
  const tools = PERSONAL_TOOLS.map((T) =>
    T === PurchaseTool
      ? new PurchaseTool(follow, files)
      : T === ReplyWatchTool
        ? new ReplyWatchTool(follow)
        : T === ResumeTool
          ? new ResumeTool(files, {} as PcTool)
          : new T(files),
  );
  const registry = new ToolRegistry(tools);
  for (const id of ['noi', 'sian']) {
    const s = agent(id);
    expect(registry.getDefinitions((k) => s.canUseKind(k)).map((t) => t.name)).toContain('organize_downloads');
    expect(registry.getDefinitions((k) => s.canUseKind(k))).toHaveLength(9);
  }
});
it('finds body matches, reads DOCX and compares exact dates across formats', async () => {
  fs.writeFileSync(path.join(tmp, 'first.txt'), '지원\n마감 12월 9일');
  fs.writeFileSync(
    path.join(tmp, 'new.docx'),
    zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:p><w:t>지원</w:t></w:p><w:p><w:t>Redis 마감 12월 12일</w:t></w:p></w:document>',
      ),
    }),
  );
  const hits = await findFiles(files, { folder: 'workspace', terms: ['Redis'], offset: 0, recursive: true });
  expect(hits.hits[0].excerpt).toContain('Redis 마감');
  const compared = await compareFiles(files, 'first.txt', 'new.docx', 0);
  expect(compared.changes.map((x) => x.quote)).toEqual(['마감 12월 9일', 'Redis 마감 12월 12일']);
  expect(() => files.resolve('.myagent/memory.db')).toThrow();
});
it('extracts searchable text from an actual small PDF', async () => {
  const stream = 'BT /F1 12 Tf 50 60 Td (Redis reconnect) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((o) => String(o).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' +
    xref +
    '\n%%EOF';
  const file = path.join(tmp, 'portfolio.pdf');
  fs.writeFileSync(file, pdf);
  expect(await documentText(file)).toContain('Redis reconnect');
});
it('previews, applies, retries and undoes Downloads without overwriting a new file', async () => {
  const d = files.roots.downloads;
  fs.writeFileSync(path.join(d, 'a.txt'), '원본');
  const { id } = planMoves(files, [{ from: 'a.txt', to: '영수증/거래.txt' }]);
  expect(fs.readdirSync(d)).toEqual(['a.txt']);
  for (let i = 0; i < 2; i++) expect((await applyMoves(files, id, false)).errors).toEqual([]);
  fs.writeFileSync(path.join(d, 'a.txt'), '다른 파일');
  expect((await applyMoves(files, id, true)).errors).toHaveLength(1);
  expect(fs.readFileSync(path.join(d, 'a.txt'), 'utf8')).toBe('다른 파일');
  fs.unlinkSync(path.join(d, 'a.txt'));
  expect((await applyMoves(files, id, true)).errors).toEqual([]);
  expect(fs.readFileSync(path.join(d, 'a.txt'), 'utf8')).toBe('원본');
});
it('persists purchase proofs, finds by order and issues the return alert only once', async () => {
  const t = new PurchaseTool(follow, files);
  fs.writeFileSync(path.join(tmp, 'receipt.txt'), 'K-40');
  const args = {
    action: 'save',
    item: '키보드',
    order: 'K-40',
    proof: 'receipt.txt',
    deadline: '2030-01-02T12:00:00+09:00',
  };
  await call(t, args);
  await call(t, args);
  const hits = JSON.parse((await call(t, { action: 'search', query: 'k-40' }, 'sian')).content);
  expect(hits).toHaveLength(1);
  expect(hits[0].proof).toBe(path.join(tmp, 'receipt.txt'));
  const notice = vi.fn();
  await follow.tick(notice, new Date('2030-01-02'));
  await follow.tick(notice, new Date('2030-01-03'));
  expect(notice).toHaveBeenCalledTimes(1);
});
describe('Gmail 답장 추적', () => {
  const due = '2090-12-12T09:00:00+09:00';
  const anchor = { id: 'm1', internalDate: '1', labelIds: ['SENT'] };
  const register = () =>
    call(new ReplyWatchTool(follow), {
      action: 'track',
      messageId: 'm1',
      due,
      draft: '지난 일정 문의를 확인해 주실 수 있을까요?',
    });
  function gmail(messages: object[], available = true) {
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method ?? 'GET').toBe('GET');
      if (url.includes('/messages/'))
        return Response.json({
          ...anchor,
          threadId: 'thread1',
          payload: {
            headers: [
              { name: 'Subject', value: '면접 일정' },
              { name: 'To', value: 'qa@example.org' },
            ],
          },
        });
      return available ? Response.json({ messages }) : new Response(null, { status: 503 });
    });
    vi.stubGlobal('fetch', fetch);
  }
  it('ends the watch for an actual reply, not a draft or a later message sent by the user', async () => {
    gmail([
      anchor,
      { id: 'draft', internalDate: '2', labelIds: ['DRAFT'] },
      { id: 'own', internalDate: '3', labelIds: ['SENT'] },
    ]);
    await register();
    const notice = vi.fn();
    await follow.tick(notice, new Date('2090-12-10'));
    expect(follow.watches()[0].status).toBe('waiting');
    gmail([anchor, { id: 'answer', internalDate: '3', labelIds: ['INBOX'] }]);
    await follow.tick(notice, new Date('2090-12-11'));
    await follow.tick(notice, new Date('2090-12-13'));
    expect(follow.watches()[0].status).toBe('answered');
    expect(notice).not.toHaveBeenCalled();
  });
  it('retries failed verification, then releases a single local draft without sending mail', async () => {
    gmail([anchor], false);
    await register();
    const notice = vi.fn();
    await follow.tick(notice, new Date('2090-12-13'));
    expect(follow.watches()[0].status).toBe('unverified');
    gmail([anchor]);
    await follow.tick(notice, new Date('2090-12-14'));
    await follow.tick(notice, new Date('2090-12-15'));
    expect(follow.watches()[0].status).toBe('due');
    expect(notice.mock.calls.at(-1)?.[1]).toContain('지난 일정 문의');
    expect(notice).toHaveBeenCalledTimes(2);
  });
});
