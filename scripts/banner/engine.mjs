// Shared machinery for the header banners.
//
// A banner is a small robot simulation rendered as SMIL. The robot is driven by
// commands (hold, turn, drive, follow) with trapezoidal velocity profiles, the
// way a motion controller would, and the result is sampled at a fixed rate.
// Every animated thing in the SVG (pose, trail, LiDAR returns, status) is
// derived from those same samples, so nothing can drift out of sync.

import { esc } from '../theme.mjs';

export const RATE = 20; // samples per second
export const DT = 1 / RATE;
export const r1 = (n) => (Math.round(n * 10) / 10).toString();
export const r4 = (n) => (Math.round(n * 10000) / 10000).toString();
const deg = (rad) => (rad * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Seeded PRNG (mulberry32): the same banner every build. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Position along a rest-to-rest trapezoidal (or triangular) profile. */
export function trapezoid(distance, vmax, amax) {
  const D = Math.abs(distance);
  let ta = vmax / amax;
  let v = vmax;
  if (amax * ta * ta > D) {
    ta = Math.sqrt(D / amax);
    v = amax * ta;
  }
  const da = 0.5 * amax * ta * ta;
  const tc = v > 0 ? (D - 2 * da) / v : 0;
  const T = 2 * ta + tc;
  const at = (t) => {
    if (t <= 0) return 0;
    if (t >= T) return D;
    if (t < ta) return 0.5 * amax * t * t;
    if (t < ta + tc) return da + v * (t - ta);
    const r = T - t;
    return D - 0.5 * amax * r * r;
  };
  return { T, at };
}

const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** A smooth curve through waypoints (Catmull-Rom), as Bézier points for bezierChain. */
export function throughPoints(pts) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    out.push([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6], p2);
  }
  return out;
}

/** The same Bézier chain as compact SVG path data, for drawing rather than driving. */
export function bezierD(points) {
  const f = (p) => `${r1(p[0])} ${r1(p[1])}`;
  let d = `M ${f(points[0])}`;
  for (let i = 1; i + 2 < points.length; i += 3) d += ` C ${f(points[i])} ${f(points[i + 1])} ${f(points[i + 2])}`;
  return d;
}

