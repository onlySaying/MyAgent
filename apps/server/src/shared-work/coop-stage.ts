export type Role = 'noi' | 'sian';
export type Move = 'left' | 'right' | 'hopLeft' | 'hopRight';
export type Order = 'help' | 'switch' | 'cross' | 'follow' | 'wait';
export type Pawn = {
  x: number;
  from: number;
  facing: number;
  seq: number;
  at: number;
  action: 'walk' | 'jump' | 'idle';
};
export type Stage = {
  noi: Pawn;
  sian: Pawn;
  latched: boolean;
  falls: number;
  cleared: boolean;
  order: Order;
  revision: number;
};
export const MOVE_MS = 260;
export const firstPad = 3,
  lever = 9,
  exit = 15;
const pawn = (x: number): Pawn => ({
  x,
  from: x,
  facing: 1,
  seq: 0,
  at: 0,
  action: 'idle',
});
export const startStage = (): Stage => ({
  noi: pawn(1),
  sian: pawn(0),
  latched: false,
  falls: 0,
  cleared: false,
  order: 'help',
  revision: 0,
});
export const powered = (s: Stage) =>
  s.latched || s.noi.x === firstPad || s.sian.x === firstPad;
const inBridge = (x: number) => x >= 5 && x <= 7;
export function advance(s: Stage, role: Role, move: Move, now: number) {
  if (s.cleared) return false;
  const p = s[role],
    jump = move.startsWith('hop'),
    dir = move === 'left' || move === 'hopLeft' ? -1 : 1;
  const x = Math.max(0, Math.min(exit, p.x + dir * (jump ? 2 : 1)));
  if (x === p.x || now - p.at < MOVE_MS) return false;
  Object.assign(p, {
    from: p.x,
    x,
    facing: dir,
    at: now,
    seq: p.seq + 1,
    action: jump ? 'jump' : 'walk',
  });
  if (x === lever) s.latched = true;
  if (
    [s.noi, s.sian].some((q) => q.x === 12 || (inBridge(q.x) && !powered(s)))
  ) {
    s.falls++;
    for (const [index, q] of [s.noi, s.sian].entries()) {
      const dest = s.latched ? lever : 1 - index;
      Object.assign(q, {
        x: dest,
        from: dest,
        at: now,
        action: 'idle',
        seq: q.seq + 1,
      });
    }
  }
  s.cleared = s.noi.x === exit && s.sian.x === exit;
  s.revision++;
  return true;
}
export function botMove(s: Stage): Move | null {
  if (s.cleared || s.order === 'wait') return null;
  const p = s.sian.x,
    h = s.noi.x;
  let target: number;
  switch (s.order) {
    case 'switch':
      target = firstPad;
      break;
    case 'cross':
      target = exit;
      break;
    case 'follow':
      target = h;
      break;
    default:
      target = s.latched ? exit : h === firstPad ? lever : firstPad;
  }
  if (!s.latched && !powered(s) && p <= 4 && target >= 5) target = 4;
  if (p === target) return null;
  if (p < target) return p === 11 ? 'hopRight' : 'right';
  return p === 13 ? 'hopLeft' : 'left';
}
export function understandOrder(text: string): Order | null {
  if (/기다|멈춰|잠깐|서 있어/.test(text) && !/(발판|스위치)/.test(text))
    return 'wait';
  if (/스위치|발판|버튼/.test(text)) return 'switch';
  if (/건너|건너가|건너와|다리.*내려|반대편|도착|출구/.test(text))
    return 'cross';
  if (/따라|이리 와|내 쪽/.test(text)) return 'follow';
  if (/도와|알아서|자유/.test(text)) return 'help';
  return null;
}
