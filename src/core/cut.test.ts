import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgePieces, evenOddPieces, inkPieces, lineGaps, overlapGroups, ringBox } from './bridges';
import { lineFaces } from './arrangement';
import { gapPath } from './polish/cutScripts';
import { HERSHEY } from './plot/hersheyData';
import { hersheyLines } from './polish/plotScripts';
import { applyResult } from './polish/targets';
import { flatten, parsePathD } from './flatten';
import { pointsToD } from './pathPoints';
import { pointInRing, ringArea } from './arrangement';
import { stencilHas, stencilLetters, stencilMissing } from './plot/stencil';
import { STENCIL_GLYPHS, STENCIL_UNITS } from './plot/stencilData';
import { polishScript } from './polish';
import type { PolishTarget } from './polish';
import { DEFAULT_PLOT, planPlot, plotDxf } from './plot/plot';
import { emptyProject } from './sample';
import { makeText, pathNode } from './shapes';
import type { PathPoint, Vec } from './types';

const P = (x: number, y: number): PathPoint => ({ x, y });
const EVERYWHERE = { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] };
const sq = (x: number, y: number, s: number): Vec[] => [P(x, y), P(x + s, y), P(x + s, y + s), P(x, y + s)];
const circle = (cx: number, cy: number, r: number, n = 48): Vec[] => Array.from({ length: n }, (_, i) => P(cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)));
const filled = (id: string, points: PathPoint[], fill: string, order: number): PolishTarget => ({
  id, shape: { points, closed: true }, filled: true, stroked: false, styleKey: fill, order, style: { fill, stroke: 'none', strokeWidth: 0 },
});

test('stencil font: letters, digits, punctuation, Hungarian ő ű Ő Ű; accents fall back to the base letter', () => {
  for (let c = 33; c <= 126; c++) {
    const ch = String.fromCharCode(c);
    assert.equal(!!STENCIL_GLYPHS[ch], !'#^_{}~'.includes(ch), ch); // the font has no # ^ _ { } ~
  }
  assert.equal(stencilMissing('a#b~ ✓'), '#~✓');
  for (const ch of 'őűŐŰáéíóöúü') assert.ok(STENCIL_GLYPHS[ch], ch);
  assert.ok(stencilHas('ŕ'), 'accented letters use their base letter');
  assert.ok(!stencilHas('✓'));
});

test('stencil letters: closed outlines on the baseline, sized by the font size, aligned by the anchor', () => {
  const letters = stencilLetters('OH', 100, 0, 'start', 10, 200);
  assert.equal(letters.length, 2);
  assert.equal(letters[0].length, 2, 'a stencil O is two halves');
  const pts = letters.flat().flatMap((s) => s.points);
  assert.ok(letters.flat().every((s) => s.closed && s.points.length >= 3));
  assert.ok(letters[0].some((s) => s.points.some((p) => p.out || p.in)), 'the O keeps its curves');
  assert.ok(pts.every((p) => p.y <= 200 + 2 && p.y >= 200 - 100), 'between the baseline and one em up');
  assert.ok(Math.min(...pts.map((p) => p.x)) >= 10);
  const adv = (STENCIL_GLYPHS.O[0] + STENCIL_GLYPHS.H[0]) * (100 / STENCIL_UNITS);
  const mid = stencilLetters('OH', 100, 0, 'middle', 10, 200).flat().flatMap((s) => s.points);
  assert.ok(Math.min(...mid.map((p) => p.x)) >= 10 - adv / 2 - 1e-6 && Math.max(...mid.map((p) => p.x)) <= 10 + adv / 2 + 1e-6, 'centred on x');
  // No letter of the stencil alphabet has a hole: no contour lies inside another.
  for (const l of stencilLetters('ABDOPQRabdegopq0689', 100, 0, 'start', 0, 0)) {
    const rings = l.map((s) => s.points as Vec[]);
    assert.ok(!rings.some((r, i) => rings.some((o, j) => j !== i && pointInRing(r[0], o) && pointInRing(r[Math.floor(r.length / 2)], o))));
  }
});

