// Plot export: the project at time t turned into pen strokes on a paper, in mm, by running the
// polish scripts on a copy (single-stroke text, hatch fills, remove hidden lines, tidy-ups,
// plot order) and flattening what is left to polylines, one set per pen. The project itself is
// not changed. Writers: plotSvg (Inkscape layers per pen, read by AxiDraw / Saxi / vpype) and plotDxf.

import type { Project, ShapeValue, Vec } from '../types';
import { collectTargets, applyResult } from '../polish/targets';
import { foldResult, forScript } from '../polish/compound';
import type { PolishTarget, PolishScript } from '../polish/types';
import { removeDuplicates } from '../polish/duplicates';
import { joinEnds } from '../polish/endScripts';
import { cleanUp } from '../polish/pointScripts';
import { hatchFills, planOrder, removeHidden, singleStrokeText, travelLength } from '../polish/plotScripts';
import { addBridges, cutoutText } from '../polish/cutScripts';
import { pointsToD } from '../pathPoints';
import { flatten, parsePathD } from '../flatten';
import type { HersheyFace } from './hersheyData';

export interface PlotOptions {
  format: 'svg' | 'dxf';
  /** Paper size in mm (as it lies: width × height). */
  paper: { w: number; h: number };
  /** Margin on every side, mm. */
  margin: number;
  /** 'fit': as big as fits inside the margins; 'actual': 1 artboard px = 1/96 inch. */
  scale: 'fit' | 'actual';
  /** The drawing on the paper: upright (0), turned a quarter clockwise (90) or anticlockwise (-90),
   *  for plotters that only take paper one way round. */
  turn: 0 | 90 | -90;
  /** One pen for everything, or one pen (layer) per stroke colour. */
  pens: 'one' | 'colour';
  /** With a pen per colour: every pen in a file of its own (zipped) instead of layers in one file. */
  split: boolean;
  /** Pen width, mm (line width in the file and preview; hatch and letters use it too). */
  penWidth: number;
  fills: 'hatch' | 'outline' | 'none';
  hatch: { spacing: number; angle: number; cross: boolean; outline: boolean };
  hidden: boolean;
  /** Text as single-line letters (a pen), stencil letters (filled, for cutting) or left out. */
  text: 'strokes' | 'stencil' | 'none';
  face: HersheyFace;
  /** Bridges across holes in filled shapes (for cutting): width in mm, two per hole or one. */
  bridges: { on: boolean; width: number; two: boolean };
  tidy: { duplicates: boolean; join: boolean; cleanUp: boolean };
  order: boolean;
  /** Drawing speed, mm/s (pen-up moves are taken as 3× faster), for the time estimate. */
  speed: number;
}

export const DEFAULT_PLOT: PlotOptions = {
  format: 'svg', paper: { w: 297, h: 210 }, margin: 10, scale: 'fit', turn: 0, pens: 'colour', split: false, penWidth: 0.5,
  fills: 'hatch', hatch: { spacing: 1.5, angle: 45, cross: false, outline: true }, hidden: true,
  text: 'strokes', face: 'sans', bridges: { on: false, width: 1.5, two: true }, tidy: { duplicates: true, join: true, cleanUp: true }, order: true, speed: 25,
};

export const PAPERS: { id: string; label: string; w: number; h: number }[] = [
  { id: 'a5', label: 'A5', w: 148, h: 210 }, { id: 'a4', label: 'A4', w: 210, h: 297 }, { id: 'a3', label: 'A3', w: 297, h: 420 },
  { id: 'letter', label: 'Letter', w: 215.9, h: 279.4 }, { id: 'tabloid', label: 'Tabloid', w: 279.4, h: 431.8 },
];

export interface PlotPen { colour: string; width: number; lines: { pts: Vec[]; closed: boolean }[] }

