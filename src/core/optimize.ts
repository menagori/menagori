// One-button optimization, step 1: safe changes that leave the animation looking the same.
// Every change here is exact (or within a hair, 0.02 px), so it can run without asking.
// Things that need a decision (simplifying shapes, swapping a morph for Width / Height …) are
// suggestions, made elsewhere.

import { physicsOf, physicsSettings } from './physics/settings';
import { setBaseValue } from './keyframes';
import type { Keyframe, PathPoint, Project, PropName, SceneNode, ShapeValue, Vec } from './types';
import { ALL_PROPS } from './types';

export interface OptimizeReport {
  /** Keyframes removed because they changed nothing. */
  keys: number;
  /** Properties whose keyframes all held one value: now a plain value. */
  staticTracks: number;
  /** Motion path stretches that were straight lines drawn as curves. */
  straightened: number;
  /** Layers never visible (fully transparent, no paint …): hidden, so they are not exported. */
  hidden: number;
  /** Empty groups removed. */
  emptyGroups: number;
  /** Path points removed (duplicates, points on straight lines) and tiny handles dropped. */
  points: number;
}

export const emptyReport = (): OptimizeReport => ({ keys: 0, staticTracks: 0, straightened: 0, hidden: 0, emptyGroups: 0, points: 0 });

/** Lines describing what happened, for people. */
export function describeReport(r: OptimizeReport): string[] {
  const out: string[] = [];
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (r.keys) out.push(`Removed ${pl(r.keys, 'keyframe', 'keyframes')} that changed nothing`);
  if (r.staticTracks) out.push(`${pl(r.staticTracks, 'property', 'properties')} held one value the whole time: now a plain value`);
  if (r.straightened) out.push(`Straightened ${pl(r.straightened, 'motion path stretch that was a straight line', 'motion path stretches that were straight lines')} (no longer written frame by frame)`);
  if (r.hidden) out.push(`Hid ${pl(r.hidden, 'layer that is', 'layers that are')} never visible`);
  if (r.emptyGroups) out.push(`Removed ${pl(r.emptyGroups, 'empty group', 'empty groups')}`);
  if (r.points) out.push(`Removed ${pl(r.points, 'unneeded path point or handle', 'unneeded path points and handles')}`);
  return out;
}

const EPS_T = 1e-6;
const NUM_EPS = 1e-4;
/** Geometry tolerance in layer units (well below a pixel). */
const GEO_EPS = 0.02;

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

function sameShape(a: ShapeValue, b: ShapeValue): boolean {
  if (a.closed !== b.closed || a.points.length !== b.points.length) return false;
  const v = (p?: Vec, q?: Vec) => (!p && !q) || (!!p && !!q && dist(p, q) < GEO_EPS);
  return a.points.every((p, i) => {
    const q = b.points[i];
    return dist(p, q) < GEO_EPS && v(p.in, q.in) && v(p.out, q.out) && (p.radius ?? 0) === (q.radius ?? 0) && (p.pin ?? '') === (q.pin ?? '');
  });
}

function sameValue(a: Keyframe['value'], b: Keyframe['value']): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < NUM_EPS;
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if (typeof a === 'object' && typeof b === 'object') return sameShape(a, b);
  return false;
}

/** Linear easing on both keys and the middle value on the straight line between its neighbours (numbers only). */
function onLine(k0: Keyframe, k1: Keyframe, k2: Keyframe): boolean {
  if (k0.easing !== 'linear' || k1.easing !== 'linear') return false;
  if (typeof k0.value !== 'number' || typeof k1.value !== 'number' || typeof k2.value !== 'number') return false;
  const u = (k1.time - k0.time) / (k2.time - k0.time);
  return Math.abs(k0.value + (k2.value - k0.value) * u - k1.value) < NUM_EPS * Math.max(1, Math.abs(k1.value));
}

/**
 * Indices of keys that can go without changing anything: the first or last of a run of equal
 * values at either end (values hold before the first and after the last key), a key between two
 * equal ones, or a key on the straight line between its neighbours with linear easing.
 */
