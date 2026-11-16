// Smear. Two parts, both derived from where the layer was a moment ago:
// - Echoes: fading copies of the layer at earlier moments (drawn by the renderers).
// - Trail: the outline itself is drawn out backwards. Every spot on the trailing side is put
//   where it was up to `length` frames ago, following its own real path (so a turn smears along
//   its arc, and spots that move further get a longer trail). `count` cuts the trail into
//   streaks; `separation` goes from separate pointed streaks (1) to one continuous blob (0).
// The trail is worked out in the layer's own coordinates but from its motion on the artboard,
// so motion of the groups around it counts too.

import { resolveProps } from './interpolate';
import { parseTransformList } from './importAnim';
import { parsePathData, pointsToD, rectPoints, segmentCubic } from './pathPoints';
import { drawnGeom } from './size';
import type { PathPoint, SceneNode, Smear, Vec } from './types';

export const ECHO_FADE = 0.5;
export const echoCount = (n: SceneNode) => Math.max(0, Math.min(8, Math.round(n.smear?.echoes ?? 0)));
export const echoGap = (n: SceneNode) => Math.max(0.25, n.smear?.echoGap ?? 2);
/** Is a stroke drawn at all (now or at some point of the animation)? */
const strokeShows = (n: SceneNode) => (n.base.stroke !== 'none' || !!n.tracks.stroke?.length) && (n.base.strokeWidth > 0 || !!n.tracks.strokeWidth?.length);
/** Stroke settings a trail can't follow, which only matter when the stroke is drawn. */
const unevenStroke = (n: SceneNode) => strokeShows(n) && !!n.widthProfile?.length;
const offsetStroke = (n: SceneNode) => strokeShows(n) && (n.strokeStyle?.align ?? 'center') !== 'center';
export const hasTrail = (n: SceneNode) => (n.smear?.length ?? 0) > 0 && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse') && !unevenStroke(n) && !offsetStroke(n) && !n.hidden;

/** A node drawn with its trail → the layer it was made from (echoes are drawn from that). */
export const trailSource = new WeakMap<SceneNode, SceneNode>();

type Mat = [number, number, number, number, number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const inv = (m: Mat): Mat | null => {
  const d = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(d) < 1e-12) return null;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
const ap = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

const staticCache = new Map<string, Mat>();
/** A static transform attribute as a matrix (identity if it can't be read). */
function attrMatrix(s: string | undefined): Mat {
  if (!s) return ID;
  const hit = staticCache.get(s);
  if (hit) return hit;
  let m: Mat = ID;
  for (const f of parseTransformList(s) ?? []) {
    const a = f.args.map(parseFloat), nm = f.name.toLowerCase();
    let k: Mat = ID;
    if (nm === 'translate') k = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (nm === 'scale') k = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (nm === 'rotate') { const r = (a[0] * Math.PI) / 180, c = Math.cos(r), si = Math.sin(r), cx = a[1] || 0, cy = a[2] || 0; k = [c, si, -si, c, cx - c * cx + si * cy, cy - si * cx - c * cy]; }
    else if (nm === 'matrix' && a.length === 6) k = a as Mat;
    m = mul(m, k);
  }
  staticCache.set(s, m);
  return m;
}

/** The layer's own transform at time t (as the renderers draw it). */
function nodeMatrix(n: SceneNode, t: number): Mat {
  const p = resolveProps(n, t);
  const r = (p.rotation * Math.PI) / 180, c = Math.cos(r) * p.scale, si = Math.sin(r) * p.scale;
  const a = n.anchor;
  const m: Mat = [c, si, -si, c, p.x + a.x - (c * a.x - si * a.y), p.y + a.y - (si * a.x + c * a.y)];
  return n.geom.transform ? mul(m, attrMatrix(n.geom.transform)) : m;
}

/** The outline at time t as points (corner radii still on the points), or null. */
export function outlineAt(node: SceneNode, t: number): { points: PathPoint[]; closed: boolean } | null {
  const p = resolveProps(node, t);
  if (p.shape) return p.shape;
  const g = drawnGeom(node, p);
  if (node.type === 'rect') return { points: rectPoints(g.x ?? 0, g.y ?? 0, g.width ?? 0, g.height ?? 0, g.rx ?? 0), closed: true };
  if (node.type === 'ellipse') {
    const cx = g.cx ?? 0, cy = g.cy ?? 0, rx = g.rx ?? 0, ry = g.ry ?? 0, kx = rx * 0.5523, ky = ry * 0.5523;
    return { closed: true, points: [
      { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - ky }, out: { x: cx + rx, y: cy + ky } },
      { x: cx, y: cy + ry, in: { x: cx + kx, y: cy + ry }, out: { x: cx - kx, y: cy + ry } },
      { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + ky }, out: { x: cx - rx, y: cy - ky } },
      { x: cx, y: cy - ry, in: { x: cx - kx, y: cy - ry }, out: { x: cx + kx, y: cy - ry } },
    ] };
  }
  if (g.points) return { points: g.points, closed: !!g.closed };
  const d = p.pathData ?? g.d;
  return d ? parsePathData(d) : null;
}

