// The PhysicsBackend on planck.js (a TypeScript port of Box2D 2.3). The only file that imports
// planck. Box2D is tuned for objects of 0.1–10 m, so the artboard is scaled: PX_PER_M px = 1 m.
// Friction mixes as sqrt(a·b) and bounciness as max(a, b) (Box2D's own rules).

import { Circle, Edge, Polygon, Settings, World } from 'planck';
import type { Body } from 'planck';
import type { Contact } from 'planck';
import type { Vec } from '../types';
import type { BodySpec, ContactBegin, PhysicsBackend, PhysicsWorld, Pose, SleepSpeeds } from './backend';
import { PX_PER_M } from './settings';

const M = PX_PER_M;
/** Collision categories: solid guides and physical layers. */
const GUIDES = 0x0001, LAYERS = 0x0002;

// Global, set once: keep Box2D's defaults except where the artboard scale needs otherwise.
Settings.velocityThreshold = 0.5; // m/s (25 px/s): slower impacts don't bounce

class PlanckWorld implements PhysicsWorld {
  private world: World;
  private bodies: Body[] = [];
  private ground: Body;
  private began: { c: Contact; a: number; b: number }[] = [];
  private impulses = new Map<Contact, number>();

  private sleepSpeeds: SleepSpeeds;

  constructor(gravity: Vec, sleep: SleepSpeeds) {
    this.sleepSpeeds = sleep;
    this.world = new World({ gravity: { x: gravity.x / M, y: gravity.y / M } });
    this.ground = this.world.createBody();
    const idx = (b: Body) => { const d = b.getUserData() as number | undefined; return typeof d === 'number' ? d : -1; };
    // Box2D calls begin-contact before solving the step, then post-solve with the impulses:
    // contacts that begin in a step get their first impulse in the same step.
    this.world.on('begin-contact', (c) => {
      this.began.push({ c, a: idx(c.getFixtureA().getBody()), b: idx(c.getFixtureB().getBody()) });
      this.impulses.set(c, 0);
    });
    this.world.on('post-solve', (c, imp) => {
      if (!this.impulses.has(c)) return;
      const j = imp.normalImpulses.reduce((s, v) => s + v, 0);
      this.impulses.set(c, Math.max(this.impulses.get(c)!, j));
    });
  }

  addLine(a: Vec, b: Vec, friction: number, bounciness: number): void {
    this.ground.createFixture(new Edge({ x: a.x / M, y: a.y / M }, { x: b.x / M, y: b.y / M }), {
      friction, restitution: bounciness, filterCategoryBits: GUIDES, filterMaskBits: LAYERS,
    });
  }

  addBody(s: BodySpec): number {
    const i = this.bodies.length;
    const body = this.world.createBody({
      type: 'kinematic', position: { x: s.origin.x / M, y: s.origin.y / M }, angle: s.angle,
      linearDamping: s.drag, angularDamping: s.drag, bullet: !!s.bullet, userData: i,
    });
    // The shape in the body's own frame: relative to the origin, turned back by its angle.
    const c = Math.cos(-s.angle), si = Math.sin(-s.angle);
    const local = (p: Vec) => { const dx = p.x - s.origin.x, dy = p.y - s.origin.y; return { x: (dx * c - dy * si) / M, y: (dx * si + dy * c) / M }; };
    // Box2D keeps a thin skin (polygonRadius) round polygons, so touching ones rest that far
    // apart: shrink the outline by it, so they touch on the artboard (no hairline gaps in a stack).
    const shape = s.shape.kind === 'circle' ? new Circle(local(s.shape.centre), s.shape.radius / M) : new Polygon(inset(s.shape.points.map(local), Settings.polygonRadius));
    body.createFixture(shape, {
      density: s.material.density, friction: s.material.friction, restitution: s.material.bounciness,
      filterCategoryBits: LAYERS, filterMaskBits: s.hitsOthers ? GUIDES | LAYERS : GUIDES,
    });
    this.bodies.push(body);
    return i;
  }

  setVelocity(i: number, v: Vec, w: number): void {
    const b = this.bodies[i];
    b.setLinearVelocity({ x: v.x / M, y: v.y / M });
    b.setAngularVelocity(w);
  }

