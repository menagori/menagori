// Stretch: squash and stretch along a direction, keeping the area.
//
// Along `stretchAngle` (degrees, in the parent's coordinates) a layer is scaled by 1 + stretch,
// across it by 1 / (1 + stretch). It is applied round the pivot, outside the layer's own
// rotation and scale, so a spinning ball still squashes flat against the floor:
//
//   translate(x y) translate(a) [rotate(θ) scale(1+s, 1/(1+s)) rotate(−θ)] rotate(r) scale(k) translate(−a)
//
// Every renderer builds the layer transform through this file (matrices for the draw list,
// smears and FoxPack; strings for the editor canvas and the SVG exports).

export const STRETCH_MIN = -0.8;
export const STRETCH_MAX = 3;

export const clampStretch = (s: number | undefined): number => Math.max(STRETCH_MIN, Math.min(STRETCH_MAX, s || 0));

/** Scale along the direction and across it. */
export function stretchScales(s: number | undefined): [number, number] {
  const k = 1 + clampStretch(s);
  return [k, 1 / k];
}

/**
 * A stretch smaller than this is drawn as none (a tenth of a pixel on a 1000 px layer). The
 * same tolerance Optimize uses for "the same value", so a squash that fades to a hair of
 * stretch (left between keys it removed) doesn't write a transform that changes nothing.
 */
export const STRETCH_EPS = 1e-4;

/** True when a stretch value changes nothing that can be seen. */
export const noStretch = (s: number | undefined) => Math.abs(clampStretch(s)) < STRETCH_EPS;

/** 2 × 2 linear part [a, b, c, d] (as in SVG matrix(a b c d e f)) of the stretch alone. */
export function stretchLinear(s: number | undefined, angle: number | undefined): [number, number, number, number] {
  if (noStretch(s)) return [1, 0, 0, 1];
  const [sx, sy] = stretchScales(s);
  const r = ((angle || 0) * Math.PI) / 180, c = Math.cos(r), si = Math.sin(r);
  const m11 = sx * c * c + sy * si * si, m22 = sx * si * si + sy * c * c, m12 = (sx - sy) * c * si;
  return [m11, m12, m12, m22];
}

/** Linear part of a layer's transform: stretch · rotate(rotation) · skewX(skew) · scale(scale). */
export function layerLinear(rotation: number, scale: number, s?: number, angle?: number, skew?: number): [number, number, number, number] {
  const r = (rotation * Math.PI) / 180, c = Math.cos(r) * scale, si = Math.sin(r) * scale;
  // rotate · skewX: the second column gains tan(k) of the first.
  const k = skew ? Math.tan((Math.max(-80, Math.min(80, skew)) * Math.PI) / 180) : 0;
  const m: [number, number, number, number] = [c, si, -si + k * c, c + k * si];
  if (noStretch(s)) return m;
  const [a, b, cc, d] = stretchLinear(s, angle);
  return [a * m[0] + cc * m[1], b * m[0] + d * m[1], a * m[2] + cc * m[3], b * m[2] + d * m[3]];
}

/** The full layer matrix [a, b, c, d, e, f]: pivot `anchor`, position (x, y). */
export function layerAffine(x: number, y: number, anchor: { x: number; y: number }, rotation: number, scale: number, s?: number, angle?: number, skew?: number): [number, number, number, number, number, number] {
  const [a, b, c, d] = layerLinear(rotation, scale, s, angle, skew);
  return [a, b, c, d, x + anchor.x - (a * anchor.x + c * anchor.y), y + anchor.y - (b * anchor.x + d * anchor.y)];
}

/**
 * SVG transform functions for a stretch, to put between the move to the pivot and the rotation
 * ('' when there is none). `fmt` formats numbers (exports round them).
 */
export function stretchSvg(s: number | undefined, angle: number | undefined, fmt: (v: number) => string = String): string {
  if (noStretch(s)) return '';
  const [sx, sy] = stretchScales(s);
  const a = angle || 0;
  return a ? `rotate(${fmt(a)}) scale(${fmt(sx)} ${fmt(sy)}) rotate(${fmt(-a)})` : `scale(${fmt(sx)} ${fmt(sy)})`;
}

/** The same as CSS transform functions (degrees, commas). */
export function stretchCss(s: number | undefined, angle: number | undefined, fmt: (v: number) => string = String): string {
  const [sx, sy] = stretchScales(s);
  const a = angle || 0;
  return `rotate(${fmt(a)}deg) scale(${fmt(sx)},${fmt(sy)}) rotate(${fmt(-a)}deg)`;
}

/** A layer's whole transform attribute, as the editor canvas and the still SVG write it. */
export function layerTransformSvg(x: number, y: number, anchor: { x: number; y: number }, rotation: number, scale: number, s?: number, angle?: number, fmt: (v: number) => string = String, skew?: number): string {
  const st = stretchSvg(s, angle, fmt);
  const sk = skew ? ` skewX(${fmt(Math.max(-80, Math.min(80, skew)))})` : '';
  return `translate(${fmt(x)} ${fmt(y)}) translate(${fmt(anchor.x)} ${fmt(anchor.y)})${st ? ` ${st}` : ''} rotate(${fmt(rotation)})${sk} scale(${fmt(scale)}) translate(${fmt(-anchor.x)} ${fmt(-anchor.y)})`;
}

/**
 * The most a 2D matrix stretches any direction (its largest singular value). Curve detail must
 * follow this, not sqrt(|det|): a stretch keeps the area, so sqrt(|det|) misses it.
 */
export function maxAxisScale(m: readonly number[]): number {
  const t = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[3] * m[3];
  const d = m[0] * m[3] - m[1] * m[2];
  return Math.sqrt((t + Math.sqrt(Math.max(0, t * t - 4 * d * d))) / 2) || 1;
}
