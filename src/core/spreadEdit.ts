// "Whole animation" edits (Draw view of an animated project). Tools keep editing at the playhead
// as they always have; spreadEdit() then turns the change at the playhead into the same change
// of every key, so the whole animation changes and no key is added:
//
//   numbers (position, turn, size, opacity, widths…)  the difference is added to every key
//   colours and other strings                         every key gets the new value
//   outlines (shape keys)                             points moved, added or removed alike in
//                                                     every key (see spreadShape)
//
// A track the edit started (one new key at the playhead, with a new value) becomes a change of
// the fixed value instead. Only edits "at the playhead" are spread: the track afterwards is the track before with its
// key at the playhead changed, or with one key added there, and the value there changed. Any
// other change of a track (a key deleted, moved, retimed, a key added without changing the
// value) is a timeline edit and is kept as it is.

import type { Keyframe, PathPoint, Project, PropName, SceneNode, ShapeValue, Vec } from './types';
import { valueAt, positionAt } from './interpolate';
import { morphAt } from './morph';
import { keyAt } from './keyframes';
import { insertPointAt, nearestOnSegments } from './pathPoints';
import { walk } from './tree';

const EPS_T = 1e-6;
const r2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Ranges numbers are kept in after a difference is added. */
const RANGE: Partial<Record<PropName, [number, number]>> = {
  opacity: [0, 1], fillOpacity: [0, 1], draw: [0, 1], reveal: [0, 1],
  strokeWidth: [0, Infinity], width: [0, Infinity], height: [0, Infinity],
};
const clampProp = (prop: PropName, v: number) => { const r = RANGE[prop]; return r ? Math.min(r[1], Math.max(r[0], v)) : v; };

export interface SpreadResult {
  project: Project;
  /** Layers whose animated values were changed at the playhead (spread or not). */
  touched: string[];
  /** Layers where an outline change could only be made at the playhead's key (left as edited). */
  partial: string[];
}

/** How the track changed: an edit at the playhead (its key there, before and after), or something else. */
function playheadEdit(before: Keyframe[], after: Keyframe[], t: number): Keyframe | null {
  const at = after.find((k) => Math.abs(k.time - t) < EPS_T);
  if (!at) return null;
  const others = after.filter((k) => k !== at);
  const beforeOthers = before.filter((k) => Math.abs(k.time - t) >= EPS_T);
  if (after.length === before.length) {
    // The key at the playhead existed and changed; nothing else did.
    if (!before.some((k) => Math.abs(k.time - t) < EPS_T)) return null;
  } else if (after.length !== before.length + 1 || before.some((k) => Math.abs(k.time - t) < EPS_T)) return null;
  return same(others, beforeOthers) ? at : null;
}

/** The value of a track at t before the edit (the key there if any, else the blend). */
function valueBefore(node: SceneNode, prop: PropName, keys: Keyframe[], t: number): unknown {
  const k = keyAt(keys, t);
  if (k) return k.value;
  if (prop === 'shape') return morphAt(keys, t);
  if (prop === 'x' || prop === 'y') return positionAt(node, t)[prop];
  return valueAt(keys, t, (node.base as unknown as Record<string, number | string>)[prop]);
}

/**
 * Spreads every playhead edit between `before` and `after` (the project before and after one
 * edit or drag, at time t) to all keys. Returns the new project; `before` and `after` are not
 * changed.
 */
