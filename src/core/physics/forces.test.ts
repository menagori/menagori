import { test } from 'node:test';
import assert from 'node:assert/strict';
import './generator';
import { addGenerator, fromInputView, generatorImpl, inputView, toInputView } from '../generators';
import { makeShape } from '../shapes';
import { upsertKey } from '../keyframes';
import { emptyGroup } from '../groups';
import { findNode } from '../tree';
import { resolveProps } from '../interpolate';
import { worldPivot } from '../rigSpace';
import { defaultBody, defaultForce, forceFactor, kickTimes, PHYSICS_KIND } from './settings';
import type { BodySettings, ForceSettings } from './settings';
import { FORCES, forcePresetOf } from './presets';
import type { Project, SceneNode } from '../types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[], duration = 2): Project => ({ format: 'menagori', version: 1, name: 'p', width: 800, height: 450, fps: 30, duration, background: '#fff', nodes, guides: [] } as Project);
const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const ball = (cx: number, cy: number, r = 10, name = 'ball') => { const b = makeShape('ellipse', { x: cx - r, y: cy - r }, { x: cx + r, y: cy + r }, o, name); b.base.stroke = 'none'; return b; };
const point = (x: number, y: number, name = 'force') => emptyGroup(name, { x, y });
const box = (x: number, y: number, w: number, h: number, name = 'box') => { const b = makeShape('rect', { x, y }, { x: x + w, y: y + h }, o, name); b.base.stroke = 'none'; return b; };
/** A world in space (no gravity, no drag) with these bodies and force points. */
function world(p: Project, bodies: Partial<BodySettings>[], forces: Partial<ForceSettings>[], gravity = 0): Project {
  return edit(p, (d) => addGenerator(d, {
    id: 'phys', kind: PHYSICS_KIND, label: 'Physics', from: 0, to: d.duration,
    settings: {
      gravity, gravityAngle: 90,
      bodies: bodies.map((b) => ({ ...defaultBody(b.id!, 0), squash: 0, airDrag: 0, ...b })),
      forces: forces.map((f) => ({ ...defaultForce(f.id!, 0, d.duration), ...f })),
    },
  }));
}
const at = (p: Project, id: string, t: number) => worldPivot(p.nodes, findNode(p.nodes, id)!, t);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

test('fade: all of it in reach with fade 0, softer further out, nothing at the edge with fade 1, nothing past reach', () => {
  assert.equal(forceFactor({ reach: 100, fade: 0 }, 99), 1);
  assert.equal(forceFactor({ reach: 100, fade: 1 }, 0), 1);
  assert.ok(forceFactor({ reach: 100, fade: 1 }, 50) > 0.4 && forceFactor({ reach: 100, fade: 1 }, 50) < 0.6);
  assert.ok(forceFactor({ reach: 100, fade: 1 }, 100) < 1e-9);
  assert.equal(forceFactor({ reach: 100, fade: 0 }, 101), 0);
  assert.equal(forceFactor({ reach: 0, fade: 1 }, 5000), 1, 'reach 0: everywhere, no fade');
});

test('a burst kicks a body straight away from the point at its strength; one out of reach stays', () => {
  const f = point(400, 200), near = ball(500, 200, 10, 'near'), far = ball(400, 700, 10, 'far');
  const p = world(proj([f, near, far]), [{ id: near.id }, { id: far.id }], [{ id: f.id, kind: 'push', when: 'once', strength: 300, reach: 400, fade: 0, at: 0.5 }]);
  // Still before the kick, then 300 px/s to the right.
  assert.ok(dist(at(p, near.id, 0.5), { x: 500, y: 200 }) < 0.5, 'still until the kick');
  const a = at(p, near.id, 1), b = at(p, near.id, 2);
  assert.ok(Math.abs((b.x - a.x) - 300) < 6, `speed ${(b.x - a.x)} px/s`);
  assert.ok(Math.abs(b.y - 200) < 0.5, 'straight out');
  assert.ok(dist(at(p, far.id, 2), { x: 400, y: 700 }) < 0.5, 'out of reach: not moved');
});