/** Corner radii worked into the outline (so every point is on the drawn curve). */
function realised(o: { points: PathPoint[]; closed: boolean }): PathPoint[] | null {
  if (!o.points.some((p) => p.radius)) return o.points;
  return parsePathData(pointsToD(o.points, o.closed))?.points ?? null;
}

const SUB = 5;
const f2 = (v: number) => String(Math.round(v * 100) / 100);

/** Ramer–Douglas–Peucker: indices of the points to keep. */
function rdp(pts: Vec[], tol: number): number[] {
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a], B = pts[b];
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    let worst = 0, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L < 1e-9 ? Math.hypot(pts[i].x - A.x, pts[i].y - A.y) : Math.abs((pts[i].x - A.x) * (B.y - A.y) - (pts[i].y - A.y) * (B.x - A.x)) / L;
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol && wi > 0) { keep[wi] = true; stack.push([a, wi], [wi, b]); }
  }
  return keep.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
}

/**
 * The layer's outline with its trail at time t, as path data in the layer's own coordinates.
 * Null when there is nothing to smear (not moving, or not a closed outline).
 */
export function trailD(node: SceneNode, ancestors: SceneNode[], t: number, fps: number): string | null {
  try {
    const d = trailDUnsafe(node, ancestors, t, fps);
    return d && !d.includes('NaN') ? d : null;
  } catch {
    return null; // a smear must never take the picture down with it
  }
}

