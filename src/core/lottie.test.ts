import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { decomposeMatrix, lottieAnimation, padBez } from './lottie';
import { drawList, layerMatrix, mulMat, transformAttrMatrix } from './drawList';
import type { DrawLayer, Mat2D } from './drawList';
import { makeShape, makeText } from './shapes';
import { upsertKey } from './keyframes';
import { parseProject } from './projectFile';
import { makeClip } from './clips';
import { defaultBase } from './types';
import type { Project, SceneNode } from './types';

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[], duration = 1): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration, background: '#ffffff', nodes } as Project);
const box = (name = 'box') => { const b = makeShape('rect', { x: 0, y: 0 }, { x: 40, y: 20 }, o, name); b.base.fill = '#ff0000'; return b; };
const group = (name: string, children: SceneNode[]): SceneNode => ({ id: `g-${name}`, name, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children });

/** A Lottie property's value at frame f (keys blended in a straight line, as written). */
function valueAt(p: J, f: number): number[] {
  if (!p.a) return [p.k].flat();
  const k = p.k;
  if (f <= k[0].t) return k[0].s;
  for (let i = 0; i < k.length - 1; i++) {
    if (f < k[i + 1].t) {
      if (k[i].h) return k[i].s;
      const u = (f - k[i].t) / (k[i + 1].t - k[i].t);
      return k[i].s.map((v: number, d: number) => v + (k[i + 1].s[d] - v) * u);
    }
  }
  return k[k.length - 1].s;
}

/** A group transform as lottie-web applies it: position · rotation · skew (−sk along x) · scale · −anchor. */
function trMatrix(tr: J, f: number): Mat2D {
  const [px, py] = valueAt(tr.p, f), [ax, ay] = valueAt(tr.a, f), [sx, sy] = valueAt(tr.s, f);
  const r = (valueAt(tr.r, f)[0] * Math.PI) / 180, sk = (-(tr.sk ? valueAt(tr.sk, f)[0] : 0) * Math.PI) / 180;
  const T: Mat2D = [1, 0, 0, 1, px, py], R: Mat2D = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
  const K: Mat2D = [1, 0, Math.tan(sk), 1, 0, 0], S: Mat2D = [sx / 100, 0, 0, sy / 100, 0, 0], A: Mat2D = [1, 0, 0, 1, -ax, -ay];
  return [R, K, S, A].reduce(mulMat, T);
}
const close = (a: number[], b: number[], eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const trOf = (g: J) => g.it[g.it.length - 1];

test('a moving layer is one shape layer with a few keys; linear motion keeps only its ends', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 300, 'linear');
  const j = lottieAnimation(proj([b])).json as J;
  assert.equal(j.fr, 30); assert.equal(j.op, 30); assert.equal(j.w, 400);
  assert.deepEqual(j.layers.map((l: J) => l.ty), [4, 1]); // shapes, then the background at the back
  const tr = trOf(j.layers[0].shapes[0]);
  assert.equal(tr.p.k.length, 2);
  assert.deepEqual([tr.p.k[0].t, tr.p.k[1].t], [0, 30]);
  assert.equal((lottieAnimation(proj([b]), { transparent: true }).json as J).layers.length, 1);
});

test('transforms (anchor, rotation, scale, stretch) match the draw list exactly', () => {
  const b = box();
  const g = group('turned', [b]);
  Object.assign(g.base, { x: 120, y: 80, rotation: 25, scale: 1.5, stretch: 0.3, stretchAngle: 40 });
  g.anchor = { x: 10, y: 5 };
  upsertKey(g, 'rotation', 0, 0, 'easeInOut'); upsertKey(g, 'rotation', 1, 90, 'linear');
  const p = proj([g]);
  const j = lottieAnimation(p).json as J;
  for (const f of [0, 7, 15, 30]) {
    const outer = j.layers[0].shapes[0], inner = outer.it[0];
    const m = mulMat(trMatrix(trOf(outer), f), trMatrix(trOf(inner), f));
    const want = layerMatrix(drawList(p, f / 30).items[0] as DrawLayer);
    assert.ok(close(m, want), `frame ${f}: ${m} vs ${want}`);
  }
});

test('a static imported matrix (with skew) comes out as position, rotation, skew and scale', () => {
  for (const s of ['matrix(1.2 0.3 -0.5 0.8 10 20)', 'translate(5 6) rotate(30) skewX(20) scale(2 -1)', 'scale(-1 1)']) {
    const d = decomposeMatrix(transformAttrMatrix(s));
    const tr = { p: { k: d.p }, a: { k: [0, 0] }, s: { k: d.s }, r: { k: d.r }, sk: { k: d.sk } };
    assert.ok(close(trMatrix(tr, 0), transformAttrMatrix(s), 1e-9), s);
  }
});