test('a burst sends pieces out in every direction from the point (the pieces of a group fly apart)', () => {
  const f = point(400, 225);
  const pieces = [0, 1, 2, 3, 4, 5].map((i) => ball(400 + 40 * Math.cos((i * Math.PI) / 3), 225 + 40 * Math.sin((i * Math.PI) / 3), 8, `p${i}`));
  const group: SceneNode = { ...emptyGroup('cluster', { x: 400, y: 225 }), children: pieces };
  const p = world(proj([group, f]), pieces.map((x) => ({ id: x.id })), [{ id: f.id, strength: 400, fade: 0 }]);
  for (const [i, x] of pieces.entries()) {
    const a = at(p, x.id, 0), b = at(p, x.id, 1);
    const out = { x: a.x - 400, y: a.y - 225 }, moved = { x: b.x - a.x, y: b.y - a.y };
    const cos = (out.x * moved.x + out.y * moved.y) / (Math.hypot(out.x, out.y) * Math.hypot(moved.x, moved.y));
    assert.ok(cos > 0.98, `piece ${i} goes outwards (cos ${cos})`);
    assert.ok(Math.hypot(moved.x, moved.y) > 300, `piece ${i} moved ${Math.hypot(moved.x, moved.y)}`);
  }
});

test('a steady pull brings a light and a heavy body to the point at the same time (like gravity)', () => {
  const f = point(400, 200), light = ball(200, 200, 10, 'light'), heavy = ball(600, 200, 30, 'heavy');
  const p = world(proj([f, light, heavy], 3), [{ id: light.id, weight: 0.2, hitsOthers: false }, { id: heavy.id, weight: 10, hitsOthers: false }],
    [{ id: f.id, kind: 'pull', when: 'steady', strength: 800, reach: 0, fade: 0, at: 0, until: 3 }]);
  const dl = 400 - at(p, light.id, 0.4).x, dh = at(p, heavy.id, 0.4).x - 400;
  assert.ok(dl > 0 && Math.abs(dl - dh) < 1, `the same pull: ${dl} vs ${dh}`);
  // 200 px at 800 px/s²: there after about 0.7 s.
  assert.ok(dist(at(p, light.id, 0.75), { x: 400, y: 200 }) < 30, `near the point: ${JSON.stringify(at(p, light.id, 0.75))}`);
});

test('a steady force acts only from its start to its end', () => {
  const f = point(400, 200), b = ball(500, 200);
  const p = world(proj([f, b], 2), [{ id: b.id }], [{ id: f.id, kind: 'push', when: 'steady', strength: 400, reach: 0, at: 0.5, until: 1 }]);
  assert.ok(Math.abs(at(p, b.id, 0.5).x - 500) < 0.5, 'not before');
  const v1 = at(p, b.id, 1.5).x - at(p, b.id, 1.25).x, v2 = at(p, b.id, 2).x - at(p, b.id, 1.75).x;
  assert.ok(Math.abs(v1 - v2) < 1, 'no more speeding up after the end');
  assert.ok(Math.abs(v1 / 0.25 - 200) < 8, `400 px/s² for 0.5 s gives 200 px/s: ${v1 / 0.25}`);
});

test('a moving force point pushes from where it is at that moment', () => {
  const f = point(0, 0), b = ball(400, 200);
  upsertKey(f, 'x', 1, 0, 'linear'); upsertKey(f, 'x', 2, 800, 'linear');
  upsertKey(f, 'y', 1, 200, 'linear');
  const p = world(proj([f, b], 2), [{ id: b.id }], [{ id: f.id, when: 'once', strength: 300, reach: 0, at: 1.25 }]);
  // At 1.25 s the point is at x 200, left of the ball: the ball goes right.
  assert.ok(at(p, b.id, 2).x - 400 > 150, `pushed right: ${at(p, b.id, 2).x}`);
});

