// NES World 1-1, in 16-pixel metatile coordinates. Collision and drawing use the same rectangles.
// Surface reference: https://github.com/TheVGLC/TheVGLC/blob/master/Super%20Mario%20Bros/Processed/mario-1-1.txt
// Pipe routing and basement: https://github.com/Gold872/Super-Mario-Bros/tree/master/res/data/World1-1
export type CourseArea = 'surface' | 'cellar';
export type CourseRole = 'noi' | 'sian';
export type CourseOrder = 'help' | 'follow' | 'wait' | 'cross';
export interface CourseControls {
  dir: -1 | 0 | 1;
  jump: boolean;
  down: boolean;
}
export interface CourseRunner {
  x: number;
  y: number;
  vy: number;
  grounded: boolean;
  facing: number;
  area: CourseArea;
  checkpoint: boolean;
  flag: boolean;
  finished: boolean;
  seq: number;
  dir: number;
  lease: number;
  action: 'walk' | 'jump' | 'idle';
}
export interface CourseState {
  course: 'nes-1-1';
  noi: CourseRunner;
  sian: CourseRunner;
  order: CourseOrder;
  falls: number;
  revealed: boolean;
  cleared: boolean;
  revision: number;
}
export interface CourseRect {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'ground' | 'brick' | 'block' | 'step' | 'pipe' | 'sidepipe';
}
export const courseFlag = 198;
export const courseDoor = 204.5;
export const entrancePipe = 57;
export const returnPipe = 163;
export const hiddenBlock = { x: 64, y: 8 };
export const courseWidth = { surface: 212, cellar: 16 };
function rect(
  kind: CourseRect['kind'],
  x: number,
  y: number,
  w = 1,
  h = 1,
): CourseRect {
  return { kind, x, y, w, h };
}
const surface: CourseRect[] = [
  rect('ground', 0, 13, 69, 2),
  rect('ground', 71, 13, 15, 2),
  rect('ground', 89, 13, 64, 2),
  rect('ground', 155, 13, courseWidth.surface - 155, 2),
  rect('step', courseFlag, 12),
];
for (const [x, height] of [
  [28, 2],
  [38, 3],
  [46, 4],
  [57, 4],
  [163, 2],
  [179, 2],
]) {
  surface.push(rect('pipe', x, 13 - height, 2, height));
}
for (const [x, y, pattern] of [
  [16, 9, '?'],
  [20, 9, 'B?B?B'],
  [22, 5, '?'],
  [77, 9, 'B?B'],
  [80, 5, 'BBBBBBBB'],
  [91, 5, 'BBB?'],
  [94, 9, 'B'],
  [100, 9, 'BB'],
  [106, 9, '?'],
  [109, 5, '?'],
  [109, 9, '?'],
  [112, 9, '?'],
  [118, 9, 'B'],
  [121, 5, 'BBB'],
  [128, 5, 'B??B'],
  [129, 9, 'BB'],
  [168, 9, 'BB?B'],
] as const) {
  Array.from(pattern).forEach((tile, i) =>
    surface.push(rect(tile === 'B' ? 'brick' : 'block', x + i, y)),
  );
}
for (const [x, heights] of [
  [134, [1, 2, 3, 4]],
  [140, [4, 3, 2, 1]],
  [148, [1, 2, 3, 4, 4]],
  [155, [4, 3, 2, 1]],
  [181, [1, 2, 3, 4, 5, 6, 7, 8, 8]],
] as const) {
  heights.forEach((h, i) => surface.push(rect('step', x + i, 13 - h, 1, h)));
}
export const terrain: Record<CourseArea, CourseRect[]> = {
  surface,
  cellar: [
    rect('ground', 0, 13, 16, 2),
    rect('brick', 0, 2, 1, 11),
    rect('brick', 4, 2, 7),
    rect('brick', 4, 10, 7, 3),
    rect('pipe', 15, 2, 1, 11),
    rect('sidepipe', 13, 11, 3, 2),
  ],
};
