// Pattern scripts: they make new shapes (dots, a maze, a sunflower spiral, a starburst, stained
// glass, gears) instead of changing the ones there. Written with the same helpers custom scripts
// get (`h`, core/polish/sandboxApi.ts), each run in 40 lines or fewer: they show what a custom
// script can do, and use the helpers the same way.
//
// Where they work: Dot fill fills the lasso (or the selection's box, or the artboard). The others
// fill the closed shapes the lasso touches or that are selected (h.region), or the lasso when there
// are none. Gears are made only on circles: one gear per circle.
//
// Random ones take a Variation setting (h.random seed), so the preview is what Run makes.

import { sandboxApi } from './sandboxApi';
import { settingValue } from './types';
import type { PolishInput, PolishResult, PolishScript, SettingSpec } from './types';
import type { ShapeValue, Vec } from '../types';

const h = sandboxApi();

const variation: SettingSpec = { key: 'seed', label: 'Variation', kind: 'number', unit: '', min: 1, max: 100, step: 1, default: 1, tip: 'Another number gives another random layout of the same kind' };
/**
 * The script's settings with their defaults filled in: `num(key)`, `size(key)` (a 'len' setting in
 * drawing units: mm in the plot export) and `on(key)` for a toggle.
 */
function settings(script: PolishScript, input: PolishInput) {
  const num = (key: string) => Number(settingValue(script, input.values, key));
  return { num, size: (key: string) => num(key) * (input.size ?? 1), on: (key: string) => settingValue(script, input.values, key) === true };
}
const done = (out: PolishResult, what: string): PolishResult => { out.note = out.added.length ? `Added ${out.added.length} ${what}.` : 'Nothing fits here: try a bigger area or smaller sizes.'; return out; };

export const dotFill: PolishScript = {
  id: 'dots',
  parts: 'whole',
  name: 'Dot fill',
  tip: 'Fills the lasso (or the selection’s box) with dots in the colour of the first shape there',
  makes: true,
  settings: [
    { key: 'gap', label: 'Spacing', kind: 'number', unit: 'len', min: 2, max: 100, default: 12, tip: 'How far apart the dots are: small packs them tight, large spreads them out' },
    { key: 'size', label: 'Dot size', kind: 'number', unit: 'len', min: 0.5, max: 40, step: 0.5, default: 3, tip: 'The radius of each dot' },
    { key: 'diamond', label: 'Diamond pattern', kind: 'toggle', default: true, tip: 'On: every other row shifted (a diamond grid). Off: a square grid' },
    { key: 'jitter', label: 'Wobble', kind: 'toggle', default: false, tip: 'Off: a neat grid. On: each dot nudged a little at random' },
    variation,
  ],
  run(input) {
    const { num, size, on } = settings(dotFill, input);
    const out = h.result(), gap = size('gap'), r = size('size'), diamond = on('diamond');
    const rnd = h.random(num('seed')), reg = h.region({ ...input, targets: [] });
    const style = { fill: h.colour(input), stroke: 'none' };
    for (const p of h.grid(reg.box, gap, diamond ? gap / 2 : gap, diamond)) {
      const c = on('jitter') ? { x: p.x + (rnd() - 0.5) * gap * 0.6, y: p.y + (rnd() - 0.5) * gap * 0.6 } : p;
      if (reg.inside(c)) h.draw(out, h.circle(c, r), style, 'Dots');
    }
    return done(out, 'dots');
  },
};

