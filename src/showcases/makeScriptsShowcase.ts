// Builds example 27-polish-scripts: every polish script by name, with a small drawing before it
// runs and the same drawing after (the "after" is made by running the real script, so it stays
// true when a script changes: rerun this). Helper marks (red dots on line ends, blue dots on
// points, thin red centre lines, dashed pen-up moves) show what a script changes when the picture
// alone looks the same. Panels, labels and marks are locked, so Polish → Whole drawing only
// touches the drawings.
// Run: npm run showcases:scripts

import { mkdirSync, writeFileSync } from 'node:fs';
import { serializeProject } from '../core/projectFile';
import { makeText, pathNode } from '../core/shapes';
import { emptyGroup } from '../core/groups';
import { newId } from '../core/ids';
import { parseSubpaths, rectPoints, reversePoints, starPoints } from '../core/pathPoints';
import { foldResult, forScript, ringsGeom } from '../core/polish/compound';
import { POLISH_SCRIPTS, polishScript } from '../core/polish';
import type { PolishTarget } from '../core/polish';
import { applyResult, collectTargets, ellipsePoints } from '../core/polish/targets';
import type { PathPoint, Project, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });
const INK = '#292524';
const ink = (name: string, points: PathPoint[], closed = false, width = 3): SceneNode => {
  const n = pathNode(name, points, closed, { fill: 'none', stroke: INK, strokeWidth: width });
  n.strokeStyle = { cap: 'round', join: 'round' };
  return n;
};
const fill = (name: string, points: PathPoint[], color: string, stroke = 'none'): SceneNode =>
  pathNode(name, points, true, { fill: color, stroke, strokeWidth: stroke === 'none' ? 1 : 2 });
/** A filled shape with holes: the first outline, minus the others (drawn the other way round). */
const holed = (name: string, outlines: PathPoint[][], color: string): SceneNode => {
  const n = fill(name, outlines[0], color);
  n.geom = ringsGeom({}, outlines.map((pts, i) => ({ points: i ? reversePoints(pts) : pts, closed: true })));
  return n;
};
const text = (name: string, at: Vec, content: string, size: number, color = INK, weight = 700, anchor: 'start' | 'middle' | 'end' = 'start'): SceneNode => {
  const t = makeText(at, name);
  Object.assign(t.geom, { text: content, fontSize: size, fontWeight: weight, textAnchor: anchor });
  t.base = defaultBase({ fill: color });
  return t;
};
const dot = (at: Vec, color: string, r = 3.5): SceneNode => ({
  id: newId(), name: 'mark', type: 'ellipse', base: defaultBase({ fill: color, stroke: 'none', strokeWidth: 1 }),
  anchor: { x: at.x, y: at.y }, geom: { cx: at.x, cy: at.y, rx: r, ry: r }, tracks: {}, locked: true,
});
/** A wobbly line from a to b through n points (a hand-drawn stroke). */
const shaky = (a: Vec, b: Vec, n: number, amp: number, seed = 1): PathPoint[] => {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, w = i === 0 || i === n ? 0 : Math.sin((i + seed) * 2.3) * amp;
    return P(Math.round((a.x + dx * t - (dy / l) * w) * 100) / 100, Math.round((a.y + dy * t + (dx / l) * w) * 100) / 100);
  });
};
/** A wobbly closed loop round (cx, cy). */
const wobblyLoop = (cx: number, cy: number, r: number, n: number, amp: number): PathPoint[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, rr = r + Math.sin(i * 1.7) * amp;
    return P(Math.round((cx + rr * Math.cos(a)) * 100) / 100, Math.round((cy + rr * Math.sin(a)) * 100) / 100);
  });

/** Every point of a layer (and its handles, text anchor, ellipse centre) moved by (dx, dy); new ids. */
function shifted(n: SceneNode, dx: number, dy: number): SceneNode {
  const c: SceneNode = JSON.parse(JSON.stringify(n));
  c.id = newId();
  const mv = (v: Vec): Vec => ({ x: v.x + dx, y: v.y + dy });
  const mvAll = (pts: PathPoint[]) => pts.map((p) => ({ ...p, ...mv(p), ...(p.in ? { in: mv(p.in) } : {}), ...(p.out ? { out: mv(p.out) } : {}) }));
  if (c.geom.points) c.geom.points = mvAll(c.geom.points);
  if (c.geom.d && !c.geom.points) c.geom = ringsGeom(c.geom, parseSubpaths(c.geom.d)!.map((r) => ({ points: mvAll(r.points), closed: r.closed })));
  if (c.geom.x !== undefined) c.geom.x += dx;
  if (c.geom.y !== undefined) c.geom.y += dy;
  if (c.geom.cx !== undefined) c.geom.cx += dx;
  if (c.geom.cy !== undefined) c.geom.cy += dy;
  c.anchor = mv(c.anchor);
  return c;
}

