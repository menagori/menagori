// Lottie export (bodymovin JSON, as played by lottie-web, lottie-ios, lottie-android, dotLottie…).
//
// Built from the draw list (core/drawList.ts), like every other export: the project is sampled at
// every frame (0 … duration, inclusive) and each thing drawn gets a stable "slot" (by layer / shape
// id), so every feature the draw list already works out (morphs, motion paths, smears, width
// strokes, pouch skins, masks) comes out the same. Each slot's values become Lottie keyframes,
// linear between frames and thinned out where they move in a straight line or stay still.
//
// Structure:
// - A run of layers with only shapes becomes one shape layer: groups nested like the project's
//   layers, each with its transform (`tr`): anchor, position, rotation, scale, opacity. A stretch
//   is two nested groups (rotate θ · scale · rotate −θ); a static imported transform one more.
// - A masked layer becomes a matte pair (the mask's layer above with `td`, the content with `tt`;
//   alpha, or inverted alpha). Content of more than one Lottie layer goes in a precomp.
// - Text becomes a text layer, its parents' transforms as null layers (Lottie parenting) and its
//   parents' opacity multiplied in (parenting does not pass opacity on). Reveal is a range selector.
// - Clips become markers (players can play a marker by name).
// - Paths whose number of points changes between frames (pouch skins, some morphs) are stored with
//   hold keyframes, one per frame where they change.

import { parseHex } from './color';
import { shapeOutline, shapePaint, paintColor } from './drawGeometry';
import { drawList, transformAttrMatrix } from './drawList';
import type { DrawItem, DrawLayer, DrawShape, DrawText, Mat2D } from './drawList';
import type { Cubic, SubPath } from './flatten';
import { letterAlpha, paintGradient, pathDecimals } from './svgExport';
import { stopPositions, uniformGradient, withStopsAt } from './gradient';
import type { Gradient } from './gradient';
import type { ShapePaint } from './drawGeometry';
import type { Project } from './types';
import { IdBook, explicitIds, parseLayerName } from './svgNames';
import type { SvgNames } from './svgNames';

export interface LottieOptions {
  /** Leave out the background colour (a solid layer at the back). */
  transparent?: boolean;
  /** Composition size multiplier (the drawing is scaled with it). */
  scale?: number;
  /** Decimals in path data, as for the animated SVG. */
  precision?: 'auto' | 'high';
  /**
   * 'dev': `#id` and `.class` at the end of layer names become `ln` / `cl` (lottie-web writes them
   * as the id and class of the layer's element) and are left out of `nm`. Other values: names as they are.
   */
  names?: SvgNames;
}

/** What the export made, for messages and tests. */
export interface LottieResult {
  json: Record<string, unknown>;
  /** Frames sampled (duration × fps + 1). */
  samples: number;
}

// ---------- Slots: one per thing drawn, with its value at every frame ----------

interface SlotList { items: Slot[]; byKey: Map<string, Slot> }
interface LayerSlot { kind: 'layer'; key: string; name: string; s: (DrawLayer | null)[]; children: SlotList }
interface FadeSlot { kind: 'fade'; key: string; s: (number | null)[]; children: SlotList }
interface MaskedSlot { kind: 'masked'; key: string; invert: boolean; body: SlotList; mask: SlotList }
interface ShapeSlot { kind: 'shape'; key: string; name: string; s: (DrawShape | null)[] }
interface TextSlot { kind: 'text'; key: string; name: string; s: (DrawText | null)[] }
type Slot = LayerSlot | FadeSlot | MaskedSlot | ShapeSlot | TextSlot;
/** A parent of what is being written: its transform / opacity wrap the contents. */
type ChainSlot = LayerSlot | FadeSlot;

const newList = (): SlotList => ({ items: [], byKey: new Map() });
const nulls = <T>(n: number): (T | null)[] => new Array(n).fill(null);

/** FoxPack-only effects (tint, blur) never appear in menagori's draw list; their contents are drawn plain. */
function plain(items: DrawItem[]): DrawItem[] {
  return items.flatMap((it) => (it.kind === 'tint' || it.kind === 'blur' ? plain(it.body) : [it]));
}

function keyOf(it: DrawItem): string {
  switch (it.kind) {
    case 'layer': return `L${it.id}`;
    case 'shape': return `S${it.node.id}`;
    case 'text': return `T${it.node.id}`;
    case 'masked': return `M${it.id}`;
    case 'fade': return `F${it.body[0]?.kind === 'layer' ? it.body[0].id : ''}`;
    default: return '?';
  }
}

