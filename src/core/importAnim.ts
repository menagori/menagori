// Animated SVG import: reads the animations of an SVG (CSS @keyframes through the browser's
// animation API, and SMIL <animate>, <animateTransform>, <animateMotion>, <set>) and turns them
// into menagori keyframes. The browser does the parsing of CSS; this file maps what it reports.
// Pure functions where possible (tested without a browser); the DOM readers are at the end.

import { lerpColor, normalizeColor } from './color';
import { newId } from './ids';
import { parsePathData } from './pathPoints';
import type { EasingName, Keyframe, PropName, PropValue, SceneNode, ShapeValue } from './types';

// ---------- Easing ----------

export interface Ease { easing: EasingName; bezier?: [number, number, number, number] }

const NAMED: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** A CSS easing (or SMIL key spline "x1 y1 x2 y2") as a menagori easing. Steps hold. */
export function cssEase(s: string | undefined | null): { ease: Ease; exact: boolean } {
  const v = (s ?? 'linear').trim().toLowerCase();
  if (v === 'linear' || v === '') return { ease: { easing: 'linear' }, exact: true };
  if (NAMED[v]) return { ease: { easing: 'custom', bezier: NAMED[v] }, exact: true };
  const cb = /^cubic-bezier\(([^)]+)\)$/.exec(v) ?? (/^[-\d.e\s,]+$/.test(v) ? [v, v] : null);
  if (cb) {
    const n = cb[1].split(/[\s,]+/).filter(Boolean).map(Number);
    if (n.length === 4 && n.every(Number.isFinite)) {
      if (n[0] === 0 && n[1] === 0 && n[2] === 1 && n[3] === 1) return { ease: { easing: 'linear' }, exact: true };
      return { ease: { easing: 'custom', bezier: n as [number, number, number, number] }, exact: true };
    }
  }
  if (v === 'step-end' || v === 'step-start' || /^steps\(\s*1\s*(,\s*(end|jump-end|start|jump-start))?\s*\)$/.test(v)) return { ease: { easing: 'hold' }, exact: v === 'step-end' || !/start/.test(v) };
  if (/^steps\(/.test(v)) return { ease: { easing: 'hold' }, exact: false };
  return { ease: { easing: 'linear' }, exact: false };
}

/** The same easing played backwards. */
export function reverseEase(e: Ease): Ease {
  if (e.easing === 'custom' && e.bezier) { const [a, b, c, d] = e.bezier; const r = (x: number) => Math.round(x * 1e6) / 1e6; return { easing: 'custom', bezier: [r(1 - c), r(1 - d), r(1 - a), r(1 - b)] }; }
  return e;
}

// ---------- Transforms ----------

export interface Pose { x: number; y: number; rotation: number; scale: number }

type Mat = [number, number, number, number, number, number];
const mul = (m: Mat, n: Mat): Mat => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

const angle = (s: string): number => {
  const v = parseFloat(s);
  if (/rad$/.test(s)) return (v * 180) / Math.PI;
  if (/turn$/.test(s)) return v * 360;
  if (/grad$/.test(s)) return v * 0.9;
  return v;
};

interface Fn { name: string; args: string[] }

/** "translate(10px, 5px) rotate(30deg)" → functions. */
export function parseTransformList(s: string): Fn[] | null {
  if (!s || s === 'none') return [];
  const out: Fn[] = [];
  const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  let rest = s;
  while ((m = re.exec(s))) {
    out.push({ name: m[1], args: m[2].split(/[\s,]+/).filter(Boolean) });
    rest = rest.replace(m[0], '');
  }
  return rest.trim() ? null : out;
}

/**
 * A transform (functions applied around `origin`, as CSS and SVG do) as a menagori pose around
 * the same point as pivot: position, turn and uniform scale. Null for skew or uneven scale.
 * Functions in the order translate… rotate scale are read directly (so 360° stays 360°);
 * anything else is worked out from the matrix.
 */
