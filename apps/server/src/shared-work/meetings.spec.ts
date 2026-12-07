import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { Workboard, type BoardUser } from './workboard.service.js';
import { Meetings } from './meetings.service.js';
import { interpret } from './meeting-language.js';
const original = AgentPaths.rootPath,
  day = Date.parse('2026-12-07T10:00:00+09:00'),
  tue = '2026-12-08T15:00',
  wed = '2026-12-09T16:00';
let temp: string,
  db: MemoryDb,
  meet: Meetings,
  a: BoardUser,
  b: BoardUser,
  c: BoardUser,
  id: string;
beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(day);
  temp = mkdtempSync(path.join(tmpdir(), 'myagent-meeting-'));
  AgentPaths.initialize(temp);
  db = new MemoryDb();
  meet = new Meetings(db);
  const board = new Workboard(db);
  [a, b, c] = await Promise.all(
    ['민지', '준호', '예진'].map(
      async (name) =>
        (await board.authenticate(name, 'fixture-test-password', true)).user,
    ),
  );
  id = randomUUID();
  meet.create(a, id, '주간 회의', b.name);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.onApplicationShutdown();
  AgentPaths.initialize(original);
  if (
    path.dirname(temp) !== tmpdir() ||
    !path.basename(temp).startsWith('myagent-meeting-')
  )
    throw Error('fixture');
  rmSync(temp, { recursive: true, force: true });
});
const view = (u: BoardUser) => meet.list(u)[0];
function say(u: BoardUser, text: string) {
  const v = view(u);
  return meet.say(id, u, {
    agent: u.id === a.id ? 'noi' : 'sian',
    text,
    revision: v.revision,
    ownVersion: v.ownVersion,
  });
}
function agree() {
  say(a, '화요일 오후 세 시랑 수요일 오후 네 시 가능해');
  say(b, '난 수요일 오후 네 시가 좋아');
}
it('rejects a stale displayed confirmation and books exactly one alternative', () => {
  agree();
  const staleVersion = view(b).revision;
  say(a, '수요일에 면접 잡혔어. 화요일만 돼');
  expect(view(b).slots.find((s) => s.time === wed)?.peer).toBe(false);
  expect(() => meet.confirm(id, b, wed, staleVersion)).toThrow('바뀌었어요');
  expect(view(a).confirmed).toBeNull();
  say(b, '그럼 화요일 세 시로 잡아줘');
  const final = view(b);
  expect(final.confirmed).toBe(tue);
  meet.confirm(id, b, tue, final.revision);
  expect(view(a).revision).toBe(final.revision);
  expect(JSON.stringify(meet.list(b))).not.toContain('면접');
});
it('reopens a booking if the withdrawal arrives just after confirmation', () => {
  agree();
  const before = view(a);
  meet.confirm(id, b, wed, before.revision);
  meet.say(id, a, {
    text: '수요일 오후 네 시는 안 돼',
    agent: 'noi',
    ownVersion: before.ownVersion,
    revision: before.revision,
  });
  expect(view(b).confirmed).toBeNull();
  expect(() => meet.confirm(id, b, wed, view(b).revision)).toThrow();
});
it('limits visibility to the invited accounts and retains the snapshot on restart', () => {
  agree();
  expect(meet.list(c)).toEqual([]);
  expect(() => meet.confirm(id, c, wed, 2)).toThrow();
  const before = view(b);
  db.onApplicationShutdown();
  db = new MemoryDb();
  meet = new Meetings(db);
  expect(view(b)).toEqual(before);
});
it('rejects ambiguous dates and conflicting changes from a second device of the same user', () => {
  const before = view(a);
  say(a, '내일 오전 세 시랑 오후 세 시 가능해');
  expect(() => say(a, '내일 세 시로 잡아줘')).toThrow('오전');
  expect(() =>
    meet.say(id, a, { text: '모두 취소', agent: 'noi', ...before }),
  ).toThrow('바뀌었어요');
  expect(() => interpret('화요일에 만나요', [], day)).toThrow();
});