/** Adds frame f's items to the slots (new ones go after the last slot matched, keeping the order). */
function mergeFrame(list: SlotList, items: DrawItem[], f: number, N: number): void {
  let pos = 0;
  const seen = new Map<string, number>();
  for (const it of plain(items)) {
    const base = keyOf(it);
    const occ = seen.get(base) ?? 0;
    seen.set(base, occ + 1);
    const key = `${base}#${occ}`;
    let slot = list.byKey.get(key);
    if (!slot) {
      switch (it.kind) {
        case 'layer': slot = { kind: 'layer', key, name: '', s: nulls(N), children: newList() }; break;
        case 'fade': slot = { kind: 'fade', key, s: nulls(N), children: newList() }; break;
        case 'masked': slot = { kind: 'masked', key, invert: it.invert, body: newList(), mask: newList() }; break;
        case 'shape': slot = { kind: 'shape', key, name: it.node.name, s: nulls(N) }; break;
        case 'text': slot = { kind: 'text', key, name: it.node.name, s: nulls(N) }; break;
        default: continue;
      }
      list.items.splice(pos, 0, slot);
      list.byKey.set(key, slot);
    }
    pos = list.items.indexOf(slot) + 1;
    if (slot.kind === 'layer' && it.kind === 'layer') { slot.s[f] = it; mergeFrame(slot.children, it.body, f, N); }
    else if (slot.kind === 'fade' && it.kind === 'fade') { slot.s[f] = it.opacity; mergeFrame(slot.children, it.body, f, N); }
    else if (slot.kind === 'masked' && it.kind === 'masked') { mergeFrame(slot.body, it.body, f, N); mergeFrame(slot.mask, it.mask, f, N); }
    else if (slot.kind === 'shape' && it.kind === 'shape') slot.s[f] = it;
    else if (slot.kind === 'text' && it.kind === 'text') slot.s[f] = it;
  }
}

// ---------- Keyframes ----------

type Json = Record<string, unknown>;
const round = (v: number, d: number) => { const r = Number(v.toFixed(d)); return Object.is(r, -0) || !Number.isFinite(r) ? 0 : r; };
const LINEAR_OUT = { x: [0], y: [0] };
const LINEAR_IN = { x: [1], y: [1] };

/** Every frame's value, with gaps (frames where the thing is not drawn) filled from the nearest frame. */
function filled<T>(s: (T | null)[]): T[] {
  const out = s.slice();
  let last: T | null = null;
  for (let i = 0; i < out.length; i++) { if (out[i] != null) last = out[i]; else if (last != null) out[i] = last; }
  last = null;
  for (let i = out.length - 1; i >= 0; i--) { if (out[i] != null) last = out[i]; else if (last != null) out[i] = last; }
  return out as T[];
}

/**
 * The frames to keep as keys: a frame is left out when the values on both sides of it blend
 * through it in a straight line (within tol). `hold[f]` marks a jump between frame f and f + 1.
 */
function keyFrames(vals: number[][], tol: number, hold: boolean[]): number[] {
  const N = vals.length;
  const keep = [0];
  let i = 0;
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, k) => v === b[k]);
  while (i < N - 1) {
    if (hold[i]) { keep.push(i + 1); i++; continue; }
    let best = i + 1, constant = same(vals[i], vals[i + 1]);
    for (let j = i + 2; j < N; j++) {
      if (hold[j - 1]) break;
      const a = vals[i], b = vals[j];
      if (a.length !== b.length) break;
      constant = constant && same(a, b);
      if (!constant) {
        // Straight-line check (bounded: long moving runs are rare and this is the slow part).
        if (j - i > 240) break;
        let ok = true;
        for (let k = i + 1; k < j && ok; k++) {
          const u = (k - i) / (j - i), v = vals[k];
          if (v.length !== a.length) { ok = false; break; }
          for (let d = 0; d < a.length; d++) if (Math.abs(a[d] + (b[d] - a[d]) * u - v[d]) > tol) { ok = false; break; }
        }
        if (!ok) break;
      }
      best = j;
    }
    keep.push(best);
    i = best;
  }
  return keep;
}

/**
 * A Lottie property from one value per frame. `nums` gives the numbers compared when thinning
 * keys, `s` the keyframe value (always an array), `k` the value when nothing changes.
 */
function animated<T>(vals: T[], nums: (v: T) => number[], s: (v: T) => unknown[], k: (v: T) => unknown, tol: number, hold?: boolean[]): Json {
  const ns = vals.map(nums);
  const first = ns[0];
  if (ns.every((v) => v.length === first.length && v.every((x, d) => x === first[d])) && !hold?.some(Boolean)) return { a: 0, k: k(vals[0]) };
  const h = hold ?? new Array(vals.length).fill(false);
  const keys = keyFrames(ns, tol, h);
  return {
    a: 1,
    k: keys.map((f, idx) => (idx === keys.length - 1
      ? { t: f, s: s(vals[f]) }
      : h[f] ? { t: f, s: s(vals[f]), h: 1 } : { t: f, s: s(vals[f]), o: LINEAR_OUT, i: LINEAR_IN })),
  };
}

/** A number per frame (rounded to d decimals). */
function scalar(vals: number[], d: number, hold?: boolean[], tol = 10 ** -d): Json {
  const r = vals.map((v) => round(v, d));
  return animated(r, (v) => [v], (v) => [v], (v) => v, tol, hold);
}
/** Several numbers per frame. */
function vector(vals: number[][], d: number, hold?: boolean[], tol = 10 ** -d): Json {
  const r = vals.map((v) => v.map((x) => round(x, d)));
  return animated(r, (v) => v, (v) => v, (v) => v, tol, hold);
}
/** How far a thinned-out key may stray from the frame it replaces (far below what shows). */
const TOL = { px: 0.01, deg: 0.01, pct: 0.05 };
const fixed = (k: unknown): Json => ({ a: 0, k });

