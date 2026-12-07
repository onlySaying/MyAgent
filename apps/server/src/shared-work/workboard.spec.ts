import 'reflect-metadata';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentPaths } from '../core/agent-paths.js';
import { MemoryDb } from '../memory/memory-db.service.js';
import { Workboard } from './workboard.service.js';

const original = AgentPaths.rootPath;
let dir: string, storage: MemoryDb, board: Workboard;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'myagent-workboard-'));
  AgentPaths.initialize(dir);
  storage = new MemoryDb();
  board = new Workboard(storage);
});
afterEach(() => {
  storage.onApplicationShutdown();
  AgentPaths.initialize(original);
  if (
    path.dirname(dir) !== tmpdir() ||
    !path.basename(dir).startsWith('myagent-workboard-')
  )
    throw Error('Unexpected fixture path');
  rmSync(dir, { recursive: true, force: true });
});

it('persists account ownership and completes once even if a reply is lost', async () => {
  const first = await board.authenticate('민지', 'minji-fixture-pass', true);
  const second = await board.authenticate('준호', 'junho-fixture-pass', true);
  const id = randomUUID(),
    title = '시연 자료 검토';
  board.create(title, id, second.user);
  board.create(title, id, second.user);
  const updates: number[] = [];
  board.changes.subscribe(() => updates.push(1));
  board.transition(id, first.user, 'claim');
  board.transition(id, first.user, 'claim');
  expect(() => board.transition(id, second.user, 'claim')).toThrow(
    '먼저 맡았어요',
  );
  expect(() => board.transition(id, second.user, 'complete')).toThrow(
    '담당자만',
  );
  expect(board.tasks()[0].completed).toBeNull();
  board.transition(id, first.user, 'complete');
  const result = board.tasks();
  board.transition(id, first.user, 'complete');
  expect(updates).toHaveLength(2);
  storage.onApplicationShutdown();
  storage = new MemoryDb();
  board = new Workboard(storage);
  expect(board.tasks()).toEqual(result);
  expect(board.user(first.token)).toEqual(first.user);
  expect(board.user(second.token)).toEqual(second.user);
  expect(() => board.transition(id, second.user, 'complete')).toThrow(
    '담당자만',
  );
});

it('uses account credentials across sessions and revokes only the logged out session', async () => {
  const account = await board.authenticate('Minji', 'long-password-one', true);
  const otherSession = await board.authenticate(
    'minji',
    'long-password-one',
    false,
  );
  expect(otherSession.user).toEqual(account.user);
  expect(otherSession.token).not.toBe(account.token);
  await expect(
    board.authenticate('MINJI', 'long-password-two', true),
  ).rejects.toThrow('이미');
  await expect(
    board.authenticate('minji', 'incorrect-password', false),
  ).rejects.toThrow('확인');
  board.logout(account.token);
  expect(board.user(account.token)).toBeUndefined();
  expect(board.user(otherSession.token)).toEqual(account.user);
});