test('"only these": the force leaves other physical layers alone; a hidden force point does nothing', () => {
  const f = point(400, 200), a = ball(500, 200, 10, 'a'), b = ball(300, 200, 10, 'b');
  const p = world(proj([f, a, b]), [{ id: a.id }, { id: b.id }], [{ id: f.id, strength: 300, reach: 0, only: [a.id] }]);
  assert.ok(at(p, a.id, 1).x > 600);
  assert.ok(Math.abs(at(p, b.id, 1).x - 300) < 0.5);
  const hid = structuredClone(f); hid.hidden = true;
  const q = world(proj([hid, a, b]), [{ id: a.id }, { id: b.id }], [{ id: f.id, strength: 300, reach: 0 }]);
  assert.ok(Math.abs(at(q, a.id, 1).x - 500) < 0.5);
});

test('a kick wakes a layer waiting to be hit; layers before their start and obstacles are not pushed', () => {
  const f = point(400, 200), wait = ball(500, 200, 10, 'wait'), later = ball(300, 200, 10, 'later'), wall = ball(400, 100, 10, 'obstacle');
  const p = world(proj([f, wait, later, wall]), [{ id: wait.id, start: 'hit' }, { id: later.id, at: 1 }, { id: wall.id, start: 'never' }], [{ id: f.id, strength: 300, reach: 0, at: 0.25 }]);
  assert.ok(at(p, wait.id, 1).x > 600, 'woken and kicked');
  assert.ok(Math.abs(at(p, later.id, 2).x - 300) < 0.5, 'kinematic at the kick: not moved');
  assert.ok(dist(at(p, wall.id, 2), { x: 400, y: 100 }) < 0.5, 'obstacle keeps its place');
});

test('same keys on every run; moving the force point makes it run again', () => {
  const f = point(400, 200), b = ball(480, 230);
  const mk = (fx: number) => world(proj([{ ...f, anchor: { x: fx, y: 200 } }, b]), [{ id: b.id }], [{ id: f.id, strength: 300, reach: 0 }], 980);
  const p1 = mk(400), p2 = mk(400), p3 = mk(560);
  assert.equal(JSON.stringify(findNode(p1.nodes, b.id)!.tracks), JSON.stringify(findNode(p2.nodes, b.id)!.tracks));
  assert.notEqual(JSON.stringify(findNode(p1.nodes, b.id)!.tracks), JSON.stringify(findNode(p3.nodes, b.id)!.tracks));
  const kind = generatorImpl(PHYSICS_KIND)!;
  const g = p1.generators![0];
  assert.notEqual(kind.cacheKey!(inputView(p1), g), kind.cacheKey!(inputView(p3), g));
});

test('force presets set their settings and are recognised until one is changed', () => {
  const burst = FORCES.find((x) => x.id === 'burst')!;
  assert.equal(forcePresetOf(defaultForce('f', 0, 1))?.id, 'burst', 'a new force point is a Burst');
  for (const pr of FORCES) assert.equal(forcePresetOf({ ...defaultForce('f', 0, 1), ...pr.set })?.id, pr.id);
  assert.equal(forcePresetOf({ ...burst.set, strength: 601 }), null);
});

test('Optimize keeps force points (empty groups that push or pull)', async () => {
  const { optimizeProject } = await import('../optimize');
  const f = point(400, 200), b = ball(500, 200), plain = point(10, 10, 'plain empty group');
  const p = world(proj([f, b, plain]), [{ id: b.id }], [{ id: f.id }]);
  const o = optimizeProject(p).project;
  assert.ok(findNode(o.nodes, f.id), 'force point kept');
  assert.ok(!findNode(o.nodes, plain.id), 'other empty groups still go');
});