function trailDUnsafe(node: SceneNode, ancestors: SceneNode[], t: number, fps: number): string | null {
  const sm = node.smear as Smear;
  const L = (sm.length ?? 0) / fps;
  if (!(L > 0) || t <= 0) return null;
  const now = outlineAt(node, t);
  if (!now?.closed || now.points.length < 2) return null;
  const P0 = realised(now);
  if (!P0) return null;
  const N = P0.length;
  const world = (tt: number) => ancestors.reduce((m, a) => mul(m, nodeMatrix(a, tt)), ID as Mat);
  const W0 = mul(world(t), nodeMatrix(node, t));
  const W0i = inv(W0);
  if (!W0i) return null;
  // Outlines at the earlier moments, brought into the layer's coordinates of now.
  const outlines: PathPoint[][] = [P0];
  const mats: Mat[] = [ID];
  for (let k = 1; k <= SUB; k++) {
    const tt = Math.max(0, t - (L * k) / SUB);
    const o = outlineAt(node, tt);
    const pts = o && realised(o);
    if (!pts || pts.length !== N) return null;
    outlines.push(pts);
    mats.push(mul(W0i, mul(world(tt), nodeMatrix(node, tt))));
  }
  // Samples along every segment.
  const cub = (pts: PathPoint[], j: number, u: number): Vec => {
    const [a, b, c, d] = segmentCubic(pts, j);
    const v = 1 - u;
    return { x: v * v * v * a.x + 3 * v * v * u * b.x + 3 * v * u * u * c.x + u * u * u * d.x, y: v * v * v * a.y + 3 * v * v * u * b.y + 3 * v * u * u * c.y + u * u * u * d.y };
  };
  const lens = P0.map((_, j) => { const [a, b, c, d] = segmentCubic(P0, j); return (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y) + Math.hypot(d.x - a.x, d.y - a.y)) / 2; });
  const perimeter = lens.reduce((x, y) => x + y, 0);
  if (perimeter < 1e-6) return null;
  const count = Math.max(0, Math.round(sm.count ?? 3));
  const step = Math.max(perimeter / 320, Math.min(2, perimeter / 60));
  const first: number[] = [];
  const tracks: Vec[][] = [];
  for (let j = 0; j < N; j++) {
    first.push(tracks.length);
    const nj = Math.max(2, Math.min(48, Math.ceil(lens[j] / step)));
    for (let i = 0; i < nj; i++) {
      const u = i / nj;
      tracks.push(outlines.map((pts, k) => (k === 0 ? cub(pts, j, u) : ap(mats[k], cub(pts, j, u)))));
    }
  }
  const S = tracks.length;
  const c = tracks.map((tr) => tr[0]);
  const d = tracks.map((tr) => ({ x: tr[SUB].x - tr[0].x, y: tr[SUB].y - tr[0].y }));
  const dl = d.map((v) => Math.hypot(v.x, v.y));
  const maxD = Math.max(...dl);
  if (!(maxD >= 0.4) || !Number.isFinite(maxD)) return null;
  // Which side trails: the outward normal looks back along the motion.
  let area = 0;
  for (let i = 0; i < S; i++) { const a = c[i], b = c[(i + 1) % S]; area += a.x * b.y - b.x * a.y; }
  const sign = area >= 0 ? 1 : -1;
  const w = c.map((_, i) => {
    if (dl[i] < 1e-6) return 0;
    const a = c[(i - 1 + S) % S], b = c[(i + 1) % S];
    const tx = b.x - a.x, ty = b.y - a.y, tl = Math.hypot(tx, ty) || 1;
    const dotv = (sign * (ty * d[i].x - tx * d[i].y)) / tl / dl[i];
    return Math.min(1, Math.max(0, dotv / 0.2));
  });
  // Streaks: cells across the motion (or along the outline when it moves every which way).
  const sep = Math.min(1, Math.max(0, sm.separation ?? 1));
  const floor = (1 - sep) * 0.9;
  const shape = (u: number) => sep * Math.pow(Math.max(0, 1 - 2 * Math.abs(u)), 1.5) + (1 - sep) * Math.cos(Math.PI * u) ** 2;
  let m: number[] = c.map(() => 1);
  if (count > 0) {
    const sum = d.reduce((a, v) => ({ x: a.x + v.x, y: a.y + v.y }), { x: 0, y: 0 });
    const sl = Math.hypot(sum.x, sum.y), total = dl.reduce((a, v) => a + v, 0);
    let cell: number[];
    if (sl > 0.3 * total) {
      const px = -sum.y / sl, py = sum.x / sl;
      const v = c.map((q) => q.x * px + q.y * py);
      let lo = Infinity, hi = -Infinity;
      v.forEach((x, i) => { if (w[i] > 0) { lo = Math.min(lo, x); hi = Math.max(hi, x); } });
      const span = hi > lo ? hi - lo : 1;
      if (!Number.isFinite(lo)) lo = 0;
      cell = v.map((x) => Math.min(count - 1e-6, Math.max(0, ((x - lo) / span) * count)));
    } else {
      let acc = 0;
      cell = c.map((q, i) => { const r = (acc / perimeter) * count * 2; const nx = c[(i + 1) % S]; acc += Math.hypot(nx.x - q.x, nx.y - q.y); return r; });
    }
    m = cell.map((x) => floor + (1 - floor) * shape(x - Math.floor(x) - 0.5));
  }
  // (A spot that isn't trailing stays put whatever its streak value is.)
  const f = w.map((x, i) => (x > 0 && Number.isFinite(m[i]) ? Math.min(1, x * m[i]) : 0));
  const s: Vec[] = tracks.map((tr, i) => {
    const pos = f[i] * SUB, k = Math.min(SUB - 1, Math.floor(pos)), u = pos - k;
    return { x: tr[k].x + (tr[k + 1].x - tr[k].x) * u, y: tr[k].y + (tr[k + 1].y - tr[k].y) * u };
  });
  if (!f.some((x, i) => x * dl[i] > 0.3)) return null;
  // Put it together: untouched segments stay as they are, smeared ones become short lines.
  // Fast frames are on screen for an instant: a looser fit there keeps the file small.
  const tol = Math.max(0.25, Math.min(0.5, maxD * 0.008));
  let out = `M${f2(s[0].x)} ${f2(s[0].y)}`;
  let run: Vec[] = [s[0]];
  const flush = () => {
    if (run.length > 1) for (const i of rdp(run, tol).slice(1)) out += `L${f2(run[i].x)} ${f2(run[i].y)}`;
    run = [run[run.length - 1]];
  };
  for (let j = 0; j < N; j++) {
    const a = first[j], b = j + 1 < N ? first[j + 1] : S;
    const nextI = b % S;
    let touched = f[nextI] > 1e-3;
    for (let i = a; i < b && !touched; i++) touched = f[i] > 1e-3;
    if (touched) {
      for (let i = a + 1; i < b; i++) run.push(s[i]);
      run.push(s[nextI]);
    } else {
      flush();
      const [, c1, c2, e] = segmentCubic(P0, j);
      const A = P0[j], B = P0[(j + 1) % N];
      out += A.out || B.in ? `C${f2(c1.x)} ${f2(c1.y)} ${f2(c2.x)} ${f2(c2.y)} ${f2(e.x)} ${f2(e.y)}` : `L${f2(e.x)} ${f2(e.y)}`;
      run = [e];
    }
  }
  flush();
  return `${out}Z`;
}