/** 1 where drawn, 0 where not, and jumps (not fades) where that changes. */
function presence(s: unknown[]): { on: number[]; hold: boolean[] } {
  const on = s.map((v) => (v == null ? 0 : 1));
  return { on, hold: on.map((v, i) => i < on.length - 1 && v !== on[i + 1]) };
}

// ---------- Transforms ----------

interface Tr { a?: Json; p?: Json; s?: Json; r?: Json; o?: Json; sk?: Json }
const IDENTITY_TR: Tr = {};

/** A shape group's transform item. */
function trItem(t: Tr): Json {
  return { ty: 'tr', p: t.p ?? fixed([0, 0]), a: t.a ?? fixed([0, 0]), s: t.s ?? fixed([100, 100]), r: t.r ?? fixed(0), o: t.o ?? fixed(100), sk: t.sk ?? fixed(0), sa: fixed(0), nm: 'Transform' };
}

/** 2D values made 3D (layer transforms: lottie-web reads a z). */
function to3d(p: Json | undefined, z: number): Json | undefined {
  if (!p) return p;
  if (p.a === 0) return { a: 0, k: [...(p.k as number[]), z] };
  return { a: 1, k: (p.k as Json[]).map((key) => ({ ...key, s: [...(key.s as number[]), z] })) };
}
/** A layer's transform (`ks`). */
function layerKs(t: Tr): Json {
  return { o: t.o ?? fixed(100), r: t.r ?? fixed(0), p: to3d(t.p, 0) ?? fixed([0, 0, 0]), a: to3d(t.a, 0) ?? fixed([0, 0, 0]), s: to3d(t.s, 100) ?? fixed([100, 100, 100]), ...(t.sk ? { sk: t.sk, sa: fixed(0) } : {}) };
}

/**
 * A static matrix as Lottie's position · rotation · skew · scale (lottie-web applies
 * scale, then skew (−sk along x), then rotation, then position).
 */
export function decomposeMatrix(m: Mat2D): { p: [number, number]; r: number; s: [number, number]; sk: number } {
  const [a, b, c, d, e, f] = m;
  const sx = Math.hypot(a, b) || 1e-9;
  const r = Math.atan2(b, a);
  const cos = Math.cos(r), sin = Math.sin(r);
  const u = cos * c + sin * d, sy = -sin * c + cos * d;
  const k = Math.atan2(u, sy);
  return { p: [e, f], r: (r * 180) / Math.PI, s: [sx * 100, sy * 100], sk: (-k * 180) / Math.PI };
}

interface LayerTrs { outer?: Tr; inner: Tr; geom?: Tr }
const trCache = new WeakMap<Slot, LayerTrs>();

/** A layer's transforms as Lottie values: one group, two with a stretch, one more for an imported transform. */
function layerTrs(slot: LayerSlot, withOpacity = true): LayerTrs {
  const hit = trCache.get(slot);
  if (hit && withOpacity) return hit;
  const L = filled(slot.s);
  const pres = presence(slot.s);
  const o = scalar(L.map((l, f) => (pres.on[f] ? l.opacity * 100 : 0)), 2, pres.hold, TOL.pct);
  const p = vector(L.map((l) => [l.x + l.anchor.x, l.y + l.anchor.y]), 3, undefined, TOL.px);
  const a = vector(L.map((l) => [l.anchor.x, l.anchor.y]), 3, undefined, TOL.px);
  const sc = vector(L.map((l) => [l.scale * 100, l.scale * 100]), 3, undefined, TOL.pct);
  const stretched = L.some((l) => l.stretch);
  // Slant: Lottie's skew goes between the turn and the scale, as menagori's (its sign the other way).
  const sk = L.some((l) => l.skew) ? { sk: scalar(L.map((l) => -(l.skew ?? 0)), 3, undefined, TOL.deg) } : {};
  let out: LayerTrs;
  if (!stretched) out = { inner: { a, p, s: sc, r: scalar(L.map((l) => l.rotation), 3, undefined, TOL.deg), ...sk, ...(withOpacity ? { o } : {}) } };
  else {
    const st = L.map((l) => Math.max(1e-3, 1 + (l.stretch ?? 0)));
    out = {
      outer: { p, r: scalar(L.map((l) => l.stretchAngle ?? 0), 3, undefined, TOL.deg), s: vector(st.map((v) => [v * 100, 100 / v]), 3, undefined, TOL.pct), ...(withOpacity ? { o } : {}) },
      inner: { a, s: sc, r: scalar(L.map((l) => l.rotation - (l.stretchAngle ?? 0)), 3, undefined, TOL.deg), ...sk },
    };
  }
  const gt = L[0]?.geomTransform;
  if (gt) {
    const dm = decomposeMatrix(transformAttrMatrix(gt));
    out.geom = { p: fixed(dm.p.map((v) => round(v, 4))), r: fixed(round(dm.r, 4)), s: fixed(dm.s.map((v) => round(v, 4))), ...(Math.abs(dm.sk) > 1e-6 ? { sk: fixed(round(dm.sk, 4)) } : {}) };
  }
  if (withOpacity) trCache.set(slot, out);
  return out;
}

const fadeTr = (slot: FadeSlot): Tr => {
  const pres = presence(slot.s);
  const v = filled(slot.s);
  return { o: scalar(v.map((x, f) => (pres.on[f] ? x * 100 : 0)), 2, pres.hold, TOL.pct) };
};