export const maze: PolishScript = {
  id: 'maze',
  parts: 'whole',
  name: 'Maze',
  tip: 'Fills the shapes (or the lasso) with a maze: one path that reaches every corridor',
  makes: true,
  settings: [
    { key: 'cell', label: 'Corridor width', kind: 'number', unit: 'len', min: 6, max: 80, default: 18, tip: 'How wide each passage is: small makes a dense maze, large a simple one' },
    { key: 'width', label: 'Wall thickness', kind: 'number', unit: 'len', min: 0.5, max: 12, step: 0.5, default: 2, tip: 'How thick the walls are drawn' },
    variation,
  ],
  run(input) {
    const { num, size } = settings(maze, input);
    const out = h.result(), cell = size('cell'), reg = h.region(input), rnd = h.random(num('seed'));
    const style = { fill: 'none', stroke: h.ink(input), strokeWidth: size('width') };
    const at = new Map<string, { row: number; col: number; open: Set<string>; seen: boolean }>();
    for (const p of h.grid(reg.box, cell)) if (reg.inside(p)) at.set(`${p.row},${p.col}`, { row: p.row, col: p.col, open: new Set(), seen: false });
    const steps: [string, number, number, string][] = [['N', -1, 0, 'S'], ['E', 0, 1, 'W'], ['S', 1, 0, 'N'], ['W', 0, -1, 'E']];
    // Carve: walk to a random unseen neighbour, back up when there is none (each separate part gets its own maze).
    for (const start of at.values()) {
      if (start.seen) continue;
      start.seen = true;
      const stack = [start];
      while (stack.length) {
        const cur = stack[stack.length - 1];
        const next = steps.map(([w, dr, dc, back]) => ({ w, back, n: at.get(`${cur.row + dr},${cur.col + dc}`) })).filter((x) => x.n && !x.n.seen);
        if (!next.length) { stack.pop(); continue; }
        const pick = next[Math.floor(rnd() * next.length)];
        cur.open.add(pick.w); pick.n!.open.add(pick.back); pick.n!.seen = true; stack.push(pick.n!);
      }
    }
    // Walls: each cell draws its top and left; its bottom and right only at the maze's edge.
    for (const c of at.values()) {
      const x0 = reg.box.x + c.col * cell, y0 = reg.box.y + c.row * cell, x1 = x0 + cell, y1 = y0 + cell;
      const wall = (w: string, a: Vec, b: Vec) => { if (!c.open.has(w)) h.draw(out, h.line(a, b), style, 'Maze'); };
      wall('N', { x: x0, y: y0 }, { x: x1, y: y0 });
      wall('W', { x: x0, y: y0 }, { x: x0, y: y1 });
      if (!at.has(`${c.row + 1},${c.col}`)) wall('S', { x: x0, y: y1 }, { x: x1, y: y1 });
      if (!at.has(`${c.row},${c.col + 1}`)) wall('E', { x: x1, y: y0 }, { x: x1, y: y1 });
    }
    return done(out, 'maze walls');
  },
};