export interface PlotResult {
  /** Paper, mm. */
  width: number;
  height: number;
  pens: PlotPen[];
  /** Pen-up moves in plot order (mm), for the preview. */
  travel: [Vec, Vec][];
  stats: { lines: number; drawn: number; travelBefore: number; travelAfter: number; seconds: number };
  /** What each step did (for the wizard). */
  steps: { text: number; bridges: number; hatch: number; hidden: number; duplicates: number; join: number; cleanUp: number };
  /** Things to know (drawing bigger than the paper…). */
  notes: string[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** The pen a target is drawn with, with a pen per colour: its stroke colour. */
const penColour = (x: PolishTarget) => (x.style?.stroke ?? '#000000').toLowerCase();

/** How the drawing lies on the paper: `k` mm per artboard unit, its size on the paper (mm, as
 *  turned) and `toPaper`, artboard → paper mm (turned, scaled, centred). */
export function plotPlacement(project: { width: number; height: number }, o: Pick<PlotOptions, 'paper' | 'margin' | 'scale' | 'turn'>) {
  const W = project.width, H = project.height;
  const turned = o.turn === 90 || o.turn === -90;
  const dw = turned ? H : W, dh = turned ? W : H; // the drawing as it lies, artboard units
  const aw = o.paper.w - 2 * o.margin, ah = o.paper.h - 2 * o.margin;
  const k = o.scale === 'fit' ? Math.max(1e-6, Math.min(aw / dw, ah / dh)) : 25.4 / 96;
  const ox = (o.paper.w - dw * k) / 2, oy = (o.paper.h - dh * k) / 2;
  // A quarter clockwise: the left edge becomes the top (x, y) → (H − y, x); anticlockwise (y, W − x).
  const turn = (p: Vec): Vec => (o.turn === 90 ? { x: H - p.y, y: p.x } : o.turn === -90 ? { x: p.y, y: W - p.x } : p);
  const toPaper = (p: Vec): Vec => { const q = turn(p); return { x: q.x * k + ox, y: q.y * k + oy }; };
  return { k, w: dw * k, h: dh * k, fits: dw * k <= aw + 1e-6 && dh * k <= ah + 1e-6, toPaper };
}

/** The plot of the project at time t with these options. */
export function planPlot(project: Project, t: number, o: PlotOptions): PlotResult {
  const place = plotPlacement(project, o);
  const k = place.k; // mm per artboard unit
  const notes: string[] = [];
  if (!place.fits) notes.push('At actual size the drawing is bigger than the paper inside its margins: parts will be cut off. Choose “Fit to the paper” or a bigger paper.');

  let ids = 0;
  const newId = () => `plot${++ids}`;
  // Shapes with holes or several parts come whole; each step gets them as its script takes them.
  let targets: PolishTarget[] = collectTargets(project, t, { text: true, compound: true }).map((f) => f.target);
  const lasso = { add: [[{ x: -1e7, y: -1e7 }, { x: 1e7, y: -1e7 }, { x: 1e7, y: 1e7 }, { x: -1e7, y: 1e7 }]], sub: [] };
  const size = 1 / k; // artboard units per mm
  const unit = 0.1 * size; // "px" tolerances become tenths of a mm
  const steps = { text: 0, bridges: 0, hatch: 0, hidden: 0, duplicates: 0, join: 0, cleanUp: 0 };
  /** Runs a script on the targets (or those `only` picks) and applies its result to all of them. */
  const run = (s: PolishScript, values: Record<string, number | boolean | string>, only?: (x: PolishTarget) => boolean) => {
    const prep = forScript(s, (only ? targets.filter(only) : targets).map((target) => ({ target })));
    const byId = new Map(targets.map((x) => [x.id, x]));
    const raw = s.run({ lasso, targets: prep.found.map((f) => f.target), values, unit, size, background: project.background });
    const r = foldResult(raw, prep.rings, (id) => byId.get(id)?.parts);
    targets = applyResult(targets, r, newId);
    return r;
  };

  // Text: single strokes, stencil letters (filled outlines), or left out (there are no outlines to trace).
  if (o.text === 'strokes') steps.text = run(singleStrokeText, { face: o.face, width: o.penWidth }).removed.length;
  else if (o.text === 'stencil') steps.text = run(cutoutText, {}).removed.length;
  targets = targets.filter((x) => x.kind !== 'text');
  // Bridges across holes, while fills are still fills.
  if (o.bridges.on) steps.bridges = run(addBridges, { width: o.bridges.width, two: o.bridges.two }).count ?? 0;
  // Fills.
  if (o.fills === 'hatch') steps.hatch = run(hatchFills, { ...o.hatch, width: o.penWidth }).restyled?.length ?? 0;
  else {
    targets = targets.map((x) => {
      if (!x.filled) return x;
      const keep = x.stroked ? { stroke: x.style!.stroke, strokeWidth: x.style!.strokeWidth } : o.fills === 'outline' ? { stroke: x.style!.fill, strokeWidth: o.penWidth * size } : { stroke: 'none', strokeWidth: 0 };
      const style = { ...x.style!, fill: 'none', ...keep };
      return { ...x, style, filled: false, stroked: style.stroke !== 'none' };
    });
  }
  if (o.hidden) { const r = run(removeHidden, {}); steps.hidden = r.changed.length + r.removed.length; }
  // Tidy-ups measured in pen widths (their "px" settings are tenths of a mm here): lines closer
  // than a pen width draw over each other, ends within one touch, specks under two are dots.
  const pw = o.penWidth / 0.1;
  // Ends closer than this are joined: never as far as half a bridge, or the gaps close again.
  const joinGap = o.bridges.on ? Math.max(0.5, Math.min(pw, (o.bridges.width / 0.1) * 0.4)) : Math.max(1, pw);
  if (o.tidy.duplicates) {
    // With a pen per colour, lines of different colours that lie on each other are both drawn
    // (each by its own pen, or in its own file): only lines of one colour are doubles.
    const dupes = { distance: Math.max(1, pw), length: Math.max(10, pw * 4) };
    const colours = o.pens === 'colour' ? [...new Set(targets.map(penColour))] : [null];
    for (const c of colours) { const r = run(removeDuplicates, dupes, c === null ? undefined : (x) => penColour(x) === c); steps.duplicates += r.changed.length + r.removed.length; }
  }
  if (o.tidy.join) {
    // Joins happen once per path per run: a few rounds join chains.
    for (let i = 0; i < 4; i++) { const r = run(joinEnds, { gap: joinGap }); const n = r.removed.length + r.changed.filter((c) => c.shape.closed).length; steps.join += n; if (!n) break; }
  }
  if (o.tidy.cleanUp) { const r = run(cleanUp, { min: Math.max(4, pw * 2) }); steps.cleanUp = r.removed.length; }

  // Flatten to polylines on the paper, by pen.
  const tol = 0.02 * size;
  const toMm = (p: Vec): Vec => { const q = place.toPaper(p); return { x: r3(q.x), y: r3(q.y) }; };
  const pens = new Map<string, PlotPen>();
  for (const x of targets) {
    if (!x.stroked || x.kind === 'text' || x.shape.points.length < 2) continue;
    const colour = o.pens === 'one' ? '#000000' : penColour(x);
    if (!pens.has(colour)) pens.set(colour, { colour, width: o.penWidth, lines: [] });
    // Every ring of a shape with holes or several parts is a line of its own.
    for (const ring of x.parts ?? [x.shape]) {
      if (ring.points.length < 2) continue;
      for (const pl of flatten(parsePathD(pointsToD(ring.points, ring.closed)), tol)) {
        if (pl.points.length < 2) continue;
        pens.get(colour)!.lines.push({ pts: pl.points.map(toMm), closed: pl.closed });
      }
    }
  }
  // Plot order, pen by pen.
  const travel: [Vec, Vec][] = [];
  let travelBefore = 0, travelAfter = 0;
  for (const pen of pens.values()) {
    const shapes: ShapeValue[] = pen.lines.map((l) => ({ points: l.pts.map((p) => ({ ...p })), closed: l.closed }));
    travelBefore += travelLength(shapes);
    if (o.order) {
      const plan = planOrder(shapes.map((s, i) => ({ id: String(i), shape: s })), { reverse: true, reloop: true });
      pen.lines = plan.map((p) => ({ pts: p.shape.points.map((q) => ({ x: q.x, y: q.y })), closed: p.shape.closed }));
    }
    let at: Vec = { x: 0, y: 0 };
    for (const l of pen.lines) { travel.push([at, l.pts[0]]); at = l.closed ? l.pts[0] : l.pts[l.pts.length - 1]; }
    travelAfter += travelLength(pen.lines.map((l) => ({ points: l.pts.map((p) => ({ ...p })), closed: l.closed })));
  }
  const list = [...pens.values()];
  const lines = list.reduce((n, p) => n + p.lines.length, 0);
  let drawn = 0;
  for (const p of list) for (const l of p.lines) {
    for (let i = 1; i < l.pts.length; i++) drawn += Math.hypot(l.pts[i].x - l.pts[i - 1].x, l.pts[i].y - l.pts[i - 1].y);
    if (l.closed) drawn += Math.hypot(l.pts[0].x - l.pts[l.pts.length - 1].x, l.pts[0].y - l.pts[l.pts.length - 1].y);
  }
  const seconds = drawn / o.speed + travelAfter / (o.speed * 3) + lines * 0.3;
  if (!lines) notes.push('Nothing to plot: no lines are left (filled shapes need Hatch or Outline, text needs single-line or stencil letters).');
  return { width: o.paper.w, height: o.paper.h, pens: list, travel, stats: { lines, drawn, travelBefore, travelAfter, seconds }, steps, notes };
}

const f = (n: number) => String(Math.round(n * 1000) / 1000);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Which pens a file holds: all, or the one at index `only` (a file per pen keeps the pen's number). */
const pensOf = (r: PlotResult, only?: number) => r.pens.map((p, i) => ({ p, i })).filter((x) => only === undefined || x.i === only);

/** A plotter SVG: the paper in mm, one Inkscape layer per pen ("1 #000000", …), strokes only, in plot order.
 *  `only`: just that pen (index), for a file per pen. */
export function plotSvg(r: PlotResult, name = 'plot', only?: number): string {
  const layers = pensOf(r, only).map(({ p, i }) => {
    const paths = p.lines.map((l) => `<path d="M${l.pts.map((q) => `${f(q.x)} ${f(q.y)}`).join(' L')}${l.closed ? ' Z' : ''}"/>`).join('');
    return `<g inkscape:groupmode="layer" inkscape:label="${i + 1} ${esc(p.colour)}" id="pen${i + 1}" fill="none" stroke="${esc(p.colour)}" stroke-width="${f(p.width)}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${f(r.width)}mm" height="${f(r.height)}mm" viewBox="0 0 ${f(r.width)} ${f(r.height)}">\n<title>${esc(name)}</title>\n${layers}\n</svg>\n`;
}

/** Nearest AutoCAD colour index (1–7) for a pen colour, so layers show in roughly their colour. */
function aci(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 7;
  const v = parseInt(m[1], 16), rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  const table: [number, number[]][] = [[1, [255, 0, 0]], [2, [255, 255, 0]], [3, [0, 255, 0]], [4, [0, 255, 255]], [5, [0, 0, 255]], [6, [255, 0, 255]], [7, [0, 0, 0]], [8, [128, 128, 128]]];
  let best = 7, bd = Infinity;
  for (const [i, c] of table) { const d = c.reduce((s, x, j) => s + (x - rgb[j]) ** 2, 0); if (d < bd) { bd = d; best = i; } }
  return best;
}

/** A DXF (R12, mm, y up): one layer per pen (PEN1, PEN2…), every line a POLYLINE, in plot order.
 *  `only`: just that pen (index), for a file per pen; the paper and positions are the same in every
 *  file, and two POINTs at opposite paper corners (layer PAPER) make every file the same size in
 *  apps that size a DXF by what is in it rather than by its header. */
export function plotDxf(r: PlotResult, only?: number): string {
  const pens = pensOf(r, only);
  const out: string[] = [];
  const g = (code: number, v: string | number) => { out.push(String(code), typeof v === 'number' ? f(v) : v); };
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$MEASUREMENT'); g(70, '1');
  g(9, '$EXTMIN'); g(10, 0); g(20, 0); g(9, '$EXTMAX'); g(10, r.width); g(20, r.height); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, '1'); g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, '0'); g(3, 'Solid line'); g(72, '65'); g(73, '0'); g(40, 0); g(0, 'ENDTAB');
  const corners = only !== undefined;
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, String(pens.length + (corners ? 1 : 0)));
  pens.forEach(({ p, i }) => { g(0, 'LAYER'); g(2, `PEN${i + 1}`); g(70, '0'); g(62, String(aci(p.colour))); g(6, 'CONTINUOUS'); });
  if (corners) { g(0, 'LAYER'); g(2, 'PAPER'); g(70, '0'); g(62, '8'); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  if (corners) for (const [x, y] of [[0, 0], [r.width, r.height]]) { g(0, 'POINT'); g(8, 'PAPER'); g(10, x); g(20, y); }
  pens.forEach(({ p, i }) => {
    for (const l of p.lines) {
      g(0, 'POLYLINE'); g(8, `PEN${i + 1}`); g(66, '1'); g(70, l.closed ? '1' : '0');
      for (const q of l.pts) { g(0, 'VERTEX'); g(8, `PEN${i + 1}`); g(10, q.x); g(20, r.height - q.y); }
      g(0, 'SEQEND'); g(8, `PEN${i + 1}`);
    }
  });
  g(0, 'ENDSEC'); g(0, 'EOF');
  return out.join('\n') + '\n';
}

/** A file name part for a pen: "pen2-ff0000". */
export const penFileName = (r: PlotResult, i: number) => `pen${i + 1}-${r.pens[i].colour.replace(/[^\w]+/g, '')}`;
