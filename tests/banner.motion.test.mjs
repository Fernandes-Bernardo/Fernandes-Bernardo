// How each banner behaves over time, measured in a real Chromium: the robot is
// frozen at 30 frames per second of its loop and judged like a physical robot.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNERS, buildBanner } from '../scripts/banner/index.mjs';
import { launch } from './helpers/browser.mjs';
import { probe, shots, visibleRobots } from './helpers/probe.mjs';
import { angleDiff, dist, inside, polysOverlap, rectPoly, segmentHitsRect, shrink } from './helpers/geometry.mjs';

// What each variation promises. These are product decisions, not derived from the code.
const TRAITS = {
  mission: { drive: 'differential', wheels: 2, loop: 'seamless', marks: 'scan', speed: 100, parts: true },
  xdrive: { drive: 'holonomic', wheels: 4, loop: 'seamless', marks: 'scan', speed: 140 },
  slam: { drive: 'holonomic', wheels: 3, loop: 'once', marks: 'cell', speed: 100 },
};
const DT = 1 / 30;
const ACCEL = 320; // px/s², about 3 m/s² at 100 px per metre
const YAW_RATE = 280; // degrees per second
const CLEARANCE = 4; // px between the robot and any obstacle
const LIDAR_RANGE = 190; // px
const READ_TIME = 0.9; // s a status must stay up to be read

let browser;
const runs = {};

before(async () => {
  browser = await launch();
  for (const id of BANNERS) {
    const svg = buildBanner(id, 'dark');
    const { duration } = await probe(browser, svg, [0]);
    const end = TRAITS[id].loop === 'once' ? duration + 3 : duration - DT / 2;
    const times = [];
    for (let t = 0; t <= end + 1e-9; t += DT) times.push(Number(t.toFixed(4)));
    runs[id] = { svg, ...(await probe(browser, svg, times)) };
  }
});

after(() => browser?.close());

const speedAt = (f, k) => dist([f[k].pose.x, f[k].pose.y], [f[k - 1].pose.x, f[k - 1].pose.y]) / (f[k].t - f[k - 1].t);

