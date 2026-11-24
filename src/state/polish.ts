// Polish tool (Q): runs a polish script (core/polish) on the lasso, the selection or the whole
// drawing. Targets come from core/polish/targets (artboard coordinates); results are written back
// in each layer's own coordinates. One undo step per run; in the Draw view of an animated project
// the change follows the Whole animation / This moment choice like any edit.

import type { Mat2D } from '../core/drawList';
import { invert } from '../core/meshGroup';
import { setPropValue, withShapeAt } from '../core/keyframes';
import { findNode, insertAfter, removeNode, walk } from '../core/tree';
import { cloneWithNewIds } from '../core/transformGeom';
import { lassoBox } from '../core/polish/geometry';
import { collectTargets, mapPoints } from '../core/polish/targets';
import type { Found } from '../core/polish/targets';
import { polishScript, settingValue } from '../core/polish';
import type { Lasso, PolishResult } from '../core/polish';
import type { PathPoint, SceneNode, ShapeValue } from '../core/types';
import { defaultBase } from '../core/types';
import { newId } from '../core/ids';
import { edit, getState, insideGroupOf, setUi, showToast } from './store';

/** What the scripts work on: the lasso, the selection, or everything. */
export type PolishScope = 'lasso' | 'selection' | 'all';
export const polishScope = (): PolishScope => getState().toolOptions.polishScope ?? 'lasso';

/** A lasso round everything (for the selection and the whole drawing). */
export const EVERYWHERE: Lasso = { add: [[{ x: -1e7, y: -1e7 }, { x: 1e7, y: -1e7 }, { x: 1e7, y: 1e7 }, { x: -1e7, y: 1e7 }]], sub: [] };