/** The same world, played backwards. */
function backwards(p: Project, bodies: Partial<BodySettings>[], forces: Partial<ForceSettings>[], gravity = 0, extra: Record<string, unknown> = {}): Project {
  return edit(p, (d) => addGenerator(d, {
    id: 'phys', kind: PHYSICS_KIND, label: 'Physics', from: 0, to: d.duration,
    settings: {
      gravity, gravityAngle: 90, backwards: true, ...extra,
      bodies: bodies.map((b) => ({ ...defaultBody(b.id!, 0), squash: 0, airDrag: 0, ...b })),
      forces: forces.map((f) => ({ ...defaultForce(f.id!, 0, d.duration), ...f })),
    },
  }));
}

test('backwards: a burst played in reverse, so the pieces fly in and land exactly where they were drawn', () => {
  const f = point(400, 225);
  const pieces = [0, 1, 2, 3].map((i) => ball(400 + 30 * Math.cos((i * Math.PI) / 2), 225 + 30 * Math.sin((i * Math.PI) / 2), 8, `p${i}`));
  const bodies = pieces.map((x) => ({ id: x.id, airDrag: 2 }));
  const fwd = world(proj([f, ...pieces], 3), bodies, [{ id: f.id, strength: 400, reach: 0, fade: 0 }]);
  const rev = backwards(proj([f, ...pieces], 3), bodies, [{ id: f.id, strength: 400, reach: 0, fade: 0 }]);
  for (const x of pieces) {
    const drawn = { x: x.anchor.x + x.base.x, y: x.anchor.y + x.base.y };
    assert.ok(dist(at(rev, x.id, 3), at(fwd, x.id, 0)) < 0.5, `${x.name} lands where it was drawn`);
    assert.ok(dist(at(rev, x.id, 0), at(fwd, x.id, 3)) < 0.5, `${x.name} starts where the burst left it`);
    for (const t of [0.4, 1.1, 2.3]) assert.ok(dist(at(rev, x.id, t), at(fwd, x.id, 3 - t)) < 1, `${x.name} at ${t}`);
    assert.ok(dist(at(fwd, x.id, 0), worldPivot(fwd.nodes, findNode(fwd.nodes, x.id)!, 0)) < 1e-9 && drawn);
  }
});

test('backwards: the window starts at the earliest start; keys before it stay the layer\'s own', () => {
  const b = ball(300, 200);
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 50, 'linear');
  const p = backwards(proj([b], 3), [{ id: b.id, at: 1, force: 200, direction: 0 }], []);
  // Before 1 s: its own keys (moving right from 300 to 350).
  assert.ok(Math.abs(at(p, b.id, 0.5).x - 325) < 0.5, `own keys: ${at(p, b.id, 0.5).x}`);
  // At the end: where physics took it over (350); at 1 s: where the throw ended (about 350 + 2 s × 200 + its own speed).
  assert.ok(Math.abs(at(p, b.id, 3).x - 350) < 0.5, `ends where it was: ${at(p, b.id, 3).x}`);
  assert.ok(at(p, b.id, 1.01).x > 700, `starts far out: ${at(p, b.id, 1.01).x}`);
});

test('backwards: a layer waiting to be hit ends still where it was; the same keys on every run', () => {
  const f = point(200, 200), a = ball(260, 200, 10, 'a'), wait = ball(600, 200, 10, 'wait');
  const mk = () => backwards(proj([f, a, wait], 3), [{ id: a.id }, { id: wait.id, start: 'hit' }], [{ id: f.id, strength: 500, reach: 0, at: 0.2 }]);
  const p = mk();
  assert.ok(dist(at(p, wait.id, 3), { x: 600, y: 200 }) < 0.5, `still at its place at the end: ${JSON.stringify(at(p, wait.id, 3))} ${JSON.stringify(findNode(p.nodes, wait.id)!.tracks.x?.slice(-3).map((k) => [k.time, k.value]))}`);
  assert.ok(dist(at(p, wait.id, 0), { x: 600, y: 200 }) > 20, 'was knocked away (so it comes back)');
  assert.equal(JSON.stringify(findNode(mk().nodes, a.id)!.tracks), JSON.stringify(findNode(p.nodes, a.id)!.tracks));
});

