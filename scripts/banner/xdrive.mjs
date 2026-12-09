// Variation "xdrive": a holonomic robot on four omni wheels set at 45°.
// It follows a planned spline, swallowing three balls with its front intake,
// slides sideways into position while turning to face the goal, shoots them
// one by one, then spins a full turn on the way back to its start.

import * as profile from '../profile.mjs';
import { svg, THEMES } from '../theme.mjs';
import {
  DT,
  Sim,
  bezierChain,
  dist,
  headerText,
  keys,
  lidarLayer,
  plannedRoute,
  poseAnimation,
  r1,
  readoutEntries,
  shownDuring,
  statusEntries,
  steps,
  surfacePoints,
  textTrack,
  throughPoints,
  timing,
  toWorld,
  trail,
  wheel,
} from './engine.mjs';

const FIELD = { x: 704, y: 40, w: 440, h: 272 };
const OBSTACLES = [
  { x: 896, y: 156, w: 64, h: 52 },
  { x: 792, y: 66, w: 30, h: 30 },
  { x: 1040, y: 56, w: 30, h: 30 },
];
const GOAL = { x: 1126, y: 120, w: 18, h: 56 };
const START = [760, 252];
const SHOOT = [1050, 148];
const INTAKE = 20;
const RANGE = 160;
const STATUS_Y = FIELD.y + FIELD.h + 36;
const WHEEL_ANGLES = [45, 135, 225, 315];
const PATH_A = bezierChain(throughPoints([START, [840, 268], [910, 272], [975, 266], [1030, 236], [1052, 190], SHOOT]));
const PATH_B = bezierChain(throughPoints([SHOOT, [996, 126], [920, 118], [846, 136], [790, 196], START]));
const BALL_AT = [0.2, 0.37, 0.54]; // fractions of path A where the intake meets each ball
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const lerp = (a, b, u) => a + (b - a) * u;

function simulate() {
  const sim = new Sim({ x: START[0], y: START[1], a: 0 });
  sim.status('Ready').hold(0.3).mark('planA').hold(1.0);
  sim.status('Following the path').mark('a0');
  sim.follow(PATH_A, {
    v: 125,
    acc: 220,
    heading: (u, tan) => lerp(lerp(0, tan, smooth(u / 0.1)), 0, smooth((u - 0.62) / 0.3)),
  });
  sim.mark('a1').status('Shooting').hold(0.35).mark('shot0').hold(0.65).mark('shot1').hold(0.65).mark('shot2').hold(0.8);
  sim.status('Returning to the start').mark('b0');
  sim.follow(PATH_B, { v: 125, acc: 220, heading: (u) => 360 * smooth((u - 0.08) / 0.84) });
  sim.status('Ready').mark('ready').hold(1.9);
  const run = sim.finish();

  // Put each ball exactly where the intake will be when the robot has covered its share of path A.
  const e = run.events;
  const leg = run.frames.filter((f) => f.t >= e.a0 - 1e-9 && f.t <= e.a1 + 1e-9);
  const along = [0];
  for (let k = 1; k < leg.length; k++) along.push(along[k - 1] + dist([leg[k].x, leg[k].y], [leg[k - 1].x, leg[k - 1].y]));
  run.balls = BALL_AT.map((u, j) => {
    const k = along.findIndex((s) => s >= u * along.at(-1));
    return { id: `b${j + 1}`, at: toWorld(leg[k], [INTAKE, 0]), taken: leg[k].t, shot: e[`shot${j}`] };
  });
  // "Aiming" starts once the last ball is in.
  const follow = run.statuses.find((s) => s.label === 'Following the path');
  const aimFrom = run.balls.at(-1).taken + 0.05;
  run.statuses.splice(run.statuses.indexOf(follow) + 1, 0, { label: 'Aiming at the goal', start: aimFrom, end: follow.end });
  follow.end = aimFrom;
  return run;
}