// ---------- Paths and paint ----------

interface Bez { i: number[][]; o: number[][]; v: number[][]; c: boolean }
const EMPTY: Bez = { i: [], o: [], v: [], c: false };

const isLine = (s: Cubic) => {
  const ex = (s.d.x - s.a.x) / 3, ey = (s.d.y - s.a.y) / 3, e = 1e-6;
  return Math.abs(s.b.x - s.a.x - ex) < e && Math.abs(s.b.y - s.a.y - ey) < e && Math.abs(s.c.x - s.d.x + ex) < e && Math.abs(s.c.y - s.d.y + ey) < e;
};

/** A subpath as a Lottie bezier (vertices with in / out tangents relative to them). */
export function subpathBez(sp: SubPath, dec: number): Bez | null {
  const segs = sp.segs;
  if (!segs.length) return null;
  const R = (x: number) => round(x, dec);
  const closed = sp.closed;
  const verts = [sp.start, ...segs.map((s) => s.d)];
  if (closed) verts.pop();
  const n = verts.length;
  const v = verts.map((p) => [R(p.x), R(p.y)]);
  const i = verts.map(() => [0, 0]), o = verts.map(() => [0, 0]);
  segs.forEach((s, k) => {
    if (isLine(s)) return;
    const from = k, to = (k + 1) % n;
    if (!closed && k + 1 >= verts.length) return;
    o[from] = [R(s.b.x - verts[from].x), R(s.b.y - verts[from].y)];
    i[to] = [R(s.c.x - verts[to].x), R(s.c.y - verts[to].y)];
  });
  return { i, o, v, c: closed };
}

const bezNums = (b: Bez) => [b.c ? 1 : 0, b.v.length, ...b.v.flat(), ...b.i.flat(), ...b.o.flat()];
const bezKind = (b: Bez) => `${b.c ? 'c' : 'o'}${b.v.length}`;

/**
 * The same outline with `m` points: extra points sit on the last one (zero-length pieces, so it
 * draws the same). Players need every keyframe of a path to have as many points as the first.
 */
export function padBez(b: Bez, m: number, at: number[]): Bez {
  const n = b.v.length;
  if (n >= m) return b;
  if (!n) return { i: Array.from({ length: m }, () => [0, 0]), o: Array.from({ length: m }, () => [0, 0]), v: Array.from({ length: m }, () => at.slice()), c: b.c };
  const last = b.v[n - 1], extra = m - n;
  const o = b.o.slice(0, n - 1).concat([[0, 0]], Array.from({ length: extra - 1 }, () => [0, 0]), [b.o[n - 1]]);
  return { i: b.i.concat(Array.from({ length: extra }, () => [0, 0])), o, v: b.v.concat(Array.from({ length: extra }, () => last.slice())), c: b.c };
}

/** One path per contour, animated (hold keys where the number of points changes). */
function pathItems(outlines: (Bez[] | null)[], dec: number): Json[] {
  const count = Math.max(0, ...outlines.map((o) => o?.length ?? 0));
  const items: Json[] = [];
  for (let j = 0; j < count; j++) {
    const raw = outlines.map((o) => o?.[j] ?? EMPTY);
    const kinds = raw.map(bezKind);
    const hold = kinds.map((k, f) => f < kinds.length - 1 && k !== kinds[f + 1]);
    const m = Math.max(...raw.map((b) => b.v.length));
    const some = raw.find((b) => b.v.length);
    const closed = raw.filter((b) => b.v.length && b.c).length * 2 >= raw.filter((b) => b.v.length).length;
    const vals = raw.map((b) => padBez(b.v.length ? b : { ...EMPTY, c: closed }, m, some?.v[0] ?? [0, 0]));
    items.push({ ty: 'sh', nm: `Path ${j + 1}`, ks: animated(vals, bezNums, (b) => [b], (b) => b, 10 ** -dec, hold) });
  }
  return items;
}

const rgb = (c: [number, number, number, number] | null): number[] => (c ? [round(c[0], 4), round(c[1], 4), round(c[2], 4), 1] : [0, 0, 0, 1]);
const CAP = { butt: 1, round: 2, square: 3 } as const;
const JOIN = { miter: 1, round: 2, bevel: 3 } as const;

/**
 * A gradient fill (Lottie 'gf'), frame by frame: every frame written with the same stops (added
 * where a frame lacks them, which does not change how it looks). Frames without a gradient use
 * one of their fill colour; a different kind than the first frame's holds the first frame's.
 */
function gradientFill(grads: (Gradient | null)[], paints: ShapePaint[], dec: number): Json {
  const first = grads.find((g): g is Gradient => !!g)!;
  const per = grads.map((g, f) => {
    if (g && g.kind === first.kind) return g;
    const c = paints[f].fill;
    const hex = c ? `#${[c[0], c[1], c[2]].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}` : first.stops[0].color;
    return uniformGradient(first, hex);
  });
  const at = stopPositions(per);
  const all = per.map((g) => withStopsAt(g, at));
  const colors = all.map((g) => [
    ...g.stops.flatMap((st) => { const c = paintColor(st.color) ?? [0, 0, 0, 1]; return [st.at, c[0], c[1], c[2]]; }),
    ...g.stops.flatMap((st) => [st.at, st.opacity]),
  ]);
  return {
    ty: 'gf', nm: 'Gradient fill', r: 1, t: first.kind === 'radial' ? 2 : 1,
    o: scalar(paints.map((p) => (p.fill ? p.fill[3] * p.fillOpacity * 100 : 0)), 2, undefined, TOL.pct),
    s: vector(all.map((g) => [g.a.x, g.a.y]), dec, undefined, TOL.px),
    e: vector(all.map((g) => [g.b.x, g.b.y]), dec, undefined, TOL.px),
    g: { p: at.length, k: vector(colors, 4) },
    ...(first.kind === 'radial' ? { h: fixed(0), a: fixed(0) } : {}),
  };
}