const angleAround = (p: Project, id: string, t: number, c: { x: number; y: number }) => { const q = at(p, id, t); return Math.atan2(q.y - c.y, q.x - c.x); };

test('swirl turns the push sideways: positive goes round clockwise, negative the other way', () => {
  const f = point(400, 225), b = ball(500, 225);
  for (const swirl of [1, -1]) {
    const p = world(proj([f, b], 1), [{ id: b.id, hitsOthers: false }], [{ id: f.id, when: 'once', strength: 200, reach: 0, swirl }]);
    const q = at(p, b.id, 0.5);
    assert.ok(Math.abs(q.x - 500) < 1, `straight sideways: ${q.x}`);
    assert.ok(swirl > 0 ? q.y > 300 : q.y < 150, `${swirl > 0 ? 'clockwise (down, y grows)' : 'anticlockwise (up)'}: ${q.y}`);
  }
});

test('black hole: pieces spiral in; orbit: pieces circle the point at about the same distance', () => {
  const c = { x: 400, y: 225 };
  const f = point(c.x, c.y), b = ball(550, 225);
  const hole = FORCES.find((x) => x.id === 'blackhole')!.set, orbit = FORCES.find((x) => x.id === 'orbit')!.set;
  const ph = world(proj([f, b], 3), [{ id: b.id }], [{ id: f.id, ...hole, at: 0, until: 3 }]);
  let turned = 0, prev = angleAround(ph, b.id, 0, c);
  for (let t = 0.02; t <= 3; t += 0.02) { const a = angleAround(ph, b.id, t, c); turned += Math.atan2(Math.sin(a - prev), Math.cos(a - prev)); prev = a; }
  assert.ok(turned > Math.PI / 2, `it went round: ${turned}`);
  assert.ok(dist(at(ph, b.id, 3), c) < 40, `ended at the point: ${dist(at(ph, b.id, 3), c)}`);
  const po = world(proj([f, b], 3), [{ id: b.id }], [{ id: f.id, ...orbit, at: 0, until: 3 }]);
  turned = 0; prev = angleAround(po, b.id, 0, c);
  let lo = Infinity, hi = 0;
  for (let t = 0.02; t <= 3; t += 0.02) {
    const a = angleAround(po, b.id, t, c); turned += Math.atan2(Math.sin(a - prev), Math.cos(a - prev)); prev = a;
    const d = dist(at(po, b.id, t), c); lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  assert.ok(turned > 2 * Math.PI, `at least one full turn: ${turned}`);
  assert.ok(lo > 40 && hi < 400, `stays around the point: ${lo}…${hi}`);
});

test('pulse: a kick every so often from its start until its end', () => {
  assert.deepEqual(kickTimes({ when: 'pulse', at: 0.5, until: 2, every: 0.5 }, 5), [0.5, 1, 1.5]);
  assert.deepEqual(kickTimes({ when: 'once', at: 0.5, until: 2, every: 0.5 }, 5), [0.5]);
  assert.deepEqual(kickTimes({ when: 'steady', at: 0.5, until: 2, every: 0.5 }, 5), []);
  const f = point(400, 200), b = ball(420, 200);
  const p = world(proj([f, b], 2.5), [{ id: b.id }], [{ id: f.id, when: 'pulse', strength: 100, reach: 0, at: 0.5, until: 2, every: 0.5 }]);
  const v = (t: number) => (at(p, b.id, t + 0.1).x - at(p, b.id, t).x) / 0.1;
  for (const [t, want] of [[0.3, 0], [0.7, 100], [1.2, 200], [1.7, 300], [2.2, 300]] as const) assert.ok(Math.abs(v(t) - want) < 6, `speed at ${t}: ${v(t)}, want ${want}`);
});

test('spreads at: a kick reaches far layers later (a shockwave)', () => {
  const f = point(100, 200), near = ball(200, 200, 10, 'near'), far = ball(700, 200, 10, 'far');
  const p = world(proj([f, near, far], 2), [{ id: near.id, hitsOthers: false }, { id: far.id, hitsOthers: false }], [{ id: f.id, strength: 300, reach: 0, spread: 600, at: 0.2 }]);
  const starts = (id: string, x0: number) => { for (let t = 0; t <= 2; t += 1 / 240) if (Math.abs(at(p, id, t).x - x0) > 0.05) return t; return Infinity; };
  const tn = starts(near.id, 200), tf = starts(far.id, 700);
  assert.ok(Math.abs(tn - (0.2 + 100 / 600)) < 0.03, `near starts at ${tn}`);
  assert.ok(Math.abs(tf - (0.2 + 600 / 600)) < 0.03, `far starts at ${tf}`);
  assert.ok(Math.abs((at(p, far.id, 2).x - at(p, far.id, 1.5).x) / 0.5 - 300) < 6, 'the same kick when it gets there');
});

test('go home: a burst piece comes back to its place and turn, and settles there (with gravity too)', () => {
  const f = point(400, 225), b = box(440, 210, 40, 30);
  for (const gravity of [0, 980]) {
    const p = world(proj([f, b], 3), [{ id: b.id, spin: 2, home: 0.5, homeAt: 0.8, homeExact: false }], [{ id: f.id, strength: 500, reach: 0, at: 0 }], gravity);
    const home = at(p, b.id, 0);
    assert.ok(dist(at(p, b.id, 0.7), home) > 150, `flew away: ${dist(at(p, b.id, 0.7), home)}`);
    assert.ok(dist(at(p, b.id, 3), home) < 1, `back home (gravity ${gravity}): ${dist(at(p, b.id, 3), home)}`);
    // Back to the same look: the nearest matching turn (it doesn't unwind every spin).
    const r = resolveProps(findNode(p.nodes, b.id)!, 3).rotation, off = ((r % 360) + 360) % 360;
    assert.ok(Math.min(off, 360 - off) < 1, `turned back (gravity ${gravity}): ${r}`);
  }
});

test('go home: settles straight without wobble overshoots less than with wobble', () => {
  const f = point(100, 200), b = ball(200, 200);
  const overshoot = (homeWobble: number) => {
    const p = world(proj([f, b], 3), [{ id: b.id, home: 0.4, homeAt: 0.5, homeWobble, homeExact: false }], [{ id: f.id, strength: 400, reach: 0 }]);
    let lo = Infinity;
    for (let t = 0.5; t <= 3; t += 1 / 60) lo = Math.min(lo, at(p, b.id, t).x);
    return 200 - lo; // past its place, towards the point
  };
  assert.ok(overshoot(0) < 2, `straight: ${overshoot(0)}`);
  assert.ok(overshoot(1) > 20, `wobbly: ${overshoot(1)}`);
});

test('go home with "lands exactly": ends on its place even when something is in the way', () => {
  const f = point(400, 200), b = ball(460, 200, 10, 'b'), block = box(395, 160, 10, 80, 'block');
  // Kicked right, then sent home from the right; the block (an obstacle) sits between, not quite in the way.
  const mk = (homeExact: boolean) => world(proj([f, b, block], 2), [{ id: b.id, home: 0.3, homeAt: 0.6, homeExact, hitsOthers: true }, { id: block.id, start: 'never' }], [{ id: f.id, strength: 600, reach: 0, only: [b.id] }]);
  assert.ok(dist(at(mk(true), b.id, 2), { x: 460, y: 200 }) < 0.01, 'exactly home');
});