for (const id of BANNERS) {
  const traits = TRAITS[id];
  describe(`banner "${id}"`, () => {
    const run = () => runs[id];
    const moving = () => run().frames.filter((f) => f.t <= run().duration);

    test('declares its loop length and loop style', () => {
      assert.ok(run().duration >= 10 && run().duration <= 40, `duration ${run().duration}s`);
      assert.equal(run().loop, traits.loop);
    });

    test('keeps the whole robot inside the field', () => {
      for (const f of run().frames) {
        for (const shape of f.footprint) {
          for (const p of shape) assert.ok(inside(p, run().field, 2), `t=${f.t}s: corner ${p.map(Math.round)} leaves the field`);
        }
      }
    });

    test(`never comes closer than ${CLEARANCE}px to an obstacle`, () => {
      for (const f of run().frames) {
        for (const shape of f.footprint) {
          for (const o of run().obstacles) {
            assert.ok(!polysOverlap(shape, rectPoly(o, CLEARANCE)), `t=${f.t}s: robot touches obstacle at ${o.x},${o.y}`);
          }
        }
      }
    });

    test('moves within the limits of a real robot: speed, acceleration, turn rate', () => {
      const f = moving();
      const speeds = [];
      for (let k = 1; k < f.length; k++) {
        const v = speedAt(f, k);
        speeds.push(v);
        assert.ok(v <= traits.speed * 1.05, `t=${f[k].t}s: ${v.toFixed(0)} px/s`);
        const w = angleDiff(f[k].pose.a, f[k - 1].pose.a) / DT;
        assert.ok(w <= YAW_RATE * 1.1, `t=${f[k].t}s: turning at ${w.toFixed(0)} deg/s`);
      }
      // Acceleration over 0.1 s windows, so 20 Hz keyframes do not read as spikes.
      const win = 3;
      for (let k = win; k + win < speeds.length; k++) {
        const before = speeds.slice(k - win, k).reduce((a, b) => a + b) / win;
        const later = speeds.slice(k, k + win).reduce((a, b) => a + b) / win;
        const a = Math.abs(later - before) / (win * DT);
        assert.ok(a <= ACCEL * 1.25, `t=${f[k].t}s: accelerates at ${a.toFixed(0)} px/s²`);
      }
      assert.ok(Math.max(...speeds) > traits.speed * 0.5, 'the robot should actually get going');
    });

    if (traits.drive === 'differential') {
      test('drives like a differential robot: it never slides sideways', () => {
        const f = moving();
        for (let k = 1; k < f.length; k++) {
          const dx = f[k].pose.x - f[k - 1].pose.x, dy = f[k].pose.y - f[k - 1].pose.y;
          const h = (f[k - 1].pose.a * Math.PI) / 180;
          const lateral = Math.abs(-Math.sin(h) * dx + Math.cos(h) * dy) / DT;
          assert.ok(lateral <= 4 + 0.05 * speedAt(f, k), `t=${f[k].t}s: sliding sideways at ${lateral.toFixed(1)} px/s`);
        }
      });
    } else {
      test('strafes: travels across its own heading for at least a second', () => {
        const f = moving();
        let sideways = 0;
        for (let k = 1; k < f.length; k++) {
          const dx = f[k].pose.x - f[k - 1].pose.x, dy = f[k].pose.y - f[k - 1].pose.y;
          const h = (f[k - 1].pose.a * Math.PI) / 180;
          const v = speedAt(f, k);
          const lateral = Math.abs(-Math.sin(h) * dx + Math.cos(h) * dy) / DT;
          if (v > 30 && lateral > 0.6 * v) sideways += DT;
        }
        assert.ok(sideways >= 1, `only ${sideways.toFixed(2)}s of sideways travel`);
      });

      test('turns while it drives, the way only a holonomic robot can', () => {
        const f = moving();
        const both = f.slice(1).filter((x, k) => speedAt(f, k + 1) > 30 && angleDiff(x.pose.a, f[k].pose.a) / DT > 20);
        assert.ok(both.length * DT >= 1, `only ${(both.length * DT).toFixed(2)}s of driving while rotating`);
      });
    }

    if (id === 'xdrive') {
      const front = (pose, d) => [pose.x + d * Math.cos((pose.a * Math.PI) / 180), pose.y + d * Math.sin((pose.a * Math.PI) / 180)];
      const floorBalls = (f) => f.balls.filter((b) => !b.carried && !b.flying);

      test('swallows a ball only when its intake reaches it', () => {
        const f = run().frames;
        let taken = 0;
        for (let k = 1; k < f.length; k++) {
          for (const b of floorBalls(f[k - 1])) {
            if (floorBalls(f[k]).some((x) => x.id === b.id)) continue;
            taken++;
            const reach = Math.min(dist(front(f[k].pose, 20), [b.x, b.y]), dist(front(f[k - 1].pose, 20), [b.x, b.y]));
            assert.ok(reach <= 14, `t=${f[k].t}s: ball ${b.id} vanished ${reach.toFixed(0)}px from the intake`);
          }
        }
        assert.ok(taken >= 3, 'the robot should collect its balls');
      });

      test('shoots only while stopped and facing the goal', () => {
        const f = run().frames;
        const g = run().goal;
        assert.ok(g, 'the goal is marked');
        const centre = [g.x + g.w / 2, g.y + g.h / 2];
        let shots = 0;
        for (let k = 1; k < f.length; k++) {
          for (const b of f[k].balls.filter((x) => x.flying)) {
            if (f[k - 1].balls.some((x) => x.id === b.id && x.flying)) continue;
            shots++;
            const aim = (Math.atan2(centre[1] - f[k].pose.y, centre[0] - f[k].pose.x) * 180) / Math.PI;
            assert.ok(speedAt(f, k) < 2, `t=${f[k].t}s: shooting on the move`);
            assert.ok(angleDiff(f[k].pose.a, aim) <= 6, `t=${f[k].t}s: shooting ${angleDiff(f[k].pose.a, aim).toFixed(0)}° off target`);
          }
        }
        assert.ok(shots >= 3, 'the robot should shoot what it collected');
      });

      test('lands every shot in the goal', () => {
        const f = run().frames;
        const g = run().goal;
        for (let k = 1; k < f.length; k++) {
          for (const b of f[k - 1].balls.filter((x) => x.flying)) {
            if (f[k].balls.some((x) => x.id === b.id && x.flying)) continue;
            assert.ok(inside([b.x, b.y], { x: g.x - 6, y: g.y - 6, w: g.w + 12, h: g.h + 12 }), `t=${f[k].t}s: ball ${b.id} lands at ${Math.round(b.x)},${Math.round(b.y)}`);
          }
        }
      });

      test('carries exactly the balls it collected and has not shot yet', () => {
        const f = run().frames;
        let held = 0;
        for (let k = 1; k < f.length; k++) {
          for (const b of floorBalls(f[k - 1])) if (!floorBalls(f[k]).some((x) => x.id === b.id)) held++;
          for (const b of f[k].balls.filter((x) => x.flying)) if (!f[k - 1].balls.some((x) => x.id === b.id && x.flying)) held--;
          const shown = f[k].balls.filter((x) => x.carried).length;
          assert.equal(shown, held, `t=${f[k].t}s: shows ${shown} balls in the robot, holds ${held}`);
        }
      });
    }

    test(`turns each of its ${traits.wheels} wheels exactly as far as that wheel rolls`, () => {
      const f = moving();
      assert.equal(f[0].wheels.length, traits.wheels);
      let spun = 0;
      for (let k = 1; k < f.length; k++) {
        f[k].wheels.forEach((w, i) => {
          const p = f[k - 1].wheels[i];
          const h = (p.a * Math.PI) / 180;
          const rolled = (w.x - p.x) * Math.cos(h) + (w.y - p.y) * Math.sin(h);
          const tread = -(w.offset - p.offset);
          spun += Math.abs(tread);
          assert.ok(Math.abs(tread - rolled) <= 0.6 + 0.1 * Math.abs(rolled), `t=${f[k].t}s: wheel ${i} tread moves ${tread.toFixed(2)}px for ${rolled.toFixed(2)}px rolled`);
        });
      }
      assert.ok(spun > 200, 'the wheels should visibly turn');
    });

    test('draws its trail right up to the robot and no further', () => {
      let checked = 0;
      for (const f of run().frames) {
        if (!f.trailHead) continue;
        const gap = dist(f.trailHead, [f.pose.x, f.pose.y]);
        assert.ok(gap <= 2.5, `t=${f.t}s: trail ends ${gap.toFixed(1)}px from the robot`);
        checked++;
      }
      assert.ok(checked > 60, 'the trail should be visible for a good part of the loop');
    });

    test(`shows exactly one status at a time, each up for at least ${READ_TIME}s`, () => {
      const f = run().frames;
      const runsOf = [];
      for (const x of f) {
        assert.equal(x.status.length, 1, `t=${x.t}s: ${x.status.length} statuses visible (${x.status.join(', ')})`);
        const last = runsOf.at(-1);
        if (last?.label === x.status[0]) last.n++;
        else runsOf.push({ label: x.status[0], n: 1 });
      }
      if (traits.loop === 'seamless' && runsOf.length > 1 && runsOf[0].label === runsOf.at(-1).label) runsOf[0].n += runsOf.pop().n;
      for (const r of runsOf) assert.ok(r.n * DT >= READ_TIME, `"${r.label}" shows for only ${(r.n * DT).toFixed(2)}s`);
      assert.ok(new Set(runsOf.map((r) => r.label)).size >= 4, 'the status should tell a story');
    });

    test('handles each part as one object, moving it only while stopped beside it', () => {
      const f = run().frames;
      let transfers = 0;
      for (let k = 0; k < f.length; k++) {
        const ids = f[k].parts.map((p) => p.id);
        assert.equal(new Set(ids).size, ids.length, `t=${f[k].t}s: a part is drawn twice (${ids.join(',')})`);
        if (k === 0) continue;
        for (const p of f[k].parts) {
          const prev = f[k - 1].parts.find((q) => q.id === p.id);
          if (!prev) continue;
          const changed = prev.carried !== p.carried || (!p.carried && dist([p.x, p.y], [prev.x, prev.y]) > 0.5);
          if (!changed) continue;
          transfers++;
          const still = speedAt(f, k) < 2;
          const near = dist([p.x, p.y], [f[k].pose.x, f[k].pose.y]) <= 48;
          assert.ok(still && near, `t=${f[k].t}s: part ${p.id} moves without the robot stopped beside it`);
        }
      }
      if (traits.parts) assert.ok(transfers >= 2, 'the robot should pick up and drop a part');
    });

    test('only marks surfaces its LiDAR can actually see', () => {
      const f = run().frames;
      const marks = run().marks;
      const walls = run().obstacles.map((o) => shrink(o, traits.marks === 'cell' ? 7 : 3));
      const sees = (pose, m) => dist([pose.x, pose.y], [m.x, m.y]) <= LIDAR_RANGE && !walls.some((w) => segmentHitsRect([pose.x, pose.y], [m.x, m.y], w));
      let lit = 0;
      for (let k = 0; k < f.length; k++) {
        for (let i = 0; i < marks.length; i++) {
          const on = f[k].marks[i] === '1';
          const was = k > 0 && f[k - 1].marks[i] === '1';
          if (!on || was) continue;
          lit++;
          const ok = sees(f[k].pose, marks[i]) || (k > 0 && sees(f[k - 1].pose, marks[i]));
          assert.ok(ok, `t=${f[k].t}s: ${marks[i].kind} at ${Math.round(marks[i].x)},${Math.round(marks[i].y)} lit without line of sight`);
        }
      }
      assert.ok(lit > 50, 'the LiDAR should map a good part of the field');
    });

    if (traits.loop === 'seamless') {
      test('loops without a visible jump', () => {
        const f = run().frames;
        const a = f.at(-1), b = f[0];
        assert.ok(dist([a.pose.x, a.pose.y], [b.pose.x, b.pose.y]) <= 1, 'robot position jumps at the loop');
        assert.ok(angleDiff(a.pose.a, b.pose.a) <= 1, 'robot heading jumps at the loop');
        assert.deepEqual(a.status, b.status, 'status changes at the loop');
        assert.deepEqual(a.parts.map((p) => [p.id, p.carried]), b.parts.map((p) => [p.id, p.carried]), 'parts change at the loop');
        assert.equal(Boolean(a.trailHead), Boolean(b.trailHead), 'trail jumps at the loop');
        let diff = 0;
        for (let i = 0; i < a.marks.length; i++) if (a.marks[i] !== b.marks[i]) diff++;
        assert.ok(diff <= Math.max(2, a.marks.length * 0.01), `${diff} LiDAR marks flip at the loop`);
      });
    } else {
      test('finishes its run and rests on the completed map', () => {
        const f = run().frames;
        const end = f.filter((x) => x.t >= run().duration);
        assert.ok(end.length > 60, 'should be observed after the end');
        for (const x of end) {
          assert.ok(dist([x.pose.x, x.pose.y], [end[0].pose.x, end[0].pose.y]) < 0.01, `t=${x.t}s: still moving after the run`);
          assert.equal(x.marks, end[0].marks, `t=${x.t}s: map changes after the run`);
          assert.deepEqual(x.status, end[0].status);
        }
        const free = run().marks.map((m, i) => [m, i]).filter(([m]) => m.kind === 'free');
        const known = free.filter(([, i]) => end[0].marks[i] === '1').length;
        assert.ok(known / free.length >= 0.85, `map only ${Math.round((100 * known) / free.length)}% complete`);
      });
    }

    test('keeps the header text clear of the field', () => {
      const { header, field } = run();
      assert.ok(header.length >= 3, 'name, role and teams');
      for (const h of header) assert.ok(h.x + h.w <= field.x - 24, `"${h.w.toFixed(0)}px wide text" runs into the field`);
    });

    test('with reduced motion on, shows the still robot instead of the moving one', async () => {
      assert.deepEqual(await visibleRobots(browser, run().svg, { reducedMotion: true }), { moving: false, still: true });
      assert.deepEqual(await visibleRobots(browser, run().svg, { reducedMotion: false }), { moving: true, still: false });
    });

    test('renders and animates through an <img>, the way GitHub embeds it', async () => {
      const normal = await shots(browser, run().svg, { via: 'img', waits: [400, 1600] });
      assert.deepEqual(normal.size, [1200, Number(run().svg.match(/viewBox="0 0 1200 (\d+)"/)[1])]);
      assert.ok(!normal.shots[0].equals(normal.shots[1]), 'should be moving');
    });

    test('with reduced motion on, nothing on the banner moves at all', async () => {
      const reduced = await shots(browser, run().svg, { via: 'inline', reducedMotion: true, waits: [400, 1600] });
      assert.ok(reduced.shots[0].equals(reduced.shots[1]), 'something still moves');
    });
  });
}
