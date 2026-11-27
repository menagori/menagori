// Smear. Two parts, both derived from where the layer was a moment ago:
// - Echoes: fading copies of the layer at earlier moments (drawn by the renderers).
// - Trail: the outline itself is drawn out backwards. Every spot on the trailing side is put
//   where it was up to `length` frames ago, following its own real path (so a turn smears along
//   its arc, and spots that move further get a longer trail). `count` cuts the trail into
//   streaks; `separation` goes from separate pointed streaks (1) to one continuous blob (0).
// - Motion lines: thick lines behind the layer. Each one follows the real path of one spot of the
//   trailing edge, so a move gives straight parallel lines and a turn gives arcs.
// Trail and lines are worked out in the layer's own coordinates but from its motion on the
// artboard, so motion of the groups around it counts too.

import { layerAffine } from './stretch';
import { resolveProps } from './interpolate';
import { parseTransformList } from './importAnim';
import { parsePathData, pointsToD, rectPoints, segmentCubic } from './pathPoints';
import { drawnGeom } from './size';
import type { Keyframe, MotionLines, PathPoint, SceneNode, Smear, Tracks, Vec } from './types';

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
  const m: Mat = layerAffine(p.x, p.y, n.anchor, p.rotation, p.scale, p.stretch, p.stretchAngle, p.skew);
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

export const stripped = (node: SceneNode, geom: SceneNode['geom']): SceneNode => {
  const { shape: _s, width: _w, height: _h, pathData: _p, ...tracks } = node.tracks;
  const { width: _bw, height: _bh, ...base } = node.base;
  const out: SceneNode = { ...node, type: 'path' as const, geom, tracks, base: base as SceneNode['base'] };
  // An unseen stroke's width profile or position must not change how the smeared path is drawn.
  if (!strokeShows(node)) { delete out.widthProfile; delete out.strokeStyle; }
  trailSource.set(out, node);
  return out;
};

const smearCache = new WeakMap<SceneNode[], boolean>();
/** Some layer in this list (or inside it) has a trail or motion lines. Cached per list (edits make new lists). */
function smearsIn(nodes: SceneNode[]): boolean {
  let v = smearCache.get(nodes);
  if (v === undefined) {
    v = nodes.some((n) => hasTrail(n) || hasLines(n) || (!!n.children && !n.hidden && smearsIn(n.children)));
    smearCache.set(nodes, v);
  }
  return v;
}

/** Is this layer a mask of one of its siblings? (A mask is not drawn, so it gets no lines.) */
const isMaskSource = (n: SceneNode, siblings: SceneNode[]) => siblings.some((o) => o.mask?.id === n.id);

/** The tree as it is drawn at time t: layers with a trail become plain paths with the smeared outline; motion lines are added as layers of their own. */
export function trailNodesAt(nodes: SceneNode[], t: number, fps: number, ancestors: SceneNode[] = []): SceneNode[] {
  // Nothing smears in here (the usual case): the same list, without visiting every layer each frame.
  if (!smearsIn(nodes)) return nodes;
  let changed = false;
  const out = nodes.flatMap((n): SceneNode[] => {
    if (n.hidden) return [n];
    if (n.children) {
      const kids = trailNodesAt(n.children, t, fps, [...ancestors, n]);
      if (kids === n.children) return [n];
      changed = true;
      return [{ ...n, children: kids }];
    }
    let main = n;
    if (hasTrail(n)) {
      const d = trailD(n, ancestors, t, fps);
      if (d) { changed = true; main = stripped(n, { d, transform: n.geom.transform }); }
    }
    if (!hasLines(n) || isMaskSource(n, nodes)) return [main];
    const ld = linesD(n, ancestors, t, fps);
    if (!ld) return [main];
    changed = true;
    const lines = linesNode(n, { d: ld, transform: n.geom.transform });
    return n.smear!.lines!.front ? [main, lines] : [lines, main];
  });
  return changed ? out : nodes;
}