/** A shape as a group: its paths, stroke (trimmed while it draws on) and fill. */
function shapeGroup(slot: ShapeSlot, dec: number): Json | null {
  const S = slot.s;
  const pres = presence(S);
  const outlines = S.map((it) => (it ? shapeOutline(it).map((sp) => subpathBez(sp, dec)).filter((b): b is Bez => !!b) : null));
  if (!outlines.some((o) => o?.length)) return null;
  const paints = filled(S.map((it) => (it ? shapePaint(it) : null)));
  const on = (f: number) => pres.on[f] === 1;
  const hasFill = paints.some((p, f) => on(f) && p.fill && p.fillOpacity > 0);
  const hasStroke = paints.some((p, f) => on(f) && p.stroke && p.strokeWidth > 0);
  if (!hasFill && !hasStroke) return null;
  const paths = pathItems(outlines, dec);
  const grads = filled(S.map((it) => (it ? paintGradient(it.props)?.g ?? null : null)));
  const fill = !hasFill ? null : grads.some((g) => g) ? gradientFill(grads, paints, dec) : {
    ty: 'fl', nm: 'Fill', r: 1,
    c: vector(filled(paints.map((p) => p.fill)).map(rgb), 4),
    o: scalar(paints.map((p) => (p.fill ? p.fill[3] * p.fillOpacity * 100 : 0)), 2, undefined, TOL.pct),
  };
  const drawing = hasStroke && paints.some((p, f) => on(f) && p.draw < 0.9999);
  const node = S.find((x) => x)!.node;
  const dash = !drawing && node.strokeStyle?.dash?.some((v) => v > 0) ? node.strokeStyle.dash : null;
  // Dash entries need distinct names (dash, gap, dash2, gap2…): lottie-web refuses two called "dash".
  const stroke = hasStroke ? {
    ty: 'st', nm: 'Stroke',
    c: vector(filled(paints.map((p) => p.stroke)).map(rgb), 4),
    o: scalar(paints.map((p) => (p.stroke && p.strokeWidth > 0 ? p.stroke[3] * 100 : 0)), 2, undefined, TOL.pct),
    w: scalar(paints.map((p) => Math.max(0, p.strokeWidth)), 3, undefined, TOL.px),
    lc: CAP[paints[0].cap] ?? 2, lj: JOIN[paints[0].join] ?? 2, ml: 4,
    ...(dash ? { d: [...(dash.length % 2 ? [...dash, ...dash] : dash).map((v, k) => ({ n: k % 2 ? 'g' : 'd', nm: `${k % 2 ? 'gap' : 'dash'}${k >= 2 ? (k >> 1) + 1 : ''}`, v: fixed(Math.max(0, v)) })), { n: 'o', nm: 'offset', v: scalar(paints.map((p) => p.dashOffset), 3) }] } : {}),
  } : null;
  const visible = pres.on.some((v) => !v) ? { o: scalar(pres.on.map((v) => v * 100), 0, pres.hold) } : IDENTITY_TR;
  let it: Json[];
  if (drawing) {
    // Trim paths cut fills too, so a drawing stroke gets a group of its own (SVG draws the stroke over the fill).
    const trim = { ty: 'tm', nm: 'Draw', s: fixed(0), e: scalar(paints.map((p) => Math.min(1, Math.max(0, p.draw)) * 100), 2, undefined, TOL.pct), o: fixed(0), m: 1 };
    it = [{ ty: 'gr', nm: 'Outline', it: [...paths, trim, stroke, trItem(IDENTITY_TR)] }];
    if (fill) it.push({ ty: 'gr', nm: 'Inside', it: [...paths, fill, trItem(IDENTITY_TR)] });
  } else it = [...paths, ...(stroke ? [stroke] : []), ...(fill ? [fill] : [])];
  return { ty: 'gr', nm: slot.name || 'Shape', it: [...it, trItem(visible)] };
}

// ---------- Writing ----------

interface Ctx {
  N: number; F: number; dec: number; ind: number; assets: Json[]; fonts: Map<string, Json>; W: number; H: number; names: Map<string, string>;
  /** Developer names: layer id → its `ln` / `cl`. Such a layer is a Lottie layer of its own. */
  dev: Map<string, { ln?: string; cl?: string }>;
}

/** Developer names: shape and text slots took the raw name when sampled; give them the label. */
function renameSlots(list: SlotList, ctx: Ctx): void {
  for (const slot of list.items) {
    if (slot.kind === 'shape' || slot.kind === 'text') slot.name = ctx.names.get(slotNodeId(slot)) ?? slot.name;
    else if (slot.kind === 'layer' || slot.kind === 'fade') renameSlots(slot.children, ctx);
    else if (slot.kind === 'masked') { renameSlots(slot.body, ctx); renameSlots(slot.mask, ctx); }
  }
}