const RUN = simulate();
const POINTS = surfacePoints({ field: FIELD, obstacles: OBSTACLES, step: 11, seed: 41 });
const GOAL_CENTRE = [GOAL.x + GOAL.w / 2, GOAL.y + GOAL.h / 2];
const FLIGHT = 0.35;

function robotShape(t, { clock, hopper = '' } = {}) {
  const frames = clock ? RUN.frames : null;
  const wheels = WHEEL_ANGLES.map((a) => {
    const r = (a * Math.PI) / 180;
    return wheel({ at: [r1(22 * Math.cos(r)), r1(22 * Math.sin(r))], dir: a + 90, len: 14, width: 6, t, frames, clock });
  }).join('');
  const spinner = clock ? `<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="0.6s" repeatCount="indefinite"/>` : '';
  return `${wheels}
    <rect x="-15" y="-15" width="30" height="30" fill="${t.ink}"/>
    <rect x="15" y="-11" width="4" height="22" fill="${t.muted}"/>
    <circle cx="2" cy="0" r="6" fill="${t.ground}"/>
    <g transform="translate(2 0)"><rect x="0" y="-1" width="5" height="2" fill="${t.ink}">${spinner}</rect></g>
    ${hopper}`;
}

export function build(theme) {
  const t = THEMES[theme];
  const { T, frames, statuses, events: e, balls } = RUN;
  const clock = { T, loop: 'seamless' };

  const lidar = lidarLayer({
    points: POINTS,
    frames,
    obstacles: OBSTACLES,
    mount: [2, 0],
    range: RANGE,
    t,
    clock,
    forget: keys('opacity', [[0, 1], [e.ready + 0.2, 1], [e.ready + 0.8, 0], [T, 0]], clock),
  });

  // Balls on the floor: gone the moment the intake reaches them, back (fading in) before the loop restarts.
  const floor = balls
    .map(
      (b) =>
        `<g>${keys('opacity', [[0, 1], [e.ready + 0.6, 1], [e.ready + 0.7, 0], [e.ready + 1.2, 1], [T, 1]], clock)}<circle data-role="ball" data-ball="${b.id}" cx="${r1(b.at[0])}" cy="${r1(b.at[1])}" r="5" fill="${t.accent}">${steps(
          'opacity',
          [[0, 1], [b.taken, 0], [e.ready + 0.7, 1]],
          clock,
        )}</circle></g>`,
    )
    .join('');
  // In the hopper: one slot per ball, filled from the moment it is swallowed until it is shot.
  const hopper = balls
    .map((b, j) => `<circle data-role="ball" data-ball="${b.id}" cx="-9" cy="${(j - 1) * 8}" r="3.5" fill="${t.accent}" opacity="0">${shownDuring([[b.taken, b.shot]], clock)}</circle>`)
    .join('');
  // In flight: from the intake to the goal, rising and falling (top-down, so it grows and shrinks).
  const flights = balls
    .map((b) => {
      const from = toWorld(frames[Math.round(b.shot / DT)], [INTAKE, 0]);
      const to = GOAL_CENTRE;
      const k = (s) => r1(s);
      return `<circle data-role="ball" data-flying="true" data-ball="${b.id}" cx="0" cy="0" r="5" fill="${t.accent}" opacity="0">${shownDuring([[b.shot, b.shot + FLIGHT]], clock)}<animateTransform attributeName="transform" type="translate" values="${k(from[0])} ${k(from[1])};${k(from[0])} ${k(from[1])};${k(to[0])} ${k(to[1])};${k(to[0])} ${k(to[1])}" keyTimes="0;${(b.shot / T).toFixed(4)};${((b.shot + FLIGHT) / T).toFixed(4)};1" ${timing(clock)}/>${keys(
        'r',
        [[0, 5], [b.shot, 5], [b.shot + FLIGHT / 2, 7.5], [b.shot + FLIGHT, 5], [T, 5]],
        clock,
      )}</circle>`;
    })
    .join('');
  // The score in the goal: one mark per ball that went in.
  const score = balls
    .map((b, j) => `<rect x="${GOAL.x + 6}" y="${GOAL.y + 10 + j * 14}" width="6" height="8" fill="${t.accent}" opacity="0">${shownDuring([[b.shot + FLIGHT, e.ready + 0.8]], clock)}</rect>`)
    .join('');

  const held = (time) => balls.filter((b) => time >= b.taken && time < b.shot).length;
  const hopperReadout = readoutEntries(frames, (k) => `Hopper ${held(frames[k].t)}/3`, { hold: 0 });

  const { translate, rotate } = poseAnimation(frames, clock);
  const d = (pts) => 'M ' + pts.map((p) => `${r1(p[0])} ${r1(p[1])}`).join(' L ');

  const field = `
<rect data-role="field" x="${FIELD.x}" y="${FIELD.y}" width="${FIELD.w}" height="${FIELD.h}" fill="${t.surface}"/>
${OBSTACLES.map((o) => `<rect data-role="obstacle" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${t.surface2}"/>`).join('\n')}
<rect x="732" y="224" width="56" height="56" fill="${t.surface2}"/>
<rect data-role="goal" x="${GOAL.x}" y="${GOAL.y}" width="${GOAL.w}" height="${GOAL.h}" fill="${t.surface2}"/>
<rect x="${GOAL.x}" y="${GOAL.y}" width="3" height="${GOAL.h}" fill="${t.accent}"/>`;

  const moving = `
<g class="move">
  ${lidar.animated}
  ${plannedRoute({ d: d(PATH_A), from: e.planA, to: e.a1, t, clock })}
  ${plannedRoute({ d: d(PATH_B), from: e.b0 - 0.01, to: e.ready, t, clock })}
  ${trail(frames, clock, { stroke: t.accent, fade: keys('opacity', [[0, 1], [e.ready + 0.2, 1], [e.ready + 0.7, 0], [T, 0]], clock) })}
  ${score}
  ${floor}
  <g>${translate}<g data-role="robot">${rotate}${robotShape(t, { clock, hopper })}</g></g>
  ${flights}
  ${textTrack({ role: 'status', entries: statusEntries(statuses), clock, x: FIELD.x, y: STATUS_Y, bullet: t.accent })}
  ${textTrack({ role: 'readout', entries: hopperReadout, clock, x: FIELD.x + FIELD.w, y: STATUS_Y, anchor: 'end' })}
</g>`;

  const still = `
<g class="still">
  ${lidar.still}
  <path d="${d(frames.map((f) => [f.x, f.y]))}" fill="none" stroke="${t.accent}" stroke-width="3" stroke-linejoin="round"/>
  ${balls.map((b, j) => `<rect x="${GOAL.x + 6}" y="${GOAL.y + 10 + j * 14}" width="6" height="8" fill="${t.accent}"/>`).join('')}
  <g transform="translate(${START[0]} ${START[1]})"><g data-role="robot-still">${robotShape(t)}</g></g>
  <rect x="${FIELD.x}" y="${STATUS_Y - 11}" width="10" height="10" fill="${t.accent}"/><text x="${FIELD.x + 20}" y="${STATUS_Y}" font-size="20" class="muted">3 of 3 scored · ready</text>
</g>`;

  return svg({
    w: 1200,
    h: STATUS_Y + 28,
    t,
    attrs: { variant: 'xdrive', duration: T.toFixed(2), loop: 'seamless' },
    title: `${profile.NAME} — ${profile.ROLE}. ${profile.LINES.join('. ')}. Animation: an omni-wheel X-drive robot collects three balls along a planned path, slides into position, shoots them into the goal and spins back to its start.`,
    body: `${headerText(profile)}${field}${moving}${still}`,
  });
}