/** For the animated export: layers with a trail get their outline frame by frame (only if they ever smear); motion lines become a layer with a path per frame. */
export function trailFrames(nodes: SceneNode[], fps: number, duration: number, ancestors: SceneNode[] = []): SceneNode[] {
  let changed = false;
  const frames = Math.max(1, Math.round(duration * fps));
  const out = nodes.flatMap((n): SceneNode[] => {
    if (n.hidden) return [n];
    if (n.children) {
      const kids = trailFrames(n.children, fps, duration, [...ancestors, n]);
      if (kids === n.children) return [n];
      changed = true;
      return [{ ...n, children: kids }];
    }
    let main = n;
    if (hasTrail(n)) {
      let any = false;
      const ds: string[] = [];
      for (let fr = 0; fr <= frames; fr++) {
        const t = (fr / frames) * duration;
        const d = trailD(n, ancestors, t, fps);
        if (d) { any = true; ds.push(d); continue; }
        const o = outlineAt(n, t);
        ds.push(o ? pointsToD(o.points, o.closed) : n.geom.d ?? '');
      }
      if (any) { changed = true; main = stripped(n, { d: ds[0], dFrames: ds, transform: n.geom.transform }); }
    }
    if (!hasLines(n) || isMaskSource(n, nodes)) return [main];
    let any = false;
    const ls: string[] = [];
    for (let fr = 0; fr <= frames; fr++) {
      const d = linesD(n, ancestors, (fr / frames) * duration, fps);
      if (d) any = true;
      ls.push(d ?? '');
    }
    if (!any) return [main];
    changed = true;
    const lines = linesNode(n, { d: ls.find((x) => x) ?? '', dFrames: ls, transform: n.geom.transform });
    return n.smear!.lines!.front ? [main, lines] : [lines, main];
  });
  return changed ? out : nodes;
}

// ---------- Motion lines ----------

export const LINE_DEFAULTS = { length: 6, spread: 0.8, jitter: 0.3, vary: 0.4, seed: 1, width: 4, gap: 4, offset: 0, opacity: 1 } as const;
export const hasLines = (n: SceneNode) => (n.smear?.lines?.count ?? 0) >= 1 && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse') && !n.hidden;
/** A motion-lines layer → the layer whose lines it draws. */
export const linesSource = new WeakMap<SceneNode, SceneNode>();