test('bridges: a square ring opens with one bridge, splits in two with two, and a B loses both holes', () => {
  const ring = evenOddPieces([sq(0, 0, 100), sq(30, 30, 40)]);
  assert.deepEqual(ring.map((p) => p.holes.length), [1]);
  const one = bridgePieces(ring, 4, false);
  assert.equal(one.bridges, 1);
  assert.deepEqual(one.pieces.map((p) => p.holes.length), [0]);
  const area = (ps: { outer: Vec[] }[]) => ps.reduce((a, p) => a + Math.abs(ringArea(p.outer)), 0);
  assert.ok(Math.abs(area(one.pieces) - (100 * 100 - 40 * 40 - 30 * 4)) < 1, `a 4 wide bridge across the 30 thick wall: ${area(one.pieces)}`);
  const two = bridgePieces(ring, 4, true);
  assert.equal(two.pieces.length, 2);
  assert.ok(two.pieces.every((p) => !p.holes.length));
  const B = evenOddPieces([sq(0, 0, 100), [P(20, 10), P(80, 10), P(80, 40), P(20, 40)], [P(20, 55), P(80, 55), P(80, 90), P(20, 90)]]);
  assert.deepEqual(B.map((p) => p.holes.length), [2]);
  assert.ok(bridgePieces(B, 3, false).pieces.every((p) => !p.holes.length));
});

test('bridges: holes painted in the background colour count, and a dot in the middle stays its own piece', () => {
  const ink = inkPieces([
    { id: 'a', ring: circle(50, 50, 40), ink: '#000000' },
    { id: 'b', ring: circle(50, 50, 20), ink: null },
    { id: 'c', ring: circle(50, 50, 6), ink: '#000000' },
  ]);
  assert.equal(ink.length, 1);
  assert.equal(ink[0].from, 'c', 'styled like the front-most shape in that colour');
  assert.deepEqual(ink[0].pieces.map((p) => p.holes.length).sort(), [0, 1]);
  const done = bridgePieces(ink[0].pieces, 3, true);
  assert.equal(done.pieces.length, 3);
  assert.ok(done.pieces.every((p) => !p.holes.length));
  assert.equal(overlapGroups([sq(0, 0, 10), sq(5, 5, 10), sq(50, 50, 5)], ringBox).length, 2);
});

test('Add bridges script: replaces a ring drawn as two stacked shapes with hole-free pieces, only where the lasso says', () => {
  const s = polishScript('bridges')!;
  const targets = [filled('outer', sq(0, 0, 100) as PathPoint[], '#112233', 1), filled('inner', sq(30, 30, 40) as PathPoint[], '#ffffff', 2), filled('alone', sq(200, 0, 50) as PathPoint[], '#112233', 3)];
  const r = s.run({ lasso: EVERYWHERE, targets, values: { width: 4, two: true }, unit: 1, background: '#fff' });
  assert.deepEqual(r.removed.sort(), ['inner', 'outer']);
  assert.equal(r.added.length, 2);
  assert.ok(r.added.every((a) => a.from === 'outer' && a.style?.fill === '#112233' && a.shape.closed));
  assert.ok(r.added.every((a) => !pointInRing(P(50, 50), a.shape.points)), 'the hole stays empty');
  assert.equal(r.count, 2);
  // A lasso away from the hole leaves it alone; a lone shape never changes.
  const away = { add: [sq(150, 150, 20)], sub: [] };
  assert.deepEqual(s.run({ lasso: away, targets, values: { width: 4 }, unit: 1 }).removed, []);
  const none = s.run({ lasso: EVERYWHERE, targets: [targets[2]], values: {}, unit: 1 });
  assert.equal(none.added.length, 0);
  assert.match(none.note ?? '', /Nothing closed off/);
});