/** The lasso scripts run in: the drawn one, or everything (selection / whole drawing). */
export function activeLasso(): Lasso | null {
  return polishScope() === 'lasso' ? getState().polishLasso : EVERYWHERE;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const round = (pts: PathPoint[]): PathPoint[] => pts.map((p) => ({
  ...p, x: r2(p.x), y: r2(p.y),
  ...(p.in ? { in: { x: r2(p.in.x), y: r2(p.in.y) } } : {}),
  ...(p.out ? { out: { x: r2(p.out.x), y: r2(p.out.y) } } : {}),
  ...(p.radius ? { radius: r2(p.radius) } : {}),
}));

let cache: { project: unknown; time: number; lasso: Lasso; key: string; found: Found[] } | null = null;

/** The layers scripts see now (visible, unlocked; inside the entered group; the selection if that is the scope). */
export function polishTargets(lasso: Lasso): Found[] {
  const s = getState();
  const inside = insideGroupOf(s);
  const scope = polishScope();
  const only = scope === 'selection' ? new Set(s.selectedIds) : null;
  const key = `${inside}|${scope}|${only ? [...only].join(',') : ''}`;
  if (cache && cache.project === s.project && cache.time === s.time && cache.lasso === lasso && cache.key === key) return cache.found;
  const found = collectTargets(s.project, s.time, { inside, only, box: scope === 'lasso' ? lassoBox(lasso) : null, text: true });
  cache = { project: s.project, time: s.time, lasso, key, found };
  return found;
}

/** Artboard units per screen pixel now. */
export function screenUnit(): number {
  const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
  return ctm ? 1 / (Math.hypot(ctm.a, ctm.b) || 1) : 1;
}

/** A script's settings as set in the Polish bar / menu. */
export const polishValues = (id: string) => getState().toolOptions.polishValues?.[id] ?? {};

/** What a script would do now (for the preview), and how long it took. */
export function polishPreview(id: string): { result: PolishResult; found: Found[]; ms: number } | null {
  const lasso = activeLasso();
  const script = polishScript(id);
  if (!lasso || !script) return null;
  // Reading the layers is cached per lasso (done when it is drawn); the budget is for the script.
  const found = polishTargets(lasso);
  const t0 = performance.now();
  const result = script.run({ lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: getState().project.background });
  return { result, found, ms: performance.now() - t0 };
}

/**
 * A layer becomes the filled outline of its stroke (Outline strokes), like the Outline stroke
 * command: filled in the stroke's colour (its colour keys move to the fill), no stroke, and what
 * only a stroke uses goes. The outline is still: shape keys go too.
 */
function becomeOutline(n: SceneNode, shape: ShapeValue, colour: string, convert?: boolean): void {
  n.type = 'path';
  if (convert) { n.geom = { points: shape.points, closed: shape.closed }; delete n.base.width; delete n.base.height; }
  else n.geom = { ...n.geom, points: shape.points, closed: shape.closed };
  delete n.geom.d;
  n.base = { ...n.base, fill: colour, fillOpacity: 1, stroke: 'none', draw: 1, dashOffset: 0 };
  const stroke = n.tracks.stroke;
  for (const k of ['shape', 'fill', 'fillOpacity', 'stroke', 'strokeWidth', 'draw', 'dashOffset'] as const) delete n.tracks[k];
  if (stroke?.length) n.tracks.fill = stroke;
  delete n.strokeStyle;
  delete n.widthProfile;
}

/** A layer that kept its fill loses its stroke (its outline is a new layer above it). */
function dropStroke(n: SceneNode): void {
  n.base.stroke = 'none';
  delete n.tracks.stroke;
  delete n.widthProfile;
}

const scaleOf = (m: Mat2D) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

/** Applies a script's result to the project (inside an edit). */
function applyToProject(p: { nodes: SceneNode[] }, result: PolishResult, found: Found[], t: number): void {
  const byId = new Map(found.map((f) => [f.target.id, f]));
  const local = (id: string, shape: ShapeValue): ShapeValue => ({ points: round(mapPoints(invert(byId.get(id)!.world), shape.points)), closed: shape.closed });
  const outlined = new Set(result.outlined ?? []);
  const changedIds = new Set(result.changed.map((c) => c.id));
  for (const c of result.changed) {
    const n = findNode(p.nodes, c.id);
    const f = byId.get(c.id);
    if (!n || !f) continue;
    const sh = local(c.id, c.shape);
    if (outlined.has(c.id)) { becomeOutline(n, sh, f.target.style?.stroke ?? '#000000', f.convert); continue; }
    if (f.convert) {
      // A rectangle or ellipse whose outline changed becomes a path.
      n.type = 'path';
      n.geom = { points: sh.points, closed: sh.closed };
      delete n.base.width; delete n.base.height;
      continue;
    }
    withShapeAt(n, t, (v) => { v.points = sh.points; v.closed = sh.closed; });
  }
  // New layers: pieces of a path (clones of it), or grouped lines (hatching, letters) in a new
  // group that sits where their source is and has its transform, so the lines keep their place.
  const groups = new Map<string, SceneNode>();
  for (const a of result.added) {
    const src = findNode(p.nodes, a.from);
    const f = byId.get(a.from);
    if (!src || !f) continue;
    const sh = local(a.from, a.shape);
    const k = scaleOf(f.world);
    if (!a.group) {
      const piece = cloneWithNewIds(src);
      delete piece.tracks.shape;
      delete piece.widthProfile;
      if (a.outline) {
        // A stroke's outline over a layer that keeps its fill: a new, plain layer above it.
        becomeOutline(piece, sh, a.style?.fill ?? f.target.style?.stroke ?? '#000000', f.convert);
        piece.name = `${src.name} outline`;
        delete piece.effects;
        delete piece.mask;
        delete piece.children;
        insertAfter(p.nodes, a.from, [piece]);
        continue;
      }
      piece.type = 'path';
      piece.geom = { points: sh.points, closed: sh.closed };
      insertAfter(p.nodes, a.from, [piece]);
      continue;
    }
    let g = groups.get(a.group);
    if (!g) {
      g = {
        id: newId(), name: a.group.startsWith('hatch:') ? `${src.name} hatching` : a.group.startsWith('text:') ? `${src.name} (lines)` : src.name,
        type: 'group', base: { ...defaultBase(), x: src.base.x, y: src.base.y, rotation: src.base.rotation, scale: src.base.scale },
        anchor: { ...src.anchor }, geom: {}, children: [],
        // It moves, turns, scales and fades like its source did (a text's slide-in stays).
        tracks: Object.fromEntries((['x', 'y', 'rotation', 'scale', 'opacity', 'stretch', 'stretchAngle'] as const).filter((k) => src.tracks[k]?.length).map((k) => [k, structuredClone(src.tracks[k])])),
      };
      if (src.base.opacity !== undefined) g.base.opacity = src.base.opacity;
      groups.set(a.group, g);
      insertAfter(p.nodes, a.from, [g]);
    }
    const st = { ...(f.target.style ?? { fill: 'none', stroke: '#000000', strokeWidth: 1 }), ...(a.style ?? {}) };
    g.children!.push({
      id: newId(), name: `Line ${g.children!.length + 1}`, type: 'path',
      base: defaultBase({ fill: st.fill, stroke: st.stroke, strokeWidth: r2(st.strokeWidth / k) }),
      anchor: { x: sh.points[0].x, y: sh.points[0].y }, geom: { points: sh.points, closed: sh.closed }, tracks: {},
    });
  }
  // Look changes (in the layer's own scale for widths).
  for (const r of result.restyled ?? []) {
    const n = findNode(p.nodes, r.id);
    const f = byId.get(r.id);
    if (!n || !f) continue;
    if (outlined.has(r.id)) { if (!changedIds.has(r.id)) dropStroke(n); continue; }
    if (r.style.fill !== undefined) setPropValue(n, 'fill', t, r.style.fill);
    if (r.style.stroke !== undefined) setPropValue(n, 'stroke', t, r.style.stroke);
    if (r.style.strokeWidth !== undefined) setPropValue(n, 'strokeWidth', t, r2(r.style.strokeWidth / scaleOf(f.world)));
    // Nothing left to see: it goes.
    const fill = r.style.fill ?? n.base.fill, stroke = r.style.stroke ?? n.base.stroke;
    if (fill === 'none' && stroke === 'none') removeNode(p.nodes, n.id);
  }
  for (const id of result.removed) removeNode(p.nodes, id);
}

/** Runs a script: one undo step. */
export function runPolish(id: string): void {
  const s = getState();
  const lasso = activeLasso();
  const script = polishScript(id);
  if (!lasso || !script) return;
  if (polishScope() === 'selection' && !s.selectedIds.length) { showToast('Select the layers to polish first (or choose Whole drawing).'); return; }
  const found = polishTargets(lasso);
  if (!found.length) { showToast('Nothing to polish here: no visible, unlocked shapes or text.'); return; }
  const result = script.run({ lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: getState().project.background });
  setUi({ polishLast: id, polishMenu: false });
  const nothing = !result.changed.length && !result.removed.length && !result.added.length && !result.restyled?.length;
  if (nothing) { showToast(`${script.name}: nothing to change${polishScope() === 'lasso' ? ' inside the lasso' : ''}.`); return; }
  // Text layers and grouped lines are made in their source's place (layers inside a group: there).
  edit((p) => applyToProject(p, result, found, s.time), { label: `Polish: ${script.name}`, meta: { kind: 'polish', steps: [{ script: id, values: { ...polishValues(id) } }] } });
  foldNewGroups(s.project.nodes);
  const live = new Set<string>();
  walk(getState().project.nodes, (n) => live.add(n.id));
  const sel = getState().selectedIds.filter((x) => live.has(x));
  if (sel.length !== getState().selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null });
  // In Draw, the whole-animation toast (with its "other way" button) has the last word.
  if (!getState().toast?.action) showToast(result.note ? `${script.name}: ${result.note}` : `${script.name} done.`);
}