export const sunflower: PolishScript = {
  id: 'sunflower',
  parts: 'whole',
  name: 'Sunflower',
  tip: 'Fills each shape (or the lasso) with dots on a sunflower spiral, small in the middle and bigger outwards',
  makes: true,
  settings: [
    { key: 'spread', label: 'Spiral spacing', kind: 'number', unit: 'len', min: 2, max: 30, step: 0.5, default: 7, tip: 'How far apart the dots are: small packs them tight, large spreads them out' },
    { key: 'minSize', label: 'Middle dot size', kind: 'number', unit: 'len', min: 0.5, max: 20, step: 0.5, default: 1.5, tip: 'The radius of the dots in the middle' },
    { key: 'maxSize', label: 'Outer dot size', kind: 'number', unit: 'len', min: 0.5, max: 40, step: 0.5, default: 5, tip: 'The radius of the dots at the edge' },
    { key: 'twist', label: 'Twist', kind: 'number', unit: '°', min: -5, max: 5, step: 0.1, default: 0, tip: '0: a natural sunflower. A little more or less turns the dots into curved arms' },
  ],
  run(input) {
    const { num, size } = settings(sunflower, input);
    const out = h.result(), spread = size('spread');
    const min = size('minSize'), max = size('maxSize'), turn = 137.507764 + num('twist');
    // One spiral round each shape's middle.
    for (const reg of h.regions(input)) {
      const c = reg.middle, { x, y, width, height } = reg.box;
      const reach = Math.max(...[[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => Math.hypot(px - c.x, py - c.y)));
      for (let n = 0; n < 20000; n++) {
        const r = spread * Math.sqrt(n);
        if (r > reach) break;
        const p = h.polar(c, r, n * turn);
        if (reg.inside(p)) h.draw(out, h.circle(p, min + (max - min) * Math.min(1, r / reach)), { fill: reg.ink, stroke: 'none' }, 'Sunflower');
      }
    }
    return done(out, 'dots');
  },
};

export const starburst: PolishScript = {
  id: 'starburst',
  parts: 'whole',
  name: 'Starburst',
  tip: 'Fills each shape (or the lasso) with rays from its middle out to its edge',
  makes: true,
  settings: [
    { key: 'rays', label: 'Rays', kind: 'number', unit: '', min: 4, max: 72, step: 1, default: 18, tip: 'How many rays there are' },
    { key: 'ratio', label: 'Ray width', kind: 'number', unit: '', min: 0.1, max: 0.9, step: 0.05, default: 0.5, tip: 'How much of each slice the ray fills: small makes thin beams, large leaves thin gaps' },
    { key: 'inner', label: 'Middle hole', kind: 'number', unit: 'len', min: 0, max: 100, default: 12, tip: 'The radius of the empty circle in the middle (0: the rays meet)' },
    { key: 'spin', label: 'Turn', kind: 'number', unit: '°', min: 0, max: 360, default: 0, tip: 'Turns all the rays round the middle' },
  ],
  run(input) {
    const { num, size } = settings(starburst, input);
    const out = h.result(), inner = size('inner');
    const count = Math.round(num('rays')), slice = 360 / count, half = (slice * num('ratio')) / 2;
    // One burst from each shape's middle.
    for (const reg of h.regions(input)) for (let i = 0; i < count; i++) {
      const c = reg.middle, step = Math.max(0.5, Math.hypot(reg.box.width, reg.box.height) / 800), style = { fill: reg.ink, stroke: 'none' };
      const a1 = num('spin') + i * slice - half, a2 = a1 + 2 * half;
      const r1 = h.edge(reg, c, a1, step), r2 = h.edge(reg, c, a2, step);
      if (r1 <= inner + 2 || r2 <= inner + 2) continue;
      // The outer end follows the edge between the ray's two sides.
      const tip: Vec[] = [];
      for (let k = 0; k <= 8; k++) tip.push(h.polar(c, h.edge(reg, c, a1 + ((a2 - a1) * k) / 8, step), a1 + ((a2 - a1) * k) / 8));
      const pts = inner > 0 ? [h.polar(c, inner, a1), ...tip, h.polar(c, inner, a2)] : [c, ...tip];
      h.draw(out, h.toShape(h.simplify(pts, 0.25), true), style, 'Starburst');
    }
    return done(out, 'rays');
  },
};

export const stainedGlass: PolishScript = {
  id: 'glass',
  parts: 'whole',
  name: 'Stained glass',
  tip: 'Fills the shapes (or the lasso) with glass pieces (Voronoi cells) with gaps between them',
  makes: true,
  settings: [
    { key: 'count', label: 'Pieces', kind: 'number', unit: '', min: 5, max: 150, step: 1, default: 35, tip: 'How many pieces of glass there are' },
    { key: 'gap', label: 'Gap', kind: 'number', unit: 'len', min: 0, max: 20, step: 0.5, default: 2, tip: 'The space between pieces (0: they touch)' },
    { key: 'relax', label: 'Evenness', kind: 'number', unit: '', min: 0, max: 5, step: 1, default: 1, tip: '0: jagged random pieces. Higher: pieces of about the same size, like a honeycomb' },
    { key: 'outlined', label: 'Outlines only', kind: 'toggle', default: false, tip: 'On: the outlines of the pieces. Off: filled pieces' },
    variation,
  ],
  run(input) {
    const { num, size, on } = settings(stainedGlass, input);
    const out = h.result(), reg = h.region(input), gap = size('gap'), colour = h.ink(input);
    let seeds = h.scatter(reg, Math.round(num('count')), h.random(num('seed')));
    // Evenness: move each seed to the middle of its cell, a few times (Lloyd relaxation).
    for (let k = 0; k < Math.round(num('relax')); k++) seeds = h.voronoi(seeds, reg.box).map((cell, i) => (cell.length > 2 && reg.inside(h.centroid(cell)) ? h.centroid(cell) : seeds[i]));
    const style = on('outlined') ? { fill: 'none', stroke: colour, strokeWidth: 1.5 } : { fill: colour, stroke: 'none' };
    h.voronoi(seeds, reg.box).forEach((cell, i) => {
      if (cell.length < 3 || !reg.inside(seeds[i])) return;
      const piece = h.shrink(h.clipTo(reg, cell, seeds[i]), gap);
      if (piece.length >= 3 && h.area(piece) > 1) h.draw(out, h.toShape(piece, true), style, 'Stained glass');
    });
    return done(out, 'pieces');
  },
};

/** A gear's outline round `c`: `teeth` teeth from radius `r - depth` to `r`; `scallop` makes round bumps instead. */
function gearShape(c: Vec, r: number, teeth: number, depth: number, duty: number, scallop: boolean): ShapeValue {
  const n = Math.max(3, Math.round(teeth)), step = 360 / n, inner = Math.max(r * 0.2, r - depth);
  if (scallop) {
    // One curve point per valley; its handles reach out to make the bump.
    const k = ((Math.PI * 2 * r) / n) * 0.55;
    return { closed: true, points: Array.from({ length: n }, (_, i) => {
      const a = i * step, p = h.polar(c, inner, a), out = h.polar(c, inner + depth * 1.3, a + step / 2), back = h.polar(c, inner + depth * 1.3, a - step / 2);
      return { ...p, in: h.lerp(p, back, k / Math.max(1e-6, h.dist(p, back))), out: h.lerp(p, out, k / Math.max(1e-6, h.dist(p, out))) };
    }) };
  }
  const tooth = step * duty, gap = step - tooth, bevel = Math.min(tooth, gap) * 0.15, pts: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * step + gap / 2;
    pts.push(h.polar(c, inner, a - bevel), h.polar(c, r, a + bevel), h.polar(c, r, a + tooth - bevel), h.polar(c, inner, a + tooth + bevel));
  }
  return h.toShape(pts, true);
}

