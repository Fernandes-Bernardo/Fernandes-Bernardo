// Variation "mission": a differential-drive delivery robot with a gripper.
// It leaves its charging dock, fetches a part from a station, delivers it to
// the drop zone and backs into the dock again, mapping the field with its
// LiDAR on the way. The loop closes on the docked robot, so it never jumps.

import * as profile from '../profile.mjs';
import { svg, THEMES } from '../theme.mjs';
import {
  DT,
  Sim,
  headerText,
  initialOpacity,
  keys,
  lidarLayer,
  plannedRoute,
  poseAnimation,
  r1,
  readoutEntries,
  shownDuring,
  statusEntries,
  surfacePoints,
  textTrack,
  timing,
  toWorld,
  trail,
  wheel,
} from './engine.mjs';

const FIELD = { x: 704, y: 40, w: 440, h: 272 };
const OBSTACLES = [
  { x: 830, y: 70, w: 52, h: 52 },
  { x: 970, y: 214, w: 80, h: 26 },
  { x: 744, y: 64, w: 36, h: 36 },
  { x: 1010, y: 60, w: 36, h: 36 },
  { x: 760, y: 168, w: 60, h: 40 },
];
const DOCK = [746, 272];
const PART = [920, 141];
const ZONE = { x: 1074, y: 52, w: 52, h: 52 };
const GRIP = 23; // a held part sits this far ahead of the robot centre
const LIDAR = [-4, 0]; // the scanner sits slightly behind the centre
const RANGE = 160;
const STATUS_Y = FIELD.y + FIELD.h + 36;

function simulate() {
  const sim = new Sim({ x: DOCK[0], y: DOCK[1], a: 0 });
  const slow = { v: 30, acc: 120 };
  sim.status('Docked').hold(1.2);
  sim.status('Planning route').mark('plan1').hold(0.9);
  sim.status('Driving to the station').driveTo([920, 272]).driveTo([920, 190]).driveTo([920, 164], slow);
  sim.status('Picking up the part').mark('arrive1').hold(0.15).mark('close').hold(0.35).mark('pick').hold(0.5);
  sim.status('Planning route').mark('plan2').hold(0.9);
  sim.status('Delivering').driveTo([1100, 164]).driveTo([1100, 126]).driveTo([1100, 102], slow);
  sim.status('Placing the part').mark('arrive2').hold(0.3).mark('drop').hold(0.15).mark('open').hold(0.55);
  sim
    .status('Returning to dock')
    .driveTo([1100, 150], { reverse: true, v: 45, acc: 120 })
    .driveTo([1100, 272])
    .driveTo([800, 272])
    .turnTo(0)
    .driveTo(DOCK, { reverse: true, v: 40, acc: 120 });
  sim.status('Docked').mark('docked').hold(2.4);
  return sim.finish();
}

const RUN = simulate();
const POINTS = surfacePoints({ field: FIELD, obstacles: OBSTACLES, step: 11, seed: 23 });

function robotShape(t, { clock, carried = '' } = {}) {
  const frames = clock ? RUN.frames : null;
  const e = RUN.events;
  const k = (s) => (s / clock.T).toFixed(4);
  const finger = (y, dy) =>
    `<rect x="17" y="${y}" width="12" height="3" fill="${t.muted}">${
      clock
        ? `<animateTransform attributeName="transform" type="translate" values="0 0;0 0;0 ${dy};0 ${dy};0 0;0 0" keyTimes="0;${k(e.close)};${k(e.close + 0.3)};${k(e.open)};${k(e.open + 0.3)};1" ${timing(clock)}/>`
        : ''
    }</rect>`;
  const spinner = clock
    ? `<animateTransform attributeName="transform" type="rotate" from="0 ${LIDAR[0]} 0" to="360 ${LIDAR[0]} 0" dur="0.6s" repeatCount="indefinite"/>`
    : '';
  return `${wheel({ at: [0, -17], dir: 0, len: 20, width: 7, t, frames, clock })}${wheel({ at: [0, 17], dir: 0, len: 20, width: 7, t, frames, clock })}
    <rect x="-17" y="-14" width="34" height="28" fill="${t.ink}"/>
    ${finger(-11, 2)}${finger(8, -2)}
    <circle cx="${LIDAR[0]}" cy="0" r="6" fill="${t.ground}"/>
    <rect x="${LIDAR[0]}" y="-1" width="5" height="2" fill="${t.ink}">${spinner}</rect>
    ${carried}`;
}