/** The node id a slot draws (layer, shape or text), for `ctx.names` / `ctx.dev`. */
const slotNodeId = (slot: Slot): string => {
  if (slot.kind === 'layer') return slot.s.find((x) => x)?.id ?? '';
  if (slot.kind === 'shape' || slot.kind === 'text') return slot.s.find((x) => x)?.node.id ?? '';
  return '';
};
const devOf = (slot: Slot, ctx: Ctx): Json => ({ ...ctx.dev.get(slotNodeId(slot)) });
/** Lottie layers, back to front (reversed when written: Lottie lists the top layer first). */
type Unit = Json[];

const simpleCache = new WeakMap<Slot, boolean>();
/** Only shapes inside: fits in one shape layer. */
function simple(slot: Slot): boolean {
  const hit = simpleCache.get(slot);
  if (hit != null) return hit;
  const r = slot.kind === 'shape' ? true : slot.kind === 'layer' || slot.kind === 'fade' ? slot.children.items.every(simple) : false;
  simpleCache.set(slot, r);
  return r;
}

const layerName = (c: LayerSlot, ctx: Ctx) => { const id = c.s.find((x) => x)?.id ?? ''; return ctx.names.get(id) || id || 'Layer'; };

function wrap(c: ChainSlot, contents: Json[], ctx: Ctx): Json[] {
  if (c.kind === 'fade') return [{ ty: 'gr', nm: 'Echo', it: [...contents, trItem(fadeTr(c))] }];
  const t = layerTrs(c);
  const name = layerName(c, ctx);
  let g = contents;
  if (t.geom) g = [{ ty: 'gr', nm: 'Imported transform', it: [...g, trItem(t.geom)] }];
  g = [{ ty: 'gr', nm: name, it: [...g, trItem(t.inner)] }];
  if (t.outer) g = [{ ty: 'gr', nm: `${name} stretch`, it: [...g, trItem(t.outer)] }];
  return g;
}

/** A slot (shapes only inside) as shape groups, front first. */
function groupsOf(slot: Slot, ctx: Ctx): Json[] {
  if (slot.kind === 'shape') { const g = shapeGroup(slot, ctx.dec); return g ? [g] : []; }
  if (slot.kind !== 'layer' && slot.kind !== 'fade') return [];
  const inner = slot.children.items.slice().reverse().flatMap((c) => groupsOf(c, ctx));
  return inner.length ? wrap(slot, inner, ctx) : [];
}

const layerBase = (ctx: Ctx, nm: string): Json => ({ ddd: 0, ind: ++ctx.ind, nm, sr: 1, ao: 0, ip: 0, op: ctx.F, st: 0, bm: 0 });

function shapeLayer(slots: Slot[], chain: ChainSlot[], ctx: Ctx): Json | null {
  let shapes = slots.slice().reverse().flatMap((s) => groupsOf(s, ctx));
  if (!shapes.length) return null;
  for (let k = chain.length - 1; k >= 0; k--) shapes = wrap(chain[k], shapes, ctx);
  const nm = slots.length === 1 && slots[0].kind === 'layer' ? layerName(slots[0], ctx) : 'Shapes';
  return { ...layerBase(ctx, nm), ...(slots.length === 1 ? devOf(slots[0], ctx) : {}), ty: 4, ks: layerKs(IDENTITY_TR), shapes };
}

/** One Lottie layer for a matte pair: the layer itself, or a precomp holding several. */
function single(units: Unit[], ctx: Ctx, nm: string): Json | null {
  const layers = units.flat();
  if (!layers.length) return null;
  if (layers.length === 1) return layers[0];
  const id = `comp_${ctx.assets.length}`;
  ctx.assets.push({ id, nm, layers: layers.slice().reverse() });
  return { ...layerBase(ctx, nm), ty: 0, refId: id, w: ctx.W, h: ctx.H, ks: layerKs(IDENTITY_TR) };
}

function maskedUnit(slot: MaskedSlot, chain: ChainSlot[], ctx: Ctx): Unit {
  const content = single(emitList(slot.body.items, chain, ctx), ctx, 'Masked');
  if (!content) return [];
  const matte = single(emitList(slot.mask.items, chain, ctx), ctx, 'Mask');
  if (!matte) return slot.invert ? [content] : [];
  matte.td = 1;
  content.tt = slot.invert ? 2 : 1;
  return [content, matte];
}

/**
 * A font entry. `fFamily` keeps the whole fallback list ("Inter, system-ui, sans-serif"): web
 * players use it as CSS, so text falls back like the SVG does; apps look fonts up by name.
 */
