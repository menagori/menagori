import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOM_EXAMPLES, EFFECTS, effectShader, migrateLookToEffects, newEffect, paramName, prefilterShader, resolveEffects } from './effects';
import { newScene, sceneDepths } from '../core/scene';
import { depthCode, depthDecode } from './gl/renderer';

test('effects run in order with their slider values at that moment; disabled ones are skipped', () => {
  const s = newScene();
  const g = newEffect('grade'), v = newEffect('vignette'), off = newEffect('grain');
  g.params.base.exposure = -1;
  g.params.tracks.warmth = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 2, value: 1, easing: 'linear' }];
  off.enabled = false;
  s.effects = [g, v, off];
  const r = resolveEffects(s, 1);
  assert.deepEqual(r.map((x) => x.id), [g.id, v.id]);
  assert.equal(r[0].uniforms.p_exposure, -1);
  assert.equal(r[0].uniforms.p_warmth, 0.5, 'keyed slider');
  assert.equal(r[1].uniforms.p_amount, 0.6, 'default');
  assert.equal(r[0].prefilter, null, 'no soft copy when unused');
});

test('every built-in declares the sliders it uses and defines effect()', () => {
  for (const d of EFFECTS) {
    const src = effectShader(d);
    assert.match(src, /vec4 effect\(vec2 uv\)/, d.id);
    for (const used of d.glsl.match(/\bp_\w+/g) ?? []) assert.ok(d.params.some((p) => paramName(p.id) === used), `${d.id} uses ${used}`);
    assert.match(src, /#line 1\n/);
  }
  const bloom = EFFECTS.find((d) => d.id === 'bloom')!;
  assert.match(prefilterShader(bloom)!, /c = clamp\(prefilter\(c\)/);
});

test('custom GLSL: its own sliders; a soft copy only when it calls blurred()', () => {
  const s = newScene();
  const c = newEffect('custom');
  s.effects = [c];
  let [r] = resolveEffects(s, 0);
  assert.equal(r.uniforms.p_mix, 1);
  assert.match(r.shader, /uniform float p_mix;/);
  assert.equal(r.prefilter, null);
  c.code = 'vec4 effect(vec2 uv) { return src(uv) + blurred(uv) * p_glow; }';
  c.customParams = [{ id: 'glow', label: 'Glow', default: 0.5 }, { id: 'blur', label: 'Blur', default: 4 }];
  [r] = resolveEffects(s, 0);
  assert.ok(r.prefilter, 'soft copy made');
  assert.equal(r.blurSigma, 0.04, 'radius from its "blur" slider');
  assert.doesNotMatch(r.prefilter!, /prefilter\(c\)/, 'no prefilter defined: copied as is');
  c.code = '   ';
  assert.equal(resolveEffects(s, 0).length, 0, 'empty code: skipped');
});

test('scenes with grading in the Look get it as effects', () => {
  const s = newScene();
  s.look = { base: { fog: 0.5, exposure: -0.5, vignette: 0.7, bloomThreshold: 0.6 } as never, tracks: { warmth: [{ id: 'k', time: 0, value: 1, easing: 'linear' }] } as never };
  assert.ok(migrateLookToEffects(s));
  assert.deepEqual(s.effects!.map((e) => e.type), ['grade', 'vignette']);
  assert.equal(s.effects![0].params.base.exposure, -0.5);
  assert.equal(s.effects![0].params.tracks.warmth!.length, 1);
  assert.equal(s.effects![1].params.base.amount, 0.7);
  assert.deepEqual(Object.keys(s.look.base), ['fog'], 'fog stays; the rest moved (a lone bloom threshold is dropped)');
  assert.equal(migrateLookToEffects(s), false, 'once');
});

test('effects that read depth() are marked (comments do not count); the example is a custom effect with its sliders', () => {
  const s = newScene();
  const ex = newEffect('custom:depth');
  const plain = newEffect('custom');
  plain.code = '// depth(uv) would read the depth\nvec4 effect(vec2 uv) { return src(uv); }';
  s.effects = [ex, plain, newEffect('vignette')];
  const r = resolveEffects(s, 0);
  assert.deepEqual(r.map((x) => x.usesDepth), [true, false, false]);
  assert.equal(ex.type, 'custom');
  assert.match(r[0].shader, /float depth\(vec2 uv\)/);
  for (const ex2 of CUSTOM_EXAMPLES) for (const used of ex2.code.match(/\bp_\w+/g) ?? []) assert.ok(ex2.params.some((p) => paramName(p.id) === used), `${ex2.id} uses ${used}`);
  assert.equal(r[0].uniforms.p_far, 4, 'example slider defaults');
  const bgOnly = newEffect('custom');
  bgOnly.code = 'vec4 effect(vec2 uv) { return isBackground(uv) ? vec4(1.0) : src(uv); }';
  s.effects = [bgOnly];
  assert.equal(resolveEffects(s, 0)[0].usesDepth, true, 'isBackground() needs the depth picture too');
});

test('depth is stored in 16 bits, negative too, and read back closely', () => {
  for (const d of [-20, -3, -1, -0.5, 0, 0.05, 0.5, 1, 1.2, 3, 10, 50]) {
    const q = Math.round(depthCode(d) * 65535);
    const hi = Math.floor(q / 256), lo = q - hi * 256;
    const back = depthDecode((hi * 256 + lo) / 65535);
    assert.ok(Math.abs(back - d) < 0.01 * Math.max(1, Math.abs(d)), `${d} → ${back}`);
  }
  assert.ok(depthCode(-1) < depthCode(0) && depthCode(0) < depthCode(1), 'order kept');
});

test('scene depths: each visible instance by its camera layer id, with the nearest and furthest', () => {
  const s = newScene();
  s.instances = [{ id: 'a', depth: 0.5 }, { id: 'b', depth: 3 }, { id: 'c', depth: 9, hidden: true }] as never;
  const d = sceneDepths(s);
  assert.deepEqual([...d.layers], [['cam-a', 0.5], ['cam-b', 3]]);
  assert.deepEqual([d.near, d.far], [0.5, 3]);
});
