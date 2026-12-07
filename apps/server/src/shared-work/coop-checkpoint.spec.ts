import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { courseDoor, type CourseState } from '@myagent/protocol';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { CoopGames } from './coop.service.js';

const original = AgentPaths.rootPath;
const host = { id: 'host', name: 'host' },
  guest = { id: 'guest', name: 'guest' };
let dir: string, store: MemoryDb, games: CoopGames, id: string;
function saved(): CourseState {
  return JSON.parse(
    String(
      store.db!.prepare('SELECT state FROM board_games WHERE id=?').get(id)
        ?.state,
    ),
  );
}
const move = (seq: number, generation?: string) =>
  games.input(host, id, {
    seq,
    generation,
    controls: { dir: 1, down: false, jump: false },
  });
beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(path.join(tmpdir(), 'noi-coop-checkpoint-'));
  AgentPaths.initialize(dir);
  store = new MemoryDb();
  const account = store.db!.prepare(
    'INSERT INTO board_accounts VALUES(?,?,?,?,?)',
  );
  for (const u of [host, guest])
    account.run(u.id, u.id, u.name, 'salt', 'hash');
  games = new CoopGames(store);
  id = randomUUID();
  games.create(host, { id, mode: 'duo', peer: guest.name });
});
afterEach(() => {
  games.beforeApplicationShutdown();
  store.onApplicationShutdown();
  AgentPaths.initialize(original);
  vi.useRealTimers();
  if (
    path.dirname(dir) !== tmpdir() ||
    !path.basename(dir).startsWith('noi-coop-checkpoint-')
  )
    throw Error('Unexpected fixture');
  rmSync(dir, { recursive: true, force: true });
});
it('serves both members the live state, fences stale input and checkpoints only the latest active revision', () => {
  move(0);
  vi.advanceTimersByTime(500);
  move(1);
  expect(saved().revision).toBe(0);
  expect(games.list(guest)[0].state).toEqual(games.one(host, id).state);
  expect(games.one(guest, id).state.noi.seq).toBe(2);
  expect(() => move(0)).toThrow();
  expect(() => games.one({ id: 'outsider', name: 'other' }, id)).toThrow();
  vi.advanceTimersByTime(500);
  expect(saved().noi.seq).toBe(2);
  move(2);
  expect(saved().noi.seq).toBe(2);
  const previous = games.one(host, id);
  // Drop the old process's uncommitted heap without invoking its shutdown hook.
  vi.clearAllTimers();
  store.onApplicationShutdown();
  store = new MemoryDb();
  games = new CoopGames(store);
  const restored = games.one(guest, id);
  expect(restored.state).toEqual(saved());
  expect(restored.state.noi.seq).toBe(2);
  expect(restored.generation).not.toBe(previous.generation);
  expect(() => move(2, previous.generation)).toThrow();
  expect(move(2, restored.generation).seq).toBe(3);
});
it('flushes a moving room on graceful shutdown and persists a stopped room before notification', () => {
  move(0);
  vi.advanceTimersByTime(240);
  const live = structuredClone(games.one(host, id).state);
  games.beforeApplicationShutdown();
  expect(saved()).toEqual(live);
  games = new CoopGames(store);
  const observed: number[] = [];
  games.changes.subscribe(() => observed.push(saved().revision));
  games.one(guest, id);
  vi.advanceTimersByTime(800);
  expect(saved().noi.action).toBe('idle');
  expect(observed.at(-1)).toBe(games.one(guest, id).state.revision);
});
it('commits the castle finish before either member observes completion', () => {
  const s = saved();
  s.noi.finished = true;
  Object.assign(s.sian, { x: courseDoor, flag: true, grounded: true });
  store
    .db!.prepare('UPDATE board_games SET state=? WHERE id=?')
    .run(JSON.stringify(s), id);
  const notifications: boolean[] = [];
  games.changes.subscribe(() => notifications.push(saved().cleared));
  games.one(host, id);
  vi.advanceTimersByTime(60);
  expect(notifications).toEqual([true]);
  expect(games.one(guest, id).state.cleared).toBe(true);
});
it('rolls back a failed checkpoint and retries the latest revision for all rooms', () => {
  const second = randomUUID();
  games.create(host, { id: second, mode: 'duo', peer: guest.name });
  const rooms = [id, second];
  const update = (seq: number) => {
    for (const room of rooms)
      games.input(host, room, {
        seq,
        controls: { dir: 1, jump: false, down: false },
      });
  };
  update(0);
  store.db!.exec(
    "CREATE TRIGGER fail_save BEFORE UPDATE ON board_games WHEN OLD.id='" +
      second +
      "' BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  for (let i = 1; i <= 4; i++) {
    vi.advanceTimersByTime(250);
    update(i);
  }
  expect(saved().revision).toBe(0);
  store.db!.exec('DROP TRIGGER fail_save');
  for (let i = 5; i <= 8; i++) {
    vi.advanceTimersByTime(250);
    update(i);
  }
  expect(saved().noi.seq).toBe(8);
  const other = store
    .db!.prepare('SELECT state FROM board_games WHERE id=?')
    .get(second);
  expect(JSON.parse(String(other?.state)).noi.seq).toBe(8);
});
