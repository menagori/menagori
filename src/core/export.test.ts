import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animatedSvg, exportCheck, staticSvg } from './svgExport';
import { sampleProject } from './sample';
import { muxMp4 } from './mp4';
import { muxWebm } from './webm';

test('still frame SVG matches the moment in time', () => {
  const p = sampleProject();
  const start = staticSvg(p, 0);
  assert.match(start, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 800 450"/);
  // Not drawn yet: hidden, not a zero-length dash (round ends would show a dot).
  assert.match(start, /stroke-opacity="0"/, 'fox head not drawn yet at 0s');
  assert.doesNotMatch(start, /stroke-dasharray="0 1"/);
  const end = staticSvg(p, 3);
  assert.doesNotMatch(end, /stroke-dasharray/, 'fully drawn at the end');
  assert.match(staticSvg(p, 0, { transparent: true, scale: 2 }), /width="1600" height="900">(?!<rect)/);
});

test('animated SVG uses CSS keyframes with per-segment easing and loops', () => {
  const p = sampleProject();
  const svg = animatedSvg(p, { loop: true });
  assert.match(svg, /<style>/);
  const m = /@keyframes (a\w+)\{0%\{stroke-dashoffset:1;animation-timing-function:cubic-bezier\(0\.33,1,0\.68,1\)\}40%\{stroke-dashoffset:0\}100%\{stroke-dashoffset:0\}\}/.exec(svg);
  assert.ok(m, 'draw keyframes');
  assert.match(svg, new RegExp(`animation:${m![1]} 3s linear infinite both`));
  assert.match(svg, /transform-origin:\d+(\.\d+)?px \d+(\.\d+)?px/);
  assert.match(animatedSvg(p, { loop: false }), /linear 1 both/);
  assert.doesNotMatch(svg, /<script/);
});

test('export check warns about fonts and GIF colours', () => {
  const p = sampleProject();
  assert.ok(exportCheck(p, 'svg').some((s) => s.includes('Inter')));
  assert.ok(exportCheck(p, 'gif').some((s) => s.includes('256')));
});

test('video containers have the right structure', () => {
  const samples = [{ data: new Uint8Array([0, 0, 0, 1, 0x65]), keyFrame: true }, { data: new Uint8Array([0, 0, 0, 1, 0x41]), keyFrame: false }];
  const mp4 = muxMp4({ width: 64, height: 32, fps: 30, avcC: new Uint8Array([1, 0x64, 0, 0x1f, 0xff, 0xe0, 0]), samples });
  const tag = (b: Uint8Array, at: number) => String.fromCharCode(...b.slice(at + 4, at + 8));
  assert.equal(tag(mp4, 0), 'ftyp');
  const ftypSize = new DataView(mp4.buffer).getUint32(0);
  assert.equal(tag(mp4, ftypSize), 'moov', 'index before data (fast start)');
  const webm = muxWebm({ width: 64, height: 32, fps: 30, samples });
  assert.deepEqual([...webm.slice(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
});
