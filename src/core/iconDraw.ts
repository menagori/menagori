// Drawn icons (a polish tool's own icon): freehand strokes on the 24 × 24 grid of the toolbar
// icons, kept as path data of straight lines only ("M x y L x y …"), so the toolbar draws them
// with the same stroke as every other icon.

import type { Vec } from './types';
import { simplify } from './pathPoints';

export const ICON_SIZE = 24;
const MAX_STROKES = 40;
const MAX_LENGTH = 4000;

const clamp = (v: number) => Math.min(ICON_SIZE, Math.max(0, v));
const num = (v: number) => String(Math.round(clamp(v) * 4) / 4);

/** Strokes (in icon units) as path data: wobbles under 0.35 units go, a single tap becomes a dot. */
export function strokesToIconPath(strokes: Vec[][]): string {
  const parts: string[] = [];
  for (const s of strokes.slice(-MAX_STROKES)) {
    if (!s.length) continue;
    const pts = s.length > 2 ? simplify(s, 0.35) : s;
    const [a, ...rest] = pts;
    // A tap: a zero-length line, which round caps draw as a dot.
    const tail = rest.length ? rest : [a];
    parts.push(`M${num(a.x)} ${num(a.y)}L${tail.map((p) => `${num(p.x)} ${num(p.y)}`).join(' ')}`);
  }
  return parts.join('').slice(0, MAX_LENGTH);
}

/** Path data made by strokesToIconPath back into strokes (for drawing more onto it), or [] when it isn't. */
export function iconPathToStrokes(d: string): Vec[][] {
  if (!cleanIconPath(d)) return [];
  return d.split('M').filter(Boolean).map((part) => {
    const nums = part.replace('L', ' ').trim().split(/\s+/).map(Number);
    const pts: Vec[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
    return pts;
  });
}

/** Stored path data when it is a drawn icon (moves and lines, numbers in the grid, not too long), else null. */
export function cleanIconPath(d: unknown): string | null {
  if (typeof d !== 'string' || !d || d.length > MAX_LENGTH) return null;
  if (!/^(M-?[\d.]+ -?[\d.]+L(-?[\d.]+ -?[\d.]+ ?)+)+$/.test(d)) return null;
  const nums = d.match(/-?[\d.]+/g)!.map(Number);
  return nums.every((n) => Number.isFinite(n) && n >= 0 && n <= ICON_SIZE) ? d : null;
}
