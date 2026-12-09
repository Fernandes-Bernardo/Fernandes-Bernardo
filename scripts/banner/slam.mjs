// Variation "slam": a three-wheel omni ("kiwi") robot maps an unknown field.
// The field starts blank. As the LiDAR sees free floor and walls, an occupancy
// grid fills in, cell by cell, only where the sensor has line of sight; newly
// found walls flash, then settle. The robot explores three rooms, scans each
// with a full turn, returns home and saves the map. It plays once and rests on
// the finished map.

import * as profile from '../profile.mjs';
import { svg, THEMES } from '../theme.mjs';
import {
  DT,
  Sim,
  bezierChain,
  bezierD,
  headerText,
  keys,
  plannedRoute,
  poseAnimation,
  r1,
  readoutEntries,
  sees,
  segmentHitsRect,
  statusEntries,
  surfacePoints,
  textTrack,
  throughPoints,
  toWorld,
  trail,
  wheel,
} from './engine.mjs';

const FIELD = { x: 704, y: 40, w: 440, h: 272 };
const OBSTACLES = [
  { x: 880, y: 40, w: 10, h: 136 },
  { x: 984, y: 186, w: 160, h: 10 },
  { x: 800, y: 110, w: 36, h: 36 },
  { x: 1052, y: 92, w: 44, h: 36 },
  { x: 1010, y: 268, w: 50, h: 26 },
];
const HOME = [746, 276];
const COLS = 32, ROWS = 20;
const CW = FIELD.w / COLS, CH = FIELD.h / ROWS;
const RANGE = 150;
const MOUNT = [2, 0];
const FLASH = 0.6; // seconds a newly mapped wall stays lit
const STATUS_Y = FIELD.y + FIELD.h + 36;
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

const LEGS = {
  l1: [HOME, [750, 200], [752, 80]],
  l2: [[752, 80], [752, 190], [800, 232], [870, 240], [936, 236], [936, 150]],
  l3: [[936, 150], [976, 118], [1010, 100]],
  l4: [[1010, 100], [936, 160], [944, 232], [1040, 230], [1100, 232]],
  l5: [[1100, 232], [1000, 238], [900, 258], [800, 274], HOME],
};
const curve = (pts) => bezierChain(throughPoints(pts));

function simulate() {
  const sim = new Sim({ x: HOME[0], y: HOME[1], a: -90 });
  const go = { v: 90, acc: 160 };
  sim.status('Starting SLAM').hold(0.4).mark('p1').hold(0.7);
  sim.status('Exploring').follow(curve(LEGS.l1), go).mark('s1');
  sim.status('Scanning the room').rotateBy(360).mark('p2');
  sim.status('Exploring').follow(curve(LEGS.l2), go);
  sim.follow(curve(LEGS.l3), { ...go, heading: (u) => 270 + 90 * smooth(u) }).mark('s2');
  sim.status('Scanning the room').rotateBy(360).mark('p3');
  sim.status('Exploring').follow(curve(LEGS.l4), { ...go, heading: (u) => 720 + 90 * smooth(u / 0.5) }).mark('s3');
  sim.status('Scanning the room').rotateBy(180).mark('p4');
  sim.status('Returning home').follow(curve(LEGS.l5), { ...go, heading: (u) => 990 + 270 * smooth(u) });
  sim.status('Map saved').mark('saved').hold(2.6);
  return sim.finish();
}

const RUN = simulate();

