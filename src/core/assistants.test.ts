import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcPoints, nearestAssistant, projectOnto, strokeAlong } from './assistants';
import type { Assistant, Vec } from './types';
import { parseProject, serializeProject } from './projectFile';
import { emptyProject } from './sample';
import { staticSvg } from './svgExport';

const ruler: Assistant = { id: 'r', kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 100 } };
const ring: Assistant = { id: 'c', kind: 'circle', a: { x: 200, y: 200 }, b: { x: 250, y: 200 } };

test('assistants: points project onto an infinite ruler, even past its two points', () => {
  const q = projectOnto(ruler, { x: 300, y: 260 });
  assert.ok(Math.abs(q.x - 280) < 1e-9 && Math.abs(q.y - 280) < 1e-9);
});

test('assistants: points project onto a circle', () => {
  const q = projectOnto(ring, { x: 200, y: 100 });
  assert.deepEqual({ x: Math.round(q.x), y: Math.round(q.y) }, { x: 200, y: 150 });
});

test('assistants: the nearest one within reach is picked', () => {
  assert.equal(nearestAssistant([ruler, ring], { x: 205, y: 152 }, 20)?.id, 'c');
  assert.equal(nearestAssistant([ruler, ring], { x: 50, y: 55 }, 20)?.id, 'r');
  assert.equal(nearestAssistant([ruler, ring], { x: 600, y: 0 }, 20), null);
});

test('assistants: a stroke along a ruler becomes one straight line', () => {
  const s = [{ x: 10, y: 10 }, { x: 40, y: 40 }, { x: 90, y: 90 }].map((p) => projectOnto(ruler, p));
  const r = strokeAlong(ruler, s)!;
  assert.equal(r.points.length, 2);
  assert.equal(r.closed, false);
});

test('assistants: a quarter stroke on a circle becomes an exact arc; a full lap a closed circle', () => {
  const lap = (to: number) => Array.from({ length: 60 }, (_, i) => { const a = (i / 59) * to; return { x: 200 + 50 * Math.cos(a), y: 200 + 50 * Math.sin(a) }; });
  const quarter = strokeAlong(ring, lap(Math.PI / 2))!;
  assert.equal(quarter.closed, false);
  assert.equal(quarter.points.length, 2);
  const end = quarter.points[1];
  assert.ok(Math.abs(end.x - 200) < 0.01 && Math.abs(end.y - 250) < 0.01);
  const full = strokeAlong(ring, lap(Math.PI * 2 * 0.98))!;
  assert.equal(full.closed, true);
  assert.equal(full.points.length, 4);
});

test('assistants: Bézier arc stays on the circle', () => {
  const pts = arcPoints({ x: 0, y: 0 }, 100, 0, Math.PI / 2);
  // Midpoint of the cubic.
  const [p0, p1] = pts;
  const m = { x: (p0.x + 3 * p0.out!.x + 3 * p1.in!.x + p1.x) / 8, y: (p0.y + 3 * p0.out!.y + 3 * p1.in!.y + p1.y) / 8 };
  assert.ok(Math.abs(Math.hypot(m.x, m.y) - 100) < 0.1);
});

test('assistants: kept in project files, never exported', () => {
  const p = { ...emptyProject(), assistants: [ruler, ring] };
  const back = parseProject(serializeProject(p));
  assert.equal(back.assistants?.length, 2);
  const bad = parseProject(JSON.stringify({ ...p, assistants: [ruler, { id: 'x', kind: 'spiral', a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }] }));
  assert.equal(bad.assistants?.length, 1);
  assert.ok(!staticSvg(back, 0).includes('assist'));
});

import { assistTracker, assistedPath, intersections } from './assistants';
import type { AssistedPoint } from './assistants';

