import { test } from 'node:test';
import assert from 'node:assert/strict';
import './skin';
import { addBones, bendShape, bindSkin, chainOf, densify, keptFrames, middleLine, skinOf, skinSettings } from './skin';
import { bakeBend } from './bend';
import { addGenerator, fromInputView, removeGenerator, toInputView } from './generators';
import { bonesOf, rigPose, rigsOf } from './rig';
import { shapeAt, upsertKey } from './keyframes';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { findNode } from './tree';
import type { Keyframe, PathPoint, Project, SceneNode, ShapeValue, Vec } from './types';
import { defaultBase } from './types';

const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const proj = (nodes: SceneNode[], duration = 2): Project => ({ format: 'menagori', version: 1, name: 'p', width: 600, height: 400, fps: 30, duration, background: '#fff', nodes } as Project);
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const area = (pts: Vec[]) => Math.abs(pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2);

/** A noodle: a 240 × 40 box from (100, 180), with points every 10 px along its long sides. */
function noodle(): SceneNode {
  const n = pathNode('noodle', densify(rectPoints(100, 180, 240, 40), true, 10), true, { fill: '#f97316', stroke: 'none' });
  n.anchor = { x: 100, y: 200 };
  return n;
}
const rot = (keys: [number, number][]): Keyframe[] => keys.map(([time, value], i) => ({ id: `r${i}`, time, value, easing: 'easeInOut' }));

test('the middle line runs along the shape, from the end at its pivot', () => {
  const line = middleLine(noodle(), 3)!;
  assert.equal(line.length, 4);
  for (const p of line) assert.ok(Math.abs(p.y - 200) < 0.01, `on the middle: ${p.y}`);
  assert.ok(line[0].x < 120 && line[3].x > 320, 'end to end');
  assert.ok(line.every((p, i) => i === 0 || p.x > line[i - 1].x), 'from the pivot end');
  // A line (a stroke) too: its own points.
  const l = pathNode('line', [{ x: 300, y: 50 }, { x: 300, y: 250 }], false, { fill: 'none', stroke: '#000', strokeWidth: 20 });
  l.anchor = { x: 300, y: 250 };
  const ml = middleLine(l, 2)!;
  assert.ok(ml[0].y > 240 && ml[2].y < 60 && ml.every((p) => Math.abs(p.x - 300) < 0.01), JSON.stringify(ml));
});

test('add bones: a chain of bone-only groups next to the shape, bound to it; nothing moves', () => {
  const box = pathNode('arm', rectPoints(100, 180, 240, 40), true, { fill: '#f97316', stroke: 'none' });
  box.anchor = { x: 100, y: 200 };
  let ids: string[] = [];
  const p = edit(proj([box]), (d) => { const r = addBones(d, box.id, 3, 0); assert.ok('bones' in r); ids = r.bones; });
  assert.equal(ids.length, 3);
  // A box got points along its sides, so it can bend.
  assert.ok(findNode(p.nodes, box.id)!.geom.points!.length > 12);
  assert.deepEqual(rigsOf(p.nodes).map((r) => r.id), [ids[0]]);
  const bones = bonesOf(p.nodes);
  assert.deepEqual(chainOf(p, [ids[2], ids[0], ids[1]]), ids);
  const pose = rigPose(p, bones, 0);
  assert.ok(dist(pose.get(ids[2])!.tip!, { x: 325.6, y: 200 }) < 1, JSON.stringify(pose.get(ids[2])!.tip));
  // Bound, and the shape is as drawn (no keys while the bones don't move).
  assert.ok(skinOf(p, box.id));
  assert.equal(findNode(p.nodes, box.id)!.tracks.shape, undefined);
});

