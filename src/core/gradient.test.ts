import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorAt, defaultGradient, formatGradient, gradientId, gradientParam, lerpGradient, mapGradient, middleColor, parseGradient, stopPositions, switchKind, uniformGradient, withStopsAt } from './gradient';
import { resolveProps } from './interpolate';
import { pathNode } from './shapes';
import { animatedSvg, staticSvg } from './svgExport';
import { lottieAnimation } from './lottie';
import { emptyProject } from './sample';
import type { Project } from './types';

const RED_BLUE = 'linear 0 0 100 0|0 #ff0000 1|1 #0000ff 1';

test('a gradient value reads and writes back the same', () => {
  const g = parseGradient(RED_BLUE)!;
  assert.equal(g.kind, 'linear');
  assert.deepEqual(g.a, { x: 0, y: 0 });
  assert.equal(g.stops.length, 2);
  assert.equal(formatGradient(g), RED_BLUE);
  assert.equal(parseGradient(''), null);
  assert.equal(parseGradient('#ff0000'), null);
  assert.equal(parseGradient('linear 0 0 1 1|0 #f00 1'), null); // one stop is not a gradient
});

test('colours between stops, and the middle colour', () => {
  const g = parseGradient(RED_BLUE)!;
  assert.equal(colorAt(g, 0.5).color, '#800080');
  assert.equal(middleColor(g), '#800080');
  assert.equal(colorAt(g, -1).color, '#ff0000');
  assert.equal(colorAt(g, 2).color, '#0000ff');
});

test('adding stops where a gradient already has those colours changes nothing', () => {
  const g = parseGradient(RED_BLUE)!;
  const more = withStopsAt(g, [0, 0.25, 0.5, 1]);
  // Within one step per channel (colours are whole numbers 0–255).
  const near = (x: string, y: string) => [1, 3, 5].every((i) => Math.abs(parseInt(x.slice(i, i + 2), 16) - parseInt(y.slice(i, i + 2), 16)) <= 1);
  for (const at of [0, 0.1, 0.3, 0.5, 0.8, 1]) assert.ok(near(colorAt(more, at).color, colorAt(g, at).color));
  assert.deepEqual(stopPositions([g, more]), [0, 0.25, 0.5, 1]);
});

test('two keys blend: line, colours and a stop that only one of them has', () => {
  const a = 'linear 0 0 100 0|0 #000000 1|1 #000000 1';
  const b = 'linear 0 100 100 100|0 #ffffff 1|0.5 #ff0000 1|1 #ffffff 0';
  const mid = parseGradient(lerpGradient(a, b, 0.5))!;
  assert.deepEqual(mid.a, { x: 0, y: 50 });
  assert.equal(mid.stops.length, 3);
  assert.equal(mid.stops[0].color, '#808080');
  assert.equal(mid.stops[1].color, '#800000');
  assert.equal(mid.stops[2].opacity, 0.5);
  assert.equal(lerpGradient(a, b, 0), a);
  assert.equal(lerpGradient(a, b, 1), b);
});

test('linear to radial does not blend: it holds until the next key', () => {
  const r = 'radial 50 50 100 50|0 #ffffff 1|1 #000000 1';
  assert.equal(lerpGradient(RED_BLUE, r, 0.7), RED_BLUE);
});

test('keyed gradients play through resolveProps', () => {
  const n = pathNode('n', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], true, { fill: '#000000' });
  const solid = formatGradient(uniformGradient(parseGradient(RED_BLUE)!, '#00ff00'));
  n.tracks.fillGradient = [
    { id: 'a', time: 0, value: solid, easing: 'linear' },
    { id: 'b', time: 1, value: RED_BLUE, easing: 'linear' },
  ];
  const g = parseGradient(resolveProps(n, 0.5).fillGradient)!;
  assert.equal(g.stops[0].color, '#808000');
  assert.equal(resolveProps(n, 1).fillGradient, RED_BLUE);
  assert.equal(resolveProps(pathNode('p', [{ x: 0, y: 0 }, { x: 1, y: 1 }], false, {}), 0).fillGradient, undefined);
});

test('a first gradient spans the layer box; switching kind keeps the colours', () => {
  const g = defaultGradient('linear', '#ff0000', { x: 10, y: 20, w: 100, h: 40 });
  assert.deepEqual([g.a, g.b], [{ x: 10, y: 40 }, { x: 110, y: 40 }]);
  assert.equal(g.stops[0].color, '#ff0000');
  const r = switchKind(g, 'radial');
  assert.equal(r.kind, 'radial');
  assert.deepEqual(r.a, { x: 60, y: 40 });
  assert.deepEqual(r.stops, g.stops);
});

test('moving the points, where a point falls, and stable ids', () => {
  const moved = parseGradient(mapGradient(RED_BLUE, (p) => ({ x: p.x * 2 + 5, y: p.y })))!;
  assert.deepEqual([moved.a, moved.b], [{ x: 5, y: 0 }, { x: 205, y: 0 }]);
  const g = parseGradient(RED_BLUE)!;
  assert.equal(gradientParam(g, { x: 25, y: 99 }), 0.25);
  assert.equal(gradientParam(g, { x: -5, y: 0 }), 0);
  assert.equal(gradientParam(parseGradient('radial 0 0 10 0|0 #000000 1|1 #ffffff 1')!, { x: 0, y: 5 }), 0.5);
  assert.equal(gradientId(RED_BLUE), gradientId(RED_BLUE));
  assert.notEqual(gradientId(RED_BLUE), gradientId(RED_BLUE.replace('#0000ff', '#00ff00')));
});

// ---------- Exports ----------


function gradientProject(animated: boolean): Project {
  const p = emptyProject();
  p.duration = 2;
  const sq = pathNode('sq', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], true, { fill: '#800080', fillGradient: RED_BLUE });
  if (animated) sq.tracks.fillGradient = [
    { id: 'a', time: 0, value: RED_BLUE, easing: 'linear' },
    { id: 'b', time: 2, value: 'linear 0 100 0 0|0 #00ff00 1|1 #0000ff 0.5', easing: 'linear' },
  ];
  p.nodes = [sq];
  return p;
}

test('static SVG paints the gradient (and not while the fill is off)', () => {
  const svg = staticSvg(gradientProject(false), 0);
  assert.match(svg, /<linearGradient id="(kfg-[a-z0-9]+)" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">/);
  assert.match(svg, /fill="url\(#kfg-[a-z0-9]+\)"/);
  const off = gradientProject(false);
  off.nodes[0].base.fill = 'none';
  assert.doesNotMatch(staticSvg(off, 0), /Gradient/);
});

test('animated SVG: a keyed gradient plays with SMIL on its line and stops', () => {
  const svg = animatedSvg(gradientProject(true));
  assert.match(svg, /<linearGradient id="[^"]*g-[^"]*"/);
  assert.match(svg, /<animate attributeName="y1"/);
  assert.match(svg, /<animate attributeName="stop-color"[^>]*values="#ff0000;#00ff00"/);
  assert.match(svg, /<animate attributeName="stop-opacity"[^>]*values="1;0.5"/);
  assert.equal(animatedSvg(gradientProject(false)).includes('<animate attributeName="stop-color"'), false);
});

test('Lottie gets a gradient fill with the same stops in every key', () => {
  const json = JSON.stringify(lottieAnimation(gradientProject(true)).json);
  assert.match(json, /"ty":"gf"/);
  assert.match(json, /"g":\{"p":2/);
});