export function spreadEdit(before: Project, after: Project, t: number): SpreadResult {
  const out = structuredClone(after);
  const touched: string[] = [];
  const partial: string[] = [];
  // One lookup table (a findNode per layer is quadratic: slow with thousands of layers).
  const beforeById = new Map<string, SceneNode>();
  walk(before.nodes, (n) => { beforeById.set(n.id, n); });
  walk(out.nodes, (n) => {
    const b = beforeById.get(n.id);
    if (!b) return;
    let hit = false, part = false;
    const props = new Set([...Object.keys(b.tracks), ...Object.keys(n.tracks)] as PropName[]);
    for (const prop of props) {
      if (n.driven?.[prop]) continue; // written by a generator: its result is remade anyway
      const kb = b.tracks[prop] ?? [];
      const ka = n.tracks[prop] ?? [];
      if (!kb.length) {
        // A track that the edit started at the playhead (moving a layer keys X and Y together when
        // one of them moves): a change of the whole animation is a change of the fixed value.
        // A first key with the value it already had (the ◇ button) is kept: that is keying.
        const k = ka.length === 1 && Math.abs(ka[0].time - t) < EPS_T ? ka[0] : null;
        const baseV = (b.base as unknown as Record<string, unknown>)[prop];
        if (k && prop !== 'shape' && prop !== 'pathData' && baseV !== undefined && !same(baseV, k.value)) {
          (n.base as unknown as Record<string, unknown>)[prop] = k.value;
          delete n.tracks[prop];
          hit = true;
        }
        continue;
      }
      if (same(kb, ka)) continue;
      const at = playheadEdit(kb, ka, t);
      if (!at) continue;
      const vb = valueBefore(b, prop, kb, t);
      const va = at.value;
      if (same(vb, va)) continue; // a key added or changed without changing the value: a timeline edit
      hit = true;
      if (prop === 'shape') {
        const keys = spreadShape(kb, vb as ShapeValue, va as ShapeValue);
        if (keys) n.tracks.shape = keys;
        else part = true;
      } else if (typeof va === 'number' && typeof vb === 'number') {
        const d = va - vb;
        n.tracks[prop] = kb.map((k) => ({ ...k, value: clampProp(prop, (k.value as number) + d) }));
      } else {
        n.tracks[prop] = kb.map((k) => ({ ...k, value: structuredClone(va) }));
      }
    }
    if (hit) touched.push(n.id);
    if (part) partial.push(n.id);
  });
  return { project: out, touched, partial };
}

// ---------- Outlines ----------

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const addV = (a: Vec, d: Vec): Vec => ({ x: r2(a.x + d.x), y: r2(a.y + d.y) });

/**
 * The change from point `b` to point `a` (before / after at the playhead), made to point `k` of
 * another key: it moves by the same amount, handles follow theirs (a handle that appeared is
 * placed the same way from the point, one that went is removed), a changed corner radius is set.
 */
function transfer(k: PathPoint, b: PathPoint, a: PathPoint): PathPoint {
  const d = sub(a, b);
  const p: PathPoint = { ...k, x: r2(k.x + d.x), y: r2(k.y + d.y) };
  for (const h of ['in', 'out'] as const) {
    const ah = a[h], bh = b[h], kh = k[h];
    if (!ah) delete p[h];
    else if (bh && kh) p[h] = addV(kh, sub(ah, bh));
    else p[h] = addV(p, sub(ah, a));
  }
  if (a.radius !== b.radius) { if (a.radius) p.radius = a.radius; else delete p.radius; }
  return p;
}

