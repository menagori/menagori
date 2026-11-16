import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { arcHandles, arcRun, bendRun, bendSnaps, reshapeArcs, segmentArc, sweepThrough } from './arcEdit';
import { ensureEditablePoints } from './shapes';
import type { PathPoint, SceneNode } from './types';

const close = (a: number, b: number, digits: number) => assert.ok(Math.abs(a - b) < 0.5 * 10 ** -digits, `${a} ≈ ${b}`);
const deg = (r: number) => (r * 180) / Math.PI;
const circleNode = (): PathPoint[] => {
  const n = { id: 'c', type: 'ellipse', name: 'c', geom: { cx: 0, cy: 0, rx: 50, ry: 50 }, tracks: {}, anchor: { x: 0, y: 0 } } as unknown as SceneNode;
  ensureEditablePoints(n);
  return n.geom.points!;
};
/** Line (0,0)→(100,0), then a quarter arc down to (150,50), then a line down to (150,150). */
const lineArcLine = (): PathPoint[] => {
  const h = arcHandles({ x: 100, y: 0 }, { x: 150, y: 50 }, Math.PI / 2)!;
  return [{ x: 0, y: 0 }, { x: 100, y: 0, out: h.out }, { x: 150, y: 50, in: h.in }, { x: 150, y: 150 }];
};
const onCircle = (pts: PathPoint[], i: number) => {
  const a = segmentArc(pts, i);
  assert.ok(a);
  return a!;
};

describe('arc detection', () => {
  it('sees the four quarter arcs of a circle, and lines', () => {
    const pts = circleNode();
    for (let i = 0; i < 4; i++) {
      const a = onCircle(pts, i);
      close(a.r, 50, 0);
      close(Math.abs(deg(a.sweep)), 90, 0);
    }
    const l = lineArcLine();
    assert.equal(segmentArc(l, 0)!.sweep, 0);
    close(deg(segmentArc(l, 1)!.sweep), 90, 1);
    close(segmentArc(l, 1)!.center!.y, 50, 1);
  });
  it('does not call a free curve an arc', () => {
    const pts: PathPoint[] = [{ x: 0, y: 0, out: { x: 10, y: 40 } }, { x: 100, y: 0, in: { x: 60, y: -30 } }];
    assert.equal(segmentArc(pts, 0), null);
  });
  it('joins same-circle neighbours into one run, but never a whole loop', () => {
    const c = circleNode();
    assert.equal(arcRun(c, true, 0)!.count, 1);
    const open = c.slice(0, 3); // three points, two quarter arcs
    const r = arcRun(open, false, 1)!;
    assert.equal(r.first, 0);
    assert.equal(r.count, 2);
    close(Math.abs(deg(r.info.sweep)), 180, 0);
    // A stop point splits the run.
    assert.equal(arcRun(open, false, 1, new Set([1]))!.count, 1);
  });
});