  makeDynamic(i: number, v: Vec, w: number): void {
    const b = this.bodies[i];
    b.setType('dynamic');
    b.setAwake(true);
    this.setVelocity(i, v, w);
  }

  isDynamic(i: number): boolean { return this.bodies[i].isDynamic(); }

  pose(i: number): Pose {
    const b = this.bodies[i], p = b.getPosition();
    return { x: p.x * M, y: p.y * M, angle: b.getAngle() };
  }

  velocity(i: number): { v: Vec; w: number } {
    const b = this.bodies[i], v = b.getLinearVelocity();
    return { v: { x: v.x * M, y: v.y * M }, w: b.getAngularVelocity() };
  }

  /** In artboard terms: kg per m² × area in m² (only ratios matter). */
  mass(i: number): number { return this.bodies[i].getMass(); }

  centre(i: number): Vec {
    const c = this.bodies[i].getWorldCenter();
    return { x: c.x * M, y: c.y * M };
  }

  // Box2D clears forces after each step (World.autoClearForces), so a force lasts one step.
  accelerate(i: number, a: Vec): void {
    const b = this.bodies[i], m = b.getMass();
    b.applyForceToCenter({ x: (m * a.x) / M, y: (m * a.y) / M }, true);
  }

  spinUp(i: number, alpha: number): void {
    const b = this.bodies[i];
    b.applyTorque(b.getInertia() * alpha, true);
  }

  kick(i: number, dv: Vec): void {
    const b = this.bodies[i], m = b.getMass();
    b.applyLinearImpulse({ x: (m * dv.x) / M, y: (m * dv.y) / M }, b.getWorldCenter(), true);
  }

  sleep(i: number): void {
    const b = this.bodies[i];
    b.setLinearVelocity({ x: 0, y: 0 }); b.setAngularVelocity(0); b.setAwake(false);
  }

  awake(i: number): boolean { return this.bodies[i].isAwake(); }

  settle(): void { this.world.step(0); }

  step(dt: number): ContactBegin[] {
    // Box2D's sleeping is global: set it for this world before each step. A touching pile sleeps
    // as a whole once all of it has been slower than this for half a second.
    Settings.linearSleepTolerance = this.sleepSpeeds.linear / M;
    Settings.angularSleepTolerance = this.sleepSpeeds.angular;
    this.began = [];
    this.impulses.clear();
    this.world.step(dt, 8, 3);
    return this.began.map(({ c, a, b }) => {
      const wm = c.getWorldManifold(null);
      const n = wm?.normal ?? { x: 0, y: -1 };
      return { a, b, normal: { x: n.x, y: n.y }, impulse: (this.impulses.get(c) ?? 0) * M };
    });
  }
}

/** A convex polygon moved inwards by d along each side (corners where the moved sides meet). */
function inset(pts: Vec[], d: number): Vec[] {
  const n = pts.length;
  let a2 = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a2 += p.x * q.y - q.x * p.y; }
  const sgn = a2 > 0 ? 1 : -1;
  // Each side as a line (point, inward normal), moved by d.
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % n], len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const nx = (-(q.y - p.y) / len) * sgn, ny = ((q.x - p.x) / len) * sgn;
    return { p: { x: p.x + nx * d, y: p.y + ny * d }, dir: { x: (q.x - p.x) / len, y: (q.y - p.y) / len } };
  });
  const out: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i - 1 + n) % n], B = lines[i];
    const den = A.dir.x * B.dir.y - A.dir.y * B.dir.x;
    if (Math.abs(den) < 1e-9) { out.push(B.p); continue; }
    const t = ((B.p.x - A.p.x) * B.dir.y - (B.p.y - A.p.y) * B.dir.x) / den;
    out.push({ x: A.p.x + A.dir.x * t, y: A.p.y + A.dir.y * t });
  }
  // Too small to shrink (a sliver): keep it as it was.
  let b2 = 0;
  for (let i = 0; i < n; i++) { const p = out[i], q = out[(i + 1) % n]; b2 += p.x * q.y - q.x * p.y; }
  return Math.sign(b2) === Math.sign(a2) && Math.abs(b2) > Math.abs(a2) * 0.25 ? out : pts;
}

export const planckBackend: PhysicsBackend = {
  createWorld: (gravity, sleep) => new PlanckWorld(gravity, sleep),
};