test('assistants: crossings of rulers and circles', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const v: Assistant = { id: 'v', kind: 'line', a: { x: 50, y: 0 }, b: { x: 50, y: 10 } };
  assert.deepEqual(intersections(h, v).map((p) => [Math.round(p.x), Math.round(p.y)]), [[50, 100]]);
  const c: Assistant = { id: 'c', kind: 'circle', a: { x: 50, y: 100 }, b: { x: 80, y: 100 } };
  assert.deepEqual(intersections(h, c).map((p) => Math.round(p.x)).sort((a, b) => a - b), [20, 80]);
  const c2: Assistant = { id: 'c2', kind: 'circle', a: { x: 100, y: 100 }, b: { x: 130, y: 100 } };
  assert.equal(intersections(c, c2).length, 2);
});

const run = (active: Assistant | null, path: { x: number; y: number }[], freeAt?: (i: number) => boolean) => {
  const t = assistTracker(active, path[0], 1);
  const out: AssistedPoint[] = [];
  path.forEach((q, i) => out.push(...t.push(q, freeAt?.(i))));
  return { pts: out, guide: t.guide };
};
const smooth = (pts: { x: number; y: number }[]) => pts.map((p) => ({ x: p.x, y: p.y }));

test('assistants: only the active one is followed (no hand-over to another)', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  // Along h to x=200, then up a vertical line through x=200 (another assistant there would not catch).
  const path = [...Array.from({ length: 40 }, (_, i) => ({ x: 20 + i * 5, y: 100 + (i % 2) })), ...Array.from({ length: 30 }, (_, i) => ({ x: 201, y: 95 - i * 5 }))];
  const { pts } = run(h, path);
  assert.ok(pts.some((p) => p.as === 'h'));
  assert.ok(pts.slice(-10).every((p) => p.as === null));
});

test('assistants: moving away lets go, running along it again picks it up', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 100 })),
    ...Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 2, y: 100 + i * 5 })), // away, down to y=200
    ...Array.from({ length: 20 }, (_, i) => ({ x: 140 + i * 2, y: 200 - i * 5 })), // back up to the ruler
    ...Array.from({ length: 30 }, (_, i) => ({ x: 180 + i * 5, y: 101 })),
  ];
  const { pts, guide } = run(h, path);
  const tags = pts.map((p) => p.as ?? 'free').filter((t, i, a) => i === 0 || a[i - 1] !== t);
  assert.deepEqual(tags, ['h', 'free', 'h']);
  const res = assistedPath([pts], [guide!], smooth)!;
  assert.ok(res.points[0].y === 100 && res.points[res.points.length - 1].y === 100);
});

test('assistants: a stroke starting far from a ruler is free', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const { pts } = run(h, Array.from({ length: 10 }, (_, i) => ({ x: i * 5, y: 400 })));
  assert.ok(pts.every((p) => p.as === null));
});

test('assistants: no active assistant draws freely', () => {
  const { pts, guide } = run(null, Array.from({ length: 10 }, (_, i) => ({ x: i * 5, y: 400 })));
  assert.equal(guide, null);
  assert.ok(pts.every((p) => p.as === null));
});

test('assistants: ⌘/Ctrl mid-stroke draws freely', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = Array.from({ length: 30 }, (_, i) => ({ x: i * 5, y: 100 + (i > 15 ? 4 : 0) }));
  const { pts } = run(h, path, (i) => i > 15);
  assert.ok(pts.slice(-5).every((p) => p.as === null));
});

test('assistants: crossing a ruler while drawing freely does not catch it', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = Array.from({ length: 60 }, (_, i) => ({ x: 300, y: i * 4 })); // straight down across it, far from where it starts
  const t = assistTracker(h, { x: 300, y: 0 }, 1);
  const pts = path.flatMap((q) => t.push(q));
  assert.ok(pts.every((p) => p.as === null));
});

test('assistants: letting go trims the part where the pen had already drifted off', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 100 })),
    ...Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 3, y: 100 + i * 3 })), // diagonal away
  ];
  const { pts, guide } = run(h, path);
  const res = assistedPath([pts], [guide!], smooth)!;
  // The straight part ends near x=100 (where the pen turned), not where it let go (~x=125).
  const bend = res.points.find((p) => p.y === 100 && p.x > 50)!;
  assert.ok(bend.x <= 106, `straight part ends at ${bend.x}`);
});

// ---------- Parallel and concentric ----------

