// Polish tool (Q): runs a polish script (core/polish) on what the lasso encloses. Paths are read
// in artboard coordinates (their layers' matrices at the playhead) and written back in their own,
// so the scripts never deal with transforms. One undo step per run; in the Draw view of an
// animated project the change follows the Whole animation / This key choice like any edit.

import { drawList } from '../core/drawList';
import type { Mat2D } from '../core/drawList';
import { invert } from '../core/meshGroup';
import { shapeAt, withShapeAt } from '../core/keyframes';
import { resolveProps } from '../core/interpolate';
import { sizeDetached } from '../core/size';
import { findNode, insertAfter, removeNode } from '../core/tree';
import { cloneWithNewIds } from '../core/transformGeom';
import { applyMat, layerMatrices } from '../core/worldPoints';
import { lassoBox } from '../core/polish/geometry';
import { polishScript, settingValue } from '../core/polish';
import type { Lasso, PolishResult, PolishTarget } from '../core/polish';
import type { PathPoint, SceneNode, ShapeValue } from '../core/types';
import { edit, getState, insideGroupOf, setUi, showToast } from './store';

interface Found { target: PolishTarget; world: Mat2D }

const mapPoints = (m: Mat2D, pts: PathPoint[]): PathPoint[] => {
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  return pts.map((p) => {
    const q: PathPoint = { ...p, ...applyMat(m, p) };
    if (p.in) q.in = applyMat(m, p.in);
    if (p.out) q.out = applyMat(m, p.out);
    if (p.radius) q.radius = p.radius * k;
    return q;
  });
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const round = (pts: PathPoint[]): PathPoint[] => pts.map((p) => ({
  ...p, x: r2(p.x), y: r2(p.y),
  ...(p.in ? { in: { x: r2(p.in.x), y: r2(p.in.y) } } : {}),
  ...(p.out ? { out: { x: r2(p.out.x), y: r2(p.out.y) } } : {}),
  ...(p.radius ? { radius: r2(p.radius) } : {}),
}));

let cache: { project: unknown; time: number; lasso: Lasso; inside: string | null; found: Found[] } | null = null;

/** The editable paths the lasso's box touches (visible, unlocked; inside the entered group if any), in artboard coordinates. */
export function polishTargets(lasso: Lasso): Found[] {
  const s = getState();
  const inside = insideGroupOf(s);
  if (cache && cache.project === s.project && cache.time === s.time && cache.lasso === lasso && cache.inside === inside) return cache.found;
  const mats = layerMatrices(drawList(s.project, s.time).items);
  const box = lassoBox(lasso);
  const found: Found[] = [];
  let order = 0;
  const visit = (list: SceneNode[], hiddenOrLocked: boolean, inGroup: boolean) => {
    for (const n of list) {
      const off = hiddenOrLocked || !!n.hidden || !!n.locked;
      // Inside an entered group only its own layers count.
      const within = inGroup || n.id === inside;
      if (n.children) { visit(n.children, off, within); continue; }
      order++;
      if (off || !within || n.type !== 'path' || sizeDetached(n)) continue;
      const shape = shapeAt(n, s.time);
      const m = mats.get(n.id)?.world;
      if (!shape || !m || shape.points.length < 2) continue;
      const pts = mapPoints(m, shape.points);
      // Quick reject: nowhere near the lasso.
      const xs = pts.flatMap((p) => [p.x, p.in?.x ?? p.x, p.out?.x ?? p.x]), ys = pts.flatMap((p) => [p.y, p.in?.y ?? p.y, p.out?.y ?? p.y]);
      if (Math.max(...xs) < box.x0 || Math.min(...xs) > box.x1 || Math.max(...ys) < box.y0 || Math.min(...ys) > box.y1) continue;
      const p = resolveProps(n, s.time);
      const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
      const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
      found.push({
        world: m,
        target: { id: n.id, shape: { points: pts, closed: shape.closed }, filled, stroked, order, styleKey: `${filled ? p.fill : 'none'}|${stroked ? p.stroke : 'none'}|${stroked ? p.strokeWidth : 0}|${JSON.stringify(n.strokeStyle ?? null)}` },
      });
    }
  };
  visit(s.project.nodes, false, !inside);
  cache = { project: s.project, time: s.time, lasso, inside, found };
  return found;
}

/** Artboard units per screen pixel now. */
export function screenUnit(): number {
  const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
  return ctm ? 1 / (Math.hypot(ctm.a, ctm.b) || 1) : 1;
}

/** A script's settings as set in the Polish bar / menu. */
export const polishValues = (id: string) => getState().toolOptions.polishValues?.[id] ?? {};

/** What a script would do with the current lasso (for the preview), and how long it took. */
export function polishPreview(id: string): { result: PolishResult; found: Found[]; ms: number } | null {
  const lasso = getState().polishLasso;
  const script = polishScript(id);
  if (!lasso || !script) return null;
  // Reading the paths is cached per lasso (done when it is drawn); the budget is for the script.
  const found = polishTargets(lasso);
  const t0 = performance.now();
  const result = script.run({ lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit() });
  return { result, found, ms: performance.now() - t0 };
}

/** Runs a script on the lasso: one undo step. */
export function runPolish(id: string): void {
  const s = getState();
  const lasso = s.polishLasso;
  const script = polishScript(id);
  if (!lasso || !script) return;
  const found = polishTargets(lasso);
  if (!found.length) { showToast('No editable paths inside the lasso (shapes and imported outlines need converting to paths first).'); return; }
  const result = script.run({ lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit() });
  setUi({ polishLast: id, polishMenu: false });
  const nothing = !result.changed.length && !result.removed.length && !result.added.length;
  if (nothing) { showToast(`${script.name}: nothing to change inside the lasso.`); return; }
  const back = new Map(found.map((f) => [f.target.id, invert(f.world)]));
  const local = (id2: string, shape: ShapeValue): ShapeValue => ({ points: round(mapPoints(back.get(id2)!, shape.points)), closed: shape.closed });
  const t = s.time;
  edit((p) => {
    for (const c of result.changed) {
      const n = findNode(p.nodes, c.id);
      if (!n) continue;
      const sh = local(c.id, c.shape);
      withShapeAt(n, t, (v) => { v.points = sh.points; v.closed = sh.closed; });
      if (n.widthProfile && !sh.points.length) delete n.widthProfile;
    }
    for (const a of result.added) {
      const src = findNode(p.nodes, a.from);
      if (!src) continue;
      // A piece of a path: looks like it, with its own (still) outline.
      const piece = cloneWithNewIds(src);
      const sh = local(a.from, a.shape);
      delete piece.tracks.shape;
      delete piece.widthProfile;
      piece.geom = { ...piece.geom, points: sh.points, closed: sh.closed };
      insertAfter(p.nodes, a.from, [piece]);
    }
    for (const id2 of result.removed) removeNode(p.nodes, id2);
  });
  const sel = getState().selectedIds.filter((x) => !result.removed.includes(x));
  if (sel.length !== getState().selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null });
  // In Draw, the whole-animation toast (with its "other way" button) has the last word.
  if (!getState().toast?.action) showToast(result.note ? `${script.name}: ${result.note}` : `${script.name} done.`);
}

/** The value of one setting of a script (stored or its default). */
export function polishSetting(id: string, key: string): number | boolean {
  const script = polishScript(id);
  return script ? settingValue(script, polishValues(id), key) : 0;
}