test('turning a bone bends the shape: the far end follows the bone, and the part before the joint stays', () => {
  const n = noodle();
  let ids: string[] = [];
  let p = edit(proj([n]), (d) => { ids = (addBones(d, n.id, 2, 0) as { bones: string[] }).bones; });
  p = edit(p, (d) => { findNode(d.nodes, ids[1])!.tracks.rotation = rot([[0, 0], [1, 90], [2, 0]]); });
  const shape = (t: number) => shapeAt(findNode(p.nodes, n.id)!, t)!;
  const rest = shapeAt(findNode(p.nodes, n.id)!, 0)!;
  const bent = shape(1);
  // The bone's end now (on the artboard; the shape has no transform of its own).
  const tip = rigPose(p, bonesOf(p.nodes), 1).get(ids[1])!.tip!;
  const far = bent.points.reduce((b, q) => (dist(q, tip) < dist(b, tip) ? q : b));
  assert.ok(dist(far, tip) < 25, `the end is at the bone's end: ${dist(far, tip)}`);
  // Points near the root didn't move.
  rest.points.forEach((q, i) => { if (q.x < 150) assert.ok(dist(q, bent.points[i]) < 0.02); });
  // Back where it started at the end.
  shape(2).points.forEach((q, i) => assert.ok(dist(q, rest.points[i]) < 0.02));
});

test('arcs don\'t shrink: bent 120° the shape keeps its area and its width through the bend', () => {
  const n = noodle();
  const pts = n.geom.points!;
  const rest = [{ x: 100, y: 200 }, { x: 220, y: 200 }, { x: 340, y: 200 }];
  for (const soft of [0.2, 0.5, 1]) {
    const a = (120 * Math.PI) / 180;
    const now = [rest[0], rest[1], { x: 220 + 120 * Math.cos(a), y: 200 + 120 * Math.sin(a) }];
    const bent = bendShape({ points: pts, closed: true }, rest, now, soft).points;
    assert.ok(area(bent) / area(pts) > 0.9, `softness ${soft}: keeps ${(area(bent) / area(pts)).toFixed(3)} of its area`);
    // Width at the joint: the two sides' points there are as far apart as at rest.
    const top = pts.findIndex((q) => q.x === 220 && q.y === 180), bottom = pts.findIndex((q) => q.x === 220 && q.y === 220);
    assert.ok(Math.abs(dist(bent[top], bent[bottom]) - 40) < 0.5, `softness ${soft}: width ${dist(bent[top], bent[bottom])}`);
  }
});

test('handles turn with their points; morph keys of its own are bent too', () => {
  const n = pathNode('wave', [{ x: 100, y: 200, out: { x: 140, y: 170 } }, { x: 200, y: 200, in: { x: 160, y: 230 }, out: { x: 240, y: 170 } }, { x: 300, y: 200, in: { x: 260, y: 230 } }], false, { fill: 'none', stroke: '#000', strokeWidth: 12 });
  const rest = [{ x: 100, y: 200 }, { x: 300, y: 200 }];
  const now = [{ x: 100, y: 200 }, { x: 100, y: 400 }];
  const b = bendShape({ points: n.geom.points!, closed: false }, rest, now, 0.5).points;
  // One bone turned 90° round (100, 200): everything turns rigidly, handles too.
  const t = (q: Vec) => ({ x: 100 - (q.y - 200), y: 200 + (q.x - 100) });
  b.forEach((q, i) => { const o = n.geom.points![i]; assert.ok(dist(q, t(o)) < 0.02); for (const h of ['in', 'out'] as const) if (o[h]) assert.ok(dist(q[h]!, t(o[h]!)) < 0.05, h); });
  // A morph key of its own: the skin bends that outline at its time.
  let ids: string[] = [];
  let p = edit(proj([noodle()]), (d) => { ids = (addBones(d, d.nodes[0].id, 2, 0) as { bones: string[] }).bones; });
  const id = p.nodes[0].id;
  p = edit(p, (d) => {
    const s = findNode(d.nodes, id)!;
    upsertKey(s, 'shape', 0, { closed: true, points: s.geom.points!.map((q) => ({ ...q })) }, 'linear');
    upsertKey(s, 'shape', 2, { closed: true, points: s.geom.points!.map((q) => ({ ...q, y: q.y + (q.y - 200) })) }, 'linear');
    findNode(d.nodes, ids[1])!.tracks.rotation = rot([[0, 0], [2, 60]]);
  });
  const end = shapeAt(findNode(p.nodes, id)!, 2)!;
  const root = end.points.filter((q) => q.x < 140);
  assert.ok(root.some((q) => Math.abs(q.y - 160) < 0.5) && root.some((q) => Math.abs(q.y - 240) < 0.5), 'twice as thick (its own morph), still bent');
  assert.ok(findNode(p.nodes, id)!.driven?.shape?.input.length === 2, 'its own keys stay underneath');
});

