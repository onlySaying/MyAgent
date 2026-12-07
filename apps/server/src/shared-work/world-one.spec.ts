import { describe, expect, it } from 'vitest';
import { courseDoor } from '@myagent/protocol';
import { startCourse, controlCourse, tickCourse } from './world-one.js';

describe('World 1-1', () => {
  it('shares an empty hidden block and requires both arrivals', () => {
    const s = startCourse();
    s.noi.x = 64.5;
    controlCourse(s, 'noi', { dir: 0, jump: true, down: false }, 100);
    for (let i = 0; i < 25; i++) tickCourse(s, false, 100 + i * 40, 40);
    expect(s.revealed).toBe(true);
    for (const role of ['noi', 'sian'] as const) {
      Object.assign(s[role], { x: courseDoor - 0.05, flag: true });
      tickCourse(s, false, 1500, 40);
      expect(s.cleared).toBe(role === 'sian');
    }
  });
  it('keeps each runner’s pipe route and checkpoint independent', () => {
    const s = startCourse();
    Object.assign(s.noi, { x: 58, y: 9 });
    controlCourse(s, 'noi', { dir: 0, jump: false, down: true }, 100);
    expect([s.noi.area, s.sian.area]).toEqual(['cellar', 'surface']);
    Object.assign(s.noi, { x: 12.68, y: 13, grounded: true });
    controlCourse(s, 'noi', { dir: 1, jump: false, down: false }, 140);
    tickCourse(s, false, 160, 20);
    expect([s.noi.area, s.noi.checkpoint]).toEqual(['surface', true]);
    s.noi.y = 17;
    tickCourse(s, false, 180, 20);
    expect([s.falls, s.noi.x, s.sian.x]).toEqual([1, 80.5, 1.5]);
  });
  it('bounds lost key-up and keeps a disconnected runner still', () => {
    const s = startCourse();
    controlCourse(s, 'noi', { dir: 1, jump: false, down: false }, 1000);
    for (let t = 1040; t < 1900; t += 40) tickCourse(s, false, t, 40);
    const at = s.noi.x;
    expect(at).toBeGreaterThan(2.5);
    tickCourse(s, false, 2200, 60);
    expect(s.noi.x).toBe(at);
  });
});