export const gears: PolishScript = {
  id: 'gear',
  parts: 'whole',
  name: 'Gears',
  tip: 'Turns each circle into a gear (or a scalloped badge) of the same size: three circles make three gears',
  settings: [
    { key: 'teeth', label: 'Teeth', kind: 'number', unit: '', min: 4, max: 64, step: 1, default: 16, tip: 'How many teeth (or bumps) go round each gear' },
    { key: 'depth', label: 'Tooth depth', kind: 'number', unit: 'len', min: 2, max: 80, default: 12, tip: 'How tall each tooth is' },
    { key: 'duty', label: 'Tooth width', kind: 'number', unit: '', min: 0.2, max: 0.8, step: 0.05, default: 0.45, tip: 'How much of each step is tooth: small makes thin teeth, large thin gaps' },
    { key: 'scallop', label: 'Round bumps', kind: 'toggle', default: false, tip: 'Off: a gear with flat-topped teeth. On: a badge with round bumps' },
    { key: 'bore', label: 'Middle hole', kind: 'number', unit: 'len', min: 0, max: 120, default: 18, tip: 'The radius of the hole in the middle, in the background colour (0: no hole)' },
    { key: 'keep', label: 'Keep the circles', kind: 'toggle', default: false, tip: 'Off: each circle becomes its gear. On: the gears are added over the circles' },
  ],
  run(input) {
    const { num, size, on } = settings(gears, input);
    const out = h.result(), found = h.circles(input), depth = size('depth'), bore = size('bore');
    if (!found.length) { out.note = 'No circles here: select or lasso circles to turn into gears.'; return out; }
    for (const { id, c, r } of found) {
      const gear = gearShape(c, r, num('teeth'), Math.min(depth, r * 0.8), num('duty'), on('scallop'));
      const hole = bore > 0 && bore < (r - depth) * 0.9;
      // It looks like its circle and takes its place; the hole joins it in a group.
      h.draw(out, gear, undefined, hole ? `gear:${id}` : undefined, id);
      if (hole) h.draw(out, h.circle(c, bore), { fill: input.background ?? '#ffffff' }, `gear:${id}`, id);
      if (!on('keep')) out.removed.push(id);
    }
    out.note = `Made ${found.length} gear${found.length === 1 ? '' : 's'}.`;
    return out;
  },
};

export const PATTERN_SCRIPTS: PolishScript[] = [dotFill, maze, sunflower, starburst, stainedGlass, gears];