type Mark = 'ends' | 'points' | 'wire' | 'travel';
interface Sample { id: string; note?: string; values?: Record<string, number | boolean | string>; marks?: Mark[]; draw: () => SceneNode[] }

const BG = '#ffffff';
const EVERYWHERE = { add: [[P(-1e5, -1e5), P(1e5, -1e5), P(1e5, 1e5), P(-1e5, 1e5)]], sub: [] };

/** Runs a script on the layers (all plain, untransformed) and returns the layers it leaves, plus pen-up moves (Plot order). */
function runScript(id: string, nodes: SceneNode[], values: Record<string, number | boolean | string> = {}): { nodes: SceneNode[]; travel?: Vec[][] } {
  const script = polishScript(id)!;
  const project: Project = { format: 'menagori', version: 1, name: 'x', mode: 'still', width: 2000, height: 2000, fps: 30, duration: 1, background: BG, nodes };
  const targets = collectTargets(project, 0, { text: true, compound: true }).map((f) => f.target);
  // The box round the drawing is the area patterns fill when there is no shape to fill (Dot fill).
  const all = targets.flatMap((t) => t.shape.points);
  const area = all.length ? { x: Math.min(...all.map((p) => p.x)), y: Math.min(...all.map((p) => p.y)), width: Math.max(...all.map((p) => p.x)) - Math.min(...all.map((p) => p.x)), height: Math.max(...all.map((p) => p.y)) - Math.min(...all.map((p) => p.y)) } : undefined;
  // Shapes with holes go to the script as the editor gives them (rings, whole or left out).
  const prep = forScript(script, targets.map((target) => ({ target })));
  const byTarget = new Map(targets.map((t) => [t.id, t]));
  const res = foldResult(script.run({ lasso: EVERYWHERE, targets: prep.found.map((f) => f.target), values, unit: 1, background: BG, area }), prep.rings, (x) => byTarget.get(x)?.parts);
  const after = applyResult(targets, res, newId);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const sourceOf = new Map<PolishTarget, SceneNode>();
  // New targets have no layer: give them the look of the layer they came from.
  after.forEach((t, i) => {
    const own = byId.get(t.id);
    if (own) { sourceOf.set(t, own); return; }
    const a = res.added[after.slice(0, i).filter((x) => !byId.has(x.id)).length];
    const from = a?.from ? byId.get(a.from) : undefined;
    if (from) sourceOf.set(t, from);
  });
  const out = after.map((t) => {
    const src = sourceOf.get(t);
    if (t.kind === 'text' && src) return src;
    const st = t.style ?? { fill: 'none', stroke: INK, strokeWidth: 1 };
    const n = pathNode(src?.name ?? 'piece', t.shape.points, t.shape.closed, { fill: t.shape.closed ? st.fill : 'none', stroke: st.stroke, strokeWidth: st.strokeWidth || 1 });
    if (t.parts) n.geom = ringsGeom({}, t.parts.map((r) => ({ points: r.points, closed: r.closed })));
    if (src?.strokeStyle && st.stroke !== 'none') n.strokeStyle = { ...src.strokeStyle };
    return n;
  });
  // The plotter's pen starts at the paper's corner: that first move is left out here.
  return { nodes: out, travel: res.travel?.filter((m) => !m.some((v) => Math.abs(v.x) < 1e-6 && Math.abs(v.y) < 1e-6)) };
}

/** Pen-up moves when lines are drawn in the order they are stacked. */
function travelOf(nodes: SceneNode[]): Vec[][] {
  const lines = nodes.filter((n) => n.geom.points?.length);
  const out: Vec[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1].geom.points!, b = lines[i].geom.points!;
    out.push([lines[i - 1].geom.closed ? a[0] : a[a.length - 1], b[0]]);
  }
  return out;
}