const stripped = (node: SceneNode, geom: SceneNode['geom']): SceneNode => {
  const { shape: _s, width: _w, height: _h, pathData: _p, ...tracks } = node.tracks;
  const { width: _bw, height: _bh, ...base } = node.base;
  const out: SceneNode = { ...node, type: 'path' as const, geom, tracks, base: base as SceneNode['base'] };
  // An unseen stroke's width profile or position must not change how the smeared path is drawn.
  if (!strokeShows(node)) { delete out.widthProfile; delete out.strokeStyle; }
  trailSource.set(out, node);
  return out;
};

/** The tree as it is drawn at time t: layers with a trail become plain paths with the smeared outline. */
export function trailNodesAt(nodes: SceneNode[], t: number, fps: number, ancestors: SceneNode[] = []): SceneNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.hidden) return n;
    if (n.children) {
      const kids = trailNodesAt(n.children, t, fps, [...ancestors, n]);
      if (kids === n.children) return n;
      changed = true;
      return { ...n, children: kids };
    }
    if (!hasTrail(n)) return n;
    const d = trailD(n, ancestors, t, fps);
    if (!d) return n;
    changed = true;
    return stripped(n, { d, transform: n.geom.transform });
  });
  return changed ? out : nodes;
}

/** For the animated export: layers with a trail get their outline frame by frame (only if they ever smear). */
export function trailFrames(nodes: SceneNode[], fps: number, duration: number, ancestors: SceneNode[] = []): SceneNode[] {
  let changed = false;
  const frames = Math.max(1, Math.round(duration * fps));
  const out = nodes.map((n) => {
    if (n.hidden) return n;
    if (n.children) {
      const kids = trailFrames(n.children, fps, duration, [...ancestors, n]);
      if (kids === n.children) return n;
      changed = true;
      return { ...n, children: kids };
    }
    if (!hasTrail(n)) return n;
    let any = false;
    const ds: string[] = [];
    for (let fr = 0; fr <= frames; fr++) {
      const t = (fr / frames) * duration;
      const d = trailD(n, ancestors, t, fps);
      if (d) { any = true; ds.push(d); continue; }
      const o = outlineAt(n, t);
      ds.push(o ? pointsToD(o.points, o.closed) : n.geom.d ?? '');
    }
    if (!any) return n;
    changed = true;
    return stripped(n, { d: ds[0], dFrames: ds, transform: n.geom.transform });
  });
  return changed ? out : nodes;
}

/** Why this layer can't have a trail (null when it can). */
export function trailBlock(node: SceneNode, t: number): null | 'type' | 'width' | 'align' | 'open' | 'parts' {
  if (node.type !== 'path' && node.type !== 'rect' && node.type !== 'ellipse') return 'type';
  if (unevenStroke(node)) return 'width';
  if (offsetStroke(node)) return 'align';
  const o = outlineAt(node, t);
  if (!o) return 'parts';
  return o.closed ? null : 'open';
}
