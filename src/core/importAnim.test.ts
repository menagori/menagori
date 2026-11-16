import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockValue, cssEase, expandAnim, parseTransformList, poseOf, reverseEase, shapeFromD, smilDesc } from './importAnim';

test('easings', () => {
  assert.deepEqual(cssEase('linear').ease, { easing: 'linear' });
  assert.deepEqual(cssEase('cubic-bezier(0.33, 1, 0.68, 1)').ease, { easing: 'custom', bezier: [0.33, 1, 0.68, 1] });
  assert.deepEqual(cssEase('ease-in-out').ease.bezier, [0.42, 0, 0.58, 1]);
  assert.deepEqual(cssEase('0.4 0 0.2 1').ease.bezier, [0.4, 0, 0.2, 1]);
  assert.equal(cssEase('steps(1, end)').ease.easing, 'hold');
  assert.equal(cssEase('steps(4)').exact, false);
  assert.deepEqual(reverseEase({ easing: 'custom', bezier: [0.42, 0, 1, 1] }).bezier, [0, 0, 0.58, 1]);
});

test('transforms: direct reading keeps full turns, other orders through the matrix', () => {
  assert.deepEqual(poseOf(parseTransformList('translate(10px, 20px) rotate(360deg) scale(1.5)')!), { x: 10, y: 20, rotation: 360, scale: 1.5 });
  assert.deepEqual(poseOf(parseTransformList('translateY(-60px)')!), { x: 0, y: -60, rotation: 0, scale: 1 });
  const p = poseOf(parseTransformList('rotate(90deg) translate(10px, 0px)')!)!;
  assert.ok(Math.abs(p.x) < 1e-9 && Math.abs(p.y - 10) < 1e-9 && Math.abs(p.rotation - 90) < 1e-9);
  assert.equal(poseOf(parseTransformList('scale(1, 2)')!), null);
  assert.equal(poseOf(parseTransformList('skewX(10deg)')!), null);
  assert.deepEqual(poseOf(parseTransformList('none')!), { x: 0, y: 0, rotation: 0, scale: 1 });
});

test('timing: delays, loops to the end of the project, alternate, turns keep counting', () => {
  const frames = [{ offset: 0, value: 0, ease: { easing: 'linear' as const } }, { offset: 1, value: 360, ease: { easing: 'linear' as const } }];
  const spin = expandAnim({ delay: 0.5, duration: 1, iterations: Infinity, direction: 'normal', frames }, 3, 'rotation');
  assert.deepEqual(spin.map((k) => [k.time, k.value]), [[0.5, 0], [1.5, 360], [2.5, 720], [3, 900]]);
  const yo = expandAnim({ delay: 0, duration: 1, iterations: 2, direction: 'alternate', frames: [{ offset: 0, value: 0, ease: { easing: 'custom', bezier: [0.42, 0, 1, 1] } }, { offset: 1, value: 10, ease: { easing: 'linear' } }] }, 5, 'opacity');
  assert.deepEqual(yo.map((k) => [k.time, k.value]), [[0, 0], [1, 10], [2, 0]]);
  assert.deepEqual(yo[1].ease.bezier, [0, 0, 0.58, 1]); // the way back eases the other way
  // A jump at the loop point: two keys a hair apart.
  const blink = expandAnim({ delay: 0, duration: 1, iterations: 2, direction: 'normal', frames: [{ offset: 0, value: 0, ease: { easing: 'linear' } }, { offset: 1, value: 1, ease: { easing: 'linear' } }] }, 2, 'opacity');
  assert.deepEqual(blink.map((k) => k.time), [0, 0.999, 1, 2]);
});

test('SMIL timing and values', () => {
  assert.equal(clockValue('500ms'), 0.5);
  assert.equal(clockValue('00:00:02.5'), 2.5);
  assert.equal(clockValue('click'), null);
  const a: Record<string, string> = { dur: '2s', values: '0;1;0', keyTimes: '0;0.3;1', calcMode: 'spline', keySplines: '0.4 0 0.2 1;0 0 1 1', repeatCount: 'indefinite' };
  const r = smilDesc((n) => a[n] ?? null, null);
  assert.ok(!('skip' in r));
  if (!('skip' in r)) {
    assert.equal(r.desc.iterations, Infinity);
    assert.deepEqual(r.times, [0, 0.3, 1]);
    assert.deepEqual(r.eases[0].bezier, [0.4, 0, 0.2, 1]);
  }
  const ev = smilDesc((n) => ({ dur: '1s', begin: 'click', to: '1' } as Record<string, string>)[n] ?? null, '0');
  assert.ok('skip' in ev);
  assert.ok(shapeFromD('path("M0 0 L10 0 L10 10 Z")')!.closed);
});

test('cutting an eased stretch keeps its curve', async () => {
  const { splitEase } = await import('./importAnim');
  const { cubicBezier } = await import('./easing');
  const e = { easing: 'custom' as const, bezier: [0.42, 0, 0.58, 1] as [number, number, number, number] };
  const sp = splitEase(e, 0.5);
  for (const x of [0.1, 0.3, 0.45]) {
    const want = cubicBezier(e.bezier, x);
    const got = sp.progress * cubicBezier(sp.ease.bezier!, x / 0.5);
    assert.ok(Math.abs(want - got) < 1e-3, `${x}: ${want} vs ${got}`);
  }
});

test('path data with several parts blends number by number, arc flags step', async () => {
  const { lerpPathData, pathDataMatch } = await import('./pathData');
  const a = 'M0 0L10 0L10 10ZM20 20L30 20L30 30Z', b = 'M0 10L10 10L10 20ZM20 0L30 0L30 10Z';
  assert.ok(pathDataMatch(a, b));
  assert.equal(lerpPathData(a, b, 0.5), 'M0 5L10 5L10 15ZM20 10L30 10L30 20Z');
  assert.equal(lerpPathData('M0 0A5 5 0 0 1 10 0', 'M0 0A5 5 0 1 0 20 0', 0.5), 'M0 0A5 5 0 0 1 15 0');
  assert.equal(lerpPathData(a, 'M0 0L5 5Z', 0.5), a); // different commands: holds
});