import { guideFor } from './assistants';

test('assistants: a parallel assistant guides along the line through the stroke start', () => {
  const par: Assistant = { id: 'p', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 10, y: 10 } };
  const g = guideFor(par, { x: 100, y: 0 })!;
  assert.equal(g.kind, 'line');
  assert.equal(g.id, 'p');
  const q = projectOnto(g, { x: 150, y: 60 });
  assert.ok(Math.abs((q.y - 0) - (q.x - 100)) < 1e-9, 'stays on the 45° line through (100, 0)');
  // Far from the direction line, wobbling: the whole stroke stays on its own parallel.
  const path = Array.from({ length: 30 }, (_, i) => ({ x: 400 + i * 6, y: 50 + i * 6 + (i % 3) * 8 }));
  const { pts, guide } = run(par, path);
  assert.ok(pts.every((p) => p.as === 'p'));
  const res = assistedPath([pts], [guide!], smooth)!;
  assert.equal(res.points.length, 2);
  const [a, b] = res.points;
  assert.ok(Math.abs((b.y - a.y) - (b.x - a.x)) < 0.05, JSON.stringify(res.points));
  assert.deepEqual([a.x, a.y], [400, 50]);
});

test('assistants: a concentric assistant guides along the circle round its centre through the start', () => {
  const con: Assistant = { id: 'c', kind: 'concentric', a: { x: 0, y: 0 }, b: { x: 20, y: 0 } };
  assert.equal(guideFor(con, { x: 0, y: 0 }), null, 'no circle from the centre itself');
  const path = Array.from({ length: 64 }, (_, i) => {
    const a = (i / 63) * Math.PI * 2;
    const r = 100 + (i % 4) * 3; // wobbly hand
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  const { pts, guide } = run(con, path);
  assert.equal(guide!.kind, 'circle');
  assert.ok(pts.every((p) => p.as === 'c' && Math.abs(Math.hypot(p.x, p.y) - 100) < 1e-6));
  const res = assistedPath([pts], [guide!], smooth)!;
  assert.equal(res.closed, true);
});

test('assistants: ⌘/Ctrl lets go of a parallel assistant too', () => {
  const par: Assistant = { id: 'p', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } };
  const path = Array.from({ length: 30 }, (_, i) => ({ x: i * 5, y: 300 + (i > 15 ? 40 : 0) }));
  const { pts } = run(par, path, (i) => i > 15);
  assert.ok(pts.slice(0, 10).every((p) => p.as === 'p'));
  assert.ok(pts.slice(-5).every((p) => p.as === null));
});

test('assistants: parallel and concentric kinds survive project files', () => {
  const p = parseProject(JSON.stringify({ ...emptyProject(), assistants: [
    { id: 'p', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 1, y: 1 } },
    { id: 'c', kind: 'concentric', a: { x: 0, y: 0 }, b: { x: 1, y: 1 } },
    { id: 'x', kind: 'spiral', a: { x: 0, y: 0 }, b: { x: 1, y: 1 } },
  ] }));
  assert.deepEqual(p.assistants?.map((a) => a.kind), ['parallel', 'concentric']);
});

// ---------- Switching the active assistant mid-stroke (keys 1–9 / 0 while drawing) ----------

/** Runs a stroke; `activeAt(i)` is the assistant active at sample i (undefined: unchanged). */
const runSwitching = (first: Assistant | null, path: Vec[], activeAt: (i: number) => Assistant | null | undefined) => {
  const t = assistTracker(first, path[0], 1);
  const out: AssistedPoint[] = [];
  path.forEach((q, i) => out.push(...t.push(q, false, activeAt(i))));
  return { pts: out, guides: t.guides };
};

test('assistants: switching to a parallel assistant mid-stroke turns there, with a sharp corner', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const up: Assistant = { id: 'up', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 0, y: 10 } };
  const path = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 100 + (i % 2) })),
    ...Array.from({ length: 20 }, (_, i) => ({ x: 97 + (i % 3), y: 105 + i * 5 })),
  ];
  const { pts, guides } = runSwitching(h, path, (i) => (i >= 20 ? up : undefined));
  const res = assistedPath([pts], guides, smooth)!;
  assert.equal(res.points.length, 3, JSON.stringify(res.points));
  assert.deepEqual([res.points[1].x, res.points[1].y], [95, 100]); // where it was on the ruler
  assert.equal(res.points[2].x, 95, 'then straight down from the corner');
});

