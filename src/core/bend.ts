// Bending low-poly parts. A part normally turns as one piece round its hinge, opening a gap where
// it shares an edge with the body. Bending instead keeps the shared corners where they are and
// turns the rest gradually (not at all at the joint, fully from `zone` away), so the triangles
// between stretch and nothing opens. menagori's SVG has no skinning, so a bend is written as outline
// keys on the part's faces (with in-between keys so long bends follow an arc).

import type { BendData, SceneNode, Vec } from './types';
import { ease } from './easing';
import { shapeAt } from './keyframes';

/** Distance from p to the joint (the line through the shared corners, or the one corner). */
export function jointDistance(p: Vec, joint: Vec[]): number {
  if (!joint.length) return Infinity;
  if (joint.length === 1) return Math.hypot(p.x - joint[0].x, p.y - joint[0].y);
  // The two corners farthest apart span the joint.
  let a = joint[0], b = joint[1], best = -1;
  for (const u of joint) for (const v of joint) { const d = Math.hypot(u.x - v.x, u.y - v.y); if (d > best) { best = d; a = u; b = v; } }
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2));
  return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
}

/** How much of the bend a point gets: 0 at the joint, 1 from `zone` away (smoothly). */
export function bendWeight(p: Vec, joint: Vec[], zone: number): number {
  const u = Math.max(0, Math.min(1, jointDistance(p, joint) / Math.max(1e-6, zone)));
  return u * u * (3 - 2 * u);
}

/** p turned round the hinge by angle × its weight. */
export function bendPoint(p: Vec, hinge: Vec, joint: Vec[], zone: number, angle: number): Vec {
  const a = (angle * bendWeight(p, joint, zone) * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a), dx = p.x - hinge.x, dy = p.y - hinge.y;
  return { x: hinge.x + dx * c - dy * s, y: hinge.y + dx * s + dy * c };
}

/**
 * Where a bend of this angle turns: for a joint along an edge, the end on the inside of the bend
 * (like the inside of a knee), so the part never swings back across the joint; for a single
 * corner, the hinge itself. `centre` is the middle of the part at rest.
 */
export function bendPivot(joint: Vec[], hinge: Vec, angle: number, centre: Vec): Vec {
  if (joint.length < 2 || !angle) return hinge;
  let a = joint[0], b = joint[1], best = -1;
  for (const u of joint) for (const v of joint) { const d = Math.hypot(u.x - v.x, u.y - v.y); if (d > best) { best = d; a = u; b = v; } }
  // Normal of the joint line, towards the part.
  let nx = -(b.y - a.y), ny = b.x - a.x;
  if (nx * (centre.x - a.x) + ny * (centre.y - a.y) < 0) { nx = -nx; ny = -ny; }
  const r = (angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const side = (e: Vec) => { const dx = centre.x - e.x, dy = centre.y - e.y; const x = e.x + dx * c - dy * s, y = e.y + dx * s + dy * c; return nx * (x - a.x) + ny * (y - a.y); };
  return side(a) >= side(b) ? a : b;
}

/** The bend angle at time t (holding before the first key and after the last). */
export function bendAngleAt(b: BendData, t: number): number {
  const ks = b.keys;
  if (!ks.length) return 0;
  if (t <= ks[0].time) return ks[0].angle;
  for (let i = 0; i < ks.length - 1; i++) {
    const k0 = ks[i], k1 = ks[i + 1];
    if (t <= k1.time) return k0.angle + (k1.angle - k0.angle) * ease(k0.easing, (t - k0.time) / Math.max(1e-9, k1.time - k0.time));
  }
  return ks[ks.length - 1].angle;
}

/** Times to write outline keys at: each bend key, and in between often enough for ≤ 10° steps. */
export function bendKeyTimes(b: BendData, maxStep = 10): number[] {
  const out: number[] = [];
  b.keys.forEach((k, i) => {
    out.push(k.time);
    const n = b.keys[i + 1];
    if (!n) return;
    const steps = Math.ceil(Math.abs(n.angle - k.angle) / maxStep);
    // Even in time; the eased angle then makes the motion (outline keys go straight between).
    for (let j = 1; j < steps; j++) out.push(k.time + ((n.time - k.time) * j) / steps);
  });
  return out.map((t) => Math.round(t * 1e4) / 1e4);
}

/**
 * Writes a part's bend into its faces: outline keys at the bend's times, turned from their rest
 * outline (the outline without keys). A face with no bend keys left gets its keys removed.
 * Returns how much area the most squeezed face keeps (1 = all; below 0 = folded over).
 */
export function bakeBend(part: SceneNode): number {
  let worst = 1;
  const b = part.bend;
  const hinge = part.anchor;
  const all = (part.children ?? []).flatMap((f) => f.geom.points ?? []);
  const centre = { x: all.reduce((s, p) => s + p.x, 0) / Math.max(1, all.length), y: all.reduce((s, p) => s + p.y, 0) / Math.max(1, all.length) };
  for (const f of part.children ?? []) {
    if (f.type !== 'path' || !f.geom.points) continue;
    const rest = f.geom.points;
    if (!b || !b.keys.length) { delete f.tracks.shape; continue; }
    const restArea = area(rest);
    const closed = shapeAt(f, 0)?.closed ?? true;
    f.tracks.shape = bendKeyTimes(b).map((time, i) => {
      const angle = bendAngleAt(b, time);
      const pivot = bendPivot(b.joint, hinge, angle, centre);
      return {
        id: `bend-${f.id}-${i}`,
        time,
        value: { closed, points: rest.map((p) => { const q = bendPoint(p, pivot, b.joint, b.zone, angle); return { ...p, x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }; }) },
        easing: 'linear' as const,
      };
    });
    if (Math.abs(restArea) > 1e-6) for (const k of f.tracks.shape) worst = Math.min(worst, area((k.value as { points: Vec[] }).points) / restArea);
  }
  return worst;
}

const area = (pts: Vec[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