test('few keys: frames a straight in-between gets right are left out', () => {
  const sq = (x: number): ShapeValue => ({ closed: true, points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }] });
  const times = Array.from({ length: 31 }, (_, i) => i / 30);
  assert.deepEqual(keptFrames(times, times.map((t) => sq(t * 100)), 0.35), [0, 30]);
  const kept = keptFrames(times, times.map((t) => sq(20 * Math.sin(t * Math.PI))), 0.35);
  assert.ok(kept.length > 2 && kept.length < 20, `${kept.length}`);
});

test('file size: within twice what Bend writes for the same bend', () => {
  // The same 120° bend at the middle of the noodle, out and back over 2 s.
  const angles: [number, number][] = [[0, 0], [1, 120], [2, 0]];
  const part: SceneNode = { id: 'part', name: 'part', type: 'group', base: defaultBase({}), anchor: { x: 220, y: 200 }, geom: {}, tracks: {}, children: [noodle()] };
  part.bend = { joint: [{ x: 220, y: 180 }, { x: 220, y: 220 }], zone: 60, keys: angles.map(([time, angle]) => ({ time, angle, easing: 'easeInOut' })) };
  bakeBend(part);
  const bendBytes = JSON.stringify(part.children![0].tracks.shape).length;
  const n = noodle();
  let ids: string[] = [];
  let p = edit(proj([n]), (d) => { ids = (addBones(d, n.id, 2, 0) as { bones: string[] }).bones; });
  p = edit(p, (d) => { findNode(d.nodes, ids[1])!.tracks.rotation = rot(angles); });
  const skinBytes = JSON.stringify(findNode(p.nodes, n.id)!.tracks.shape).length;
  assert.ok(skinBytes <= 2 * bendBytes, `skin ${skinBytes} B vs bend ${bendBytes} B`);
});

test('binding to a chain that is there; unbinding gives the outline back', () => {
  const n = noodle();
  const b2: SceneNode = { id: 'b2', name: 'b2', type: 'group', base: defaultBase({}), anchor: { x: 220, y: 200 }, geom: {}, tracks: {}, children: [], bone: { tip: { x: 340, y: 200 } } };
  const b1: SceneNode = { id: 'b1', name: 'b1', type: 'group', base: defaultBase({}), anchor: { x: 100, y: 200 }, geom: {}, tracks: {}, children: [b2] };
  let p = edit(proj([n, b1]), (d) => assert.equal(bindSkin(d, n.id, ['b1', 'b2'], 0), null));
  assert.deepEqual(skinSettings(skinOf(p, n.id)!).rest, [{ x: 100, y: 200 }, { x: 220, y: 200 }, { x: 340, y: 200 }]);
  assert.ok(edit(p, (d) => assert.ok(bindSkin(d, n.id, ['b2', 'b1'], 0))), 'not one chain root first: refused');
  p = edit(p, (d) => { findNode(d.nodes, 'b1')!.tracks.rotation = rot([[0, 0], [1, 30]]); });
  assert.ok(findNode(p.nodes, n.id)!.tracks.shape?.length);
  p = edit(p, (d) => removeGenerator(d, skinOf(d, n.id)!.id));
  assert.equal(findNode(p.nodes, n.id)!.tracks.shape, undefined);
  void addGenerator; void ({} as PathPoint);
});

test('example 36: both noodle arms bend and loop without a jump', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseProject } = await import('./projectFile');
  const p = parseProject(readFileSync('examples/36-noodle-arms.menagori.json', 'utf8'));
  for (const name of ['left arm', 'right arm']) {
    const n = p.nodes.flatMap((x) => [x, ...(x.children ?? [])]).find((x) => x.name === name)!;
    assert.ok(skinOf(p, n.id), `${name} is bound`);
    const a = shapeAt(n, 0)!.points, b = shapeAt(n, p.duration)!.points;
    a.forEach((q, i) => assert.ok(dist(q, b[i]) < 0.5, `${name} point ${i}: ${dist(q, b[i])}`));
    // It does bend: somewhere in the loop its points are far from where they were drawn.
    const drawn = n.driven?.shape ? n.geom.points! : n.geom.points!;
    assert.ok(shapeAt(n, 0.5)!.points.some((q, i) => dist(q, drawn[i]) > 20), `${name} moves`);
  }
});