/** Densely sampled polyline of a chain of cubic Béziers given as [p0, c1, c2, p1, c1, c2, p2, ...]. */
export function bezierChain(points, steps = 60) {
  const out = [points[0]];
  for (let i = 0; i + 3 < points.length; i += 3) {
    const [p0, c1, c2, p1] = points.slice(i, i + 4);
    for (let k = 1; k <= steps; k++) {
      const u = k / steps, m = 1 - u;
      out.push([
        m * m * m * p0[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * p1[0],
        m * m * m * p0[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * p1[1],
      ]);
    }
  }
  return out;
}

function polylineMeasure(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const total = cum.at(-1);
  const pointAt = (s) => {
    if (s <= 0) return { p: pts[0], i: 0 };
    if (s >= total) return { p: pts.at(-1), i: pts.length - 2 };
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const u = (s - cum[lo]) / (cum[hi] - cum[lo] || 1);
    return { p: [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * u, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * u], i: lo };
  };
  return { total, pointAt };
}

export class Sim {
  constructor({ x, y, a }) {
    this.t = 0;
    this.pose = { x, y, a };
    this.segments = [];
    this.statuses = [];
    this.events = {};
  }

  #push(T, fn) {
    const t0 = this.t;
    this.segments.push({ t0, t1: t0 + T, fn });
    this.t += T;
    this.pose = fn(T);
  }

  status(label) {
    const last = this.statuses.at(-1);
    if (last) last.end = this.t;
    this.statuses.push({ label, start: this.t, end: null });
    return this;
  }

  mark(name) {
    this.events[name] = this.t;
    return this;
  }

  hold(seconds) {
    const p = { ...this.pose };
    this.#push(seconds, () => p);
    return this;
  }

  turnTo(target, { w = 170, alpha = 520 } = {}) {
    const p = { ...this.pose };
    let delta = ((((target - p.a) % 360) + 540) % 360) - 180;
    if (Math.abs(delta) < 0.01) return this;
    if (Math.abs(Math.abs(delta) - 180) < 0.01) delta = 180;
    const prof = trapezoid(delta, w, alpha);
    const sign = Math.sign(delta);
    this.#push(prof.T, (t) => ({ x: p.x, y: p.y, a: p.a + sign * prof.at(t) }));
    return this;
  }

  /** Rotate on the spot by `delta` degrees (any size, e.g. a full 360° scan), in one smooth move. */
  rotateBy(delta, { w = 150, alpha = 400 } = {}) {
    const p = { ...this.pose };
    const prof = trapezoid(delta, w, alpha);
    const sign = Math.sign(delta);
    this.#push(prof.T, (t) => ({ x: p.x, y: p.y, a: p.a + sign * prof.at(t) }));
    return this;
  }

  /** Differential drive: turn on the spot to face the target (or away from it when reversing), then drive straight. */
  driveTo([x, y], { v = 95, acc = 180, reverse = false, turn } = {}) {
    const heading = deg(Math.atan2(y - this.pose.y, x - this.pose.x)) + (reverse ? 180 : 0);
    this.turnTo(heading, turn);
    const p = { ...this.pose };
    const D = dist([p.x, p.y], [x, y]);
    const prof = trapezoid(D, v, acc);
    this.#push(prof.T, (t) => {
      const u = D ? prof.at(t) / D : 1;
      return { x: p.x + (x - p.x) * u, y: p.y + (y - p.y) * u, a: p.a };
    });
    return this;
  }

  /**
   * Holonomic drive along a polyline. `heading(u, tangent)` gives the heading at
   * progress u∈[0,1], where `tangent` is the direction of travel there.
   */
  follow(points, { v = 130, acc = 220, heading } = {}) {
    const { total, pointAt } = polylineMeasure(points);
    const prof = trapezoid(total, v, acc);
    const a0 = this.pose.a;
    const head = heading ?? (() => a0);
    this.#push(prof.T, (t) => {
      const s = prof.at(t);
      const { p, i } = pointAt(s);
      const q = points[i + 1] ?? points[i];
      const tangent = deg(Math.atan2(q[1] - points[i][1], q[0] - points[i][0]));
      return { x: p[0], y: p[1], a: head(total ? s / total : 1, tangent) };
    });
    return this;
  }

  /** Samples the whole run at RATE, padding the final hold so the length is a whole number of samples. */
  finish() {
    const n = Math.ceil(this.t * RATE - 1e-9);
    const T = n / RATE;
    if (T > this.t + 1e-9) this.hold(T - this.t);
    const last = this.statuses.at(-1);
    if (last) last.end = T;
    const frames = [];
    let seg = 0;
    for (let k = 0; k <= n; k++) {
      const t = k / RATE;
      while (seg < this.segments.length - 1 && t > this.segments[seg].t1 + 1e-9) seg++;
      const s = this.segments[seg];
      const p = s.fn(Math.min(s.t1 - s.t0, Math.max(0, t - s.t0)));
      frames.push({ t, x: p.x, y: p.y, a: p.a });
    }
    return { T, n, frames, statuses: this.statuses, events: this.events };
  }
}

/** Heading that eases from a to b across progress [u0, u1]. */
export const ease = (a, b, u0 = 0, u1 = 1) => (u) => a + (b - a) * smooth((u - u0) / (u1 - u0));

// ---------------------------------------------------------------------------
// Geometry for line of sight

