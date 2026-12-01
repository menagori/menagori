// Break apart: Shatter cuts filled or closed shapes into pieces, each a copy of its shape (look,
// effects, keys), all in one new group, ready to fly apart (the Burst motion script, physics).
// Shapes with holes are cut too: a piece keeps a hole that is wholly inside it. Written with the
// same helpers custom scripts get (`h`, sandboxApi.ts); the custom-script version in
// examples/scripts/shatter.velori-script.json is the worked example of those helpers.

import { sandboxApi } from './sandboxApi';
import { settingValue } from './types';
import type { PolishResult, PolishScript, PolishTarget } from './types';
import type { Vec } from '../types';

const h = sandboxApi();
type Piece = ReturnType<typeof h.pieces>[number];
type Region = ReturnType<typeof h.region>;

export const shatter: PolishScript = {
  id: 'shatter',
  name: 'Shatter',
  tip: 'Cuts shapes (or a whole group, holes and all) into pieces, each its own layer, all in one new group: ready to burst',
  parts: 'whole',
  settings: [
    { key: 'count', label: 'Pieces', kind: 'number', unit: '', min: 2, max: 200, step: 1, default: 24, tip: 'About how many pieces: a few big chunks, or lots of small bits' },
    { key: 'style', label: 'Cut', kind: 'choice', default: 'shards', options: [{ value: 'shards', label: 'Shards' }, { value: 'cracked', label: 'Cracked' }, { value: 'slices', label: 'Slices' }, { value: 'tiles', label: 'Tiles' }], tip: 'Shards: random pieces. Cracked: rings and spokes from the middle, like hit glass. Slices: like a pizza. Tiles: a grid' },
    { key: 'gap', label: 'Gap', kind: 'number', unit: 'len', min: 0, max: 20, step: 0.5, default: 0, tip: '0: the pieces touch, so it looks whole until it moves. Higher: cracks show between the pieces' },
    { key: 'together', label: 'Cut as one', kind: 'toggle', default: true, tip: 'On: one set of cuts across everything, so a group breaks like one picture. Off: each shape is cut on its own' },
    { key: 'seed', label: 'Variation', kind: 'number', unit: '', min: 1, max: 100, step: 1, default: 1, tip: 'Another number gives another random set of cuts' },
  ],
  run(input) {
    const res: PolishResult = { changed: [], removed: [], added: [] };
    const val = (k: string) => settingValue(shatter, input.values, k);
    const n = Math.round(val('count') as number), gap = (val('gap') as number) * (input.size ?? 1), rnd = h.random(val('seed') as number);
    const shapes = input.targets.filter((t) => t.kind !== 'text' && t.shape.points.length >= 3 && (t.shape.closed || t.filled));
    if (!shapes.length) { res.note = 'Lasso or select at least one filled or closed shape.'; return res; }
    const batches = val('together') ? [shapes] : shapes.map((t) => [t]);
    let cut = 0;
    for (const batch of batches) {
      const reg = h.region({ ...input, targets: batch as never });
      const cells = shatterCells(String(val('style')), reg, n, rnd, gap + 10);
      for (const t of batch) {
        const bits = cutTarget(t, cells, gap);
        // Left whole (one cell holds all of it, no gap): nothing to do.
        if (bits.length < 2 && !(bits.length === 1 && gap > 0)) continue;
        cut++;
        // One group for everything cut together (a group of shapes breaks into one group of pieces).
        const pack = val('together') ? 'shatter' : `shatter:${t.id}`;
        for (const p of bits) res.added.push({ from: t.id, ...h.pieceShape(p), pack });
        res.removed.push(t.id);
      }
    }
    res.count = res.added.length;
    res.note = cut ? `Cut ${cut} shape${cut === 1 ? '' : 's'} into ${res.added.length} pieces.` : 'Nothing to cut: try more pieces.';
    return res;
  },
};

