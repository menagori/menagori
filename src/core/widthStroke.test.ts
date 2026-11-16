import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WIDTH_PROFILES, expandWidthStroke, hasWidthProfile, samplePath, widthAt, widthOutlineD } from './widthStroke';
import { animatedSvg, staticSvg } from './svgExport';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { setPropValue, toggleKeyAt } from './keyframes';
import { emptyProject } from './sample';

const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const line = () => pathNode('l', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false, { stroke: '#000', strokeWidth: 10 });

test('width along the line: smooth between points, flat outside them', () => {
  const taper = WIDTH_PROFILES.taperBoth.points;
  near(widthAt(taper, 0), 0); near(widthAt(taper, 0.5), 1); near(widthAt(taper, 0.25), 0.5); near(widthAt(taper, 1), 0);
  near(widthAt([{ at: 0.2, w: 2 }], 0.9), 2);
  near(widthAt([], 0.3), 1);
});

test('sampling measures length and finds corners', () => {
  const sq = samplePath({ points: rectPoints(0, 0, 100, 100), closed: true });
  near(sq.length, 400, 0.5);
  assert.equal(sq.pts.filter((p) => p.corner).length >= 3, true);
  const l = samplePath({ points: [{ x: 0, y: 0 }, { x: 50, y: 0 }], closed: false });
  near(l.length, 50);
});

/** Bounding box of path data made of M/L/A commands (just the coordinates). */
function extent(d: string) {
  const nums = d.replace(/A[^MLZA]+?(?=[-\d.]+ [-\d.]+(?:M|L|Z|A|$))/g, 'A').match(/-?\d+(\.\d+)?/g)!.map(Number);
  const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
  return { minY: Math.min(...ys), maxY: Math.max(...ys), minX: Math.min(...xs), maxX: Math.max(...xs) };
}

test('outline follows the profile: thick in the middle, thin at the ends', () => {
  const shape = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false };
  const d = widthOutlineD(shape, WIDTH_PROFILES.taperBoth.points, 5, 1, false);
  assert.ok(d.startsWith('M'));
  const e = extent(d);
  near(e.maxY, 5, 0.2); near(e.minY, -5, 0.2);
  // Near the start the outline is almost a point.
  const firstQuad = d.split('Z')[0].match(/-?\d+(\.\d+)?/g)!.map(Number);
  assert.ok(Math.abs(firstQuad[1]) < 0.5);
  // Draw cuts the line short.
  near(extent(widthOutlineD(shape, [], 5, 0.5, false)).maxX, 50, 0.6);
  assert.equal(widthOutlineD(shape, [], 5, 0), '');
});

test('a layer with a profile becomes fill + filled outline; exports draw it', () => {
  const n = line();
  n.widthProfile = WIDTH_PROFILES.taperEnd.points;
  n.base.x = 30;
  assert.ok(hasWidthProfile(n));
  const g = expandWidthStroke(n, 0);
  assert.equal(g.type, 'group');
  assert.equal(g.id, n.id);
  const [fill, outline] = g.children!;
  assert.equal(fill.base.stroke, 'none');
  assert.equal(outline.base.fill, '#000');
  assert.equal(outline.base.stroke, 'none');
  assert.ok(outline.geom.d!.length > 20);
  const p = emptyProject(); p.nodes = [n];
  const still = staticSvg(p, 0);
  assert.ok(still.includes(outline.geom.d!.slice(0, 30)));
  // Animated stroke width: the export redraws the outline per frame.
  toggleKeyAt(n, 'strokeWidth', 0); setPropValue(n, 'strokeWidth', 2, 30);
  const anim = animatedSvg(p);
  assert.ok(anim.includes('calcMode="discrete"'));
  n.base.stroke = 'none';
  assert.equal(hasWidthProfile(n), false);
});

test('pressure: a stroke pressed harder in the middle gets a bulging profile', async () => {
  const { pressureProfile } = await import('./widthStroke');
  const pts = Array.from({ length: 101 }, (_, i) => ({ x: i * 2, y: 0, p: Math.sin((i / 100) * Math.PI) }));
  const prof = pressureProfile(pts)!;
  assert.ok(prof.length >= 3 && prof.length <= 25);
  assert.equal(prof[0].at, 0);
  assert.equal(prof[prof.length - 1].at, 1);
  const mid = prof.reduce((a, b) => (Math.abs(b.at - 0.5) < Math.abs(a.at - 0.5) ? b : a));
  assert.ok(mid.w > 1.6, `middle is wide (${mid.w})`);
  assert.ok(prof[0].w < 0.4, `start is thin (${prof[0].w})`);
});

test('pressure: no pressure data or even pressure gives no profile', async () => {
  const { pressureProfile } = await import('./widthStroke');
  assert.equal(pressureProfile([{ x: 0, y: 0 }, { x: 50, y: 0 }]), null);
  assert.equal(pressureProfile(Array.from({ length: 30 }, (_, i) => ({ x: i * 3, y: 0, p: 0.5 }))), null);
});
