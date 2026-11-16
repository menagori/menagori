import type { Bezier, EasingName } from './types';

export const EASINGS: { id: EasingName; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeIn', label: 'Ease in' },
  { id: 'easeOut', label: 'Ease out' },
  { id: 'easeInOut', label: 'Ease in-out' },
  { id: 'backOut', label: 'Overshoot' },
  { id: 'hold', label: 'Hold' },
  { id: 'custom', label: 'Custom curve' },
];

/** Closest cubic-bezier for each named easing, used to start the curve editor and for CSS export. */
export const EASING_BEZIERS: Record<Exclude<EasingName, 'hold' | 'custom'>, Bezier> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.32, 0, 0.67, 0],
  easeOut: [0.33, 1, 0.68, 1],
  easeInOut: [0.65, 0, 0.35, 1],
  backOut: [0.34, 1.56, 0.64, 1],
};

/** Evaluates cubic-bezier(x1, y1, x2, y2) at progress x (like CSS timing functions). */
export function cubicBezier([x1, y1, x2, y2]: Bezier, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  // Newton's method, then bisection if it does not settle.
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = sx(t) - x;
    if (Math.abs(err) < 1e-6) return sy(t);
    const d = dx(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0, hi = 1;
  t = x;
  for (let i = 0; i < 40; i++) {
    const v = sx(t);
    if (Math.abs(v - x) < 1e-6) break;
    if (v < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return sy(t);
}

/** Maps progress p (0..1) through the named easing curve. */
export function ease(name: EasingName, p: number, bezier?: Bezier): number {
  const t = Math.min(1, Math.max(0, p));
  switch (name) {
    case 'linear':
      return t;
    case 'easeIn':
      return t * t * t;
    case 'easeOut':
      return 1 - Math.pow(1 - t, 3);
    case 'easeInOut':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'backOut': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'hold':
      return t >= 1 ? 1 : 0;
    case 'custom':
      return cubicBezier(bezier ?? [0.25, 0.1, 0.25, 1], t);
    default:
      return t;
  }
}