test('a mask becomes a matte pair: mask layer above with td, content with tt (2 when inverted)', () => {
  const content = box('content'), m = box('hole');
  content.mask = { id: m.id };
  const j = lottieAnimation(proj([m, content]), { transparent: true }).json as J;
  assert.equal(j.layers.length, 2);
  assert.equal(j.layers[0].td, 1);
  assert.equal(j.layers[1].tt, 1);
  content.mask.invert = true;
  assert.equal((lottieAnimation(proj([m, content]), { transparent: true }).json as J).layers[1].tt, 2);
});

test('text: a text layer under null parents, its font listed, reveal as a range selector', () => {
  const t = makeText({ x: 50, y: 60 }, 'title');
  t.geom.text = 'Hello'; t.geom.fontFamily = 'Inter, system-ui, sans-serif'; t.geom.fontWeight = 700;
  upsertKey(t, 'reveal', 0, 0, 'linear'); upsertKey(t, 'reveal', 1, 1, 'linear');
  const g = group('holder', [t]);
  g.base.x = 30;
  const j = lottieAnimation(proj([g]), { transparent: true }).json as J;
  const text = j.layers.find((l: J) => l.ty === 5), nul = j.layers.find((l: J) => l.ty === 3);
  assert.ok(text && nul);
  assert.equal(text.parent, nul.ind);
  assert.deepEqual(j.fonts.list[0], { fName: 'Inter-Bold', fFamily: 'Inter, system-ui, sans-serif', fStyle: 'Bold', ascent: 75, origin: 0, fPath: '', fWeight: '' });
  assert.equal(text.t.d.k[0].s.t, 'Hello');
  assert.equal(text.t.d.k[0].s.f, 'Inter-Bold');
  const sel = text.t.a[0].s;
  assert.equal(sel.r, 2);
  assert.equal(valueAt(sel.s, 0)[0], 0); // nothing shown at the start
  assert.ok(valueAt(sel.s, 30)[0] >= 5); // all shown at the end
});

test('clips become markers (frames)', () => {
  const p = proj([box()], 2);
  p.clips = [makeClip([], 0, 1, 'idle'), makeClip([], 1, 1.5, 'jump')];
  assert.deepEqual((lottieAnimation(p).json as J).markers, [{ tm: 0, cm: 'idle', dr: 30 }, { tm: 30, cm: 'jump', dr: 15 }]);
});

test('scale: a bigger composition holding the drawing scaled in a precomp', () => {
  const j = lottieAnimation(proj([box()]), { scale: 2 }).json as J;
  assert.deepEqual([j.w, j.h], [800, 600]);
  assert.equal(j.layers[0].ty, 0);
  assert.deepEqual(j.layers[0].ks.s.k, [200, 200, 100]);
});

test('padding a path keeps its outline: extra points sit on the last one', () => {
  const b = { v: [[0, 0], [10, 0], [10, 10]], i: [[1, 1], [2, 2], [3, 3]], o: [[4, 4], [5, 5], [6, 6]], c: true };
  const p = padBez(b, 5, [0, 0]);
  assert.equal(p.v.length, 5);
  assert.deepEqual(p.v.slice(3), [[10, 10], [10, 10]]);
  assert.deepEqual(p.o[2], [0, 0]); // the old last point now leads into zero-length pieces…
  assert.deepEqual(p.o[4], [6, 6]); // …and the closing curve leaves from the last copy as before
  assert.equal(padBez({ v: [], i: [], o: [], c: true }, 3, [7, 8]).v.every((v) => v[0] === 7 && v[1] === 8), true);
});

/** Rules players enforce (found with lottie-web): checked on every example. */
test('examples: every animated path keeps its point count; dash names are unique; no empty paths', () => {
  for (const f of readdirSync('examples').filter((x) => x.endsWith('.json'))) {
    const j = lottieAnimation(parseProject(readFileSync(`examples/${f}`, 'utf8'))).json as J;
    const visit = (x: J) => {
      if (!x || typeof x !== 'object') return;
      if (x.ty === 'sh') {
        const shapes = x.ks.a ? x.ks.k.map((k: J) => k.s[0]) : [x.ks.k];
        const n = shapes[0].v.length;
        assert.ok(n > 0, `${f}: empty path`);
        assert.ok(shapes.every((s: J) => s.v.length === n && s.i.length === n && s.o.length === n), `${f}: point count changes`);
      }
      if (x.ty === 'st' && x.d) assert.equal(new Set(x.d.map((d: J) => d.nm)).size, x.d.length, `${f}: dash names`);
      Object.values(x).forEach(visit);
    };
    visit(j);
    assert.ok(j.layers.length > 0, f);
  }
});
