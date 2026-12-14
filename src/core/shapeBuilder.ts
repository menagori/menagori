// Shape builder and one-click combine geometry, on real curves (the path-bool library): the
// selected outlines are cut into all their separate regions (faces), and chosen faces are joined
// back into one outline, with holes where they belong. Curves stay curves (no polygon in between),
// and paths of several parts or with holes take part as they are.

import { FillRule, PathBoolean, pathFromPathData, pathToPathData } from 'path-bool';
import { evenOddAsNonzero } from './fillRule';
import { parseSubpaths, pointsToD, segmentCubic } from './pathPoints';
import type { Vec } from './types';

/** A filled outline in shared coordinates (any number of parts; filled by the nonzero rule). */
export interface BoolShape { id: string; d: string }

export interface Face {
  /** The region's outline as path data (outside and holes). */
  d: string;
  /** Ids of the shapes this region is inside of. */
  members: string[];
  area: number;
}

export interface Arrangement {
  faces: Face[];
  /** Path data of the faces at these indexes (into `faces`) joined into one outline; '' for none. */
  merge(indices: Iterable<number>): string;
}

/** The parts of path data as polygons (curves sampled). */
export function pathRings(d: string, steps = 12): Vec[][] {
  const parts = parseSubpaths(d) ?? [];
  return parts.map(({ points }) => {
    const ring: Vec[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if (!a.out && !b.in) { ring.push({ x: a.x, y: a.y }); continue; }
      const [p0, p1, p2, p3] = segmentCubic(points, i);
      for (let k = 0; k < steps; k++) {
        const t = k / steps, u = 1 - t;
        ring.push({
          x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
          y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
        });
      }
    }
    return ring;
  });
}

const signedArea = (r: Vec[]) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
};

/** Filled area of path data whose holes wind against its outsides. */
export function pathArea(d: string): number {
  return Math.abs(pathRings(d).reduce((s, r) => s + signedArea(r), 0));
}

/**
 * Library output as menagori path data: two decimals, every part closed, and holes turned to run
 * against their outsides so the nonzero rule (what every renderer fills by) shows them.
 */
function tidyD(d: string): string {
  const parts = parseSubpaths(d);
  if (!parts) return '';
  const kept = parts.filter((p) => p.points.length >= 2);
  return evenOddAsNonzero(kept.map((p) => pointsToD(p.points, true)).join(' '));
}

/** What the library keeps for each face: which inputs cover it (pinned version, see the test). */
type Internals = { getRegions(): { faces: { flags: boolean[] }[] } };

/**
 * Cuts the shapes into all their regions. Regions outside every shape, and slivers smaller than
 * `minArea`, are left out. Throws when the library can't work the shapes out.
 */
export function arrange(shapes: BoolShape[], minArea = 0.5): Arrangement {
  const pb = new PathBoolean(shapes.map((s) => ({ path: pathFromPathData(s.d), fillRule: FillRule.NonZero })));
  const paths = pb.getFaces();
  const flags = (pb as unknown as Internals).getRegions().faces.map((f) => f.flags);
  const faces: Face[] = [];
  const libIndex: number[] = [];
  paths.forEach((path, i) => {
    const d = tidyD(pathToPathData(path));
    const area = d ? pathArea(d) : 0;
    if (area < minArea) return;
    const members = shapes.filter((_, si) => flags[i]?.[si]).map((s) => s.id);
    if (!members.length) return;
    faces.push({ d, members, area });
    libIndex.push(i);
  });
  return {
    faces,
    merge(indices) {
      const lib = [...indices].map((i) => libIndex[i]).filter((i) => i != null);
      if (!lib.length) return '';
      return tidyD(pathToPathData(pb.buildShape(lib)));
    },
  };
}

/**
 * Path data split into pieces: each outside part with the holes inside it (Separate parts).
 * A part that runs the same way as the biggest one is an outside (the nonzero rule fills it);
 * one that runs the other way is a hole of the smallest outside around it. Parts keep being
 * open or closed as they were (an open part can carry a stroke).
 */
export function splitPieces(d: string): string[] {
  const parts = parseSubpaths(d);
  if (!parts || parts.length < 2) return d ? [d] : [];
  const rings = pathRings(d);
  const areas = rings.map(signedArea);
  const big = areas.reduce((a, b, i) => (Math.abs(b) > Math.abs(areas[a]) ? i : a), 0);
  const outSign = Math.sign(areas[big]);
  const outs = parts.map((_, i) => i).filter((i) => Math.sign(areas[i]) === outSign);
  const pieces = new Map<number, number[]>(outs.map((i) => [i, [i]]));
  const inside = (p: Vec, r: Vec[]) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i], b = r[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  parts.forEach((_, h) => {
    if (Math.sign(areas[h]) === outSign) return;
    let best = -1;
    for (const o of outs) if (inside(rings[h][0], rings[o]) && (best < 0 || Math.abs(areas[o]) < Math.abs(areas[best]))) best = o;
    if (best >= 0) pieces.get(best)!.push(h);
  });
  return [...pieces.values()].map((ids) => ids.map((i) => pointsToD(parts[i].points, parts[i].closed)).join(' '));
}