/** The occupancy grid: which cells exist, what they are, and the frame the LiDAR first sees each one. */
function buildMap(frames) {
  const eye = frames.map((f) => toWorld(f, MOUNT));
  const cellOf = (x, y) => [Math.min(COLS - 1, Math.floor((x - FIELD.x) / CW)), Math.min(ROWS - 1, Math.floor((y - FIELD.y) / CH))];
  const overlaps = (c, r, o) => {
    const x = FIELD.x + c * CW, y = FIELD.y + r * CH;
    return x < o.x + o.w && x + CW > o.x && y < o.y + o.h && y + CH > o.y;
  };
  const grown = OBSTACLES.map((o) => ({ x: o.x - 1, y: o.y - 1, w: o.w + 2, h: o.h + 2 }));

  // Walls and obstacle faces: a cell is occupied from the first frame the sensor sees a face point inside it.
  const faces = surfacePoints({ field: FIELD, obstacles: OBSTACLES, step: 3, seed: 1, jitter: 0, dropout: 0 });
  const occupied = new Map();
  for (const p of faces) {
    const [c, r] = cellOf(p.x, p.y);
    const key = `${c},${r}`;
    const k = eye.findIndex((s) => sees(s, p, OBSTACLES, RANGE));
    const cell = occupied.get(key) ?? { c, r, seen: -1 };
    if (k >= 0 && (cell.seen < 0 || k < cell.seen)) cell.seen = k;
    occupied.set(key, cell);
  }

  // Free floor: known from the first frame the sensor has a clear line to the cell centre.
  const free = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (occupied.has(`${c},${r}`) || OBSTACLES.some((o) => overlaps(c, r, o))) continue;
      const centre = [FIELD.x + (c + 0.5) * CW, FIELD.y + (r + 0.5) * CH];
      const seen = eye.findIndex((s) => Math.hypot(s[0] - centre[0], s[1] - centre[1]) <= RANGE && !grown.some((o) => segmentHitsRect(s, centre, o)));
      free.push({ c, r, seen });
    }
  }
  return { free, occupied: [...occupied.values()] };
}

const MAP = buildMap(RUN.frames);

/** Rows of neighbouring cells first seen in the same frame, drawn as one rectangle. */
function mergeRows(cells) {
  const out = [];
  for (const cell of [...cells].sort((a, b) => a.r - b.r || a.c - b.c)) {
    const last = out.at(-1);
    if (last && last.r === cell.r && last.c + last.n === cell.c && last.seen === cell.seen) last.n++;
    else out.push({ ...cell, n: 1 });
  }
  return out;
}

function robotShape(t, { clock } = {}) {
  const frames = clock ? RUN.frames : null;
  const wheels = [60, 180, 300]
    .map((a) => {
      const r = (a * Math.PI) / 180;
      return wheel({ at: [r1(13 * Math.cos(r)), r1(13 * Math.sin(r))], dir: a + 90, len: 14, width: 5, t, frames, clock });
    })
    .join('');
  const spinner = clock
    ? `<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="0.6s" repeatDur="${clock.T.toFixed(2)}s" fill="freeze"/>`
    : '';
  return `<path d="M 22 0 L -11 19 L -11 -19 Z" fill="${t.ink}"/>${wheels}
    <circle cx="${MOUNT[0]}" cy="0" r="6" fill="${t.ground}"/>
    <g transform="translate(${MOUNT[0]} 0)"><rect x="0" y="-1" width="5" height="2" fill="${t.ink}">${spinner}</rect></g>`;
}

const cellBox = (c, r, n = 1, inset = 0) =>
  `x="${r1(FIELD.x + c * CW + inset)}" y="${r1(FIELD.y + r * CH + inset)}" width="${r1(n * CW - 2 * inset)}" height="${r1(CH - 2 * inset)}"`;

