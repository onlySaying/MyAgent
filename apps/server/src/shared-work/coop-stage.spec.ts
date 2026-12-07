import { describe, expect, it } from 'vitest';
import {
  advance,
  botMove,
  MOVE_MS,
  powered,
  startStage,
  understandOrder,
} from './coop-stage.js';
describe('구름 우체국', () => {
  it('opens the temporary bridge only while someone holds the pad and resets both players if the support is lost', () => {
    const s = startStage();
    let t = 1000;
    advance(s, 'noi', 'hopRight', (t += MOVE_MS));
    for (let i = 0; i < 5; i++) advance(s, 'sian', 'right', (t += MOVE_MS));
    expect(powered(s)).toBe(true);
    expect(s.sian.x).toBe(5);
    advance(s, 'noi', 'left', (t += MOVE_MS));
    expect([s.falls, s.noi.x, s.sian.x, s.cleared, powered(s)]).toEqual([
      1,
      1,
      0,
      false,
      false,
    ]);
  });
  it('rate-limits input and requires both players to finish after fixing the bridge', () => {
    const s = startStage();
    let t = 1000;
    advance(s, 'noi', 'hopRight', t);
    expect(advance(s, 'noi', 'right', t + 50)).toBe(false);
    for (let i = 1; i <= 11; i++) advance(s, 'sian', 'right', (t += MOVE_MS));
    expect(s.latched).toBe(true);
    advance(s, 'sian', 'hopRight', (t += MOVE_MS));
    advance(s, 'sian', 'hopRight', (t += MOVE_MS));
    expect(s.cleared).toBe(false);
    while (s.noi.x < 11) advance(s, 'noi', 'right', (t += MOVE_MS));
    advance(s, 'noi', 'hopRight', (t += MOVE_MS));
    advance(s, 'noi', 'hopRight', (t += MOVE_MS));
    expect(s.cleared).toBe(true);
    expect(advance(s, 'sian', 'left', (t += MOVE_MS))).toBe(false);
  });
  it('uses the same movement and gap rules for a companion following a command', () => {
    const s = startStage();
    let t = 1000;
    s.order = understandOrder('시안아 스위치 누르고 있어')!;
    for (let i = 0; i < 3; i++) advance(s, 'sian', botMove(s)!, (t += MOVE_MS));
    expect(botMove(s)).toBeNull();
    while (s.noi.x < 9) advance(s, 'noi', 'right', (t += MOVE_MS));
    s.order = understandOrder('다리를 건너가')!;
    for (let i = 0; i < 15 && botMove(s); i++)
      advance(s, 'sian', botMove(s)!, (t += MOVE_MS));
    expect([s.sian.x, s.falls, s.latched]).toEqual([15, 0, true]);
    expect(understandOrder('오늘 날씨')).toBeNull();
  });
});