test('assistants: switching between crossing rulers puts the corner on the crossing', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const v: Assistant = { id: 'v', kind: 'line', a: { x: 200, y: 0 }, b: { x: 200, y: 10 } };
  const path = [
    ...Array.from({ length: 39 }, (_, i) => ({ x: 10 + i * 5, y: 100 })),
    ...Array.from({ length: 20 }, (_, i) => ({ x: 201, y: 98 - i * 5 })),
  ];
  const { pts, guides } = runSwitching(h, path, (i) => (i >= 39 ? v : undefined));
  const res = assistedPath([pts], guides, smooth)!;
  assert.equal(res.points.length, 3, JSON.stringify(res.points));
  assert.deepEqual([res.points[1].x, res.points[1].y], [200, 100]);
});

test('assistants: 0 mid-stroke lets go at once; picking one again follows it', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = Array.from({ length: 30 }, (_, i) => ({ x: i * 5, y: 100 + (i >= 10 && i < 20 ? 3 : 0) }));
  const { pts } = runSwitching(h, path, (i) => (i === 10 ? null : i === 20 ? h : undefined));
  const tags = pts.map((p) => p.as ?? 'free').filter((t, i, a) => i === 0 || a[i - 1] !== t);
  assert.deepEqual(tags, ['h', 'free', 'h']);
  // Free between 10 and 20: the pen's own position (y = 103) is kept.
  assert.ok(pts.some((p) => p.as === null && p.y === 103));
});

test('assistants: the same parallel assistant picked twice gives two separate guides', () => {
  const par: Assistant = { id: 'p', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } };
  const up: Assistant = { id: 'up', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 0, y: 10 } };
  // Right, up, right again: a step.
  const path = [
    ...Array.from({ length: 10 }, (_, i) => ({ x: i * 5, y: 100 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 45, y: 95 - i * 5 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 50 + i * 5, y: 50 })),
  ];
  const { pts, guides } = runSwitching(par, path, (i) => (i === 10 ? up : i === 20 ? par : undefined));
  assert.equal(guides.length, 3);
  const res = assistedPath([pts], guides, smooth)!;
  assert.deepEqual(res.points.map((p) => [p.x, p.y]), [[0, 100], [45, 100], [45, 50], [95, 50]]);
});

// ---------- Grid and assistant together ----------

import { gridCrossingOn, snapStrokeEnds } from './assistants';

test('assistants + grid: ends slide along a ruler to a grid line; the line stays on the ruler', () => {
  const diag: Assistant = { id: 'd', kind: 'line', a: { x: 0, y: 5 }, b: { x: 10, y: 15 } }; // y = x + 5
  const q = gridCrossingOn(diag, { x: 37, y: 42 }, 20)!;
  assert.ok(Math.abs(q.y - (q.x + 5)) < 1e-9, 'still on the ruler');
  assert.ok(q.x % 20 === 0 || q.y % 20 === 0, 'on a grid line');
  // A whole stroke along it: first and last move, the result is still one straight line on it.
  const path = Array.from({ length: 20 }, (_, i) => ({ x: 13 + i * 5, y: 18 + i * 5 + (i % 2) }));
  const { pts, guide } = run(diag, path);
  const snapped = snapStrokeEnds([pts], [guide!], 20);
  const res = assistedPath(snapped, [guide!], smooth)!;
  assert.equal(res.points.length, 2);
  for (const p of res.points) {
    assert.ok(Math.abs(p.y - (p.x + 5)) < 0.01, JSON.stringify(p));
    assert.ok(p.x % 20 === 0 || p.y % 20 === 0, JSON.stringify(p));
  }
});