export function build(theme) {
  const t = THEMES[theme];
  const { T, frames, statuses, events: e } = RUN;
  const clock = { T, loop: 'once' };
  const at = (k) => `${r1(k * DT * 100) / 100}s`;
  const set = (attr, to, k) => `<set attributeName="${attr}" to="${to}" begin="${at(k)}" fill="freeze"/>`;

  const known = MAP.free.filter((c) => c.seen >= 0);
  const freeCells = mergeRows(known)
    .map((c) => `<rect data-role="cell" data-kind="free" class="f" ${cellBox(c.c, c.r, c.n)} opacity="${c.seen === 0 ? 1 : 0}">${c.seen > 0 ? set('opacity', 1, c.seen) : ''}</rect>`)
    .join('');
  const neverSeen = MAP.free
    .filter((c) => c.seen < 0)
    .map((c) => `<rect data-role="cell" data-kind="free" class="f" ${cellBox(c.c, c.r)} opacity="0"/>`)
    .join('');
  const flashFrames = Math.round(FLASH / DT);
  const walls = MAP.occupied
    .filter((c) => c.seen >= 0)
    .map(
      (c) =>
        `<rect data-role="cell" data-kind="occupied" ${cellBox(c.c, c.r)} fill="${t.accent}" opacity="${c.seen === 0 ? 1 : 0}">${c.seen > 0 ? set('opacity', 1, c.seen) : ''}${set(
          'fill',
          t.muted,
          c.seen + flashFrames,
        )}</rect>`,
    )
    .join('');

  const total = MAP.free.length;
  const knownBy = (k) => known.filter((c) => c.seen <= k).length;
  const coverage = readoutEntries(frames, (k) => `Map ${Math.floor((100 * knownBy(k)) / total)}%`, { hold: 0.2 });

  const { translate, rotate } = poseAnimation(frames, clock);
  const plans = [
    [LEGS.l1, e.p1, e.s1],
    [[...LEGS.l2, ...LEGS.l3.slice(1)], e.p2, e.s2],
    [LEGS.l4, e.p3, e.s3],
    [LEGS.l5, e.p4, e.saved],
  ]
    .map(([pts, from, to]) => plannedRoute({ d: bezierD(throughPoints(pts)), from, to, t, clock }))
    .join('');

  const field = `
<rect data-role="field" x="${FIELD.x}" y="${FIELD.y}" width="${FIELD.w}" height="${FIELD.h}" fill="${t.surface}"/>
${OBSTACLES.map((o) => `<rect data-role="obstacle" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${t.surface}"/>`).join('\n')}`;

  const moving = `
<g class="move">
  <g shape-rendering="crispEdges">${freeCells}${neverSeen}${walls}</g>
  ${plans}
  ${trail(frames, clock, { stroke: t.accent, fade: keys('opacity', [[0, 1], [e.saved + 0.3, 1], [e.saved + 1.3, 0], [T, 0]], clock) })}
  <g>${translate}<g data-role="robot">${rotate}${robotShape(t, { clock })}</g></g>
  ${textTrack({ role: 'status', entries: statusEntries(statuses), clock, x: FIELD.x, y: STATUS_Y, bullet: t.accent })}
  ${textTrack({ role: 'readout', entries: coverage, clock, x: FIELD.x + FIELD.w, y: STATUS_Y, anchor: 'end' })}
</g>`;

  const last = frames.at(-1);
  const still = `
<g class="still">
  <g shape-rendering="crispEdges">${mergeRows(known.map((c) => ({ ...c, seen: 0 }))).map((c) => `<rect class="f" ${cellBox(c.c, c.r, c.n)}/>`).join('')}
  ${MAP.occupied.filter((c) => c.seen >= 0).map((c) => `<rect ${cellBox(c.c, c.r)} fill="${t.muted}"/>`).join('')}</g>
  <g transform="translate(${r1(last.x)} ${r1(last.y)}) rotate(${r1(last.a)})"><g data-role="robot-still">${robotShape(t)}</g></g>
  <rect x="${FIELD.x}" y="${STATUS_Y - 11}" width="10" height="10" fill="${t.accent}"/><text x="${FIELD.x + 20}" y="${STATUS_Y}" font-size="20" class="muted">Map saved</text>
  <text x="${FIELD.x + FIELD.w}" y="${STATUS_Y}" font-size="20" text-anchor="end" class="muted num">${coverage.at(-1).text}</text>
</g>`;

  return svg({
    w: 1200,
    h: STATUS_Y + 28,
    t,
    css: `\n  .f { fill: ${t.ground}; }`,
    attrs: { variant: 'slam', duration: T.toFixed(2), loop: 'once' },
    title: `${profile.NAME} — ${profile.ROLE}. ${profile.LINES.join('. ')}. Animation: a three-wheel omni robot explores an unknown field and builds an occupancy-grid map with its LiDAR, then saves it.`,
    body: `${headerText(profile)}${field}${moving}${still}`,
  });
}