function marks(nodes: SceneNode[], kinds: Mark[], travel?: Vec[][]): SceneNode[] {
  const out: SceneNode[] = [];
  for (const n of nodes) {
    const pts = n.geom.points;
    if (!pts?.length) continue;
    if (kinds.includes('wire')) {
      const w = pathNode('centre line', pts.map((p) => ({ ...p })), !!n.geom.closed, { fill: 'none', stroke: '#e11d48', strokeWidth: 1 });
      w.locked = true;
      out.push(w);
    }
    if (kinds.includes('points')) for (const p of pts) out.push(dot(p, '#2563eb', 3));
    if (kinds.includes('ends') && !n.geom.closed) out.push(dot(pts[0], '#e11d48'), dot(pts[pts.length - 1], '#e11d48'));
  }
  if (kinds.includes('travel')) for (const seg of travel ?? []) {
    const t = pathNode('pen-up move', seg.map((v) => P(v.x, v.y)), false, { fill: 'none', stroke: '#2563eb', strokeWidth: 1.5 });
    t.strokeStyle = { dash: [5, 5], cap: 'round' };
    t.locked = true;
    out.push(t);
  }
  return out;
}

// Each drawing fits in a box of 320 × 120 (its own coordinates).
const roundedShapes = () => [ink('rounded box', rectPoints(20, 15, 130, 90, 26), true), ink('rounded triangle', [P(190, 105, { radius: 14 }), P(250, 15, { radius: 18 }), P(305, 105, { radius: 14 })], true)];

