import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { AssistantWorkspace } from './workspace.js';
import { parsePosting, pastedPosting } from './job-posting.js';
import { JobWatch } from './job-watch.js';
import { JobTool } from './job-tool.js';
import type { AgentSession } from '../agent/agent-session.service.js';

const source = 'https://careers.example.org/jobs/1';
const original = AgentPaths.rootPath;
let temp: string, db: MemoryDb, jobs: JobWatch;
beforeEach(() => {
  temp = mkdtempSync(path.join(tmpdir(), 'myagent-jobs-'));
  AgentPaths.initialize(temp);
  db = new MemoryDb();
  jobs = new JobWatch(new AssistantWorkspace(db));
});
afterEach(() => {
  vi.restoreAllMocks();
  db.onApplicationShutdown();
  AgentPaths.initialize(original);
  if (path.dirname(temp) !== tmpdir() || !path.basename(temp).startsWith('myagent-jobs-'))
    throw Error('Unexpected fixture location');
  rmSync(temp, { recursive: true, force: true });
});
function page(required = 'C++, Redis', deadline = '2027-04-30') {
  return (
    '<html><head><title>Backend</title><script type="application/ld+json">' +
    JSON.stringify({
      '@graph': [
        {
          '@type': 'JobPosting',
          title: '서버 개발자',
          hiringOrganization: { name: 'Studio' },
          validThrough: deadline,
        },
      ],
    }) +
    '</script></head><body><main><h1>서버 개발자</h1><h2>자격 요건</h2><p>' +
    required +
    '</p><h2>우대 사항</h2><ul><li>Linux</li></ul><h2>담당 업무</h2><p>인벤토리 구현</p></main></body></html>'
  );
}
it('uses structured metadata and isolates requirements from other sections and forms', () => {
  const p = parsePosting(page());
  expect(p.company).toBe('Studio');
  expect(p.deadline).toEqual(['2027-04-30']);
  expect(p.required).toEqual(['C++, Redis']);
  expect(p.preferred).toEqual(['Linux']);
  expect(pastedPosting('서버 직군\n지원자격\nC++\n근무지역\n서울\n접수 중').required).toEqual(['C++']);
  expect(pastedPosting('서버 직군\n상시채용으로 조기 마감될 수 있습니다.').deadline).toHaveLength(1);
  expect(pastedPosting('신입 서버\n자격요건: C#\n우대사항\nRedis').required).toEqual(['C#']);
  expect(() => parsePosting('<title>403</title><body>로그인을 해주세요.</body>')).toThrow();
});
it('compares partial successes and links actual portfolio excerpts through the chat tool', async () => {
  vi.spyOn(jobs, 'read').mockRejectedValue(Error('HTTP 403'));
  const r = await new JobTool(jobs).execute(
    JSON.stringify({
      action: 'compare',
      portfolio: 'myagent',
      sources: [
        { url: source, text: '게임서버 개발\n자격 요건\nWebSocket, Redis' },
        { url: 'https://example.org/blocked' },
      ],
    }),
    {} as AgentSession,
  );
  const values = JSON.parse(r.content);
  expect(r.isSuccess).toBe(true);
  expect(values[0].origin).toContain('사용자');
  expect(values[0].portfolioExcerpts[0].line).toBeGreaterThan(0);
  expect(values[1].error).toMatch(/403/);
});
it('keeps a baseline across restart, handles read failures, and alerts only on selected changes', async () => {
  let snapshot = parsePosting(page());
  vi.spyOn(jobs, 'read').mockImplementation(async () => ({ source, posting: snapshot }));
  const watch = await jobs.watch(source, ['deadline']);
  expect((await jobs.watch(source)).id).toBe(watch.id);
  db.onApplicationShutdown();
  db = new MemoryDb();
  jobs = new JobWatch(new AssistantWorkspace(db));
  const read = vi.spyOn(jobs, 'read').mockImplementation(async () => ({ source, posting: snapshot }));
  const notify = vi.fn(),
    now = Date.parse(watch.nextCheck);
  read.mockRejectedValueOnce(Error('HTTP 503'));
  await jobs.tick(notify, now);
  expect(jobs.list()[0].error).toContain('503');
  snapshot = parsePosting(page('다른 자격'));
  await jobs.tick(notify, now + 3600000);
  expect(notify).not.toHaveBeenCalled();
  snapshot = parsePosting(page('다른 자격', '2027-05-31'));
  await jobs.tick(notify, now + 7200000);
  await jobs.tick(notify, now + 10800000);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0][1]).toContain('− 2027-04-30');
  expect(notify.mock.calls[0][1]).toContain('+ 2027-05-31');
  expect(jobs.remove(watch.id)).toBe(1);
  expect(jobs.list()).toEqual([]);
});
it('retains a queued change when notification delivery fails and drops a cancelled in-flight check', async () => {
  const p = parsePosting(page());
  const read = vi.spyOn(jobs, 'read').mockResolvedValue({ source, posting: p });
  const watch = await jobs.watch(source),
    due = Date.parse(watch.nextCheck);
  read.mockResolvedValue({ source, posting: parsePosting(page('C#')) });
  await expect(
    jobs.tick(() => {
      throw Error('subscriber unavailable');
    }, due),
  ).rejects.toThrow();
  const notify = vi.fn();
  await jobs.tick(notify, due + 1);
  expect(notify).toHaveBeenCalledTimes(1);
  read.mockImplementation(async () => {
    jobs.remove(watch.id);
    return { source, posting: p };
  });
  await jobs.tick(notify, due + 3600001);
  expect(notify).toHaveBeenCalledTimes(1);
});