export function poseOf(fns: Fn[]): Pose | null {
  const px = (a: string | undefined) => parseFloat(a ?? '0') || 0;
  // Direct reading: translations, then at most one rotate, then at most one uniform scale.
  let x = 0, y = 0, rot = 0, sc = 1, stage = 0, direct = true;
  for (const f of fns) {
    const n = f.name.toLowerCase();
    if ((n === 'translate' || n === 'translatex' || n === 'translatey') && stage === 0) {
      if (n === 'translate') { x += px(f.args[0]); y += px(f.args[1]); } else if (n === 'translatex') x += px(f.args[0]); else y += px(f.args[0]);
    } else if (n === 'rotate' && stage < 1 && f.args.length === 1) { rot = angle(f.args[0]); stage = 1; }
    else if (n === 'scale' && stage < 2 && (f.args.length === 1 || Math.abs(parseFloat(f.args[0]) - parseFloat(f.args[1])) < 1e-9)) { sc = parseFloat(f.args[0]); stage = 2; }
    else { direct = false; break; }
  }
  if (direct) return { x, y, rotation: rot, scale: sc };
  // From the matrix: M = T(o) F T(−o) must be translate · rotate · uniform scale.
  let m: Mat = [1, 0, 0, 1, 0, 0];
  for (const f of fns) {
    const n = f.name.toLowerCase(), a = f.args;
    let k: Mat;
    if (n === 'translate') k = [1, 0, 0, 1, px(a[0]), px(a[1])];
    else if (n === 'translatex') k = [1, 0, 0, 1, px(a[0]), 0];
    else if (n === 'translatey') k = [1, 0, 0, 1, 0, px(a[0])];
    else if (n === 'scale') { const sx = parseFloat(a[0]), sy = a[1] != null ? parseFloat(a[1]) : sx; k = [sx, 0, 0, sy, 0, 0]; }
    else if (n === 'scalex') k = [parseFloat(a[0]), 0, 0, 1, 0, 0];
    else if (n === 'scaley') k = [1, 0, 0, parseFloat(a[0]), 0, 0];
    else if (n === 'rotate') {
      const r = (angle(a[0]) * Math.PI) / 180, c = Math.cos(r), si = Math.sin(r);
      // SVG rotate(a cx cy): around a point.
      const cx = a[1] != null ? px(a[1]) : 0, cy = a[2] != null ? px(a[2]) : 0;
      k = [c, si, -si, c, cx - c * cx + si * cy, cy - si * cx - c * cy];
    }
    else if (n === 'matrix' && a.length === 6) k = a.map(Number) as Mat;
    else return null;
    m = mul(m, k);
  }
  const s = Math.hypot(m[0], m[1]);
  if (Math.abs(Math.hypot(m[2], m[3]) - s) > 1e-6 * Math.max(1, s) || Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-6 * Math.max(1, s * s)) return null;
  if (m[0] * m[3] - m[1] * m[2] < 0) return null; // mirrored
  const r = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  // T(o) F T(−o) = T(p) T(o) R S T(−o) → p is F's own translation.
  return { x: m[4], y: m[5], rotation: r, scale: s };
}

// ---------- Timing → keyframes ----------

export interface Frame { offset: number; value: PropValue; ease: Ease }

export interface AnimDesc {
  /** Seconds. */
  delay: number;
  duration: number;
  /** Infinity for forever. */
  iterations: number;
  direction: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  frames: Frame[];
}

/** When this animation's last iteration ends (Infinity when it loops forever). */
export const animEnd = (a: AnimDesc) => a.delay + a.duration * a.iterations;

/** Numbers and colours in between two values (for cutting an iteration at the end of the project). */
function between(a: PropValue, b: PropValue, u: number): PropValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * u;
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('#') && b.startsWith('#')) return lerpColor(a, b, u);
  return u < 1 ? a : b;
}

/**
 * The first part (up to time share u) of an eased stretch: how far the value has got there,
 * and the easing that draws exactly that part on its own.
 */