const SAMPLES: Sample[] = [
  { id: 'corners', draw: () => [ink('top', [P(20, 20), P(140, 20)]), ink('right', [P(148, 27), P(148, 105)]), ink('roof', [P(190, 100), P(248, 22)]), ink('roof 2', [P(258, 20), P(305, 100)])] },
  { id: 'meet', draw: () => [ink('a', [P(40, 15), P(152, 56)]), ink('b', [P(290, 15), P(168, 58)]), ink('c', [P(160, 115), P(160, 70)])] },
  { id: 'merge', marks: ['points'], draw: () => [
    ink('square', [P(30, 15), P(140, 15), P(140, 75), P(30, 75)], true),
    ink('square 2', [P(146, 80), P(260, 80), P(260, 112), P(146, 112)], true),
    ink('triangle', [P(143, 70), P(300, 10), P(250, 60)], true),
  ] },
  { id: 'join', marks: ['ends'], draw: () => [ink('left half', shaky(P(20, 60), P(160, 62), 6, 1.5)), ink('right half', shaky(P(161, 62), P(300, 55), 6, 1.5, 4))] },
  { id: 'dupes', marks: ['wire'], draw: () => [ink('line', [P(20, 40), P(300, 40)]), ink('drawn again', [P(50, 42), P(270, 41.5)]), ink('curve', [P(20, 95, { out: P(110, 60) }), P(300, 95, { in: P(210, 60) })]), ink('curve again', [P(20, 97, { out: P(110, 62) }), P(300, 97, { in: P(210, 62) })])] },
  { id: 'cleanup', draw: () => [ink('line', shaky(P(20, 60), P(300, 60), 8, 3)), ...[P(60, 25), P(140, 95), P(220, 30), P(280, 100), P(110, 105)].map((p, i) => ink(`speck ${i + 1}`, [p, P(p.x + 1.2, p.y + 0.8)]))] },
  { id: 'smooth', draw: () => [ink('jagged', Array.from({ length: 45 }, (_, i) => P(20 + i * 6.3, 60 + 35 * Math.sin(i / 6) + ((i * 7) % 5) - 2)))] },
  { id: 'linesarcs', draw: () => [ink('rough box', [...shaky(P(20, 15), P(140, 18), 6, 2), ...shaky(P(140, 18), P(138, 105), 5, 2, 2).slice(1), ...shaky(P(138, 105), P(22, 103), 6, 2, 3).slice(1), ...shaky(P(22, 103), P(20, 15), 5, 2, 5).slice(1, -1)], true), ink('rough circle', wobblyLoop(240, 60, 46, 28, 2.5), true)] },
  { id: 'straighten', draw: () => [ink('wobbly level', shaky(P(20, 30), P(300, 34), 14, 2)), ink('wobbly upright', shaky(P(60, 50), P(63, 112), 6, 1.5, 2)), ink('nearly level', [P(100, 95), P(300, 102)])] },
  { id: 'angles', note: 'Every 30°', values: { step: 30 }, draw: () => [ink('skewed box', [P(20, 20), P(140, 28), P(146, 105), P(15, 98)], true), ink('zigzag', [P(170, 100), P(205, 30), P(240, 95), P(268, 22), P(305, 64)])] },
  { id: 'nobezier', marks: ['points'], draw: () => [ink('blob', ellipsePoints(80, 60, 60, 45), true), ink('wave', [P(170, 60, { out: P(200, 0) }), P(235, 60, { in: P(205, 120), out: P(265, 0) }), P(300, 60, { in: P(270, 120) })])] },
  { id: 'round', note: 'Radius 14', values: { radius: 14 }, draw: () => [ink('zigzag', [P(20, 100), P(55, 20), P(90, 100), P(125, 20), P(160, 100)]), ink('star', starPoints(245, 62, 58, 52, 5, 0.45, 0), true)] },
  { id: 'sharpen', draw: () => [ink('rounded box', rectPoints(20, 15, 130, 90, 30), true), ink('soft shape', [P(190, 105), P(245, 15, { in: P(200, 40), out: P(290, 40) }), P(305, 105, { radius: 20 })], true)] },
  { id: 'radius2arc', marks: ['points'], draw: roundedShapes },
  { id: 'arc2radius', marks: ['points'], draw: () => runScript('radius2arc', roundedShapes()).nodes },
  { id: 'outline', marks: ['wire'], draw: () => {
    const wave = pathNode('thick wave', [P(25, 70, { out: P(80, 10) }), P(150, 70, { in: P(95, 130) })], false, { fill: 'none', stroke: '#0f766e', strokeWidth: 18 });
    wave.strokeStyle = { cap: 'round', join: 'round' };
    const badge = pathNode('ring', ellipsePoints(245, 60, 45, 45), true, { fill: '#fde68a', stroke: '#b45309', strokeWidth: 10 });
    return [wave, badge];
  } },
  { id: 'hatch', note: 'Spacing 5', values: { spacing: 5 }, draw: () => [holed('ring', [ellipsePoints(80, 60, 48, 48), ellipsePoints(80, 60, 20, 20)], '#f59e0b'), fill('box', rectPoints(170, 18, 130, 85, 0), '#2563eb')] },
  { id: 'hidden', marks: ['wire'], draw: () => [ink('line', [P(20, 30), P(300, 90)]), ink('line 2', [P(20, 95), P(300, 25)]), ink('line 3', [P(160, 5), P(160, 115)]), fill('card in front', rectPoints(110, 35, 100, 50, 0), '#fde68a', INK)] },
  { id: 'text', draw: () => [text('words', P(20, 85), 'Plot me', 62)] },
  // Short strokes drawn in a scattered order: the pen jumps back and forth until Plot order sorts them.
  { id: 'order', marks: ['travel'], draw: () => [[0, 0], [2, 1], [1, 0], [0, 2], [2, 0], [1, 2], [0, 1], [2, 2], [1, 1]].map(([c, r], i) => {
    const x = 20 + c * 105, y = 15 + r * 45;
    return ink(`stroke ${i + 1}`, i % 2 ? [P(x + 75, y + 4), P(x, y)] : [P(x, y), P(x + 75, y + 4)]);
  }) },
  { id: 'cutout', draw: () => [text('words', P(20, 95), 'BOAT', 80, '#7c3aed', 700)] },
  { id: 'bridges', note: 'Width 6', values: { width: 6 }, draw: () => [
    fill('ring', ellipsePoints(80, 60, 52, 52), '#334155'), fill('hole', ellipsePoints(80, 60, 28, 28), BG),
    fill('frame', rectPoints(170, 12, 130, 96, 0), '#334155'), fill('window', rectPoints(195, 35, 80, 50, 0), BG),
  ] },
  // Patterns: they make new shapes in the shapes there (Dot fill: in the box round the drawing).
  { id: 'dots', note: 'Spacing 10', values: { gap: 10, size: 2.5 }, draw: () => [ink('frame', rectPoints(20, 10, 280, 100, 0), true)] },
  { id: 'maze', note: 'Corridor 10', values: { cell: 10, width: 1.5 }, draw: () => [ink('box', rectPoints(20, 10, 130, 100, 0), true), ink('circle', ellipsePoints(245, 60, 52, 52), true)] },
  { id: 'sunflower', note: 'Spacing 5', values: { spread: 5, minSize: 1, maxSize: 2.5 }, draw: () => [holed('disc', [ellipsePoints(160, 60, 56, 56), ellipsePoints(160, 60, 14, 14)], '#f59e0b')] },
  { id: 'starburst', values: { inner: 8 }, draw: () => [fill('sun', ellipsePoints(80, 60, 52, 52), '#fde68a', '#b45309'), fill('card', rectPoints(170, 10, 130, 100, 0), '#1e3a8a')] },
  { id: 'glass', note: '30 pieces', values: { count: 30 }, draw: () => [fill('pane', rectPoints(20, 10, 280, 100, 18), '#0f766e')] },
  { id: 'gear', note: '12 teeth', values: { teeth: 12, depth: 8, bore: 8 }, draw: () => [
    fill('big circle', ellipsePoints(70, 60, 50, 50), '#64748b'), fill('small circle', ellipsePoints(175, 50, 34, 34), '#e8590c'), fill('circle', ellipsePoints(262, 68, 40, 40), '#1971c2'),
  ] },
  { id: 'shatter', note: '14 pieces, gap 3', values: { count: 14, gap: 3 }, draw: () => [fill('star', starPoints(90, 60, 56, 52, 5, 0.5, 0), '#e8590c'), holed('ring', [ellipsePoints(240, 60, 52, 52), ellipsePoints(240, 60, 22, 22)], '#1971c2')] },
  { id: 'slice', note: 'Angle 30, gap 6', values: { angle: 30, gap: 6 }, draw: () => [fill('box', rectPoints(20, 15, 120, 90, 12), '#2f9e44'), holed('ring', [ellipsePoints(240, 60, 52, 52), ellipsePoints(240, 60, 22, 22)], '#1971c2')] },
];