export function build(theme) {
  const t = THEMES[theme];
  const { T, frames, statuses, events: e } = RUN;
  const clock = { T, loop: 'seamless' };

  const lidar = lidarLayer({
    points: POINTS,
    frames,
    obstacles: OBSTACLES,
    mount: LIDAR,
    range: RANGE,
    t,
    clock,
    forget: keys('opacity', [[0, 1], [e.docked + 0.2, 1], [e.docked + 0.8, 0], [T, 0]], clock),
  });

  const { translate, rotate } = poseAnimation(frames, clock);
  // A part on the floor: shown during `intervals`, inside a group that carries its fades.
  const floorPart = ([x, y], intervals, fades) =>
    `<g>${keys('opacity', fades, clock)}<rect data-role="part" data-part="crate" x="${r1(x - 6)}" y="${r1(y - 6)}" width="12" height="12" fill="${t.accent}" opacity="${initialOpacity(intervals)}">${shownDuring(intervals, clock)}</rect></g>`;
  const dropped = toWorld(frames[Math.round(e.drop / DT)], [GRIP, 0]);
  const carried = `<rect data-role="part" data-part="crate" x="${GRIP - 6}" y="-6" width="12" height="12" fill="${t.accent}" opacity="0">${shownDuring([[e.pick, e.drop]], clock)}</rect>`;

  const speed = readoutEntries(frames, (k) => {
    const n = frames[Math.min(k + 1, frames.length - 1)];
    const v = Math.hypot(n.x - frames[k].x, n.y - frames[k].y) / DT;
    return `${(Math.round(v / 5) * 0.05).toFixed(2)} m/s`;
  });

  const field = `
<rect data-role="field" x="${FIELD.x}" y="${FIELD.y}" width="${FIELD.w}" height="${FIELD.h}" fill="${t.surface}"/>
${OBSTACLES.map((o) => `<rect data-role="obstacle" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${t.surface2}"/>`).join('\n')}
<rect x="712" y="250" width="40" height="44" fill="${t.surface2}"/>
<rect x="712" y="262" width="4" height="6" fill="${t.muted}"/><rect x="712" y="276" width="4" height="6" fill="${t.muted}"/>
<rect x="902" y="124" width="36" height="34" fill="${t.surface2}"/>
<rect x="${ZONE.x + 1.5}" y="${ZONE.y + 1.5}" width="${ZONE.w - 3}" height="${ZONE.h - 3}" fill="none" stroke="${t.accent}" stroke-width="3"/>`;

  const moving = `
<g class="move">
  ${lidar.animated}
  ${plannedRoute({ d: `M ${DOCK.join(' ')} L 920 272 L 920 164`, from: e.plan1, to: e.arrive1, t, clock })}
  ${plannedRoute({ d: 'M 920 164 L 1100 164 L 1100 102', from: e.plan2, to: e.arrive2, t, clock })}
  ${trail(frames, clock, { stroke: t.accent, fade: keys('opacity', [[0, 1], [e.docked + 0.2, 1], [e.docked + 0.7, 0], [T, 0]], clock) })}
  ${floorPart(PART, [[0, e.pick], [e.docked + 1.0, T]], [[0, 1], [e.docked + 0.9, 1], [e.docked + 1.0, 0], [e.docked + 1.4, 1], [T, 1]])}
  ${floorPart(dropped, [[e.drop, e.docked + 0.7]], [[0, 1], [e.docked + 0.3, 1], [e.docked + 0.7, 0], [e.docked + 0.8, 1], [T, 1]])}
  <g>${translate}<g data-role="robot">${rotate}${robotShape(t, { clock, carried })}</g></g>
  ${textTrack({ role: 'status', entries: statusEntries(statuses), clock, x: FIELD.x, y: STATUS_Y, bullet: t.accent })}
  ${textTrack({ role: 'readout', entries: speed, clock, x: FIELD.x + FIELD.w, y: STATUS_Y, anchor: 'end' })}
</g>`;

  const still = `
<g class="still">
  ${lidar.still}
  <path d="M ${frames.map((f) => `${r1(f.x)} ${r1(f.y)}`).join(' L ')}" fill="none" stroke="${t.accent}" stroke-width="3" stroke-linejoin="round"/>
  <rect x="${r1(dropped[0] - 6)}" y="${r1(dropped[1] - 6)}" width="12" height="12" fill="${t.accent}"/>
  <g transform="translate(${DOCK[0]} ${DOCK[1]})"><g data-role="robot-still">${robotShape(t)}</g></g>
  <rect x="${FIELD.x}" y="${STATUS_Y - 11}" width="10" height="10" fill="${t.accent}"/><text x="${FIELD.x + 20}" y="${STATUS_Y}" font-size="20" class="muted">Part delivered · docked</text>
</g>`;

  return svg({
    w: 1200,
    h: STATUS_Y + 28,
    t,
    attrs: { variant: 'mission', duration: T.toFixed(2), loop: 'seamless' },
    title: `${profile.NAME} — ${profile.ROLE}. ${profile.LINES.join('. ')}. Animation: a delivery robot leaves its dock, picks up a part, delivers it and docks again while its LiDAR maps the field.`,
    body: `${headerText(profile)}${field}${moving}${still}`,
  });
}