test('assistants + grid: an arc keeps its circle, its ends on grid lines', () => {
  const ring: Assistant = { id: 'c', kind: 'circle', a: { x: 100, y: 100 }, b: { x: 150, y: 100 } };
  const path = Array.from({ length: 30 }, (_, i) => { const t = 0.2 + (i / 29) * 1.2; return { x: 100 + Math.cos(t) * 51, y: 100 + Math.sin(t) * 51 }; });
  const { pts, guide } = run(ring, path);
  const res = assistedPath(snapStrokeEnds([pts], [guide!], 20), [guide!], smooth)!;
  const ends = [res.points[0], res.points[res.points.length - 1]];
  for (const p of ends) {
    assert.ok(Math.abs(Math.hypot(p.x - 100, p.y - 100) - 50) < 0.02, JSON.stringify(p));
    assert.ok(Math.abs(p.x % 20) < 0.01 || Math.abs(p.y % 20) < 0.01, JSON.stringify(p));
  }
});

test('assistants + grid: a parallel stroke started on a grid point; a free end goes to a grid point', () => {
  const par: Assistant = { id: 'p', kind: 'parallel', a: { x: 0, y: 0 }, b: { x: 10, y: 10 } };
  const start = { x: 40, y: 60 }; // the grid point nearest where the pen went down
  const t = assistTracker(par, start, 1);
  const path = Array.from({ length: 15 }, (_, i) => ({ x: 43 + i * 5, y: 58 + i * 5 }));
  const pts = path.flatMap((q, i) => t.push(q, i >= 10)); // ⌘ from sample 10: free end
  const res = assistedPath(snapStrokeEnds([pts], t.guides, 20, start), t.guides, smooth)!;
  assert.deepEqual([res.points[0].x, res.points[0].y], [40, 60]);
  const end = res.points[res.points.length - 1];
  assert.deepEqual([end.x % 20, end.y % 20], [0, 0]);
});

// ---------- Vanishing point ----------

test('assistants: a vanishing point guides along the line from it through the stroke start', () => {
  const vp: Assistant = { id: 'v', kind: 'vanishing', a: { x: 500, y: 100 }, b: { x: 600, y: 100 } };
  assert.equal(guideFor(vp, { x: 500, y: 100 }), null, 'no line from the point itself');
  const g = guideFor(vp, { x: 100, y: 300 })!;
  assert.equal(g.kind, 'line');
  assert.equal(g.id, 'v');
  // A wobbly stroke heading roughly towards the point stays on the ray through its start.
  const path = Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 8, y: 300 - i * 4 + (i % 3) * 5 }));
  const { pts, guide } = run(vp, path);
  assert.ok(pts.every((p) => p.as === 'v'));
  const res = assistedPath([pts], [guide!], smooth)!;
  assert.equal(res.points.length, 2);
  const [a, b] = res.points;
  assert.deepEqual([a.x, a.y], [100, 300]);
  // Start, end and the vanishing point are on one line.
  const cross = (b.x - a.x) * (vp.a.y - a.y) - (b.y - a.y) * (vp.a.x - a.x);
  assert.ok(Math.abs(cross) / Math.hypot(b.x - a.x, b.y - a.y) < 0.05, JSON.stringify(res.points));
});

test('assistants: two strokes from different places both head for the vanishing point', () => {
  const vp: Assistant = { id: 'v', kind: 'vanishing', a: { x: 0, y: 0 }, b: { x: 100, y: 0 } };
  for (const start of [{ x: -300, y: 200 }, { x: 250, y: -150 }]) {
    const g = guideFor(vp, start)!;
    const q = projectOnto(g, { x: start.x / 2 + 7, y: start.y / 2 - 5 });
    // q is on the line through the origin and start.
    assert.ok(Math.abs(q.x * start.y - q.y * start.x) < 1e-6);
  }
});

test('assistants: vanishing points survive project files', () => {
  const p = parseProject(JSON.stringify({ ...emptyProject(), assistants: [
    { id: 'v', kind: 'vanishing', a: { x: 0, y: 0 }, b: { x: 1, y: 0 } },
  ] }));
  assert.deepEqual(p.assistants?.map((a) => a.kind), ['vanishing']);
});