const COLS = 2, CELL_W = 780, CELL_H = 210, GAP = 24, MARGIN = 40, TOP = 120;
const BOX = { before: { x: 30, y: 72 }, after: { x: 430, y: 72 } };

export function scriptsShowcase(): Project {
  const missing = POLISH_SCRIPTS.filter((s) => !SAMPLES.some((x) => x.id === s.id)).map((s) => s.id);
  if (missing.length) throw new Error(`No sample for: ${missing.join(', ')}`);
  const order = POLISH_SCRIPTS.map((s) => SAMPLES.find((x) => x.id === s.id)!);
  const rows = Math.ceil(order.length / COLS);
  const width = MARGIN * 2 + COLS * CELL_W + (COLS - 1) * GAP;
  const height = TOP + rows * CELL_H + (rows - 1) * GAP + MARGIN;
  const lock = (n: SceneNode) => { n.locked = true; return n; };
  const nodes: SceneNode[] = [
    lock(text('title', P(MARGIN, 64), 'Polish scripts: before and after', 40, '#1c1917', 800)),
    lock(text('how', P(MARGIN, 96), 'Pick Polish (Q), lasso a "before" drawing (or choose Whole drawing) and run the script named above it.', 17, '#57534e', 500)),
  ];
  order.forEach((s, k) => {
    const script = polishScript(s.id)!;
    const x0 = MARGIN + (k % COLS) * (CELL_W + GAP), y0 = TOP + Math.floor(k / COLS) * (CELL_H + GAP);
    const cell = emptyGroup(script.name, P(x0 + CELL_W / 2, y0 + CELL_H / 2));
    const panel = fill('panel', rectPoints(x0, y0, CELL_W, CELL_H, 14), BG, '#e7e5e4');
    panel.base.strokeWidth = 1.5;
    const labels = [
      lock(panel),
      lock(text('name', P(x0 + 24, y0 + 38), script.name, 22, '#1c1917', 700)),
      ...(s.note ? [lock(text('settings', P(x0 + CELL_W - 24, y0 + 38), s.note, 15, '#78716c', 500, 'end'))] : []),
      lock(text('before', P(x0 + BOX.before.x, y0 + 62), 'Before', 13, '#a8a29e', 600)),
      lock(text('after', P(x0 + BOX.after.x, y0 + 62), 'After', 13, '#a8a29e', 600)),
      lock(text('arrow', P(x0 + 390, y0 + 142), '→', 30, '#a8a29e', 500, 'middle')),
    ];
    const drawing = s.draw();
    const before = drawing.map((n) => shifted(n, x0 + BOX.before.x, y0 + BOX.before.y));
    const run = runScript(s.id, drawing.map((n) => shifted(n, x0 + BOX.after.x, y0 + BOX.after.y)), s.values);
    const beforeGroup = emptyGroup('before', P(x0 + 190, y0 + 132));
    beforeGroup.children = [...before, ...marks(before, s.marks ?? [], travelOf(before))];
    const afterGroup = emptyGroup('after', P(x0 + 590, y0 + 132));
    afterGroup.children = [...run.nodes, ...marks(run.nodes, s.marks ?? [], run.travel)];
    cell.children = [...labels, beforeGroup, afterGroup];
    nodes.push(cell);
  });
  return { format: 'menagori', version: 1, name: 'polish-scripts', mode: 'still', width, height, fps: 30, duration: 3, background: '#f5f5f4', nodes };
}

if (process.argv[1]?.includes('makeScriptsShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/27-polish-scripts.menagori.json`, serializeProject(scriptsShowcase()));
  console.log(`${out}/27-polish-scripts.menagori.json`);
}