/** Cumulative length at each point (0…1), along the outline's straight chords. */
function chordParams(pts: PathPoint[], closed: boolean): number[] {
  const u = [0];
  for (let i = 1; i < pts.length; i++) u.push(u[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = u[u.length - 1] + (closed && pts.length > 1 ? Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) : 0);
  return u.map((x) => (total > 0 ? x / total : 0));
}

/** Moves a key with a different number of points by the movement at the same place along the outline. */
function displaceAlong(key: ShapeValue, vb: ShapeValue, va: ShapeValue): ShapeValue {
  const ub = chordParams(vb.points, vb.closed);
  const d = vb.points.map((p, i) => sub(va.points[i], p));
  const at = (u: number): Vec => {
    let i = 0;
    while (i + 1 < ub.length && ub[i + 1] <= u) i++;
    const j = i + 1 < ub.length ? i + 1 : vb.closed ? 0 : i;
    const u0 = ub[i], u1 = j === 0 && vb.closed ? 1 : ub[j];
    const f = u1 > u0 ? (u - u0) / (u1 - u0) : 0;
    return { x: d[i].x + (d[j].x - d[i].x) * f, y: d[i].y + (d[j].y - d[i].y) * f };
  };
  const uk = chordParams(key.points, key.closed);
  return {
    ...key,
    closed: va.closed,
    points: key.points.map((p, i) => {
      const m = at(uk[i]);
      const q: PathPoint = { ...p, x: r2(p.x + m.x), y: r2(p.y + m.y) };
      if (p.in) q.in = addV(p.in, m);
      if (p.out) q.out = addV(p.out, m);
      return q;
    }),
  };
}

/**
 * Pairs the points of two outlines that stayed where they were (longest common run, by position),
 * so added and removed points are known. Returns, for each `after` point, the `before` index it
 * is, or -1 for a new point.
 */
function matchPoints(bp: PathPoint[], ap: PathPoint[]): number[] {
  const eq = (p: PathPoint, q: PathPoint) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3;
  const n = bp.length, m = ap.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = eq(bp[i], ap[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const map = new Array(m).fill(-1);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (eq(bp[i], ap[j])) { map[j] = i; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return map;
}

/**
 * The shape keys with the playhead's outline change (before `vb`, after `va`) made to each.
 * Same number of points: each point changes like its partner (keys with other point counts move
 * by the change at the same place along the outline). Points added or removed: added in every
 * key on the same segment at the same place (or next to the same neighbour at the ends), removed
 * in every key; only keys with the same points as the playhead's outline can take that. Null when
 * the change cannot be carried over (nothing of the outline stayed, or keys differ in points).
 */
export function spreadShape(keys: Keyframe[], vb: ShapeValue, va: ShapeValue): Keyframe[] | null {
  const n = vb.points.length;
  if (va.points.length === n) {
    return keys.map((k) => {
      const kv = k.value as ShapeValue;
      if (kv.points.length !== n) return { ...k, value: displaceAlong(kv, vb, va) };
      return { ...k, value: { ...kv, closed: va.closed, points: kv.points.map((p, i) => transfer(p, vb.points[i], va.points[i])) } };
    });
  }
  // Points were added or removed.
  if (keys.some((k) => (k.value as ShapeValue).points.length !== n)) return null;
  const map = matchPoints(vb.points, va.points);
  if (!map.some((i) => i >= 0)) return null;
  return keys.map((k) => ({ ...k, value: rebuild(k.value as ShapeValue, vb, va, map) }));
}

/** One key rebuilt along the playhead's after-outline: kept points changed like their partners, new points placed alike. */
function rebuild(kv: ShapeValue, vb: ShapeValue, va: ShapeValue, map: number[]): ShapeValue {
  // New points that sit on a segment between two kept neighbours that were next to each other:
  // split that segment in the key at the same place (the shape there stays the same), then move
  // the new point like the playhead's.
  let work = kv.points.map((p) => ({ ...p }));
  let beforeWork = vb.points.map((p) => ({ ...p }));
  const index = map.slice(); // after index → index in the work lists (kept and split points)
  // Work from the end so earlier indexes stay valid.
  for (let j = va.points.length - 1; j >= 0; j--) {
    if (map[j] >= 0) continue;
    let pj = j - 1; while (pj >= 0 && map[pj] < 0) pj--;
    let nj = j + 1; while (nj < map.length && map[nj] < 0) nj++;
    const prev = pj >= 0 ? map[pj] : -1, next = nj < map.length ? map[nj] : -1;
    if (prev >= 0 && next === prev + 1 && pj === j - 1 && nj === j + 1) {
      const hit = nearestOnSegments(beforeWork, vb.closed, (v) => v, va.points[j].x, va.points[j].y, Infinity);
      if (hit && hit.seg === prev && hit.t > 1e-4 && hit.t < 1 - 1e-4) {
        beforeWork = insertPointAt(beforeWork, prev, hit.t);
        work = insertPointAt(work, prev, hit.t);
        for (let q = 0; q < index.length; q++) if (index[q] > prev) index[q]++;
        index[j] = prev + 1;
      }
    }
  }
  const out: PathPoint[] = va.points.map((a, j) => {
    const i = index[j];
    if (i >= 0) return transfer(work[i], beforeWork[i], a);
    // Elsewhere (ends, or replacing removed points): placed like the nearest kept neighbour.
    let pj = j - 1; while (pj >= 0 && index[pj] < 0) pj--;
    let nj = j + 1; while (nj < index.length && index[nj] < 0) nj++;
    const ref = pj >= 0 ? pj : nj;
    if (ref < 0 || ref >= index.length) return { ...a };
    const kp = work[index[ref]], bp = beforeWork[index[ref]];
    const d = sub(kp, bp);
    const p: PathPoint = { ...a, x: r2(a.x + d.x), y: r2(a.y + d.y) };
    if (a.in) p.in = addV(a.in, d);
    if (a.out) p.out = addV(a.out, d);
    return p;
  });
  return { ...kv, closed: va.closed, points: out };
}
