// Gradient fills. A gradient is the value of the `fillGradient` property, written as text so it
// keys, copies and stores like any other value:
//
//   "linear x1 y1 x2 y2|at color opacity|at color opacity…"   (the line from (x1,y1) to (x2,y2))
//   "radial cx cy ex ey|…"                                    (centre, and a point on its edge)
//
// Points are in the layer's own coordinates (the same as its outline), so the gradient moves,
// turns and scales with the layer. An empty value means no gradient: the fill colour is used.
// A gradient paints only while the fill is on (not 'none'); the fill colour stays as a fallback
// for things that need one colour (plotter, colour lists), normally the gradient's middle colour.

import { lerpColor, parseHex } from './color';
import type { Vec } from './types';

export type GradientKind = 'linear' | 'radial';

export interface GradientStop {
  /** 0..1 along the line (linear) or out from the centre (radial). */
  at: number;
  /** #rrggbb */
  color: string;
  /** 0..1 */
  opacity: number;
}

export interface Gradient {
  kind: GradientKind;
  /** Linear: start of the line. Radial: centre. */
  a: Vec;
  /** Linear: end of the line. Radial: a point on the edge (radius = |b − a|). */
  b: Vec;
  /** Sorted by `at`, at least two. */
  stops: GradientStop[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** True when a fill value names a gradient (as opposed to '' or undefined). */
export const isGradient = (v: string | undefined | null): v is string => !!v && (v.startsWith('linear ') || v.startsWith('radial '));

export function parseGradient(v: string | undefined | null): Gradient | null {
  if (!isGradient(v)) return null;
  const [head, ...rest] = v.split('|');
  const h = head.trim().split(/\s+/);
  const kind = h[0] as GradientKind;
  const n = h.slice(1, 5).map(Number);
  if (n.length < 4 || n.some((x) => !Number.isFinite(x))) return null;
  const stops: GradientStop[] = [];
  for (const s of rest) {
    const [at, color, op] = s.trim().split(/\s+/);
    const a = Number(at);
    if (!Number.isFinite(a) || !color || !parseHex(color)) continue;
    const o = op === undefined ? 1 : Number(op);
    stops.push({ at: clamp01(a), color: color.toLowerCase(), opacity: Number.isFinite(o) ? clamp01(o) : 1 });
  }
  if (stops.length < 2) return null;
  stops.sort((x, y) => x.at - y.at);
  return { kind, a: { x: n[0], y: n[1] }, b: { x: n[2], y: n[3] }, stops };
}

export function formatGradient(g: Gradient): string {
  const stops = [...g.stops].sort((x, y) => x.at - y.at).map((s) => `${r3(clamp01(s.at))} ${s.color.toLowerCase()} ${r3(clamp01(s.opacity))}`);
  return `${g.kind} ${r3(g.a.x)} ${r3(g.a.y)} ${r3(g.b.x)} ${r3(g.b.y)}|${stops.join('|')}`;
}

/** The colour and opacity a gradient has at a place along it (0..1), between its stops. */
export function colorAt(g: Gradient, at: number): { color: string; opacity: number } {
  const s = g.stops;
  if (at <= s[0].at) return { color: s[0].color, opacity: s[0].opacity };
  const last = s[s.length - 1];
  if (at >= last.at) return { color: last.color, opacity: last.opacity };
  for (let i = 0; i < s.length - 1; i++) {
    const p = s[i], q = s[i + 1];
    if (at >= p.at && at <= q.at) {
      const u = q.at - p.at > 1e-9 ? (at - p.at) / (q.at - p.at) : 0;
      return { color: lerpColor(p.color, q.color, u), opacity: p.opacity + (q.opacity - p.opacity) * u };
    }
  }
  return { color: last.color, opacity: last.opacity };
}

/** The gradient's middle colour (the fill colour to keep as a fallback). */
export const middleColor = (g: Gradient): string => colorAt(g, 0.5).color;

/** Every stop position used by any of the gradients (so they can all be written with the same stops). */
export function stopPositions(list: Gradient[]): number[] {
  const set = new Set<number>();
  for (const g of list) for (const s of g.stops) set.add(r3(s.at));
  return [...set].sort((a, b) => a - b);
}

/** The same gradient with stops at exactly these positions (it looks the same). */
export function withStopsAt(g: Gradient, at: number[]): Gradient {
  return { ...g, stops: at.map((p) => ({ at: p, ...colorAt(g, p) })) };
}

/**
 * Between two gradient values, p of the way (0..1). Same kind: the line, stop places, colours and
 * opacities blend (stops missing on one side are first added where the other has them, with the
 * colour that side already shows there). Different kinds, or anything that is not a gradient:
 * holds the first until the second is reached.
 */
export function lerpGradient(a: string, b: string, p: number): string {
  if (p <= 0) return a;
  if (p >= 1) return b;
  const ga = parseGradient(a), gb = parseGradient(b);
  if (!ga || !gb || ga.kind !== gb.kind) return a;
  const at = stopPositions([ga, gb]);
  const sa = withStopsAt(ga, at).stops, sb = withStopsAt(gb, at).stops;
  const mix = (u: number, v: number) => u + (v - u) * p;
  return formatGradient({
    kind: ga.kind,
    a: { x: mix(ga.a.x, gb.a.x), y: mix(ga.a.y, gb.a.y) },
    b: { x: mix(ga.b.x, gb.b.x), y: mix(ga.b.y, gb.b.y) },
    stops: at.map((pos, i) => ({ at: pos, color: lerpColor(sa[i].color, sb[i].color, p), opacity: mix(sa[i].opacity, sb[i].opacity) })),
  });
}

/** A gradient that is one colour all over (a "solid" key in an animated gradient). */
export function uniformGradient(like: Gradient, color: string): Gradient {
  return { ...like, stops: like.stops.map((s) => ({ ...s, color: color.toLowerCase(), opacity: 1 })) };
}

/** A first gradient for a layer: across its box, from its colour to a lighter one. */
export function defaultGradient(kind: GradientKind, color: string, box: { x: number; y: number; w: number; h: number }): Gradient {
  const c = parseHex(color) ? color.toLowerCase() : '#ea580c';
  const light = lerpColor(c, '#ffffff', 0.65);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  return kind === 'linear'
    ? { kind, a: { x: box.x, y: cy }, b: { x: box.x + box.w, y: cy }, stops: [{ at: 0, color: c, opacity: 1 }, { at: 1, color: light, opacity: 1 }] }
    : { kind, a: { x: cx, y: cy }, b: { x: cx + Math.max(box.w, box.h) / 2, y: cy }, stops: [{ at: 0, color: light, opacity: 1 }, { at: 1, color: c, opacity: 1 }] };
}

/** The same gradient with its points moved (when the outline is resized, flipped or moved). */
export function mapGradient(v: string, f: (p: Vec) => Vec): string {
  const g = parseGradient(v);
  return g ? formatGradient({ ...g, a: f(g.a), b: f(g.b) }) : v;
}

/** The same gradient as the other kind (keeps the colours; the line becomes centre → edge). */
export function switchKind(g: Gradient, kind: GradientKind): Gradient {
  if (g.kind === kind) return g;
  if (kind === 'radial') return { ...g, kind, a: { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 }, b: g.b };
  const r = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
  return { ...g, kind, a: { x: g.a.x - r, y: g.a.y }, b: { x: g.a.x + r, y: g.a.y } };
}

/** A short id for a gradient value: the same gradient always gets the same id. */
export function gradientId(v: string, prefix = 'kfg-'): string {
  let h = 5381;
  for (let i = 0; i < v.length; i++) h = ((h * 33) ^ v.charCodeAt(i)) >>> 0;
  return `${prefix}${h.toString(36)}`;
}

/** Where a point falls along a gradient (0..1, clamped as SVG's "pad" does). */
export function gradientParam(g: Gradient, p: Vec): number {
  const dx = g.b.x - g.a.x, dy = g.b.y - g.a.y;
  if (g.kind === 'radial') {
    const r = Math.hypot(dx, dy);
    return r > 1e-9 ? clamp01(Math.hypot(p.x - g.a.x, p.y - g.a.y) / r) : 1;
  }
  const l2 = dx * dx + dy * dy;
  return l2 > 1e-12 ? clamp01(((p.x - g.a.x) * dx + (p.y - g.a.y) * dy) / l2) : 0;
}

/** SVG markup for a gradient (userSpaceOnUse, in the shape's own coordinates). */
export function gradientSvg(id: string, g: Gradient, num: (v: number) => string = (v) => String(r3(v)), inner: (i: number) => string = () => ''): string {
  const stops = g.stops.map((s, i) => {
    const op = s.opacity < 0.9995 ? ` stop-opacity="${num(s.opacity)}"` : '';
    const anim = inner(i);
    return anim ? `<stop offset="${num(s.at)}" stop-color="${s.color}"${op}>${anim}</stop>` : `<stop offset="${num(s.at)}" stop-color="${s.color}"${op}/>`;
  }).join('');
  if (g.kind === 'radial') {
    const r = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(g.a.x)}" cy="${num(g.a.y)}" r="${num(r)}">${stops}</radialGradient>`;
  }
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(g.a.x)}" y1="${num(g.a.y)}" x2="${num(g.b.x)}" y2="${num(g.b.y)}">${stops}</linearGradient>`;
}