function removableKeys(keys: Keyframe[], allowLine: boolean): Set<number> {
  const out = new Set<number>();
  let idx = keys.map((_, i) => i);
  let changed = true;
  while (changed && idx.length > 1) {
    changed = false;
    for (let j = 0; j < idx.length; j++) {
      const k = keys[idx[j]];
      const prev = j > 0 ? keys[idx[j - 1]] : null, next = j < idx.length - 1 ? keys[idx[j + 1]] : null;
      const drop = !prev ? !!next && sameValue(k.value, next.value)
        : !next ? sameValue(k.value, prev.value)
        : (sameValue(prev.value, k.value) && sameValue(k.value, next.value)) || (allowLine && onLine(prev, k, next));
      if (drop) { out.add(idx[j]); idx = idx.filter((_, q) => q !== j); changed = true; break; }
    }
  }
  return out;
}

/**
 * Removes keys that change nothing. X and Y with motion path handles are handled together: a
 * position key goes only when it can go from both and touches no curve.
 */
function reduceTracks(node: SceneNode, r: OptimizeReport, removedIds: Set<string>) {
  const curved = !!node.tracks.x?.some((k) => k.pathIn || k.pathOut) && !!node.tracks.y;
  for (const prop of ALL_PROPS) {
    const keys = node.tracks[prop];
    if (!keys?.length) continue;
    if (curved && (prop === 'x' || prop === 'y')) continue;
    const drop = removableKeys(keys, prop !== 'shape');
    if (drop.size) {
      drop.forEach((i) => removedIds.add(keys[i].id));
      node.tracks[prop] = keys.filter((_, i) => !drop.has(i));
      r.keys += drop.size;
    }
  }
  if (curved) {
    const X = node.tracks.x!, Y = node.tracks.y!;
    const dx = removableKeys(X, true), dy = removableKeys(Y, true);
    const dropX = new Set<number>(), dropY = new Set<number>();
    for (const i of dx) {
      const j = Y.findIndex((k) => Math.abs(k.time - X[i].time) < EPS_T);
      const touchesCurve = !!(X[i].pathIn || X[i].pathOut || (i > 0 && X[i - 1].pathOut) || (i < X.length - 1 && X[i + 1].pathIn));
      if (j >= 0 && dy.has(j) && !touchesCurve) { dropX.add(i); dropY.add(j); }
    }
    if (dropX.size) {
      for (const i of dropX) removedIds.add(X[i].id);
      for (const j of dropY) removedIds.add(Y[j].id);
      node.tracks.x = X.filter((_, i) => !dropX.has(i));
      node.tracks.y = Y.filter((_, j) => !dropY.has(j));
      r.keys += dropX.size + dropY.size;
    }
  }
  // A single key left: that is just a value.
  for (const prop of ALL_PROPS) {
    const keys = node.tracks[prop];
    if (keys?.length !== 1) continue;
    if ((prop === 'x' || prop === 'y') && keys[0].pathIn) continue;
    removedIds.add(keys[0].id);
    delete node.tracks[prop];
    setBaseValue(node, prop, keys[0].value);
    r.staticTracks++;
  }
}

/** Motion path stretches whose handles lie on the straight line between the points (and Y eases like X). */
function straightenMotion(node: SceneNode, r: OptimizeReport) {
  const X = node.tracks.x, Y = node.tracks.y;
  if (!X || !Y) return;
  const yAt = (t: number) => Y.find((k) => Math.abs(k.time - t) < EPS_T);
  for (let i = 0; i < X.length - 1; i++) {
    const k0 = X[i], k1 = X[i + 1];
    if (!k0.pathOut && !k1.pathIn) continue;
    const y0 = yAt(k0.time), y1 = yAt(k1.time);
    if (!y0 || !y1) continue;
    if (Y.some((k) => k.time > k0.time + EPS_T && k.time < k1.time - EPS_T)) continue;
    if (y0.easing !== k0.easing || JSON.stringify(y0.bezier) !== JSON.stringify(k0.bezier)) continue;
    const p0 = { x: k0.value as number, y: y0.value as number }, p3 = { x: k1.value as number, y: y1.value as number };
    const L = dist(p0, p3);
    const onSeg = (h: Vec | undefined, from: Vec) => {
      if (!h) return true;
      const q = { x: from.x + h.x, y: from.y + h.y };
      if (L < 1e-9) return dist(q, from) < GEO_EPS;
      const u = ((q.x - p0.x) * (p3.x - p0.x) + (q.y - p0.y) * (p3.y - p0.y)) / (L * L);
      const off = Math.abs((q.x - p0.x) * (p3.y - p0.y) - (q.y - p0.y) * (p3.x - p0.x)) / L;
      return off < GEO_EPS && u >= -1e-6 && u <= 1 + 1e-6;
    };
    if (onSeg(k0.pathOut, p0) && onSeg(k1.pathIn, p3)) {
      // Speed follows the easing along the length either way, so straight handles change nothing.
      delete k0.pathOut; delete k1.pathIn;
      r.straightened++;
    }
  }
}