/** Repeatable random numbers in 0..1 (the same line keeps its place from frame to frame). */
function rand(seed: number, i: number, k: number): number {
  let h = Math.imul(seed * 374761393 + i * 668265263 + k * 2246822519, 1) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The colour the lines are drawn in, and the track it comes from when it is animated. */
function linesPaint(n: SceneNode): { color: string; track?: Keyframe[] } {
  const ml = n.smear!.lines!;
  if (ml.color) return { color: ml.color };
  const fillShows = n.base.fill !== 'none' || !!n.tracks.fill?.length;
  if (fillShows) return { color: n.base.fill === 'none' ? '#000000' : n.base.fill, track: n.tracks.fill };
  return { color: n.base.stroke === 'none' ? '#000000' : n.base.stroke, track: n.tracks.stroke };
}

/** The layer that draws a layer's motion lines (moves exactly like it; geometry in its coordinates). */
export function linesNode(n: SceneNode, geom: SceneNode['geom']): SceneNode {
  const ml = n.smear!.lines!;
  const op = Math.min(1, Math.max(0, num(ml.opacity, LINE_DEFAULTS.opacity)));
  const paint = linesPaint(n);
  const tracks: Tracks = {};
  for (const k of ['x', 'y', 'rotation', 'scale'] as const) if (n.tracks[k]?.length) tracks[k] = n.tracks[k];
  if (n.tracks.opacity?.length) tracks.opacity = n.tracks.opacity.map((kf) => ({ ...kf, value: (kf.value as number) * op }));
  if (paint.track?.length) tracks.stroke = paint.track;
  const out: SceneNode = {
    id: `${n.id}~lines`,
    name: `${n.name} motion lines`,
    type: 'path',
    base: { ...n.base, fill: 'none', fillOpacity: 1, stroke: paint.color, strokeWidth: Math.max(0.1, num(ml.width, LINE_DEFAULTS.width)), opacity: n.base.opacity * op, draw: 1, dashOffset: 0, width: undefined, height: undefined, shape: undefined, pathData: undefined },
    anchor: n.anchor,
    geom,
    tracks,
    autoOrient: n.autoOrient,
    ...(n.mask ? { mask: n.mask } : {}),
    strokeStyle: { cap: ml.cap ?? 'round', join: 'round' },
  };
  linesSource.set(out, n);
  return out;
}

const SUBL = 10;
/** A setting, or its default when missing or not a number. */
const num = (v: number | undefined, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);

/**
 * The motion lines of a layer at time t, as path data in the layer's own coordinates
 * (one open sub-path per line). Null when there are none (too slow, or nothing trailing).
 */
export function linesD(node: SceneNode, ancestors: SceneNode[], t: number, fps: number): string | null {
  let out = '';
  for (const l of linesAt(node, ancestors, t, fps)) {
    out += `M${f2(l.points[0].x)} ${f2(l.points[0].y)}`;
    for (const q of l.points.slice(1)) out += `L${f2(q.x)} ${f2(q.y)}`;
  }
  return out && !out.includes('NaN') ? out : null;
}

/** The motion lines at time t, each with its number (a line keeps its number from frame to frame). */
export function linesAt(node: SceneNode, ancestors: SceneNode[], t: number, fps: number): { index: number; points: Vec[] }[] {
  try {
    return linesUnsafe(node, ancestors, t, fps).filter((l) => l.points.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)));
  } catch {
    return [];
  }
}