test('Cutout text script: text becomes filled stencil letters in its colour, grouped where the text was', () => {
  const t: PolishTarget = {
    id: 'tx', kind: 'text', shape: { points: [], closed: false }, filled: true, stroked: false, styleKey: 'k', order: 1,
    style: { fill: '#aa0000', stroke: 'none', strokeWidth: 0 },
    text: { content: 'Bő#', size: 60, letterSpacing: 0, anchor: 'start', x: 0, y: 0, world: [1, 0, 0, 1, 100, 200] },
  };
  const r = polishScript('cutout')!.run({ lasso: EVERYWHERE, targets: [t], values: {}, unit: 1 });
  assert.deepEqual(r.removed, ['tx']);
  assert.match(r.note ?? '', /Left out \(not in the stencil font\): #/);
  assert.ok(r.added.length >= 4);
  assert.ok(r.added.every((a) => a.group === 'text:tx' && a.style?.fill === '#aa0000' && a.style.stroke === 'none' && a.shape.closed));
  const xs = r.added.flatMap((a) => a.shape.points.map((p) => p.x)), ys = r.added.flatMap((a) => a.shape.points.map((p) => p.y));
  assert.ok(Math.min(...xs) >= 100 && Math.max(...ys) <= 201 && Math.min(...ys) >= 200 - 60, 'placed by the text’s matrix, above the baseline');
});

test('plot / cut export: stencil text and bridges end up as closed DXF outlines', () => {
  const p = emptyProject();
  const text = makeText({ x: 100, y: 200 }, 'OK');
  text.base.fill = '#000000';
  p.nodes.push(text);
  const ring = pathNode('ring', sq(300, 100, 100) as PathPoint[], true, { fill: '#000000', stroke: 'none', strokeWidth: 0 });
  const hole = pathNode('hole', sq(330, 130, 40) as PathPoint[], true, { fill: p.background, stroke: 'none', strokeWidth: 0 });
  p.nodes.push(ring, hole);
  const o = { ...DEFAULT_PLOT, format: 'dxf' as const, scale: 'actual' as const, fills: 'outline' as const, hidden: true, text: 'stencil' as const, bridges: { on: true, width: 1, two: true } };
  const plan = planPlot(p, 0, o);
  assert.equal(plan.steps.text, 1);
  assert.equal(plan.steps.bridges, 2);
  const lines = plan.pens.flatMap((x) => x.lines);
  assert.ok(lines.length >= 4 && lines.every((l) => l.closed), `${lines.length} closed outlines`);
  const dxf = plotDxf(plan);
  assert.ok(dxf.includes('POLYLINE') && dxf.trim().endsWith('EOF'));
  // Without bridges the hole is an outline of its own inside the ring.
  const plain = planPlot(p, 0, { ...o, bridges: { ...o.bridges, on: false } });
  assert.equal(plain.steps.bridges, 0);
});

test('single-line fonts: only Sans and Script, and no glyph draws a stroke twice', () => {
  assert.deepEqual(Object.keys(HERSHEY), ['sans', 'script']);
  const strokes = (d: string) => d.split('M').filter((x) => x.trim()).map((x) => { const n = x.replace(/L/g, ' ').trim().split(/[\s,]+/).map(Number); const o: Vec[] = []; for (let i = 0; i + 1 < n.length; i += 2) o.push(P(n[i], n[i + 1])); return o; });
  const near = (p: Vec, s: Vec[]) => s.some((q, i) => i > 0 && (() => { const a = s[i - 1], dx = q.x - a.x, dy = q.y - a.y, l2 = dx * dx + dy * dy, u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0; return Math.hypot(p.x - a.x - dx * u, p.y - a.y - dy * u) < 1.6; })());
  for (const face of ['sans', 'script'] as const) {
    HERSHEY[face].forEach(([, d], i) => {
      const ss = strokes(d).filter((x) => x.length >= 2);
      ss.forEach((st, si) => {
        const pts = st.flatMap((q, k) => (k ? [0.25, 0.5, 0.75, 1].map((f) => P(st[k - 1].x + (q.x - st[k - 1].x) * f, st[k - 1].y + (q.y - st[k - 1].y) * f)) : [q]));
        assert.ok(!pts.every((q) => ss.some((o, oi) => oi !== si && near(q, o))), `${face} ${String.fromCharCode(33 + i)}: stroke ${si} lies along another`);
      });
    });
  }
  // An old choice of the removed Serif face falls back to Sans instead of failing.
  assert.deepEqual(hersheyLines('A', 'serif' as never, 48, 0, 'start', 0, 0), hersheyLines('A', 'sans', 48, 0, 'start', 0, 0));
});

test('line gaps: areas closed off by lines (one loop or strokes meeting round it) get a gap each', () => {
  const box = { pts: sq(0, 0, 100), closed: true };
  assert.equal(lineFaces([box]).faces.length, 1);
  assert.equal(lineGaps([box], 4, false).gaps.length, 1);
  assert.equal(lineGaps([box], 4, true).gaps.length, 2);
  // Two U shapes meeting at their ends close off one area; an open L closes off nothing.
  const u1 = { pts: [P(0, 50), P(0, 0), P(100, 0), P(100, 50)], closed: false }, u2 = { pts: [P(0, 50), P(0, 100), P(100, 100), P(100, 50)], closed: false };
  assert.equal(lineGaps([u1, u2], 4, false).islands, 1);
  assert.equal(lineGaps([{ pts: [P(0, 0), P(0, 50), P(50, 50)], closed: false }], 4, false).islands, 0);
  // An end stopping just short of a line still closes the area (Hershey's A): it gets a real gap.
  const legs = { pts: [P(0, 100), P(50, 0), P(100, 100)], closed: false }, bar = { pts: [P(26, 50), P(74, 50)], closed: false };
  assert.equal(lineGaps([legs, bar], 4, false).islands, 1);
  assert.equal(lineGaps([legs, { pts: [P(35, 50), P(65, 50)], closed: false }], 4, false).islands, 0, 'far short: open');
  // A box with a bar across: two areas, two gaps (one may open into the other).
  const g = lineGaps([box, { pts: [P(0, 50), P(100, 50)], closed: false }], 4, false);
  assert.equal(g.islands, 2);
  assert.equal(g.gaps.length, 2);
});

test('gapPath: a closed outline opens at the gap, an open one splits in two, curves kept', () => {
  const box = { points: sq(0, 0, 100) as PathPoint[], closed: true };
  const [open, ...more] = gapPath(box, [P(50, 0)], 10);
  assert.equal(more.length, 0);
  assert.equal(open.closed, false);
  assert.deepEqual([open.points[0], open.points[open.points.length - 1]].map((q) => [Math.round(q.x), Math.round(q.y)]), [[55, 0], [45, 0]]);
  const line = { points: [P(0, 0), P(100, 0)], closed: false };
  const parts = gapPath(line, [P(30, 0)], 10);
  assert.deepEqual(parts.map((x) => x.points.map((q) => Math.round(q.x))), [[0, 25], [35, 100]]);
  const ring = { points: [{ x: 0, y: -50, in: P(-27.6, -50), out: P(27.6, -50) }, { x: 50, y: 0, in: P(50, -27.6), out: P(50, 27.6) }, { x: 0, y: 50, in: P(27.6, 50), out: P(-27.6, 50) }, { x: -50, y: 0, in: P(-50, 27.6), out: P(-50, -27.6) }], closed: true };
  const cut = gapPath(ring, [P(50, 0)], 8);
  assert.equal(cut.length, 1);
  assert.ok(cut[0].points.some((q) => q.in || q.out), 'still curved');
});

test('Add bridges on single-line text: nothing is closed off afterwards', () => {
  const t: PolishTarget = {
    id: 'tx', kind: 'text', shape: { points: [], closed: false }, filled: true, stroked: false, styleKey: 'k', order: 1,
    style: { fill: '#000000', stroke: 'none', strokeWidth: 0 },
    text: { content: '0123456789 ABDOPQR abdegopq', size: 60, letterSpacing: 0, anchor: 'start', x: 0, y: 0, world: [1, 0, 0, 1, 20, 100] },
  };
  for (const face of ['sans', 'script']) {
    let id = 0;
    let targets = applyResult([t], polishScript('text')!.run({ lasso: EVERYWHERE, targets: [t], values: { face, width: 1 }, unit: 1 }), () => `n${++id}`);
    const lines = () => targets.map((x) => flatten(parsePathD(pointsToD(x.shape.points, x.shape.closed)), 0.05)).flat().map((l) => ({ pts: l.points, closed: l.closed }));
    const before = lineFaces(lines()).faces.length;
    assert.ok(before >= 15, `${face}: ${before} closed-off areas before`);
    const r = polishScript('bridges')!.run({ lasso: EVERYWHERE, targets, values: { width: 2, two: false }, unit: 0.25 });
    assert.ok((r.count ?? 0) >= before, `${face}: ${r.count} gaps for ${before} areas`);
    targets = applyResult(targets, r, () => `n${++id}`);
    assert.equal(lineFaces(lines()).faces.length, 0, `${face}: nothing closed off after`);
  }
});

test('cut export: single-line text with bridges leaves nothing closed off in the file', () => {
  const p = emptyProject();
  const text = makeText({ x: 40, y: 200 }, 'Bő 08');
  text.geom.text = 'Bő 08';
  text.base.fill = '#000000';
  p.nodes.push(text);
  const o = { ...DEFAULT_PLOT, format: 'dxf' as const, scale: 'fit' as const, text: 'strokes' as const, face: 'sans' as const, bridges: { on: true, width: 1.5, two: false } };
  const plan = planPlot(p, 0, o);
  const lines = plan.pens.flatMap((x) => x.lines).map((l) => ({ pts: l.pts, closed: l.closed }));
  assert.ok(plan.steps.bridges >= 4, `gaps: ${plan.steps.bridges}`);
  assert.equal(lineFaces(lines).faces.length, 0, 'Join ends did not close a gap again');
  const off = planPlot(p, 0, { ...o, bridges: { ...o.bridges, on: false } });
  assert.ok(lineFaces(off.pens.flatMap((x) => x.lines).map((l) => ({ pts: l.pts, closed: l.closed }))).faces.length >= 4);
});
