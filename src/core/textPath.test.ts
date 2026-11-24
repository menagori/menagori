import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutAlong, lettersAlong } from './textPath';
import { setTextMeasurer } from './textMeasure';
import { makeText, pathNode } from './shapes';
import { emptyProject } from './sample';
import { animatedSvg, staticSvg } from './svgExport';
import { drawList } from './drawList';
import { lottieAnimation } from './lottie';

// Every letter 10 wide: easy to check.
setTextMeasurer(() => 10);
const font = { size: 20, family: 'sans-serif', weight: 400, spacing: 0 };

test('letters along a straight line: one after another, level, from the start', () => {
  const la = layoutAlong('abc', [{ x: 0, y: 50 }, { x: 200, y: 50 }], false, { ...font, start: 10, anchor: 'start' })!;
  assert.deepEqual(la.x, [20, 30, 40]);
  assert.deepEqual(la.y, [50, 50, 50]);
  assert.deepEqual(la.rotate, [0, 0, 0]);
});

test('anchor middle centres the text on the start point; spacing adds between letters', () => {
  const la = layoutAlong('abcd', [{ x: 0, y: 0 }, { x: 200, y: 0 }], false, { ...font, spacing: 2, start: 50, anchor: 'middle' })!;
  // 4 letters of 10 + 3 gaps of 2 = 46 wide, centred on 100.
  assert.deepEqual(la.x, [77, 89, 101, 113]);
});

test('a vertical line turns the letters; flip runs the other way', () => {
  const down = layoutAlong('ab', [{ x: 0, y: 0 }, { x: 0, y: 100 }], false, { ...font, start: 0, anchor: 'start' })!;
  assert.deepEqual(down.rotate, [90, 90]);
  assert.deepEqual(down.y, [0, 10]);
  const up = layoutAlong('ab', [{ x: 0, y: 0 }, { x: 0, y: 100 }], false, { ...font, start: 0, anchor: 'start', flip: true })!;
  assert.deepEqual(up.rotate, [-90, -90]);
  assert.deepEqual(up.y, [100, 90]);
});

test('closed paths wrap round; open ones carry on straight past the end', () => {
  const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const wrapped = layoutAlong('a', sq, true, { ...font, start: 99.5, anchor: 'start' })!;
  assert.ok(wrapped.x[0] < 10 && Math.abs(wrapped.y[0]) < 1e-6, JSON.stringify(wrapped));
  const past = layoutAlong('ab', [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, { ...font, start: 100, anchor: 'start' })!;
  assert.deepEqual(past.x, [10, 20]);
});

function project() {
  const p = emptyProject();
  const line = pathNode('line', [{ x: 100, y: 200 }, { x: 500, y: 200 }], false, { stroke: '#000', strokeWidth: 1 });
  const text = makeText({ x: 0, y: 0 }, 'label');
  text.geom.text = 'Hi';
  text.geom.onPath = { id: line.id };
  p.nodes = [line, text];
  return { p, line, text };
}

test('the text follows its path, wherever the path or the text layer is', () => {
  const { p, line, text } = project();
  const a = lettersAlong(p.nodes, text, 0)!;
  assert.deepEqual([a.x[0], a.y[0]], [100, 200]);
  line.base.x = 50; // the path moves: the text goes with it
  assert.deepEqual(lettersAlong(p.nodes, text, 0)!.x[0], 150);
  text.base.x = 30; // the text layer itself moves: its letters stay on the path (in its own coordinates)
  assert.deepEqual(lettersAlong(p.nodes, text, 0)!.x[0], 120);
  text.geom.onPath = { id: 'gone' };
  assert.equal(lettersAlong(p.nodes, text, 0), null);
});

test('Start along the path animates', () => {
  const { p, text } = project();
  text.tracks.textStart = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 1, value: 50, easing: 'linear' }];
  assert.equal(lettersAlong(p.nodes, text, 0.5)!.x[0], 200);
});

test('every renderer gets the letter places', () => {
  const { p, text } = project();
  const it = drawList(p, 0).items.flatMap((l) => (l.kind === 'layer' ? l.body : [])).find((b) => b.kind === 'text');
  assert.ok(it && it.kind === 'text' && it.along);
  assert.match(staticSvg(p, 0), /<text x="100 110" y="200 200" rotate="0 0"/);
  // Still: plain lists in the animated SVG; moving: a SMIL animation of them.
  assert.match(animatedSvg(p), /<text x="100 110"/);
  assert.doesNotMatch(animatedSvg(p), /attributeName="rotate"/);
  text.tracks.textStart = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 1, value: 50, easing: 'linear' }];
  assert.match(animatedSvg(p), /<animate attributeName="x"[^>]*calcMode="linear"/);
  // Lottie: one text layer per letter.
  const layers = (lottieAnimation(p).json.layers as { ty: number; t?: { d: { k: { s: { t: string } }[] } } }[]).filter((l) => l.ty === 5);
  assert.deepEqual(layers.map((l) => l.t!.d.k[0].s.t).sort(), ['H', 'i']);
});
