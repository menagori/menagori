// Running the physics world over time. Every physical layer is a body from the start:
// - start 'time': kinematic before `at` (moved along its own keys: it pushes others but nothing
//   pushes it back), dynamic from then on, with the speed its keys had (Start from its motion)
//   plus the throw;
// - start 'hit': a sleeping dynamic body where it is at 0 s; Box2D wakes it when something
//   touches it, and physics moves it from that moment;
// - start 'never': kinematic all the time (an obstacle moved by its own keys).
// Bodies only collide with each other and with solid guides; no other layer is in the world.
// Force points (empty groups) push or pull the dynamic bodies in reach before each step.

import { worldAngle, worldPivot, unwrapNear } from '../rigSpace';
import { findNode } from '../tree';
import type { Generator, Project, SceneNode, Vec } from '../types';
import type { PhysicsBackend, PhysicsWorld } from './backend';
import { bodyShapeAt } from './bodyShape';
import type { BodyShape } from './bodyShape';
import { forceDirection, forceFactor, GUIDE_BOUNCINESS, GUIDE_FRICTION, homeSpring, kickTimes, physicsSettings } from './settings';
import type { BodySettings, ForceSettings } from './settings';

export const STEP = 1 / 240;
/** How fast a steady swirl brings the sideways speed to what it wants (per second). */
const SWIRL_RATE = 4;
/** A pull fades out within this many px of its point. */
const NEAR = 8;
/** Solid guides reach this far past the artboard. */
const FAR = 1e5;

export interface Impact {
  t: number;
  /** Unit vector from the body towards what it hit (artboard). */
  normal: Vec;
  /** How much its speed changed, px/s. */
  dv: number;
}

export interface BodyPose { t: number; x: number; y: number; /** degrees */ angle: number; vx: number; vy: number }

export interface BodyRun {
  id: string;
  settings: BodySettings;
  shape: BodyShape;
  /** The pivot and angle (degrees) the shape was taken at. */
  origin: Vec;
  angle0: number;
  /** When physics took over (null: a 'hit' body nothing hit). */
  start: number | null;
  /** Poses of the pivot on the artboard at every step from `start` on. */
  poses: BodyPose[];
  /** Moments its motion starts or stops (start, waking, coming to rest). Hits are in `impacts`. */
  events: number[];
  impacts: Impact[];
}

const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;

