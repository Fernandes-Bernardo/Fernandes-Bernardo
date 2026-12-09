// Freezes a banner SVG at many instants inside a real Chromium and reads back
// what a visitor would see: where the robot is, what is visible, what is lit.
//
// The SVG declares its parts with data-role hooks:
//   svg[data-duration][data-loop]   loop length in seconds, "seamless" or "once"
//   [data-role=field|obstacle]      the arena
//   [data-role=robot]               the moving robot; local +x is its front
//   [data-role=wheel]               wheels; local +x is the rolling direction,
//     [data-role=tread]             a dashed stroke whose offset turns with the wheel
//   [data-role=trail]               the path already driven (pathLength=1)
//   [data-role=status][data-label]  the status line
//   [data-role=part][data-part]     parts, on the floor or carried by the robot
//   [data-role=scan|cell]           LiDAR returns / occupancy-grid cells
//   [data-role=header]              the name and role text

function pageProbe(times) {
  const svg = document.querySelector('svg');
  svg.pauseAnimations();
  const vis = (el) => {
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentNode) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
      o *= parseFloat(cs.opacity);
      if (n === svg) break;
    }
    return o;
  };
  const corners = (el) => {
    const b = el.getBBox();
    const m = el.getCTM();
    return [
      [b.x, b.y],
      [b.x + b.width, b.y],
      [b.x + b.width, b.y + b.height],
      [b.x, b.y + b.height],
    ].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  };
  const box = (el) => {
    const b = el.getBBox();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  };
  const all = (sel) => [...svg.querySelectorAll(sel)];
  const robot = svg.querySelector('[data-role=robot]');
  const trail = svg.querySelector('[data-role=trail]');
  const trailLength = trail ? trail.getTotalLength() : 0;
  const statuses = all('[data-role=status]');
  const parts = all('[data-role=part]');
  const marks = all('[data-role=scan],[data-role=cell]');
  const wheels = robot ? [...robot.querySelectorAll('[data-role=wheel]')] : [];
  const balls = all('[data-role=ball]');
  const goalEl = svg.querySelector('[data-role=goal]');
  const shapes = robot ? [...robot.querySelectorAll('rect,circle,path')] : [];
  const header = all('[data-role=header] text').map(box);

  const frames = [];
  for (const t of times) {
    svg.setCurrentTime(t);
    const m = robot.getCTM();
    let trailHead = null;
    if (trail) {
      const f = 1 - parseFloat(getComputedStyle(trail).strokeDashoffset);
      const p = trail.getPointAtLength(Math.min(1, Math.max(0, f)) * trailLength);
      trailHead = vis(trail) > 0.5 && f > 0.001 ? [p.x, p.y] : null;
    }
    frames.push({
      t,
      pose: { x: m.e, y: m.f, a: (Math.atan2(m.b, m.a) * 180) / Math.PI },
      robotVisible: vis(robot) > 0.5,
      footprint: shapes.filter((e) => vis(e) > 0.5).map(corners),
      trailHead,
      status: statuses.filter((e) => vis(e) > 0.5).map((e) => e.dataset.label),
      parts: parts
        .filter((e) => vis(e) > 0.5)
        .map((e) => {
          const c = corners(e);
          return { id: e.dataset.part, carried: !!e.closest('[data-role=robot]'), x: (c[0][0] + c[2][0]) / 2, y: (c[0][1] + c[2][1]) / 2 };
        }),
      marks: (() => {
        const parentVis = new Map();
        return marks
          .map((e) => {
            const p = e.parentNode;
            if (!parentVis.has(p)) parentVis.set(p, vis(p));
            const cs = getComputedStyle(e);
            return parentVis.get(p) * parseFloat(cs.opacity) > 0.5 && cs.display !== 'none' ? '1' : '0';
          })
          .join('');
      })(),
      balls: balls
        .filter((e) => vis(e) > 0.5)
        .map((e) => {
          const c = corners(e);
          return {
            id: e.dataset.ball,
            carried: !!e.closest('[data-role=robot]'),
            flying: e.dataset.flying === 'true',
            x: (c[0][0] + c[2][0]) / 2,
            y: (c[0][1] + c[2][1]) / 2,
          };
        }),
      wheels: wheels.map((e) => {
        const mm = e.getCTM();
        const tread = e.querySelector('[data-role=tread]');
        return { x: mm.e, y: mm.f, a: (Math.atan2(mm.b, mm.a) * 180) / Math.PI, offset: tread ? parseFloat(getComputedStyle(tread).strokeDashoffset) : NaN };
      }),
    });
  }
  return {
    duration: parseFloat(svg.dataset.duration),
    loop: svg.dataset.loop,
    field: box(svg.querySelector('[data-role=field]')),
    obstacles: all('[data-role=obstacle]').map(box),
    goal: goalEl ? box(goalEl) : null,
    marks: marks.map((e) => {
      const b = e.getBBox();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, kind: e.dataset.kind ?? e.dataset.role };
    }),
    header,
    frames,
  };
}

/** Renders `svgText` inline and samples it at `times` (seconds). */
export async function probe(browser, svgText, times) {
  const page = await browser.page();
  await page.html(`<!doctype html><body style="margin:0">${svgText}</body>`);
  const data = await page.eval(pageProbe.toString(), times);
  await page.close();
  return data;
}

/** Which robot a visitor sees with reduced motion on or off: the moving one or the still one. */
export async function visibleRobots(browser, svgText, { reducedMotion }) {
  const page = await browser.page({ reducedMotion });
  await page.html(`<!doctype html><body style="margin:0">${svgText}</body>`);
  const out = await page.eval(`() => {
    const shown = (el) => { for (let n = el; n && n.nodeType === 1; n = n.parentNode) { if (getComputedStyle(n).display === 'none') return false; } return true; };
    const one = (sel) => { const e = document.querySelector(sel); return e ? shown(e) : null; };
    return { moving: one('[data-role=robot]'), still: one('[data-role=robot-still]') };
  }`);
  await page.close();
  return out;
}

/**
 * Screenshots the SVG on its live clock, either as GitHub shows it (through an
 * <img>) or inline. DevTools' reduced-motion emulation does not reach image
 * documents, so reduced motion can only be checked inline.
 */
export async function shots(browser, svgText, { via = 'img', reducedMotion = false, waits }) {
  const page = await browser.page({ width: 1200, height: 420, reducedMotion });
  const src = `data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`;
  const content = via === 'img' ? `<img id="b" src="${src}" width="1200">` : svgText.replace('<svg ', '<svg id="b" ');
  await page.html(`<!doctype html><body style="margin:0;background:#fff">${content}</body>`);
  const size =
    via === 'img'
      ? await page.eval(`() => new Promise((r) => { const i = document.getElementById('b'); const go = () => r([i.naturalWidth, i.naturalHeight]); i.complete ? go() : (i.onload = go); })`)
      : null;
  const images = [];
  let last = 0;
  for (const w of waits) {
    await new Promise((r) => setTimeout(r, w - last));
    last = w;
    images.push(await page.screenshot({ x: 0, y: 0, width: 1200, height: 380 }));
  }
  await page.close();
  return { size, shots: images };
}