export function segmentHitsRect(p, q, r) {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [pp, qq] of [
    [-dx, p[0] - r.x],
    [dx, r.x + r.w - p[0]],
    [-dy, p[1] - r.y],
    [dy, r.y + r.h - p[1]],
  ]) {
    if (pp === 0) {
      if (qq <= 0) return false;
      continue;
    }
    const t = qq / pp;
    if (pp < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return true;
}

const grow = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/**
 * Points along obstacle faces and field walls that a LiDAR could return, with
 * seeded jitter and dropouts like a real scanner.
 */
export function surfacePoints({ field, obstacles, step = 10, seed = 7, jitter = 2, dropout = 0.12 }) {
  const rand = rng(seed);
  const out = [];
  const faces = (r, owner, inward) => {
    const s = inward ? -1 : 1;
    return [
      [[r.x, r.y], [r.x + r.w, r.y], [0, -s]],
      [[r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [s, 0]],
      [[r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [0, s]],
      [[r.x, r.y], [r.x, r.y + r.h], [-s, 0]],
    ].map((f) => [...f, owner]);
  };
  const inset = { x: field.x + 4, y: field.y + 4, w: field.w - 8, h: field.h - 8 };
  const all = [...obstacles.flatMap((o, i) => faces(o, i, false)), ...faces(inset, -1, true)];
  for (const [a, b, n, owner] of all) {
    const len = dist(a, b);
    for (let d = step / 2; d < len; d += step) {
      const along = (rand() - 0.5) * jitter, across = (rand() - 0.5) * jitter;
      const drop = rand() < dropout;
      if (drop) continue;
      const u = d / len;
      const tx = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
      out.push({
        x: a[0] + (b[0] - a[0]) * u + tx * along + n[0] * (0.8 + across),
        y: a[1] + (b[1] - a[1]) * u + ty * along + n[1] * (0.8 + across),
        n,
        owner,
      });
    }
  }
  return out;
}

/** Whether a sensor at `from` sees point `pt` (which lies on obstacle `owner`, or a wall when -1). */
export function sees(from, pt, obstacles, range) {
  if (dist(from, [pt.x, pt.y]) > range) return false;
  if ((from[0] - pt.x) * pt.n[0] + (from[1] - pt.y) * pt.n[1] <= 0) return false;
  return !obstacles.some((o, i) => segmentHitsRect(from, [pt.x, pt.y], i === pt.owner ? grow(o, -2) : grow(o, 2)));
}

/** Frame indices where `on` holds, as [start, end) runs, with short gaps closed. */
export function runs(on, minGap = 6) {
  const out = [];
  for (let k = 0; k < on.length; k++) {
    if (!on[k]) continue;
    const last = out.at(-1);
    if (last && k - last[1] <= minGap) last[1] = k + 1;
    else out.push([k, k + 1]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// SMIL helpers. `clock` = { T, loop: 'seamless' | 'once' }

export function timing({ T, loop }) {
  return loop === 'once' ? `dur="${r4(T)}s" fill="freeze"` : `dur="${r4(T)}s" repeatCount="indefinite"`;
}

/** Discrete steps [[t, value], ...]; the first step must be at t = 0. */
export function steps(attr, list, clock) {
  const clean = [];
  for (const [t, v] of list) {
    const last = clean.at(-1);
    if (last && Math.abs(last[0] - t) < 1e-6) last[1] = v;
    else if (!last || last[1] !== v) clean.push([t, v]);
  }
  if (clean.length === 1) return '';
  return `<animate attributeName="${attr}" values="${clean.map((s) => s[1]).join(';')}" keyTimes="${clean
    .map((s) => r4(s[0] / clock.T))
    .join(';')}" calcMode="discrete" ${timing(clock)}/>`;
}

/** Linear keyframes [[t, value], ...] from t = 0 to t = T. */
export function keys(attr, list, clock) {
  return `<animate attributeName="${attr}" values="${list.map((s) => s[1]).join(';')}" keyTimes="${list
    .map((s) => r4(s[0] / clock.T))
    .join(';')}" ${timing(clock)}/>`;
}

/** Visibility from a list of [start, end) time intervals. */
export function shownDuring(intervals, clock) {
  const list = [[0, 0]];
  for (const [a, b] of intervals) {
    list.push([a, 1]);
    if (b < clock.T - 1e-6) list.push([b, 0]);
  }
  return steps('opacity', list, clock);
}

export const initialOpacity = (intervals) => (intervals.some(([a]) => a <= 1e-6) ? 1 : 0);

/** Robot pose animation: an outer group translates, the inner [data-role=robot] group rotates. */
export function poseAnimation(frames, clock) {
  const xy = frames.map((f) => `${r1(f.x)} ${r1(f.y)}`).join(';');
  const a = frames.map((f) => r1(f.a)).join(';');
  return {
    translate: `<animateTransform attributeName="transform" type="translate" values="${xy}" ${timing(clock)}/>`,
    rotate: `<animateTransform attributeName="transform" type="rotate" values="${a}" ${timing(clock)}/>`,
  };
}

/** The path already driven: one polyline through the samples, revealed in lockstep with the robot. */
export function trail(frames, clock, { stroke, width = 3, fade }) {
  const pts = [[frames[0].x, frames[0].y]];
  const cum = [0];
  const travelled = [0];
  for (let k = 1; k < frames.length; k++) {
    const p = [frames[k].x, frames[k].y];
    const d = dist(pts.at(-1), p);
    if (d > 0.05) {
      pts.push(p);
      cum.push(cum.at(-1) + d);
    }
    travelled.push(cum.at(-1));
  }
  const total = cum.at(-1);
  const offsets = travelled.map((s) => r4(1 - s / total)).join(';');
  const d = 'M ' + pts.map((p) => `${r1(p[0])} ${r1(p[1])}`).join(' L ');
  return `<path data-role="trail" d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1">
  <animate attributeName="stroke-dashoffset" values="${offsets}" ${timing(clock)}/>${fade ?? ''}
</path>`;
}

/** A labelled line of text that switches between values, e.g. a status or a readout. */
export function textTrack({ role, entries, clock, x, y, size = 20, anchor = 'start', className = 'muted', bullet }) {
  const byText = new Map();
  for (const e of entries) {
    if (!byText.has(e.text)) byText.set(e.text, []);
    byText.get(e.text).push([e.start, e.end]);
  }
  let out = '';
  for (const [text, intervals] of byText) {
    const tx = bullet ? x + 20 : x;
    out += `<g data-role="${role}" data-label="${esc(text)}" opacity="${initialOpacity(intervals)}">${shownDuring(intervals, clock)}${
      bullet ? `<rect x="${x}" y="${y - 11}" width="10" height="10" fill="${bullet}"/>` : ''
    }<text x="${tx}" y="${y}" font-size="${size}" text-anchor="${anchor}" class="${className} num">${esc(text)}</text></g>\n`;
  }
  return out;
}

/** Status entries from the simulation's status log. */
export const statusEntries = (statuses) => statuses.map((s) => ({ text: s.label, start: s.start, end: s.end }));

/** Readout entries from a per-frame value function, holding each value at least `hold` seconds. */
export function readoutEntries(frames, valueAt, { hold = 0.3 } = {}) {
  const entries = [];
  for (let k = 0; k < frames.length; k++) {
    const text = valueAt(k);
    const last = entries.at(-1);
    if (last && (last.text === text || frames[k].t - last.start < hold)) {
      last.end = frames[k].t + DT;
      continue;
    }
    if (last) last.end = frames[k].t;
    entries.push({ text, start: frames[k].t, end: frames[k].t + DT });
  }
  entries.at(-1).end = frames.at(-1).t;
  return entries;
}

/** A point given in the robot's frame (x forward), placed in the world at frame f. */
export function toWorld(f, [lx, ly]) {
  const a = rad(f.a);
  return [f.x + lx * Math.cos(a) - ly * Math.sin(a), f.y + lx * Math.sin(a) + ly * Math.cos(a)];
}

/**
 * How far a wheel mounted at (lx, ly), rolling along `dir` degrees in the
 * robot's frame, has rolled at each frame. Returned negated: as the wheel rolls
 * forward its tread mark runs forward, which is a falling dash offset.
 */
export function wheelRoll(frames, [lx, ly], dir) {
  let rolled = 0;
  return frames.map((f, k) => {
    if (k > 0) {
      const p = frames[k - 1];
      const a = toWorld(p, [lx, ly]), b = toWorld(f, [lx, ly]);
      const h = rad(p.a + dir);
      rolled += (b[0] - a[0]) * Math.cos(h) + (b[1] - a[1]) * Math.sin(h);
    }
    return r1(-rolled);
  });
}

/**
 * One wheel: a dark tyre with a single tread mark that slides as the wheel
 * turns, so you can read each wheel's speed and direction.
 */
export function wheel({ at, dir, len, width, t, frames, clock }) {
  const tread = frames
    ? `<animate attributeName="stroke-dashoffset" values="${wheelRoll(frames, at, dir).join(';')}" ${timing(clock)}/>`
    : '';
  const half = len / 2 - 1.5;
  return `<g transform="translate(${at[0]} ${at[1]}) rotate(${dir})"><g data-role="wheel"><rect x="${-len / 2}" y="${-width / 2}" width="${len}" height="${width}" fill="${t.muted}"/><path data-role="tread" d="M ${-half} 0 L ${half} 0" stroke="${t.faint}" stroke-width="${width - 2}" stroke-dasharray="2.5 ${2 * half - 2.5}" stroke-dashoffset="0" fill="none">${tread}</path></g></g>`;
}

/**
 * LiDAR returns over the run: each point lights up (accent) while the scanner
 * sees it and is remembered (muted) afterwards. Points seen from the start pose
 * stay; the rest are forgotten by `forget` (an opacity animation) so a loop can
 * restart cleanly.
 */
export function lidarLayer({ points, frames, obstacles, mount, range, t, clock, forget }) {
  const eye = frames.map((f) => toWorld(f, mount));
  const scans = points.map((p) => ({ ...p, view: eye.map((s) => sees(s, p, obstacles, range)) }));
  const dot = (p) => {
    const live = runs(p.view);
    if (!live.length) return '';
    const first = live[0][0] * DT;
    const fill = [[0, p.view[0] ? t.accent : t.faint]];
    for (const [a, b] of live) {
      fill.push([a * DT, t.accent]);
      if (b < frames.length) fill.push([b * DT, t.faint]);
    }
    const opacity = first > 0 ? steps('opacity', [[0, 0], [first, 1]], clock) : '';
    return `<rect data-role="scan" x="${r1(p.x - 1.75)}" y="${r1(p.y - 1.75)}" width="3.5" height="3.5" fill="${fill[0][1]}" opacity="${first > 0 ? 0 : 1}">${opacity}${steps('fill', fill, clock)}</rect>`;
  };
  const home = scans.filter((p) => p.view[0]);
  const away = scans.filter((p) => !p.view[0]);
  const seen = scans.filter((p) => p.view.some(Boolean));
  return {
    animated: `<g>${home.map(dot).join('')}</g><g>${forget ?? ''}${away.map(dot).join('')}</g>`,
    still: seen.map((p) => `<rect x="${r1(p.x - 1.75)}" y="${r1(p.y - 1.75)}" width="3.5" height="3.5" fill="${t.faint}"/>`).join(''),
  };
}

/** A planned route that draws itself on when planned and disappears once driven. */
export function plannedRoute({ d, from, to, t, clock }) {
  return `<path data-role="plan" d="${d}" fill="none" stroke="${t.muted}" stroke-width="2" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1" opacity="0">${shownDuring(
    [[from, to]],
    clock,
  )}${keys('stroke-dashoffset', [[0, 1], [from, 1], [from + 0.6, 0], [clock.T, 0]], clock)}</path>`;
}

/** Name, role and teams on the left of the banner. */
export function headerText(profile) {
  return `<g data-role="header">
<text x="56" y="150" font-size="60" font-weight="600" letter-spacing="-1.5">${esc(profile.NAME)}</text>
<text x="58" y="200" font-size="28">${esc(profile.ROLE)}</text>
<text x="58" y="266" font-size="22" class="muted">${esc(profile.LINES[0])}</text>
<text x="58" y="300" font-size="22" class="muted">${esc(profile.LINES[1])}</text>
</g>`;
}

export { deg, rad };