// ---------- Path points ----------

/** Point indices that can go from this outline, and handles that can go. */
function pointPlan(s: ShapeValue): { drop: Set<number>; tinyIn: Set<number>; tinyOut: Set<number> } {
  const P = s.points, N = P.length;
  const drop = new Set<number>(), tinyIn = new Set<number>(), tinyOut = new Set<number>();
  P.forEach((p, i) => {
    if (p.in && dist(p.in, p) < GEO_EPS) tinyIn.add(i);
    if (p.out && dist(p.out, p) < GEO_EPS) tinyOut.add(i);
  });
  const hasIn = (i: number) => !!P[i].in && !tinyIn.has(i);
  const hasOut = (i: number) => !!P[i].out && !tinyOut.has(i);
  const minPts = s.closed ? 3 : 2;
  for (let i = 0; i < N; i++) {
    if (N - drop.size <= minPts) break;
    const endPoint = !s.closed && (i === 0 || i === N - 1);
    if (endPoint) continue;
    const p = P[i];
    if (p.pin || p.radius) continue;
    // Previous kept point.
    let a = (i - 1 + N) % N;
    while (drop.has(a)) a = (a - 1 + N) % N;
    const b = (i + 1) % N;
    if (a === i || b === i) continue;
    const A = P[a], B = P[b];
    // Same place as the previous point, with nothing between them: merge into it.
    if (dist(A, p) < GEO_EPS && !hasOut(a) && !hasIn(i)) {
      if (A.radius || A.pin) continue;
      if (hasOut(i)) continue; // keep simple: only exact duplicates of corners
      drop.add(i);
      continue;
    }
    // On the straight line from the previous to the next point, with straight segments both sides.
    if (hasIn(i) || hasOut(i) || hasOut(a) || hasIn(b)) continue;
    const L = dist(A, B);
    if (L < 1e-9) continue;
    const u = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / (L * L);
    const off = Math.abs((p.x - A.x) * (B.y - A.y) - (p.y - A.y) * (B.x - A.x)) / L;
    if (off < GEO_EPS && u > 0 && u < 1) drop.add(i);
  }
  return { drop, tinyIn, tinyOut };
}

function applyPlan(s: ShapeValue, plan: { drop: Set<number>; tinyIn: Set<number>; tinyOut: Set<number> }): ShapeValue {
  const points: PathPoint[] = [];
  s.points.forEach((p, i) => {
    if (plan.drop.has(i)) return;
    const q = { ...p };
    if (plan.tinyIn.has(i)) delete q.in;
    if (plan.tinyOut.has(i)) delete q.out;
    points.push(q);
  });
  return { points, closed: s.closed };
}

