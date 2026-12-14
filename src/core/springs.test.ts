import { test } from 'node:test';
import assert from 'node:assert/strict';
import './springs';
import { boneAndBelow, canBeSpringy, springConstants } from './springs';
import { addGenerator, fromInputView, setGeneratorOff, toInputView } from './generators';
import { worldAngle } from './rigSpace';
import { findNode } from './tree';
import { valueAt } from './interpolate';
import { pathNode } from './shapes';
import type { Generator, Keyframe, Project, SceneNode } from './types';
import { defaultBase } from './types';

const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const proj = (nodes: SceneNode[], duration = 2): Project => ({ format: 'menagori', version: 1, name: 'p', width: 600, height: 400, fps: 30, duration, background: '#fff', nodes } as Project);
const group = (id: string, pivot: { x: number; y: number }, children: SceneNode[]): SceneNode => ({ id, name: id, type: 'group', base: defaultBase({}), anchor: pivot, geom: {}, tracks: {}, children });
const line = (id: string, x0: number, x1: number): SceneNode => { const n = pathNode(id, [{ x: x0, y: 0 }, { x: x1, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 4 }); n.id = id; return n; };
const key = (time: number, value: number, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: `k${time}`, time, value, easing });
const frames = (p: Project) => Array.from({ length: Math.round(p.duration * p.fps) + 1 }, (_, i) => i / p.fps);

/** body → arm (pivot 200,200, 100 long) → tail (60 long), drawn pointing right. */
function rig(armKeys: Keyframe[], duration = 2) {
  const tail = group('tail', { x: 300, y: 200 }, [line('tail line', 300, 360)]);
  tail.children![0].base.y = 200;
  const arm = group('arm', { x: 200, y: 200 }, [line('arm line', 200, 300), tail]);
  arm.children![0].base.y = 200;
  if (armKeys.length) arm.tracks.rotation = armKeys;
  const body = group('body', { x: 200, y: 200 }, [arm]);
  return proj([body], duration);
}
const spring = (settings: Record<string, unknown>): Generator => ({ id: 'sp', kind: 'spring', label: 'Springy', from: 0, to: 2, settings: { bone: 'tail', ...settings } });
const angles = (p: Project, t: number) => ({ arm: worldAngle(p.nodes, findNode(p.nodes, 'arm')!, t), tail: worldAngle(p.nodes, findNode(p.nodes, 'tail')!, t) });

test('spring constants: stiffer springs back faster, wobble lowers the damping', () => {
  assert.ok(springConstants({ stiffness: 1, wobble: 0 }).w > springConstants({ stiffness: 0, wobble: 0 }).w * 7);
  assert.equal(springConstants({ stiffness: 0.5, wobble: 0 }).zeta, 1);
  assert.ok(springConstants({ stiffness: 0.5, wobble: 1 }).zeta < 0.1);
});

test('a springy tail lags behind when the arm turns, swings past it with wobble, and settles', () => {
  const p0 = rig([key(0, 0), key(0.3, 90), key(2, 90)]);
  const p = edit(p0, (d) => addGenerator(d, spring({ stiffness: 0.4, wobble: 0.8 })));
  const mid = angles(p, 0.15);
  assert.ok(mid.tail < mid.arm - 3, `lags: ${mid.tail} vs ${mid.arm}`);
  assert.ok(frames(p).some((t) => t > 0.3 && angles(p, t).tail > 92), 'swings past');
  const end = angles(p, 2);
  assert.ok(Math.abs(end.tail - end.arm) < 0.5, `settles: ${end.tail}`);
  // No wobble: when the arm stops it still carries on a little (follow-through), less far, and
  // comes back without swinging the other way.
  const calm = edit(p0, (d) => addGenerator(d, spring({ stiffness: 0.4, wobble: 0 })));
  const peak = (q: Project) => Math.max(...frames(q).map((t) => angles(q, t).tail)) - 90;
  assert.ok(peak(calm) < peak(p) / 2, `${peak(calm)} vs ${peak(p)}`);
  assert.ok(frames(calm).filter((t) => t > 0.6).every((t) => angles(calm, t).tail > 89.5), 'no swing back');
  // Off: the tail's own (no) keys come back.
  const off = edit(p, (d) => setGeneratorOff(d, 'sp', true));
  assert.equal(findNode(off.nodes, 'tail')!.tracks.rotation, undefined);
});

