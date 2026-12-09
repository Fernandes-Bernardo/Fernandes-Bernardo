// Plain 2D geometry used by the tests to judge what the browser rendered.
// Deliberately independent from the code that generates the banners.

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Smallest absolute difference between two headings, in degrees (0..180). */
export function angleDiff(a, b) {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/** Corners of an axis-aligned rectangle grown by `grow` on every side. */
export function rectPoly({ x, y, w, h }, grow = 0) {
  return [
    [x - grow, y - grow],
    [x + w + grow, y - grow],
    [x + w + grow, y + h + grow],
    [x - grow, y + h + grow],
  ];
}

function project(poly, [ax, ay]) {
  let min = Infinity, max = -Infinity;
  for (const [x, y] of poly) {
    const p = x * ax + y * ay;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

/** True when two convex polygons overlap (separating axis theorem). Touching edges do not count. */
export function polysOverlap(A, B) {
  for (const poly of [A, B]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      const axis = [y1 - y2, x2 - x1];
      const [a0, a1] = project(A, axis), [b0, b1] = project(B, axis);
      if (a1 <= b0 + 1e-9 || b1 <= a0 + 1e-9) return false;
    }
  }
  return true;
}

/** True when the open segment p→q passes through the inside of rectangle r. */
export function segmentHitsRect(p, q, r) {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const checks = [
    [-dx, p[0] - r.x],
    [dx, r.x + r.w - p[0]],
    [-dy, p[1] - r.y],
    [dy, r.y + r.h - p[1]],
  ];
  for (const [pp, qq] of checks) {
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

export const shrink = (r, by) => ({ x: r.x + by, y: r.y + by, w: r.w - 2 * by, h: r.h - 2 * by });

export const inside = ([x, y], r, margin = 0) =>
  x >= r.x + margin && x <= r.x + r.w - margin && y >= r.y + margin && y <= r.y + r.h - margin;
