import {
  courseDoor,
  courseFlag,
  courseWidth,
  entrancePipe,
  hiddenBlock,
  returnPipe,
  terrain,
  type CourseArea,
  type CourseControls,
  type CourseRole,
  type CourseRunner,
  type CourseState,
} from '@myagent/protocol';

const speed = 7.5,
  gravity = 39,
  jumpSpeed = 19.7;
const half = 0.31,
  height = 0.91,
  epsilon = 0.00001;
export const tickMs = 60;
const solids = Object.fromEntries(
  Object.entries(terrain).map(([area, blocks]) => {
    const grid = new Set<number>();
    for (const { x, y, w, h } of blocks)
      for (let col = x; col < x + w; col++)
        for (let row = y; row < y + h; row++) grid.add(row * 256 + col);
    return [area, grid];
  }),
) as Record<CourseArea, Set<number>>;
function runner(x: number): CourseRunner {
  return {
    x,
    y: 13,
    vy: 0,
    dir: 0,
    grounded: true,
    facing: 1,
    area: 'surface',
    checkpoint: false,
    flag: false,
    finished: false,
    seq: 0,
    lease: 0,
    action: 'idle',
  };
}
export function startCourse(): CourseState {
  return {
    course: 'nes-1-1',
    noi: runner(2.5),
    sian: runner(1.5),
    order: 'help',
    falls: 0,
    cleared: false,
    revision: 0,
    revealed: false,
  };
}
function solid(s: CourseState, area: CourseArea, col: number, row: number) {
  return (
    col >= 0 &&
    col < courseWidth[area] &&
    row >= 0 &&
    (solids[area].has(row * 256 + col) ||
      (area === 'surface' &&
        s.revealed &&
        col === hiddenBlock.x &&
        row === hiddenBlock.y))
  );
}
function jump(p: CourseRunner) {
  if (p.grounded && !p.flag) {
    p.vy = -jumpSpeed;
    p.grounded = false;
  }
}
function enterPipe(p: CourseRunner) {
  if (
    p.area !== 'surface' ||
    !p.grounded ||
    Math.abs(p.y - 9) > epsilon ||
    p.x < entrancePipe + 0.3 ||
    p.x > entrancePipe + 1.7
  )
    return;
  Object.assign(p, {
    area: 'cellar',
    x: 2.5,
    y: 2,
    vy: 0,
    grounded: false,
    action: 'jump',
  });
}
export function controlCourse(
  s: CourseState,
  role: CourseRole,
  c: CourseControls,
  now: number,
) {
  const p = s[role];
  p.seq++;
  p.dir = c.dir;
  // Expiring a held key releases a player even if the network loses keyup.
  p.lease = now + 650;
  if (c.down) enterPipe(p);
  if (c.jump) jump(p);
  s.revision++;
}
function companionDirection(s: CourseState) {
  const p = s.sian,
    h = s.noi;
  if (s.order === 'wait' || p.finished) return 0;
  if (p.area === 'cellar') {
    if (p.x >= 11.65 && p.y < 12.9) return p.x >= 12.4 ? -1 : 0;
    return 1;
  }
  const toPipe = h.area === 'cellar' && s.order !== 'cross';
  const target = toPipe
    ? entrancePipe + 1
    : s.order === 'cross' || h.flag
      ? courseDoor
      : h.x;
  const tolerance = toPipe ? 0.3 : h.flag || s.order === 'cross' ? 0.1 : 1.5;
  return Math.abs(target - p.x) > tolerance ? Math.sign(target - p.x) : 0;
}
function navigate(s: CourseState, dir: number) {
  const p = s.sian;
  if (p.area === 'surface' && s.noi.area === 'cellar' && s.order !== 'cross')
    enterPipe(p);
  if (!dir || !p.grounded) return;
  const ahead = Math.floor(p.x + dir * 1.45),
    foot = Math.floor(p.y - epsilon);
  const near = Math.floor(p.x + dir * 0.45);
  const wall = solid(s, p.area, near, foot) || solid(s, p.area, ahead, foot);
  const gap = !solid(s, p.area, ahead, 13) && p.area === 'surface' && p.y >= 9;
  // The low side opening must be entered on foot.
  if (p.area === 'cellar' && p.x > 10) return;
  if (wall || gap) jump(p);
}
function integrate(
  s: CourseState,
  p: CourseRunner,
  direction: number,
  dt: number,
) {
  if (p.finished) return;
  const dir = p.flag ? 1 : direction;
  if (dir) p.facing = dir;
  const isSolid = (x: number, y: number) => solid(s, p.area, x, y);
  let x = Math.max(
    half,
    Math.min(courseWidth[p.area] - half, p.x + dir * speed * dt),
  );
  const face = Math.floor(x + dir * (half - epsilon));
  for (
    let row = Math.floor(p.y - height + epsilon);
    dir && row <= Math.floor(p.y - epsilon);
    row++
  ) {
    if (isSolid(face, row)) {
      x = dir > 0 ? face - half : face + 1 + half;
      break;
    }
  }
  // The horizontal mouth in the basement returns each runner independently.
  if (
    p.area === 'cellar' &&
    dir > 0 &&
    x >= 13 - half - epsilon &&
    p.y > 12.5
  ) {
    Object.assign(p, {
      area: 'surface',
      x: returnPipe + 1,
      y: 11,
      vy: 0,
      grounded: true,
      checkpoint: true,
    });
    return;
  }
  const moved = Math.abs(p.x - x) > epsilon;
  p.x = x;
  p.vy = Math.min(25, p.vy + gravity * dt);
  const falling = p.vy >= 0;
  let y = p.y + p.vy * dt;
  const row = Math.floor(falling ? y : y - height);
  p.grounded = false;
  for (
    let col = Math.floor(x - half + epsilon);
    col <= Math.floor(x + half - epsilon);
    col++
  ) {
    if (
      !falling &&
      p.area === 'surface' &&
      col === hiddenBlock.x &&
      row === hiddenBlock.y &&
      p.y - height >= hiddenBlock.y + 1 - epsilon
    )
      s.revealed = true;
    if (isSolid(col, row)) {
      y = falling ? row : row + 1 + height;
      p.vy = 0;
      p.grounded = falling;
      break;
    }
  }
  p.y = y;
  if (p.area === 'surface') {
    if (p.x >= 80 && p.grounded) p.checkpoint = true;
    if (p.x >= courseFlag + 0.25) p.flag = true;
    if (p.flag && p.x >= courseDoor) {
      p.x = courseDoor;
      p.finished = p.grounded;
      p.dir = 0;
    }
  }
  p.action = p.finished
    ? 'idle'
    : !p.grounded
      ? 'jump'
      : moved
        ? 'walk'
        : 'idle';
  if (p.y > 16) {
    const { seq, checkpoint } = p;
    Object.assign(p, runner(checkpoint ? 80.5 : 2.5), { seq, checkpoint });
    s.falls++;
  }
}
export function courseActive(s: CourseState, ai: boolean, now: number) {
  return (
    !s.cleared &&
    ([s.noi, s.sian].some(
      (p) =>
        !p.finished &&
        (!p.grounded ||
          p.flag ||
          (p.dir !== 0 && p.lease >= now) ||
          p.action === 'walk'),
    ) ||
      (ai &&
        (companionDirection(s) !== 0 ||
          (s.order !== 'wait' &&
            s.noi.area === 'cellar' &&
            s.sian.area === 'surface'))))
  );
}
export function tickCourse(
  s: CourseState,
  ai: boolean,
  now: number,
  elapsed: number,
) {
  if (s.cleared) return;
  const duration = Math.min(120, Math.max(0, elapsed));
  const count = Math.ceil(duration / (1000 / 60));
  for (let i = 0; i < count; i++) {
    for (const role of ['noi', 'sian'] as const) {
      const p = s[role];
      let dir = p.lease >= now ? p.dir : 0;
      if (ai && role === 'sian') {
        dir = companionDirection(s);
        if (s.order !== 'wait') navigate(s, dir);
      }
      integrate(s, p, dir, duration / count / 1000);
    }
  }
  s.cleared = s.noi.finished && s.sian.finished;
  s.revision++;
}