function fontName(ctx: Ctx, family: string, weight: number): string {
  const first = family.split(',')[0].replace(/["']/g, '').trim() || 'sans-serif';
  const fFamily = family.trim() || 'sans-serif';
  // Style words players understand (lottie-web: Light 200, Regular 400, Medium 500, Bold 700, Black 900).
  const fStyle = weight >= 850 ? 'Black' : weight >= 600 ? 'Bold' : weight >= 450 ? 'Medium' : weight >= 300 ? 'Regular' : 'Light';
  // Keyed by the whole list and style; names stay unique when two lists start with the same font.
  const key = `${fFamily}|${fStyle}`;
  const hit = ctx.fonts.get(key);
  if (hit) return hit.fName as string;
  const base = `${first.replace(/[^\w-]+/g, '') || 'Font'}-${fStyle}`;
  const taken = new Set([...ctx.fonts.values()].map((f) => f.fName));
  let fName = base;
  for (let k = 2; taken.has(fName); k++) fName = `${base}-${k}`;
  ctx.fonts.set(key, { fName, fFamily, fStyle, ascent: 75, origin: 0, fPath: '', fWeight: '' });
  return fName;
}

/** A text layer, its parents as null layers (transforms), their opacity multiplied into its own. */
function textUnit(slot: TextSlot, chain: ChainSlot[], ctx: Ctx): Unit {
  const T = slot.s;
  const first = T.find((x) => x);
  if (!first) return [];
  const unit: Json[] = [];
  let parent: number | undefined;
  const opacity = presence(T).on.map((v) => v as number);
  for (const c of chain) {
    if (c.kind === 'fade') { const v = c.s; for (let f = 0; f < ctx.N; f++) opacity[f] *= v[f] ?? 0; continue; }
    const pres = presence(c.s);
    const L = filled(c.s);
    for (let f = 0; f < ctx.N; f++) opacity[f] *= pres.on[f] ? L[f].opacity : 0;
    const t = layerTrs(c, false);
    for (const tr of [t.outer, t.inner, t.geom]) {
      if (!tr) continue;
      const nl: Json = { ...layerBase(ctx, layerName(c, ctx)), ty: 3, ks: layerKs(tr), ...(parent ? { parent } : {}) };
      unit.push(nl);
      parent = nl.ind as number;
    }
  }
  const P = filled(T);
  const g = first.node.geom;
  const size = g.fontSize ?? 16;
  const chars = Array.from((g.text ?? '').replace(/\r?\n/g, ' '));
  const f = fontName(ctx, g.fontFamily ?? 'sans-serif', g.fontWeight ?? 400);
  const j = g.textAnchor === 'middle' ? 2 : g.textAnchor === 'end' ? 1 : 0;
  // Colours and stroke: the text document (a hold key wherever they change).
  const docs = P.map((it) => {
    const p = it.props;
    const fc = paintColor(p.fill), sc = p.strokeWidth > 0 ? paintColor(p.stroke) : null;
    return { s: size, f, t: chars.join(''), j, tr: round(((g.letterSpacing ?? 0) / size) * 1000, 2), lh: round(size * 1.2, 2), ls: 0, fc: rgb(fc).slice(0, 3), ...(sc ? { sc: rgb(sc).slice(0, 3), sw: round(p.strokeWidth, 3), of: false } : {}) };
  });
  const dk: Json[] = [];
  docs.forEach((d, i) => { if (!i || JSON.stringify(d) !== JSON.stringify(docs[i - 1])) dk.push({ s: d, t: i }); });
  // No stroke: the fill's own opacity and colour alpha can go on the layer.
  for (let k = 0; k < ctx.N; k++) {
    const p = P[k].props;
    if (!(p.strokeWidth > 0 && paintColor(p.stroke))) opacity[k] *= Math.max(0, Math.min(1, p.fillOpacity ?? 1)) * (paintColor(p.fill)?.[3] ?? 0);
  }
  const reveal = P.map((it) => Math.min(1, Math.max(0, it.props.reveal ?? 1)));
  const fade = g.revealMode === 'fade';
  const animators: Json[] = [];
  if (reveal.some((r) => r < 0.999)) {
    // Letters from `s` on are hidden (index units, square shape: partial letters fade, like the editor).
    const start = reveal.map((r) => (r >= 0.999 ? chars.length + 2 : fade ? r * (chars.length + 1.5) : Math.floor(r * chars.length + 1e-6)));
    const hold = fade ? undefined : start.map((v, i) => i < start.length - 1 && v !== start[i + 1]);
    animators.push({ nm: 'Reveal', s: { t: 0, xe: fixed(0), ne: fixed(0), a: fixed(100), b: 1, rn: 0, sh: 1, r: 2, s: scalar(start, 3, hold), e: fixed(chars.length + 2), o: fixed(0) }, a: { o: fixed(0) } });
  }
  const pres = presence(T);
  // Along a path: one text layer per letter, each placed and turned frame by frame.
  if (P.some((it) => it.along)) {
    const letters = chars.map((ch, i) => {
      const pos = P.map((it) => (it.along ? [it.along.x[i] ?? 0, it.along.y[i] ?? 0] : [g.x ?? 0, g.y ?? 0]));
      const rot: number[] = [];
      P.forEach((it) => { let r = it.along?.rotate[i] ?? 0; const prev = rot[rot.length - 1]; if (prev !== undefined) { while (r - prev > 180) r -= 360; while (r - prev < -180) r += 360; } rot.push(r); });
      const op = opacity.map((v, k) => v * 100 * (reveal[k] >= 0.999 ? 1 : letterAlpha(first.node, reveal[k], i)));
      return {
        ...layerBase(ctx, `${slot.name || 'Text'} ${ch}`), ty: 5,
        ks: layerKs({ p: vector(pos, 2, undefined, TOL.px), r: scalar(rot, 2, undefined, TOL.deg), o: scalar(op, 2, pres.hold) }),
        ...(parent ? { parent } : {}),
        t: { d: { k: dk.map((d) => ({ s: { ...(d.s as Record<string, unknown>), t: ch, j: 0, tr: 0 }, t: d.t })) }, p: {}, m: { g: 1, a: fixed([0, 0]) }, a: [] },
      } as Json;
    });
    return [...unit, ...letters];
  }
  const text: Json = {
    ...layerBase(ctx, slot.name || 'Text'), ...devOf(slot, ctx), ty: 5,
    ks: layerKs({ p: fixed([g.x ?? 0, g.y ?? 0]), o: scalar(opacity.map((v) => v * 100), 2, pres.hold) }),
    ...(parent ? { parent } : {}),
    t: { d: { k: dk }, p: {}, m: { g: 1, a: fixed([0, 0]) }, a: animators },
  };
  return [...unit, text];
}

/** Slots (back to front) as Lottie layers: shape runs share a layer; masks and text get their own. */
function emitList(slots: Slot[], chain: ChainSlot[], ctx: Ctx): Unit[] {
  const units: Unit[] = [];
  let run: Slot[] = [];
  const flush = () => { if (run.length) { const l = shapeLayer(run, chain, ctx); if (l) units.push([l]); run = []; } };
  for (const slot of slots) {
    // A layer with a developer id or class: a Lottie layer of its own (lottie-web puts ln / cl on layers).
    if (simple(slot) && slot.kind === 'layer' && ctx.dev.has(slotNodeId(slot))) { flush(); run.push(slot); flush(); continue; }
    if (simple(slot)) { run.push(slot); continue; }
    flush();
    if (slot.kind === 'layer' || slot.kind === 'fade') units.push(...emitList(slot.children.items, [...chain, slot], ctx));
    else if (slot.kind === 'text') units.push(textUnit(slot, chain, ctx));
    else if (slot.kind === 'masked') units.push(maskedUnit(slot, chain, ctx));
  }
  flush();
  return units;
}

/**
 * The project as a Lottie animation, a frame at a time: the generator yields after sampling each
 * frame (so callers can keep the page responsive) and returns the result.
 */
export function* lottieSteps(project: Project, o: LottieOptions = {}): Generator<number, LottieResult> {
  const fps = project.fps;
  const F = Math.max(1, Math.round(project.duration * fps));
  const N = F + 1;
  const root = newList();
  for (let f = 0; f < N; f++) {
    mergeFrame(root, drawList(project, Math.min(project.duration, f / fps)).items, f, N);
    yield f;
  }
  const ctx: Ctx = { N, F, dec: pathDecimals(project, o.precision ?? 'auto'), ind: 0, assets: [], fonts: new Map(), W: project.width, H: project.height, names: new Map(), dev: new Map() };
  const dev = o.names === 'dev';
  const book = dev ? new IdBook(explicitIds(project.nodes)) : null;
  const visit = (ns: Project['nodes']) => ns.forEach((nd) => {
    const p = dev ? parseLayerName(nd.name) : null;
    ctx.names.set(nd.id, p ? p.label || p.id || nd.name : nd.name);
    if (p && book && (p.id || p.classes.length)) {
      ctx.dev.set(nd.id, { ...(p.id ? { ln: book.take(p.id, true) } : {}), ...(p.classes.length ? { cl: p.classes.join(' ') } : {}) });
    }
    if (nd.children) visit(nd.children);
  });
  visit(project.nodes);
  if (dev) renameSlots(root, ctx);
  let layers = emitList(root.items, [], ctx).flat();
  const bg = parseHex(project.background ?? '');
  if (!o.transparent && bg && bg[3] > 0) {
    const hex = `#${bg.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    layers.unshift({ ...layerBase(ctx, 'Background'), ty: 1, sc: hex, sw: project.width, sh: project.height, ks: layerKs({ o: fixed(round(bg[3] * 100, 2)) }) });
  }
  layers = layers.reverse();
  const k = o.scale ?? 1;
  let W = project.width, H = project.height;
  if (Math.abs(k - 1) > 1e-6) {
    // Another size: everything in a precomp, scaled.
    ctx.assets.push({ id: 'comp_scaled', nm: 'Artboard', layers });
    W = Math.round(project.width * k); H = Math.round(project.height * k);
    layers = [{ ...layerBase(ctx, 'Artboard'), ty: 0, refId: 'comp_scaled', w: project.width, h: project.height, ks: layerKs({ s: fixed([k * 100, k * 100]) }) }];
  }
  const markers = (project.clips ?? []).map((c) => ({ tm: round(c.from * fps, 3), cm: c.name, dr: round((c.to - c.from) * fps, 3) }));
  const json: Json = {
    v: '5.7.4', fr: fps, ip: 0, op: F, w: W, h: H, nm: project.name || 'Animation', ddd: 0,
    meta: { g: 'menagori' },
    assets: ctx.assets,
    ...(ctx.fonts.size ? { fonts: { list: [...ctx.fonts.values()] } } : {}),
    layers,
    markers,
  };
  return { json, samples: N };
}

/** The project as a Lottie animation (all at once). */
export function lottieAnimation(project: Project, o: LottieOptions = {}): LottieResult {
  const it = lottieSteps(project, o);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