describe('moving points keeps arcs round', () => {
  it('stays tangent to the line it joins at the fixed end', () => {
    const o = lineArcLine();
    const moved = o.map((p) => ({ ...p }));
    moved[2] = { ...moved[2], x: 180, y: 70 }; // drag the arc's end
    const r = reshapeArcs(o, moved, false, [2]);
    const a = onCircle(r, 1);
    // Still leaves (100,0) horizontally: the centre is straight below the start.
    close(a.center!.x, 100, 1);
    close(r[1].out!.y, 0, 2);
  });
  it('keeps the bend when the fixed end was a corner', () => {
    const o: PathPoint[] = [{ x: 0, y: 0 }, ...lineArcLine().slice(1, 3)].map((p, i) => (i === 0 ? { x: 100, y: -60 } : p));
    // Points: corner at (100,-60) → (100,0) straight down, then the arc: a corner at (100,0).
    const moved = o.map((p) => ({ ...p }));
    moved[2] = { ...moved[2], x: 200, y: 0 };
    const r = reshapeArcs(o, moved, false, [2]);
    close(Math.abs(deg(onCircle(r, 1).sweep)), 90, 1);
  });
  it('moves a whole selected arc unchanged', () => {
    const o = lineArcLine();
    const moved = o.map((p, i) => (i === 1 || i === 2 ? { ...p, x: p.x + 10, y: p.y + 5, in: p.in && { x: p.in.x + 10, y: p.in.y + 5 }, out: p.out && { x: p.out.x + 10, y: p.out.y + 5 } } : { ...p }));
    const r = reshapeArcs(o, moved, false, [1, 2]);
    close(onCircle(r, 1).r, 50, 1);
  });
  it('reshapes a same-circle run as one arc, moving its inner points along', () => {
    const c = circleNode();
    const open = c.slice(0, 3);
    const moved = open.map((p) => ({ ...p }));
    moved[2] = { ...moved[2], x: -70 };
    const r = reshapeArcs(open, moved, false, [2]);
    const a0 = onCircle(r, 0), a1 = onCircle(r, 1);
    close(a0.r, a1.r, 1);
    close(a0.center!.x, a1.center!.x, 1);
  });
  it('dragging a point inside an arc keeps one arc through it', () => {
    const open = circleNode().slice(0, 3); // (50,0) → (0,50) → (-50,0)
    const moved = open.map((p) => ({ ...p }));
    moved[1] = { ...moved[1], x: 10, y: 80 };
    const r = reshapeArcs(open, moved, false, [1]);
    const a0 = onCircle(r, 0), a1 = onCircle(r, 1);
    close(a0.r, a1.r, 1);
    close(a0.center!.y, a1.center!.y, 1);
    assert.deepEqual([r[1].x, r[1].y], [10, 80]);
  });
  it('a smooth moved point keeps its other handle in line', () => {
    // Arc into a free curve through a smooth point.
    const h = arcHandles({ x: 0, y: 0 }, { x: 50, y: 50 }, Math.PI / 2)!;
    const o: PathPoint[] = [{ x: 0, y: 0, out: h.out }, { x: 50, y: 50, in: h.in, out: { x: 50, y: 80 } }, { x: 0, y: 120, in: { x: 30, y: 120 } }];
    // The arc ends going straight down at (50,50); the curve's handle continues down. Drag (50,50) right.
    const moved = o.map((p) => ({ ...p }));
    moved[1] = { x: 80, y: 50, in: { x: h.in.x + 30, y: h.in.y }, out: { x: 80, y: 80 } };
    // The first point is a corner (open start), so the arc keeps its bend; the curve handle follows.
    const r = reshapeArcs(o, moved, false, [1]);
    const tin = { x: r[1].x - r[1].in!.x, y: r[1].y - r[1].in!.y };
    const tout = { x: r[1].out!.x - r[1].x, y: r[1].out!.y - r[1].y };
    assert.ok(Math.abs(tin.x * tout.y - tin.y * tout.x) / Math.hypot(tin.x, tin.y) / Math.hypot(tout.x, tout.y) < 0.01);
  });
});

describe('bending', () => {
  it('finds the sweep through a point', () => {
    close(deg(sweepThrough({ x: 0, y: 0 }, { x: 50, y: -50 }, { x: 100, y: 0 })), 180, 3);
    close(deg(sweepThrough({ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 })), -180, 3);
    assert.equal(sweepThrough({ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }), 0);
  });
  it('bends a line into an arc through the pointer, splitting big ones', () => {
    const pts: PathPoint[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const q = { x: 50, y: -50 };
    const out = bendRun(pts, { first: 0, count: 1 }, sweepThrough(pts[0], q, pts[1]));
    assert.equal(out.length, 4); // a half circle is two pieces
    const a = onCircle(out, 0), b = onCircle(out, 1);
    close(a.r, 50, 1);
    close(b.center!.x, 50, 1);
    close(out[1].x, 50, 1);
    close(out[1].y, -50, 1);
    // And straight again.
    const back = bendRun(out, arcRun(out, false, 0)!, 0);
    assert.equal(back.length, 3);
    assert.equal(segmentArc(back, 0)!.sweep, 0);
  });
  it('offers tangent snaps to the neighbouring lines', () => {
    const pts: PathPoint[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 150, y: 50 }, { x: 150, y: 150 }];
    const s = bendSnaps(pts, false, { first: 1, count: 1 });
    assert.deepEqual(s.map((x) => Math.round(deg(x.sweep))), [0, 90, 90]);
  });
});

describe('importing SVG arcs', () => {
  it('turns A commands into editable arc segments', async () => {
    const { parsePathData } = await import('./pathPoints');
    const r = parsePathData('M0 0 A50 50 0 0 1 100 0 L100 100 a 25 25 0 1 1 -50 0 Z')!;
    assert.ok(r);
    // Half circle (2 pieces), line, then a large arc of a half circle (2 pieces), close.
    assert.equal(r.points.length, 6);
    close(r.points[1].x, 50, 1);
    close(r.points[1].y, -50, 1);
    close(segmentArc(r.points, 0)!.r, 50, 1);
    close(segmentArc(r.points, 3)!.r, 25, 1);
    assert.equal(r.closed, true);
    // A radius scaled up when too small to reach, like browsers do.
    const s = parsePathData('M0 0 A10 10 0 0 0 100 0')!;
    close(segmentArc(s.points, 0)!.r, 50, 1);
  });
});
