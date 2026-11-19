// Inverse kinematics: turn the joints of a chain so its end reaches a point.
//
// A chain is given as it is now: the joints on the artboard (each bone's pivot, then the end of
// the last bone) and each bone's own Rotation value. In a rig of turns (no stretch in the
// groups above), bone i points along k_i + r_0 + … + r_i, with k_i fixed: so the solver works on
// the Rotation values directly and gives back new ones, which are written as ordinary keys.
//
// Two bones: exact (law of cosines), keeping the side the elbow / knee bends to. More: FABRIK
// (positions, follows the current pose). With angle limits or stiffness: CCD, joint by joint,
// clamping each turn, starting from that solution.

import type { Vec } from './types';

export interface JointLimit { min?: number; max?: number }

export interface IKChain {
  /** n + 1 points on the artboard: the bones' pivots, then the end of the last bone. */
  joints: Vec[];
  /** n Rotation values (degrees), root first. */
  rotations: number[];
  /** Per bone (optional). */
  limits?: (JointLimit | undefined)[];
  /** Per bone, 0 … 1 (optional). */
  stiffness?: (number | undefined)[];
}

export interface IKOptions {
  /** Two bones: which way the middle joint bends (+1 / −1). Default: the way it bends now. */
  bend?: 1 | -1;
  /** CCD rounds (default 40). */
  iterations?: number;
  /** Close enough (px, default 0.05). */
  tolerance?: number;
}

const D = 180 / Math.PI;
const wrap = (a: number) => ((a + 180) % 360 + 360) % 360 - 180;
const ang = (a: Vec, b: Vec) => Math.atan2(b.y - a.y, b.x - a.x) * D;
const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);

/** Which way the middle joint of the first two bones bends now: +1, −1 (0: straight). */
export function bendOf(joints: Vec[]): 1 | -1 | 0 {
  if (joints.length < 3) return 0;
  const [a, b, c] = joints;
  const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  return Math.abs(cr) < 1e-9 ? 0 : cr > 0 ? 1 : -1;
}

/** The chain's fixed parts: lengths and angle offsets (k_i = direction − sum of rotations). */
function frame(c: IKChain) {
  const n = c.rotations.length;
  const L: number[] = [], k: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += c.rotations[i];
    L.push(dist(c.joints[i], c.joints[i + 1]));
    k.push(ang(c.joints[i], c.joints[i + 1]) - sum);
  }
  return { n, L, k };
}

/** The joints for some Rotation values. */
export function forward(c: IKChain, rotations: number[]): Vec[] {
  const { n, L, k } = frame(c);
  const out: Vec[] = [{ ...c.joints[0] }];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += rotations[i];
    const a = (k[i] + sum) / D, p = out[i];
    out.push({ x: p.x + L[i] * Math.cos(a), y: p.y + L[i] * Math.sin(a) });
  }
  return out;
}

/** Rotation values that point bone i along directions[i] (degrees), from the fixed offsets. */
function rotationsFor(c: IKChain, directions: number[]): number[] {
  const { k } = frame(c);
  const out: number[] = [];
  let sum = 0;
  directions.forEach((d, i) => {
    // Nearest turn to the current value, so it never spins round a full turn.
    const r = c.rotations[i] + wrap(d - k[i] - sum - c.rotations[i]);
    out.push(r);
    sum += r;
  });
  return out;
}

const clampTo = (r: number, l?: JointLimit) => (l ? Math.min(l.max ?? Infinity, Math.max(l.min ?? -Infinity, r)) : r);
const breaks = (rs: number[], ls?: (JointLimit | undefined)[]) => !!ls && rs.some((r, i) => clampTo(r, ls[i]) !== r);

/** New Rotation values that bring the chain's end to `target` (or as near as it reaches). */
export function solveIK(c: IKChain, target: Vec, o: IKOptions = {}): number[] {
  const { n, L } = frame(c);
  if (!n) return [];
  const constrained = !!c.limits?.some((l) => l && (l.min !== undefined || l.max !== undefined)) || !!c.stiffness?.some((s) => (s ?? 0) > 0);
  let rs: number[];
  if (n === 1) rs = rotationsFor(c, [ang(c.joints[0], target)]);
  else if (n === 2) {
    const p0 = c.joints[0];
    const d = Math.min(L[0] + L[1] - 1e-6, Math.max(Math.abs(L[0] - L[1]) + 1e-6, dist(p0, target)));
    const cosA = Math.max(-1, Math.min(1, (L[0] * L[0] + d * d - L[1] * L[1]) / (2 * L[0] * d)));
    const bend = o.bend ?? (bendOf(c.joints) || 1);
    const t0 = ang(p0, target) - bend * Math.acos(cosA) * D;
    const p1 = { x: p0.x + L[0] * Math.cos(t0 / D), y: p0.y + L[0] * Math.sin(t0 / D) };
    rs = rotationsFor(c, [t0, ang(p1, target)]);
  } else rs = rotationsFor(c, fabrik(c.joints, L, target, o.tolerance ?? 0.05).map((p, i, a) => (i < n ? ang(p, a[i + 1]) : 0)).slice(0, n));
  if (constrained && (breaks(rs, c.limits) || c.stiffness?.some((s) => (s ?? 0) > 0))) rs = ccd(c, target, c.stiffness?.some((s) => (s ?? 0) > 0) ? c.rotations : rs.map((r, i) => clampTo(r, c.limits?.[i])), o);
  return rs;
}

/** FABRIK: back and forth along the chain moving joints onto the target, keeping lengths. */
function fabrik(start: Vec[], L: number[], target: Vec, tol: number): Vec[] {
  const p = start.map((q) => ({ ...q })), n = L.length, root = { ...p[0] };
  const total = L.reduce((s, l) => s + l, 0);
  if (dist(root, target) >= total) {
    // Out of reach: straight towards it.
    for (let i = 0; i < n; i++) { const a = ang(p[i], target) / D; p[i + 1] = { x: p[i].x + L[i] * Math.cos(a), y: p[i].y + L[i] * Math.sin(a) }; }
    return p;
  }
  for (let it = 0; it < 30 && dist(p[n], target) > tol; it++) {
    p[n] = { ...target };
    for (let i = n - 1; i >= 0; i--) { const r = L[i] / (dist(p[i], p[i + 1]) || 1e-9); p[i] = { x: p[i + 1].x + (p[i].x - p[i + 1].x) * r, y: p[i + 1].y + (p[i].y - p[i + 1].y) * r }; }
    p[0] = { ...root };
    for (let i = 0; i < n; i++) { const r = L[i] / (dist(p[i], p[i + 1]) || 1e-9); p[i + 1] = { x: p[i].x + (p[i + 1].x - p[i].x) * r, y: p[i].y + (p[i + 1].y - p[i].y) * r }; }
  }
  return p;
}

/** CCD: from the last joint to the first, turn each so the end points at the target; clamp; repeat. */
function ccd(c: IKChain, target: Vec, start: number[], o: IKOptions): number[] {
  const rs = start.map((r, i) => clampTo(r, c.limits?.[i]));
  const n = rs.length, tol = o.tolerance ?? 0.05;
  for (let it = 0; it < (o.iterations ?? 40); it++) {
    for (let i = n - 1; i >= 0; i--) {
      const j = forward(c, rs);
      const turn = wrap(ang(j[i], target) - ang(j[i], j[n]));
      rs[i] = clampTo(rs[i] + turn * (1 - Math.max(0, Math.min(0.95, c.stiffness?.[i] ?? 0))), c.limits?.[i]);
    }
    if (dist(forward(c, rs)[n], target) < tol) break;
  }
  return rs;
}