/** Cleans a path's points; for a morph, only what can go from every keyframe (so the morph stays the same). */
function cleanPoints(node: SceneNode, r: OptimizeReport) {
  if (!node.geom.points || node.geom.dFrames) return;
  const keys = node.tracks.shape;
  const shapes: ShapeValue[] = keys?.length ? keys.map((k) => k.value as ShapeValue) : [{ points: node.geom.points, closed: !!node.geom.closed }];
  if (keys?.length && !shapes.every((s) => s.points.length === shapes[0].points.length)) {
    // Different point counts: the morph matches them its own way; only drop tiny handles.
    shapes.forEach((s, k) => {
      const plan = pointPlan(s);
      const n = plan.tinyIn.size + plan.tinyOut.size;
      if (!n) return;
      keys[k].value = applyPlan(s, { drop: new Set(), tinyIn: plan.tinyIn, tinyOut: plan.tinyOut });
      r.points += n;
    });
    return;
  }
  const plans = shapes.map(pointPlan);
  const inter = <T,>(sets: Set<T>[]) => new Set([...sets[0]].filter((x) => sets.every((s) => s.has(x))));
  const plan = { drop: inter(plans.map((p) => p.drop)), tinyIn: inter(plans.map((p) => p.tinyIn)), tinyOut: inter(plans.map((p) => p.tinyOut)) };
  const n = plan.drop.size + plan.tinyIn.size + plan.tinyOut.size;
  if (!n) return;
  if (keys?.length) keys.forEach((k, i) => { k.value = applyPlan(shapes[i], plan); });
  else node.geom.points = applyPlan(shapes[0], plan).points;
  // The static outline of a morphing layer is not drawn, but keep it in step when it matches.
  if (keys?.length && node.geom.points?.length === shapes[0].points.length) node.geom.points = applyPlan({ points: node.geom.points, closed: !!node.geom.closed }, plan).points;
  r.points += n;
}

// ---------- Visibility ----------

const animated = (n: SceneNode, p: PropName) => (n.tracks[p]?.length ?? 0) > 0;

/** True when the layer can never be seen (judged from static values; anything animated counts as visible). */
function neverVisible(n: SceneNode): boolean {
  if (!animated(n, 'opacity') && n.base.opacity <= 0.001) return true;
  if (!animated(n, 'scale') && Math.abs(n.base.scale) < 1e-6) return true;
  if (n.type === 'group') return !!n.children?.length && n.children.every((c) => c.hidden);
  const noFill = !animated(n, 'fill') && !animated(n, 'fillOpacity') && (n.base.fill === 'none' || n.base.fill === 'transparent' || n.base.fillOpacity <= 0.001);
  const noStroke = !animated(n, 'stroke') && !animated(n, 'strokeWidth') && !animated(n, 'draw') &&
    (n.base.stroke === 'none' || n.base.stroke === 'transparent' || n.base.strokeWidth <= 0 || n.base.draw <= 0.0001);
  return noFill && noStroke;
}

/** Ids of layers used as masks anywhere (their look matters even if they are not drawn). */
function maskSources(nodes: SceneNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.mask) out.add(n.mask.id);
    if (n.children) maskSources(n.children, out);
  }
  return out;
}

// ---------- Whole project ----------

/** Optimizes a copy of the project. The original is not changed. */
export function optimizeProject(project: Project): { project: Project; report: OptimizeReport } {
  const p: Project = structuredClone(project);
  const r = emptyReport();
  const masks = maskSources(p.nodes);
  // Empty groups that are force points push or pull physical layers: they stay.
  const world = physicsOf(p);
  for (const f of world ? physicsSettings(world).forces : []) masks.add(f.id);

  const visit = (list: SceneNode[]): SceneNode[] => {
    const out: SceneNode[] = [];
    for (const n of list) {
      if (n.children) n.children = visit(n.children);
      if (n.type === 'group' && !n.children?.length && !masks.has(n.id)) { r.emptyGroups++; continue; }
      if (n.hidden) { out.push(n); continue; }
      const removed = new Set<string>();
      straightenMotion(n, r);
      reduceTracks(n, r, removed);
      if (n.effects?.length && removed.size) {
        n.effects = n.effects.map((e) => ({ ...e, keys: e.keys.filter((k) => !removed.has(k.keyId)) })).filter((e) => e.keys.length > 0);
        if (!n.effects.length) delete n.effects;
      }
      if (n.type === 'path') cleanPoints(n, r);
      if (!masks.has(n.id) && neverVisible(n)) { n.hidden = true; r.hidden++; }
      out.push(n);
    }
    return out;
  };
  p.nodes = visit(p.nodes);
  return { project: p, report: r };
}

/** True when nothing was changed. */
export const reportEmpty = (r: OptimizeReport) => Object.values(r).every((v) => v === 0);

