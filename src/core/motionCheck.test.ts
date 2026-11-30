import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busiestFlashes, checkMotion, luminance } from './motionCheck';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { emptyProject } from './sample';
import type { Keyframe, Project, SceneNode } from './types';

let n = 0;
const k = (time: number, value: number, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: `k${n++}`, time, value, easing });

function box(id: string, size = 200, fill = '#000000'): SceneNode {
  const b = pathNode(id, rectPoints(0, 0, size, size), true, { fill, stroke: 'none' });
  b.id = id; b.name = id;
  return b;
}
function project(nodes: SceneNode[], duration = 3): Project {
  const p = emptyProject();
  p.mode = 'animated'; p.duration = duration; p.nodes = nodes; p.background = '#ffffff';
  return p;
}
const kinds = (p: Project, loops = false) => checkMotion(p, { loops }).map((f) => f.kind);

/** Opacity switched on and off `hz` times a second for 2 s. */
function blinking(id: string, hz: number, size = 200): SceneNode {
  const b = box(id, size);
  const keys: Keyframe[] = [];
  for (let i = 0; i <= 2 * hz * 2; i++) keys.push(k(i / (2 * hz), i % 2 ? 0 : 1, 'hold'));
  b.tracks.opacity = keys;
  return b;
}

test('luminance and flash counting', () => {
  assert.equal(luminance('#ffffff'), 1);
  assert.equal(luminance('#000'), 0);
  assert.equal(luminance('red-ish'), null);
  const on5 = Array.from({ length: 121 }, (_, i) => (Math.floor(i / 6) % 2 ? 0 : 1)); // 5 Hz at 60 fps
  assert.ok(Math.abs(busiestFlashes(on5, 1 / 60).flashes - 5) <= 0.5);
});

test('a big shape flashing 5 times a second is a warning, with Soften as the fix', () => {
  const f = checkMotion(project([blinking('strobe', 5)]));
  const flash = f.find((x) => x.kind === 'flash')!;
  assert.equal(flash.level, 'warn');
  assert.equal(flash.ids[0], 'strobe');
  assert.equal(f[0].kind, 'flash');
  assert.ok(flash.fix && 'script' in flash.fix && flash.fix.script === 'soften-flashing');
});

test('slow blinking, or a tiny dot flashing, is not a warning', () => {
  assert.ok(!kinds(project([blinking('slow', 2)])).includes('flash'));
  assert.ok(!kinds(project([blinking('dot', 6, 10)])).includes('flash'));
});

test('a sudden jump in speed is found; an even move is not', () => {
  const a = box('a'); a.tracks.x = [k(0, 0), k(1, 20), k(2, 400)];
  const b = box('b'); b.tracks.x = [k(0, 0), k(1, 100), k(2, 200)];
  const f = checkMotion(project([a, b])).filter((x) => x.kind === 'pops');
  assert.deepEqual(f.map((x) => x.ids[0]), ['a']);
});

test('keys less than a frame apart', () => {
  const a = box('a'); a.tracks.x = [k(0, 0), k(1, 50), k(1.01, 52), k(2, 100)];
  assert.ok(kinds(project([a])).includes('close-keys'));
});

test('three layers that stop on the same frame; two are fine', () => {
  const mk = (id: string, s: number) => { const b = box(id); b.tracks.y = [k(s, 0, 'easeOut'), k(2, 100)]; return b; };
  assert.ok(kinds(project([mk('a', 0), mk('b', 0.3), mk('c', 0.6)])).includes('same-stop'));
  assert.ok(!kinds(project([mk('a', 0), mk('b', 0.3)])).includes('same-stop'));
});

test('layers that move exactly alike (from different places) are found', () => {
  const a = box('a'), b = box('b');
  a.tracks.x = [k(0, 0), k(1, 100)]; b.tracks.x = [k(0, 300), k(1, 400)];
  const c = box('c'); c.tracks.x = [k(0, 0), k(1, 150)];
  const f = checkMotion(project([a, b, c])).find((x) => x.kind === 'alike')!;
  assert.deepEqual(f.ids.sort(), ['a', 'b']);
  assert.ok(f.fix && 'script' in f.fix && f.fix.script === 'stagger');
});

test('with the loop on, a layer that ends elsewhere jumps; seamless ones do not', () => {
  const a = box('a'); a.tracks.x = [k(0, 0), k(3, 100)];
  const b = box('b'); b.tracks.x = [k(0, 0), k(1.5, 100), k(3, 0)];
  const f = checkMotion(project([a, b]), { loops: true }).find((x) => x.kind === 'loop-jump')!;
  assert.deepEqual(f.ids, ['a']);
  assert.ok(!kinds(project([a, b]), false).includes('loop-jump'));
});

test('a layer that leaves the artboard for good is pointed out (no fix)', () => {
  const a = box('a', 50); a.tracks.x = [k(0, 100), k(1, 2000), k(3, 2000)];
  const f = checkMotion(project([a])).find((x) => x.kind === 'leaves')!;
  assert.ok(f && !f.fix);
  assert.ok(f.start >= 0.3 && f.start < 0.8, `${f.start}`); // checked every 0.1 s: last seen at 0.3 s
});

test('a still picture has nothing to check', () => {
  const p = project([blinking('s', 5)]);
  p.mode = 'still';
  assert.deepEqual(checkMotion(p), []);
});

test('the fix for flashing (Soften flashing over its whole stretch) leaves nothing flashing', async () => {
  const { runMotionScript } = await import('./motionScripts/run');
  const { motionScript, motionValues } = await import('./motionScripts/index');
  const p = project([blinking('strobe', 5)]);
  const f = checkMotion(p).find((x) => x.kind === 'flash')!;
  const sc = motionScript('soften-flashing')!;
  const r = runMotionScript(p, sc, f.ids, { start: f.start, end: f.end }, motionValues(sc, {}));
  assert.ok(!checkMotion(r.project).some((x) => x.kind === 'flash'));
  assert.ok(!checkMotion(r.project).some((x) => x.kind === 'close-keys'));
});

test('a fix runs from key to key (or frame to frame), so it adds no keys between frames', async () => {
  const { runMotionScript } = await import('./motionScripts/run');
  const { motionScript, motionValues } = await import('./motionScripts/index');
  const a = box('a'); a.tracks.x = [k(0, 0), k(1, 20), k(2, 400)];
  const p = project([a]);
  const f = checkMotion(p).find((x) => x.kind === 'pops')!;
  assert.deepEqual([f.start, f.end], [0, 2]);
  const sc = motionScript('fix-pops')!;
  const r = runMotionScript(p, sc, f.ids, { start: f.start, end: f.end }, motionValues(sc, {}));
  const after = checkMotion(r.project).map((x) => x.kind);
  assert.ok(!after.includes('pops') && !after.includes('close-keys'), after.join(','));
});

test('a smooth swing keyed on every frame has no pops (slow turning points do not count)', () => {
  const a = box('a');
  a.tracks.x = Array.from({ length: 61 }, (_, i) => k(i / 30, 100 * Math.sin((i / 30) * Math.PI)));
  assert.ok(!kinds(project([a])).includes('pops'));
});
