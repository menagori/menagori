import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { apngDelays, encodeApng, readPngChunks } from './apng';
import { webpDurations } from './webpAnim';
import { sheetJson, sheetLayout } from './spriteSheet';
import { muxWebm } from './webm';
import { ByteWriter, concat, crc32 } from './binary';

/** A tiny RGBA PNG of one colour, made here so the test does not need a browser. */
function png(w: number, h: number, rgba: [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgba, y * (1 + w * 4) + 1 + x * 4);
  const ch = (type: string, data: Uint8Array) => { const td = concat([new ByteWriter().ascii(type).toBytes(), data]); return new ByteWriter().u32be(data.length).bytes(td).u32be(crc32(td)).toBytes(); };
  return concat([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    ch('IHDR', new ByteWriter().u32be(w).u32be(h).u8(8).u8(6).u8(0).u8(0).u8(0).toBytes()),
    ch('IDAT', new Uint8Array(deflateSync(raw))),
    ch('IEND', new Uint8Array(0)),
  ]);
}

test('APNG: one control chunk per frame, numbered in order, frames after the first as fdAT', () => {
  const frames = [png(4, 3, [255, 0, 0, 255]), png(4, 3, [0, 255, 0, 128]), png(4, 3, [0, 0, 255, 0])];
  const a = encodeApng(frames, apngDelays(3, 30), 0);
  const chunks = readPngChunks(a);
  const types = chunks.map((c) => c.type);
  assert.deepEqual(types, ['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND']);
  const seq = chunks.filter((c) => c.type === 'fcTL' || c.type === 'fdAT').map((c) => new DataView(c.data.buffer, c.data.byteOffset).getUint32(0));
  assert.deepEqual(seq, [0, 1, 2, 3, 4]);
  const actl = chunks[1].data;
  assert.equal(new DataView(actl.buffer, actl.byteOffset).getUint32(0), 3);
  const fctl = chunks[2].data;
  const dv = new DataView(fctl.buffer, fctl.byteOffset);
  assert.equal(dv.getUint16(20), 1); assert.equal(dv.getUint16(22), 30);
  writeFileSync('/tmp/kf-test.apng', a);
});

test('WebP frame durations add up without drift', () => {
  const d = webpDurations(30, 30);
  assert.equal(d.reduce((x, y) => x + y), 1000);
  assert.ok(d.every((v) => v === 33 || v === 34));
  assert.equal(webpDurations(24, 24).reduce((x, y) => x + y), 1000);
});

test('sprite sheet layout and JSON', () => {
  const l = sheetLayout(90, 400, 225, 0);
  assert.equal(l.columns * l.rows >= 90, true);
  assert.ok(Math.abs(l.width / l.height - 1) < 0.6); // roughly square
  const fixed = sheetLayout(10, 100, 100, 4);
  assert.deepEqual([fixed.columns, fixed.rows, fixed.width, fixed.height], [4, 3, 400, 300]);
  const j = JSON.parse(sheetJson('fox', 10, 100, 100, 30, fixed, true));
  assert.equal(j.frames.length, 10);
  assert.deepEqual(j.frames[5], { x: 100, y: 100, w: 100, h: 100, time: 0.1667 });
});

test('WebM with alpha: BlockGroups with BlockAdditions and AlphaMode on the track', () => {
  const samples = [
    { data: Uint8Array.from([1, 2, 3]), keyFrame: true, alpha: Uint8Array.from([9, 9]) },
    { data: Uint8Array.from([4, 5]), keyFrame: false, alpha: Uint8Array.from([8]) },
  ];
  const w = muxWebm({ width: 10, height: 10, fps: 30, samples });
  const hex = Buffer.from(w).toString('hex');
  assert.ok(hex.includes('53c08101')); // AlphaMode = 1
  assert.ok(hex.includes('75a1')); // BlockAdditions
  assert.ok(hex.includes('ee8101')); // BlockAddID = 1
  const plain = Buffer.from(muxWebm({ width: 10, height: 10, fps: 30, samples: samples.map(({ alpha: _a, ...s }) => s) })).toString('hex');
  assert.ok(!plain.includes('53c08101'));
});