export function splitEase(e: Ease, u: number): { progress: number; ease: Ease } {
  if (e.easing === 'hold') return { progress: 0, ease: e };
  if (e.easing !== 'custom' || !e.bezier) return { progress: u, ease: { easing: 'linear' } };
  const [x1, y1, x2, y2] = e.bezier;
  const bx = (s: number) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  // Curve parameter where time reaches u.
  let lo = 0, hi = 1;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (bx(m) < u) lo = m; else hi = m; }
  const s = (lo + hi) / 2;
  // De Casteljau: the first part of the curve (0,0) (x1,y1) (x2,y2) (1,1) up to s.
  const lerp = (a: number, b: number) => a + (b - a) * s;
  const p01 = [lerp(0, x1), lerp(0, y1)], p12 = [lerp(x1, x2), lerp(y1, y2)], p23 = [lerp(x2, 1), lerp(y2, 1)];
  const q0 = [lerp(p01[0], p12[0]), lerp(p01[1], p12[1])], q1 = [lerp(p12[0], p23[0]), lerp(p12[1], p23[1])];
  const end = [lerp(q0[0], q1[0]), lerp(q0[1], q1[1])];
  const sx = end[0] || 1, sy = end[1];
  if (Math.abs(sy) < 1e-9) return { progress: 0, ease: { easing: 'linear' } };
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { progress: sy, ease: { easing: 'custom', bezier: [r(p01[0] / sx), r(p01[1] / sy), r(q0[0] / sx), r(q0[1] / sy)] } };
}

/**
 * Keyframes for an animation, repeated (and mirrored for "alternate") up to `total` seconds.
 * Turns keep counting up over the loops (0→360, 360→720 …) so nothing jumps back.
 */
export function expandAnim(a: AnimDesc, total: number, prop: PropName): { time: number; value: PropValue; ease: Ease }[] {
  const frames = [...a.frames].sort((p, q) => p.offset - q.offset);
  if (!frames.length || a.duration <= 0) return [];
  const out: { time: number; value: PropValue; ease: Ease }[] = [];
  const count = Number.isFinite(a.iterations) ? Math.max(1, Math.ceil(a.iterations)) : Math.max(1, Math.ceil((total - a.delay) / a.duration - 1e-9));
  let turn = 0;
  for (let i = 0; i < count; i++) {
    const rev = a.direction === 'reverse' || (a.direction === 'alternate' && i % 2 === 1) || (a.direction === 'alternate-reverse' && i % 2 === 0);
    const fr: Frame[] = rev
      ? frames.map((f, j) => ({ offset: 1 - f.offset, value: f.value, ease: j > 0 ? reverseEase(frames[j - 1].ease) : f.ease })).reverse()
      : frames;
    const start = a.delay + i * a.duration;
    // Rotation loops: carry on from where the last iteration ended.
    if (prop === 'rotation' && i > 0 && !rev && out.length) {
      const last = out[out.length - 1].value as number;
      turn = last - (fr[0].value as number);
    }
    for (let j = 0; j < fr.length; j++) {
      const f = fr[j];
      const t = start + f.offset * a.duration;
      const v: PropValue = prop === 'rotation' ? (f.value as number) + turn : f.value;
      if (t > total + 1e-6) {
        // Cut at the end: one last key in between.
        const prev = out[out.length - 1];
        if (prev && prev.time < total - 1e-6) {
          const u = (total - prev.time) / (t - prev.time);
          const sp = splitEase(prev.ease, u);
          prev.ease = sp.ease;
          out.push({ time: total, value: between(prev.value, v, sp.progress), ease: { easing: 'linear' } });
        }
        return out;
      }
      const prev = out[out.length - 1];
      if (prev && Math.abs(prev.time - t) < 1e-6) {
        // Iteration boundary: same moment. Equal values merge; a jump keeps both a hair apart.
        const same = JSON.stringify(prev.value) === JSON.stringify(v);
        if (same) { prev.ease = f.ease; continue; }
        prev.time -= 0.001;
        prev.ease = { easing: 'hold' };
      }
      out.push({ time: t, value: v, ease: f.ease });
    }
  }
  return out;
}

/** Keyframes as menagori stores them. */
export function toKeys(list: { time: number; value: PropValue; ease: Ease }[]): Keyframe[] {
  return list.map((k) => ({ id: newId(), time: Math.round(k.time * 1e6) / 1e6, value: k.value, easing: k.ease.easing, ...(k.ease.bezier ? { bezier: k.ease.bezier } : {}) }));
}

