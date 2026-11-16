import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcPoints, nearestAssistant, projectOnto, strokeAlong } from './assistants';
import type { Assistant } from './types';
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

const run = (list: Assistant[], path: { x: number; y: number }[], freeAt?: (i: number) => boolean) => {
  const t = assistTracker(list, path[0], 1);
  const out: AssistedPoint[] = [];
  path.forEach((q, i) => out.push(...t.push(q, freeAt?.(i))));
  return out;
};
const smooth = (pts: { x: number; y: number }[]) => pts.map((p) => ({ x: p.x, y: p.y }));

test('assistants: a stroke hands over from one ruler to a crossing one at the crossing', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const v: Assistant = { id: 'v', kind: 'line', a: { x: 200, y: 0 }, b: { x: 200, y: 10 } };
  // Along h to near x=200, then up along v.
  const path = [...Array.from({ length: 40 }, (_, i) => ({ x: 20 + i * 5, y: 100 + (i % 2) })), ...Array.from({ length: 30 }, (_, i) => ({ x: 201, y: 95 - i * 5 }))];
  const pts = run([h, v], path);
  assert.ok(pts.some((p) => p.as === 'h') && pts.some((p) => p.as === 'v'));
  const res = assistedPath([pts], [h, v], smooth)!;
  assert.equal(res.points.length, 3, JSON.stringify(res.points));
  assert.deepEqual([res.points[1].x, res.points[1].y], [200, 100]);
  assert.equal(res.points[2].x, 200);
});

test('assistants: moving away lets go, running along another picks it up', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const low: Assistant = { id: 'low', kind: 'line', a: { x: 0, y: 300 }, b: { x: 10, y: 300 } };
  const path = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 100 })),
    ...Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 2, y: 100 + i * 5 })), // free, down to y=300
    ...Array.from({ length: 30 }, (_, i) => ({ x: 180 + i * 5, y: 302 })),
  ];
  const pts = run([h, low], path);
  const tags = [...new Set(pts.map((p) => p.as ?? 'free'))];
  assert.deepEqual(tags, ['h', 'free', 'low']);
  const res = assistedPath([pts], [h, low], smooth)!;
  assert.ok(res.points[0].y === 100 && res.points[res.points.length - 1].y === 300);
});

test('assistants: ⌘/Ctrl mid-stroke draws freely', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = Array.from({ length: 30 }, (_, i) => ({ x: i * 5, y: 100 + (i > 15 ? 4 : 0) }));
  const pts = run([h], path, (i) => i > 15);
  assert.ok(pts.slice(-5).every((p) => p.as === null));
});

test('assistants: crossing a ruler while drawing freely does not catch it', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = Array.from({ length: 60 }, (_, i) => ({ x: 300, y: i * 4 })); // straight down across it, far from where it starts
  const t = assistTracker([h], { x: 300, y: 0 }, 1);
  const pts = path.flatMap((q) => t.push(q));
  assert.ok(pts.every((p) => p.as === null));
});

test('assistants: letting go trims the part where the pen had already drifted off', () => {
  const h: Assistant = { id: 'h', kind: 'line', a: { x: 0, y: 100 }, b: { x: 10, y: 100 } };
  const path = [
    ...Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: 100 })),
    ...Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 3, y: 100 + i * 3 })), // diagonal away
  ];
  const pts = run([h], path);
  const res = assistedPath([pts], [h], smooth)!;
  // The straight part ends near x=100 (where the pen turned), not where it let go (~x=125).
  const bend = res.points.find((p) => p.y === 100 && p.x > 50)!;
  assert.ok(bend.x <= 106, `straight part ends at ${bend.x}`);
});
