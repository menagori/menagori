// SVG's fill-rule="evenodd" in a drawing filled by the nonzero rule (every menagori renderer, and
// polish scripts' hole marks). Even-odd makes every ring inside another a hole, whichever way it
// runs; nonzero only when it runs the other way. An imported even-odd path is therefore turned
// into the same picture under nonzero: each closed ring runs one way when it sits inside an even
// number of other rings, the other way when inside an odd number.
//
// Rings that cross each other (not nested, not apart) can't be matched by direction alone: their
// overlap is a hole under even-odd and filled under nonzero. Those stay as they are.

import { parseSubpaths, pointsToD } from './pathPoints';
import { sandboxApi } from './polish/sandboxApi';
import { reverseRing } from './polish/compound';
import type { Vec } from './types';

const h = sandboxApi();

const signedArea = (pts: Vec[]) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return s / 2; };
function inside(poly: Vec[], p: Vec): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/**
 * Path data drawn with fill-rule="evenodd", as path data that looks the same with the nonzero
 * rule. Returned unchanged (the same string) when every ring already runs the right way, or when
 * there is nothing to turn (one ring, open parts only, data that can't be read).
 */
export function evenOddAsNonzero(d: string): string {
  const parts = parseSubpaths(d);
  if (!parts || parts.filter((p) => p.closed).length < 2) return d;
  const polys = parts.map((p) => (p.closed ? h.flatten(p, 2).slice(0, -1) : []));
  const signs = polys.map((poly) => Math.sign(signedArea(poly)));
  // How many other closed rings each ring sits inside (tested at a point of it).
  const depth = polys.map((poly, i) => (poly.length < 3 ? -1 : polys.filter((q, j) => j !== i && q.length >= 3 && inside(q, poly[0])).length));
  // The outermost ring's direction is kept; the rest follow from how deep they are.
  const first = depth.findIndex((k, i) => k === 0 && signs[i] !== 0);
  if (first < 0) return d;
  const outward = signs[first];
  const turn = depth.map((k, i) => k >= 0 && signs[i] !== 0 && signs[i] !== (k % 2 === 0 ? outward : -outward));
  if (!turn.some(Boolean)) return d;
  return parts.map((p, i) => { const r = turn[i] ? reverseRing(p) : p; return pointsToD(r.points, r.closed); }).join(' ');
}