/** Runs the world from 0 s to the generator's end. `project` shows the layers' own keys. */
export function simulate(project: Project, g: Generator, backend: PhysicsBackend): BodyRun[] {
  const s = physicsSettings(g);
  const end = Math.min(g.to, project.duration);
  // Coming to rest is Box2D's sleeping (a pile sleeps as a whole, so neighbours don't keep waking
  // each other): it stops below the slowest *Comes to rest* of the moving bodies.
  const moving = s.bodies.filter((b) => b.start !== 'never');
  const rest = Math.max(0.5, Math.min(...moving.map((b) => b.rest), 1e9));
  const world: PhysicsWorld = backend.createWorld({ x: s.gravity * Math.cos(rad(s.gravityAngle)), y: s.gravity * Math.sin(rad(s.gravityAngle)) }, { linear: rest, angular: Math.max((2 * Math.PI) / 180, rest / 60) });
  for (const gd of project.guides ?? []) {
    if (!gd.solid) continue;
    const a = gd.axis === 'y' ? { x: -FAR, y: gd.pos } : { x: gd.pos, y: -FAR };
    const b = gd.axis === 'y' ? { x: FAR, y: gd.pos } : { x: gd.pos, y: FAR };
    world.addLine(a, b, gd.friction ?? GUIDE_FRICTION, gd.bounciness ?? GUIDE_BOUNCINESS);
  }

  type Live = BodyRun & { node: SceneNode; index: number; asleep: boolean };
  const live: Live[] = [];
  for (const b of s.bodies) {
    const node = findNode(project.nodes, b.id);
    if (!node) continue;
    const t0 = b.start === 'time' ? Math.min(b.at, end) : 0; // 'hit' and 'never': as they are at 0 s
    // The shape as it is when it starts; it is moved by its keys before that.
    const shape = bodyShapeAt(project, b.id, t0);
    if (!shape) continue;
    const origin = worldPivot(project.nodes, node, t0), angle0 = worldAngle(project.nodes, node, t0);
    const index = world.addBody({
      shape, origin, angle: rad(angle0), hitsOthers: b.hitsOthers, drag: Math.max(0, b.airDrag),
      material: { friction: clamp01(b.friction), bounciness: clamp01(b.bounciness), density: Math.max(0.01, b.weight) },
      bullet: b.force > 1500,
    });
    live.push({ id: b.id, settings: b, shape, origin, angle0, start: null, poses: [], events: [], impacts: [], node, index, asleep: false });
  }
  if (!live.length) return [];

  // Kinematic bodies start where their keys put them at 0 s.
  const keyed = (l: Live, t: number) => ({ p: worldPivot(project.nodes, l.node, t), a: worldAngle(project.nodes, l.node, t) });
  // Waiting bodies ('hit') are dynamic from the start, asleep. Box2D wakes both bodies when a
  // contact is made: make the ones there are now (a box resting on the floor) first, then put
  // them to sleep, so only a real hit wakes them.
  const waiting = live.filter((l) => l.settings.start === 'hit');
  for (const l of waiting) world.makeDynamic(l.index, { x: 0, y: 0 }, 0);
  world.settle();
  for (const l of waiting) world.sleep(l.index);

  // Force points: the shown ones whose layer is there.
  const forces = s.forces.map((f) => ({ f, node: findNode(project.nodes, f.id) })).filter((x): x is { f: ForceSettings; node: SceneNode } => !!x.node && !x.node.hidden && x.f.strength !== 0);
  // Kicks ('once', 'pulse'): each becomes a wave from where the point is at its moment, reaching a
  // layer when it has spread as far as the layer is (at once when Spreads at is 0). Each wave
  // kicks each layer once.
  type Wave = { f: ForceSettings; t: number; at: Vec; done: Set<number> };
  const pending = forces.flatMap(({ f, node }) => kickTimes(f, end).map((t) => ({ f, node, t }))).sort((a, b) => a.t - b.t);
  let waves: Wave[] = [];
  /** Push or kick one layer: from `at`, its share `k` of the force; false when it doesn't reach. */
  const push = (f: ForceSettings, at: Vec, l: Live, kick: boolean): boolean => {
    if (l.settings.start === 'never' || !world.isDynamic(l.index) || (f.only && !f.only.includes(l.id))) return false;
    const c = world.centre(l.index), dx = c.x - at.x, dy = c.y - at.y, d = Math.hypot(dx, dy);
    // Right on the point there is no way out (or in): nothing.
    if (d < 1e-6) return false;
    // A steady pull eases off in the last few pixels, so a piece settles on the point instead of shaking across it.
    const k = forceFactor(f, d) * (f.kind === 'pull' && !kick ? Math.min(1, d / NEAR) : 1);
    if (k <= 0) return false;
    const a = f.strength * k;
    if (kick) { const u = forceDirection(f, dx, dy, d); world.kick(l.index, { x: a * u.x, y: a * u.y }); return true; }
    // Steady: straight out or in at full strength, plus a vortex: the sideways speed is steered
    // towards swirl × the speed a circle at this distance needs (√(a·d)), so swirl 1 circles,
    // less spirals in (pull) or out (push), and nothing speeds up for ever.
    const sign = f.kind === 'push' ? 1 : -1, rx = dx / d, ry = dy / d;
    let ax = sign * a * rx, ay = sign * a * ry;
    if (f.swirl) {
      const tx = -ry, ty = rx, vt = world.velocity(l.index).v.x * tx + world.velocity(l.index).v.y * ty;
      const want = Math.max(-1, Math.min(1, f.swirl)) * Math.sqrt(a * d);
      const at = Math.max(-2 * a, Math.min(2 * a, (want - vt) * SWIRL_RATE));
      ax += at * tx; ay += at * ty;
    }
    world.accelerate(l.index, { x: ax, y: ay });
    return true;
  };
  const applyForces = (t: number) => {
    // Steady forces.
    for (const { f, node } of forces) {
      if (f.when !== 'steady' || t < f.at - 1e-9 || t >= f.until - 1e-9) continue;
      const at = worldPivot(project.nodes, node, t);
      for (const l of live) push(f, at, l, false);
    }
    // Kicks whose moment has come start a wave.
    while (pending.length && pending[0].t <= t + 1e-9) {
      const { f, node, t: tk } = pending.shift()!;
      waves.push({ f, t: tk, at: worldPivot(project.nodes, node, tk), done: new Set() });
    }
    for (const w of waves) {
      const radius = w.f.spread > 0 ? w.f.spread * (t - w.t) : Infinity;
      for (const l of live) {
        if (w.done.has(l.index)) continue;
        const c = world.centre(l.index);
        if (Math.hypot(c.x - w.at.x, c.y - w.at.y) > radius) continue;
        // Reached: kicked now, or never (out of reach, an obstacle, still kinematic).
        push(w.f, w.at, l, true);
        w.done.add(l.index);
      }
    }
    // A wave is over once it has reached every layer, or gone past its reach.
    waves = waves.filter((w) => w.done.size < live.length && !(w.f.reach > 0 && w.f.spread > 0 && w.f.spread * (t - w.t) > w.f.reach + 1));
  };

  // Go home: a spring to where physics took each layer over (its place and turn), from its
  // moment on; gravity is cancelled for it then, so it rests exactly there, not a little below.
  const gravity = { x: s.gravity * Math.cos(rad(s.gravityAngle)), y: s.gravity * Math.sin(rad(s.gravityAngle)) };
  const goHome = (t: number) => {
    for (const l of live) {
      const b = l.settings;
      if (!(b.home > 0) || t < b.homeAt - 1e-9 || l.start === null || !world.isDynamic(l.index)) continue;
      const { w, zeta } = homeSpring(b);
      const p = world.pose(l.index), v = world.velocity(l.index);
      world.accelerate(l.index, {
        x: w * w * (l.origin.x - p.x) - 2 * zeta * w * v.v.x - gravity.x,
        y: w * w * (l.origin.y - p.y) - 2 * zeta * w * v.v.y - gravity.y,
      });
      const turn = rad(unwrapNear(l.angle0, deg(p.angle))) - p.angle;
      world.spinUp(l.index, w * w * turn - 2 * zeta * w * v.w);
    }
  };

  const steps = Math.ceil(end / STEP - 1e-9);
  const record = (l: Live, t: number) => {
    const p = world.pose(l.index), v = world.velocity(l.index);
    l.poses.push({ t, x: p.x, y: p.y, angle: deg(p.angle), vx: v.v.x, vy: v.v.y });
  };
  for (let k = 0; k <= steps; k++) {
    const t = Math.min(end, k * STEP);
    // Start the ones whose moment has come; move the waiting ones along their keys.
    for (const l of live) {
      if (l.start !== null || l.settings.start === 'hit') continue;
      if (l.settings.start === 'time' && t >= l.settings.at - 1e-9) {
        const b = l.settings;
        const own = b.fromMotion ? keyedVelocity(l, t, keyed) : { v: { x: 0, y: 0 }, w: 0 };
        const v = { x: own.v.x + b.force * Math.cos(rad(b.direction)), y: own.v.y + b.force * Math.sin(rad(b.direction)) };
        world.makeDynamic(l.index, v, own.w + b.spin * 2 * Math.PI);
        l.start = t; l.events.push(t);
      } else {
        const next = keyed(l, Math.min(t + STEP, end)), now = world.pose(l.index);
        const a = rad(unwrapNear(next.a, deg(now.angle)));
        world.setVelocity(l.index, { x: (next.p.x - now.x) / STEP, y: (next.p.y - now.y) / STEP }, (a - now.angle) / STEP);
      }
    }
    for (const l of live) if (l.start !== null) record(l, t);
    if (k === steps) break;

    applyForces(t);
    goHome(t);
    // Waiting layers as they are before the step: one that wakes in it starts from here (exactly where it waited).
    const resting = live.filter((l) => l.start === null && l.settings.start === 'hit').map((l) => ({ l, p: world.pose(l.index) }));
    const begun = world.step(STEP);
    const tn = Math.min(end, (k + 1) * STEP);
    // Woken by a hit (or a force): physics moves it from the start of this step on.
    for (const { l, p } of resting) {
      if (!world.awake(l.index)) continue;
      l.start = t; l.events.push(t);
      l.poses.push({ t, x: p.x, y: p.y, angle: deg(p.angle), vx: 0, vy: 0 });
    }
    for (const c of begun) {
      for (const [i, sign] of [[c.a, 1], [c.b, -1]] as const) {
        const l = live.find((x) => x.index === i);
        if (!l || l.start === null) continue;
        const m = world.mass(i);
        if (c.impulse > 0 && m > 0) l.impacts.push({ t: tn, normal: { x: c.normal.x * sign, y: c.normal.y * sign }, dv: c.impulse / m });
      }
    }
    // Coming to rest and waking again: the motion stops or starts there (a key exactly then).
    for (const l of live) {
      if (l.start === null) continue;
      const asleep = !world.awake(l.index);
      if (asleep !== l.asleep) { l.events.push(tn); l.asleep = asleep; }
    }
  }
  return live.map(({ id, settings, shape, origin, angle0, start, poses, events, impacts }) => ({ id, settings, shape, origin, angle0, start, poses, events: [...new Set(events)], impacts }));
}

/** Speed and turn rate its own keys give it at t (px/s, rad/s). */
function keyedVelocity<L>(l: L, t: number, keyed: (l: L, t: number) => { p: Vec; a: number }) {
  const h = 1 / 240, a = keyed(l, Math.max(0, t - h)), b = keyed(l, t + h), span = t + h - Math.max(0, t - h);
  return { v: { x: (b.p.x - a.p.x) / span, y: (b.p.y - a.p.y) / span }, w: rad(unwrapNear(b.a, a.a) - a.a) / span };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