// ---------- SMIL ----------

/** "2s", "500ms", "1.5" (seconds), "00:00:02" → seconds; null for anything event-based. */
export function clockValue(s: string | null | undefined): number | null {
  if (s == null) return null;
  const v = s.trim();
  if (v === '' || v === 'indefinite') return null;
  let m = /^(-?[\d.]+)(ms|s|min|h)?$/.exec(v);
  if (m) { const n = parseFloat(m[1]); return m[2] === 'ms' ? n / 1000 : m[2] === 'min' ? n * 60 : m[2] === 'h' ? n * 3600 : n; }
  m = /^(?:(\d+):)?(\d+):([\d.]+)$/.exec(v);
  if (m) return (parseInt(m[1] ?? '0', 10) * 3600) + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
  return null;
}

/**
 * A SMIL animation's values and timing as a description (values still as strings), or a
 * reason it can't be read.
 */
export function smilDesc(attrs: (name: string) => string | null, underlying: string | null): { desc: Omit<AnimDesc, 'frames'>; values: string[]; times: number[]; eases: Ease[] } | { skip: string } {
  const begin = attrs('begin');
  const delay = begin == null ? 0 : clockValue(begin.split(';')[0]);
  if (delay == null) return { skip: 'animations that start on events' };
  const dur = clockValue(attrs('dur'));
  if (dur == null || dur <= 0) return { skip: 'animations without a duration' };
  const rc = attrs('repeatCount');
  const rd = clockValue(attrs('repeatDur'));
  const iterations = rc === 'indefinite' || attrs('repeatDur') === 'indefinite' ? Infinity : rc ? parseFloat(rc) || 1 : rd ? rd / dur : 1;
  let values = attrs('values')?.split(';').map((v) => v.trim()).filter((v) => v !== '') ?? [];
  if (!values.length) {
    const from = attrs('from') ?? underlying, to = attrs('to'), by = attrs('by');
    if (to != null && from != null) values = [from, to];
    else if (by != null && from != null) values = [from, String(parseFloat(from) + parseFloat(by))];
    else if (to != null) values = [to, to];
  }
  if (!values.length) return { skip: 'animations without values' };
  const calc = attrs('calcMode') ?? (attrs('keyPoints') ? 'linear' : 'linear');
  let times = attrs('keyTimes')?.split(';').map((v) => parseFloat(v)).filter(Number.isFinite) ?? [];
  if (times.length !== values.length) times = values.map((_, i) => (values.length === 1 ? 0 : calc === 'discrete' ? i / values.length : i / (values.length - 1)));
  const splines = attrs('keySplines')?.split(';').map((s) => s.trim()).filter(Boolean) ?? [];
  const eases: Ease[] = values.map((_, i) => {
    if (calc === 'discrete') return { easing: 'hold' };
    if (calc === 'spline' && splines[i]) return cssEase(splines[i]).ease;
    return { easing: 'linear' };
  });
  if (calc === 'discrete' && times[times.length - 1] < 1) { values.push(values[values.length - 1]); times.push(1); eases.push({ easing: 'hold' }); }
  return { desc: { delay, duration: dur, iterations, direction: 'normal' }, values, times, eases };
}

// ---------- Values ----------

/** A CSS / SVG length like "6px" or "6" → 6. */
export const length = (s: string) => parseFloat(s);

/** CSS `d: path("…")` or plain path data → an editable outline (null for several parts). */
export function shapeFromD(s: string): ShapeValue | null {
  const m = /^path\(\s*["']([^"']*)["']\s*\)$/.exec(s.trim());
  const d = m ? m[1] : s;
  const r = parsePathData(d);
  return r ? { points: r.points, closed: r.closed } : null;
}

export const colorValue = (s: string) => normalizeColor(s, 'none');

/** Adds tracks to a layer (later ones win for the same property). */
export function setTrack(node: SceneNode, prop: PropName, keys: Keyframe[]): void {
  if (!keys.length) return;
  node.tracks[prop] = keys;
}