function linesUnsafe(node: SceneNode, ancestors: SceneNode[], t: number, fps: number): { index: number; points: Vec[] }[] {
  const ml = node.smear?.lines as MotionLines | undefined;
  const count = Math.max(0, Math.min(40, Math.round(num(ml?.count, 0))));
  if (!ml || !count) return [];
  const L = Math.min(120, Math.max(0.5, num(ml.length, LINE_DEFAULTS.length))) / fps;
  if (t <= 0) return [];
  const now = outlineAt(node, t);
  if (!now || now.points.length < 2) return [];
  const P0 = realised(now);
  if (!P0) return [];
  const N = P0.length, closed = now.closed;
  const segs = closed ? N : N - 1;
  if (segs < 1) return [];
  const world = (tt: number) => ancestors.reduce((m, a) => mul(m, nodeMatrix(a, tt)), ID as Mat);
  const W0i = inv(mul(world(t), nodeMatrix(node, t)));
  if (!W0i) return [];
  const outlines: PathPoint[][] = [P0];
  const mats: Mat[] = [ID];
  for (let k = 1; k <= SUBL; k++) {
    const tt = Math.max(0, t - (L * k) / SUBL);
    const o = outlineAt(node, tt);
    const pts = o && realised(o);
    if (!pts || pts.length !== N) return [];
    outlines.push(pts);
    mats.push(mul(W0i, mul(world(tt), nodeMatrix(node, tt))));
  }
  const cubAt = (pts: PathPoint[], j: number, u: number): { p: Vec; tan: Vec } => {
    const [a, b, c, d] = segmentCubic(pts, j);
    const v = 1 - u;
    const p = { x: v * v * v * a.x + 3 * v * v * u * b.x + 3 * v * u * u * c.x + u * u * u * d.x, y: v * v * v * a.y + 3 * v * v * u * b.y + 3 * v * u * u * c.y + u * u * u * d.y };
    let tan = { x: 3 * v * v * (b.x - a.x) + 6 * v * u * (c.x - b.x) + 3 * u * u * (d.x - c.x), y: 3 * v * v * (b.y - a.y) + 6 * v * u * (c.y - b.y) + 3 * u * u * (d.y - c.y) };
    if (Math.hypot(tan.x, tan.y) < 1e-9) tan = { x: d.x - a.x, y: d.y - a.y };
    return { p, tan };
  };
  // Which way is "out": the winding of the outline now.
  const lens: number[] = [];
  for (let j = 0; j < segs; j++) { const [a, b, c, d] = segmentCubic(P0, j); lens.push((Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y) + Math.hypot(d.x - a.x, d.y - a.y)) / 2); }
  const perimeter = lens.reduce((x, y) => x + y, 0);
  if (!(perimeter > 1e-6)) return [];
  let area = 0;
  for (let j = 0; j < N; j++) { const a = P0[j], b = P0[(j + 1) % N]; area += a.x * b.y - b.x * a.y; }
  const sign = area >= 0 ? 1 : -1;
  const offset = num(ml.offset, LINE_DEFAULTS.offset);
  const step = perimeter / 200;
  // Spots along the outline, each with the way it came (pushed out sideways by `offset`).
  interface Spot { track: Vec[]; out: Vec; at: number }
  const spots: Spot[] = [];
  let acc = 0;
  for (let j = 0; j < segs; j++) {
    const nj = Math.max(2, Math.min(60, Math.ceil(lens[j] / step)));
    for (let i = 0; i < nj; i++) {
      const u = i / nj;
      let out0: Vec = { x: 0, y: 0 };
      const track = outlines.map((pts, k) => {
        const { p, tan } = cubAt(pts, j, u);
        const tl = Math.hypot(tan.x, tan.y) || 1;
        const nrm = { x: (sign * tan.y) / tl, y: (-sign * tan.x) / tl };
        if (k === 0) out0 = nrm;
        const q = { x: p.x + nrm.x * offset, y: p.y + nrm.y * offset };
        return k === 0 ? q : ap(mats[k], q);
      });
      spots.push({ track, out: out0, at: acc + (u * lens[j]) });
    }
    acc += lens[j];
  }
  const width = Math.max(0.1, num(ml.width, LINE_DEFAULTS.width));
  const minLen = Math.max(0.5, num(ml.min, width));
  const gap = Math.max(0, num(ml.gap, LINE_DEFAULTS.gap));
  const total = spots.map((s) => { let l = 0; for (let k = 1; k <= SUBL; k++) l += Math.hypot(s.track[k].x - s.track[k - 1].x, s.track[k].y - s.track[k - 1].y); return l; });
  // Trailing spots: the way back points out of the shape. (An open line has no inside: both sides.)
  const back = spots.map((s) => { const v = { x: s.track[1].x - s.track[0].x, y: s.track[1].y - s.track[0].y }; const l = Math.hypot(v.x, v.y); return l > 1e-9 ? { x: v.x / l, y: v.y / l } : null; });
  const facing = spots.map((s, i) => { const b = back[i]; if (!b) return 0; const dot = b.x * s.out.x + b.y * s.out.y; return closed ? dot : Math.abs(dot); });
  const moving = (i: number) => total[i] - gap >= minLen;
  let cand = spots.map((_, i) => i).filter((i) => moving(i) && facing[i] > 0.35);
  // Turning in place (every spot moves along the outline): every moving spot can carry a line.
  if (!cand.length) cand = spots.map((_, i) => i).filter((i) => moving(i) && facing[i] > -0.35);
  if (!cand.length) return [];
  // Order them across the motion when it is mostly one way, else along the outline.
  const sum = cand.reduce((a, i) => ({ x: a.x + (back[i]?.x ?? 0), y: a.y + (back[i]?.y ?? 0) }), { x: 0, y: 0 });
  let key: (i: number) => number;
  if (Math.hypot(sum.x, sum.y) > 0.6 * cand.length) {
    const sl = Math.hypot(sum.x, sum.y), px = -sum.y / sl, py = sum.x / sl;
    key = (i) => spots[i].track[0].x * px + spots[i].track[0].y * py;
  } else {
    // Start counting at the biggest gap between candidates, so a run that wraps past the start stays in one piece.
    const ats = cand.map((i) => spots[i].at);
    let gapAt = 0, big = -1;
    for (let k = 0; k < ats.length; k++) {
      const nx = k + 1 < ats.length ? ats[k + 1] : ats[0] + (closed ? perimeter : Infinity);
      if (nx - ats[k] > big) { big = nx - ats[k]; gapAt = k + 1 < ats.length ? ats[k + 1] : ats[0]; }
    }
    key = (i) => { const a = spots[i].at - gapAt; return a < 0 && closed ? a + perimeter : a; };
  }
  const sorted = [...cand].sort((a, b) => key(a) - key(b));
  // Space lines by how far each part moves: they gather where the motion is (the tip of a swing).
  const where: number[] = [0];
  for (let k = 1; k < sorted.length; k++) where.push(where[k - 1] + Math.abs(key(sorted[k]) - key(sorted[k - 1])) * (total[sorted[k]] + total[sorted[k - 1]]) / 2);
  const lo = 0, span = where[where.length - 1];
  const spread = Math.min(1, Math.max(0, num(ml.spread, LINE_DEFAULTS.spread)));
  const jitter = Math.min(1, Math.max(0, num(ml.jitter, LINE_DEFAULTS.jitter)));
  const vary = Math.min(1, Math.max(0, num(ml.vary, LINE_DEFAULTS.vary)));
  const seed = Math.round(num(ml.seed, LINE_DEFAULTS.seed));
  const used = new Set<number>();
  const tol = 0.3;
  const out: { index: number; points: Vec[] }[] = [];
  for (let li = 0; li < count; li++) {
    const sp = Math.max(0.1, spread);
    let pos = 0.5 + (((li + 0.5) / count) - 0.5) * sp + (rand(seed, li, 0) - 0.5) * jitter * (sp / count);
    pos = Math.min(1, Math.max(0, pos));
    const want = lo + pos * span;
    let best = sorted[0], bd = Infinity;
    sorted.forEach((i, k) => { const dd = Math.abs(where[k] - want); if (dd < bd) { bd = dd; best = i; } });
    if (used.has(best)) continue;
    used.add(best);
    const s = spots[best];
    const end = total[best] * (1 - vary * rand(seed, li, 1));
    if (end - gap < minLen) continue;
    // The part of the way from `gap` to `end`.
    const pts: Vec[] = [];
    let run = 0;
    for (let k = 1; k <= SUBL; k++) {
      const a = s.track[k - 1], b = s.track[k];
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const r0 = run, r1 = run + l;
      const at = (r: number) => { const u = l > 1e-9 ? (r - r0) / l : 0; return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }; };
      if (r1 >= gap && r0 <= end) {
        if (!pts.length) pts.push(at(Math.max(gap, r0)));
        pts.push(at(Math.min(end, r1)));
      }
      run = r1;
      if (run >= end) break;
    }
    if (pts.length < 2) continue;
    out.push({ index: li, points: rdp(pts, tol).map((i) => pts[i]) });
  }
  return out;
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

/**
 * When echo k of a layer is drawn: k gaps back. With a whole-frame gap (the usual), on a whole
 * frame: playback runs between frames, and an echo on whole frames lets costly content made for
 * an earlier frame (a pouch's skin) be reused. Exports render whole frames: no change there.
 */
export function echoTime(nd: SceneNode, t: number, k: number, fps: number): number {
  const gap = echoGap(nd), at = t - (k * gap) / fps;
  return Math.max(0, Number.isInteger(gap) ? Math.round(at * fps) / fps : at);
}