/** New groups (hatching, letters) start folded in Layers: they can hold hundreds of lines. */
function foldNewGroups(before: SceneNode[]): void {
  const had = new Set<string>();
  walk(before, (n) => had.add(n.id));
  const fold: Record<string, boolean> = {};
  walk(getState().project.nodes, (n) => { if (n.type === 'group' && !had.has(n.id)) fold[n.id] = true; });
  if (Object.keys(fold).length) setUi({ collapsed: { ...getState().collapsed, ...fold } });
}

/** Several scripts in a row on the whole drawing, as one undo step (the plot export's "Also apply to my drawing"). */
export function runPolishChain(steps: { id: string; values: Record<string, number | boolean | string> }[]): void {
  const s = getState();
  edit((p) => {
    for (const st of steps) {
      const script = polishScript(st.id);
      if (!script) continue;
      const found = collectTargets({ ...s.project, nodes: p.nodes }, s.time, { text: true });
      const result = script.run({ lasso: EVERYWHERE, targets: found.map((f) => f.target), values: st.values, unit: screenUnit(), size: 1, background: getState().project.background });
      applyToProject(p, result, found, s.time);
    }
  }, { label: steps.length === 1 ? `Polish: ${polishScript(steps[0].id)?.name ?? steps[0].id}` : `Polish: ${steps.length} scripts`, meta: { kind: 'polish', steps: steps.map((st) => ({ script: st.id, values: { ...st.values } })) } });
  foldNewGroups(s.project.nodes);
}

/** The value of one setting of a script (stored or its default). */
export function polishSetting(id: string, key: string): number | boolean | string {
  const script = polishScript(id);
  return script ? settingValue(script, polishValues(id), key) : 0;
}