/** The pieces of one target inside the cells (each side moved in by gap / 2), outlines tidied. */
function cutTarget(t: PolishTarget, cells: Vec[][], gap: number): Piece[] {
  const box = h.bounds((t.parts ?? [t.shape]).flatMap((r) => r.points)), diag = Math.hypot(box.width, box.height) || 1;
  const whole = h.pieces(t, Math.max(0.5, diag / 150));
  const less = (ring: Vec[]) => h.simplify([...ring, ring[0]], diag / 2000).slice(0, -1);
  const out: Piece[] = [];
  for (const cell of cells) {
    const cb = h.bounds(cell);
    if (cb.x > box.x + box.width || cb.x + cb.width < box.x || cb.y > box.y + box.height || cb.y + cb.height < box.y) continue;
    for (const p of h.clip(whole, cell, gap)) {
      if (h.area(p.outer) <= diag * diag * 1e-5) continue;
      out.push({ outer: less(p.outer), holes: p.holes.map(less).filter((r) => r.length >= 3) });
    }
  }
  return out;
}

/** Convex cells covering the region (plus a margin `pad`), in the chosen style. */
export function shatterCells(style: string, reg: Region, n: number, rnd: () => number, pad: number): Vec[][] {
  const b = reg.box, big = { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
  if (style === 'tiles') {
    const cols = Math.max(1, Math.round(Math.sqrt((n * b.width) / Math.max(b.height, 1e-6)))), rows = Math.max(1, Math.round(n / cols));
    const at = (i: number, k: number, lo: number, size: number) => (i === 0 ? lo - pad : i === k ? lo + size + pad : lo + (size * i) / k);
    const cells: Vec[][] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x0 = at(c, cols, b.x, b.width), x1 = at(c + 1, cols, b.x, b.width), y0 = at(r, rows, b.y, b.height), y1 = at(r + 1, rows, b.y, b.height);
      cells.push([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    }
    return cells;
  }
  if (style === 'shards') {
    let seeds = h.scatter(reg, n, rnd);
    // Evened out twice (Lloyd), so there are no slivers or giant pieces.
    for (let k = 0; k < 2; k++) seeds = h.voronoi(seeds, big).map((cell, i) => (cell.length > 2 && reg.inside(h.centroid(cell)) ? h.centroid(cell) : seeds[i]));
    return h.voronoi(seeds, big).filter((c) => c.length > 2);
  }
  // Spokes from the middle: Slices (one ring) or Cracked (rings, small pieces near the middle).
  const c = reg.middle, far = Math.hypot(big.width, big.height) * 2;
  const spokes = style === 'slices' ? Math.max(3, n) : Math.max(3, Math.round(Math.sqrt(n * 3)));
  const rings = style === 'slices' ? 1 : Math.max(1, Math.round(n / spokes));
  let reach = 0;
  for (const p of reg.polys.flat()) reach = Math.max(reach, h.dist(c, p));
  if (!reach) reach = Math.hypot(b.width, b.height) / 2;
  const turn = rnd() * 360, ang: number[] = [];
  for (let j = 0; j < spokes; j++) ang.push(turn + ((j + (rnd() - 0.5) * 0.4) * 360) / spokes);
  const R: number[][] = [];
  for (let k = 0; k <= rings; k++) R.push(ang.map(() => (k === 0 ? 0 : k === rings ? far : reach * Math.pow(k / rings, 1.4) * (1 + (rnd() - 0.5) * 0.3))));
  const cells: Vec[][] = [];
  for (let k = 0; k < rings; k++) for (let j = 0; j < spokes; j++) {
    const j2 = (j + 1) % spokes, a1 = ang[j], a2 = j2 ? ang[j2] : ang[0] + 360;
    const outer = [h.polar(c, R[k + 1][j], a1), h.polar(c, R[k + 1][j2], a2)];
    cells.push(k === 0 ? [c, ...outer] : [h.polar(c, R[k][j], a1), ...outer, h.polar(c, R[k][j2], a2)]);
  }
  return cells;
}