test('few keys: a settling swing is not a key per frame', () => {
  const p = edit(rig([key(0, 0), key(0.3, 90), key(2, 90)]), (d) => addGenerator(d, spring({ stiffness: 0.4, wobble: 0.5 })));
  assert.ok(findNode(p.nodes, 'tail')!.tracks.rotation!.length < 30);
});

test('droop: gravity pulls a still bone down; limits hold it', () => {
  const p = edit(rig([]), (d) => addGenerator(d, spring({ stiffness: 0, droop: 1 })));
  assert.ok(angles(p, 2).tail > 5, `sags: ${angles(p, 2).tail}`);
  const limited = edit(rig([]), (d) => { findNode(d.nodes, 'tail')!.joint = { min: -3, max: 3 }; addGenerator(d, spring({ stiffness: 0, droop: 1 })); });
  const tail = findNode(limited.nodes, 'tail')!;
  for (const t of frames(limited)) assert.ok((valueAt(tail.tracks.rotation, t, 0) as number) <= 3 + 0.05);
});

test('seamless: on a loop, the end leads into the start without a jump', () => {
  const swing = [key(0, -40, 'easeInOut'), key(0.5, 40, 'easeInOut'), key(1, -40, 'easeInOut')];
  const p = edit(rig(swing, 1), (d) => addGenerator(d, spring({ stiffness: 0.3, wobble: 0.4, seamless: true })));
  const keys = findNode(p.nodes, 'tail')!.tracks.rotation!;
  const v = (t: number) => valueAt(keys, t, 0) as number;
  assert.ok(Math.abs(v(0) - v(1)) < 1e-6, `same at both ends: ${v(0)} vs ${v(1)}`);
  // What a long run settles into: the third time round the same swing, played without Seamless.
  const long = edit(rig([...swing, key(1.5, 40, 'easeInOut'), key(2, -40, 'easeInOut'), key(2.5, 40, 'easeInOut'), key(3, -40, 'easeInOut')], 3), (d) => addGenerator(d, spring({ stiffness: 0.3, wobble: 0.4 })));
  const lk = findNode(long.nodes, 'tail')!.tracks.rotation!;
  for (let t = 0; t <= 1; t += 0.1) assert.ok(Math.abs(v(t) - (valueAt(lk, 2 + t, 0) as number)) < 1, `at ${t.toFixed(1)}: ${v(t)} vs ${valueAt(lk, 2 + t, 0)}`);
  // Not seamless: it starts on its target (its own Rotation, 0) and ends elsewhere.
  const plain = edit(rig(swing, 1), (d) => addGenerator(d, spring({ stiffness: 0.3, wobble: 0.4 })));
  const pk = findNode(plain.nodes, 'tail')!.tracks.rotation!;
  assert.ok(Math.abs(valueAt(pk, 0, 0) as number) < 1e-6);
  assert.ok(Math.abs((valueAt(pk, 1, 0) as number) - (valueAt(pk, 0, 0) as number)) > 1);
});

test('springy chains: the tip bone runs after the one above it (a whip)', () => {
  const p0 = rig([key(0, 0), key(0.3, 90), key(2, 90)]);
  // A third bone at the tail's end.
  const tip = group('tip', { x: 360, y: 200 }, [line('tip line', 360, 400)]);
  tip.children![0].base.y = 200;
  findNode(p0.nodes, 'tail')!.children!.push(tip);
  assert.deepEqual(boneAndBelow(p0, 'tail'), ['tail', 'tip']);
  assert.ok(canBeSpringy(p0, 'tail') && !canBeSpringy(p0, 'body'));
  const p = edit(p0, (d) => {
    addGenerator(d, spring({ stiffness: 0.4, wobble: 0.3 }));
    addGenerator(d, { ...spring({ bone: 'tip', stiffness: 0.4, wobble: 0.3 }), id: 'sp2' });
  });
  const at = (t: number) => worldAngle(p.nodes, findNode(p.nodes, 'tip')!, t);
  assert.ok(at(0.2) < angles(p, 0.2).tail - 1, 'the tip lags the tail');
});
