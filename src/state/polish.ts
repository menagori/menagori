// Polish tool (Q): runs a polish script (core/polish) on the lasso, the selection or the whole
// drawing. Targets come from core/polish/targets (artboard coordinates); results are written back
// in each layer's own coordinates. One undo step per run; in the Draw view of an animated project
// the change follows the Whole animation / This moment choice like any edit.

import { noteMotionStep } from './motionRecording';
import { askUser } from './asking';
import { answerValue, askRequestOf, cleanAsked, markOf } from '../core/polish/asks';
import type { AskMark } from '../core/motionRecipes';
import type { AskedValue } from '../core/polish/types';
import type { Mat2D } from '../core/drawList';
import { invert } from '../core/meshGroup';
import { setPropValue, withShapeAt } from '../core/keyframes';
import { findNode, insertAfter, removeNode, walk } from '../core/tree';
import { cloneWithNewIds } from '../core/transformGeom';
import { lassoBox } from '../core/polish/geometry';
import { collectTargets, leftOutNote, mapPoints } from '../core/polish/targets';
import { foldResult, forScript, ringsGeom } from '../core/polish/compound';
import type { LeftOut } from '../core/polish/targets';
import type { Found } from '../core/polish/targets';
import { polishScript, settingValue } from '../core/polish';
import type { Lasso, PolishResult } from '../core/polish';
import type { PathPoint, Project, SceneNode, ShapeValue, Vec } from '../core/types';
import { worldMatrix } from '../core/rigSpace';
import { defaultBase } from '../core/types';
import { newId } from '../core/ids';
import { centerOf, pathNode } from '../core/shapes';
import { drawList } from '../core/drawList';
import { layerMatrices } from '../core/worldPoints';
import { edit, getState, insideGroupOf, setUi, showToast } from './store';
import { versionBefore } from './versions';
import { currentPolishTool, updatePolishTool } from './polishTools';
import { runInSandbox } from './scriptSandbox';
import { checkCode, cleanResult } from '../core/polish/validate';
import type { PolishInput, PolishScript } from '../core/polish';
import { toInputView } from '../core/generators';
import type { PolishRecipe, RecipeStep } from '../core/polish/recipes';
import { isRecipeId, knownRecipe } from '../core/polish/recipes';

/** What the scripts work on: the lasso, the selection, or everything. */
export type PolishScope = 'lasso' | 'selection' | 'all';
/** Lasso, selection or whole drawing: the polish tool's own, else the Polish bar's choice. */
export const polishScope = (): PolishScope => currentPolishTool()?.scope ?? getState().toolOptions.polishScope ?? 'lasso';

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

let cache: { project: unknown; time: number; lasso: Lasso; key: string; found: Found[]; leftOut: LeftOut[] } | null = null;

/** The layers scripts see now (visible, unlocked; inside the entered group; the selection if that is the scope). */
export function polishTargets(lasso: Lasso): Found[] {
  const s = getState();
  const inside = insideGroupOf(s);
  const scope = polishScope();
  const only = scope === 'selection' ? new Set(s.selectedIds) : null;
  const key = `${inside}|${scope}|${only ? [...only].join(',') : ''}`;
  if (cache && cache.project === s.project && cache.time === s.time && cache.lasso === lasso && cache.key === key) return cache.found;
  const leftOut: LeftOut[] = [];
  const found = collectTargets(s.project, s.time, { inside, only, box: scope === 'lasso' ? lassoBox(lasso) : null, text: true, leftOut, compound: true });
  cache = { project: s.project, time: s.time, lasso, key, found, leftOut };
  return found;
}

/**
 * Paths a script can't change in the lasso / selection / drawing now, as a note (or ''): animated
 * path data, and (with `script`) shapes with several parts or holes when it doesn't take them.
 */
export function polishLeftOut(script?: PolishScript): string {
  const lasso = activeLasso();
  if (!lasso) return '';
  const found = polishTargets(lasso);
  if (!cache) return '';
  const parts: LeftOut[] = script ? forScript(script, found).leftOut.map((id) => ({ id, why: 'parts' })) : [];
  return leftOutNote([...parts, ...cache.leftOut], script?.name);
}
/** `text`, with the left-out note after it. */
const withLeftOut = (text: string, script?: PolishScript) => { const n = polishLeftOut(script); return n ? `${text} ${n}` : text; };

/**
 * What a script gets of `found` (shapes with several parts or holes split into rings, kept whole
 * or left out: core/polish/compound.ts), and `fold`, which turns its result on rings back into a
 * result on the layers.
 */
function prepare(script: PolishScript, found: Found[]): { found: Found[]; fold: (r: PolishResult) => PolishResult } {
  const p = forScript(script, found);
  const byId = new Map(found.map((f) => [f.target.id, f.target]));
  return { found: p.found, fold: (r) => foldResult(r, p.rings, (id) => byId.get(id)?.parts) };
}

/** Artboard units per screen pixel now. */
export function screenUnit(): number {
  const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
  return ctm ? 1 / (Math.hypot(ctm.a, ctm.b) || 1) : 1;
}

/** A script's settings as set in the Polish bar / menu. */
export const polishValues = (id: string): Record<string, number | boolean | string> => {
  // A polish tool for this script has its own settings.
  const pt = currentPolishTool();
  if (pt && pt.item === id) return pt.values;
  return getState().toolOptions.polishValues?.[id] ?? {};
};

/** Changes one setting of a script: the polish tool's own copy when it runs this script, else the Polish bar's. */
export function setPolishValue(id: string, key: string, v: number | boolean | string): void {
  const pt = currentPolishTool();
  if (pt && pt.item === id) { updatePolishTool(pt.id, { values: { ...pt.values, [key]: v } }); return; }
  const all = getState().toolOptions.polishValues ?? {};
  setUi({ toolOptions: { ...getState().toolOptions, polishValues: { ...all, [id]: { ...(all[id] ?? {}), [key]: v } } } });
}

/** What a script would do now (for the preview), and how long it took. */
export function polishPreview(id: string): { result: PolishResult; found: Found[]; ms: number } | null {
  const lasso = activeLasso();
  const script = polishScript(id);
  if (!lasso || !script || script.custom || asksFirst(script)) return null;
  // Reading the layers is cached per lasso (done when it is drawn); the budget is for the script.
  // The preview shows rings as the script changed them (not folded back into their layers).
  const { found } = prepare(script, polishTargets(lasso));
  const t0 = performance.now();
  const result = runBuiltIn(script, { lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: getState().project.background });
  return { result, found, ms: performance.now() - t0 };
}

/**
 * New geometry for a layer that is now a path: the points, plus the transform an imported layer
 * kept from its SVG (the points were mapped into the coordinates inside it).
 */
const pathGeom = (n: SceneNode, shape: ShapeValue): SceneNode['geom'] => ({ ...(n.geom.transform ? { transform: n.geom.transform } : {}), points: shape.points, closed: shape.closed });

/**
 * A path's rings (in its own coordinates): one is a plain path with points; several are one
 * compound path (path data), each ring keeping its direction so holes stay holes. Still: the
 * layer had no shape keys (animated path data is left out of polish).
 */
function setRings(n: SceneNode, rings: ShapeValue[]): void {
  n.type = 'path';
  delete n.base.width; delete n.base.height;
  n.geom = ringsGeom(n.geom, rings);
}

/**
 * A layer becomes the filled outline of its stroke (Outline strokes), like the Outline stroke
 * command: filled in the stroke's colour (its colour keys move to the fill), no stroke, and what
 * only a stroke uses goes. The outline is still: shape keys go too.
 */
function becomeOutline(n: SceneNode, shape: ShapeValue, colour: string, convert?: boolean): void {
  n.type = 'path';
  if (convert) { n.geom = pathGeom(n, shape); delete n.base.width; delete n.base.height; }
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

/**
 * New layers that copy nothing (custom scripts' `added` without `from`): plain paths in front,
 * in the entered group if there is one (in its coordinates), with the given look or black.
 * Items with the same `group` name go together into one new group; outside an entered group,
 * items without one go into a new group named after the script (`name`), so they stay together.
 */
function freshLayers(p: { nodes: SceneNode[] }, t: number, name: string) {
  let place: { list: SceneNode[]; toLocal: Mat2D; k: number } | null = null;
  const where = () => {
    if (place) return place;
    const inside = insideGroupOf();
    const g = inside ? findNode(p.nodes, inside) : null;
    const world = g?.children ? layerMatrices(drawList({ ...getState().project, nodes: p.nodes }, t).items).get(g.id)?.world : undefined;
    place = g?.children && world ? { list: g.children, toLocal: invert(world), k: scaleOf(world) } : { list: p.nodes, toLocal: [1, 0, 0, 1, 0, 0], k: 1 };
    return place;
  };
  const groups = new Map<string, SceneNode>();
  return {
    add(a: PolishResult['added'][number]): string {
      const { list, toLocal, k } = where();
      const pts = round(mapPoints(toLocal, a.shape.points));
      const closed = a.shape.closed;
      const st = a.style ?? {};
      const look = {
        fill: st.fill ?? (closed ? '#000000' : 'none'),
        stroke: st.stroke ?? (closed ? 'none' : '#000000'),
        strokeWidth: r2((st.strokeWidth ?? 2) / k),
      };
      // Inside an entered group they go straight in; elsewhere into the script's own new group.
      const inEntered = list !== p.nodes;
      if (!a.group && inEntered) { const n = pathNode('Shape', pts, closed, look); list.push(n); return n.id; }
      const key = a.group ?? '\u0000script';
      let g = groups.get(key);
      if (!g) {
        g = { id: newId(), name: a.group ?? name, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [] };
        groups.set(key, g);
        list.push(g);
      }
      const n = pathNode(`Shape ${g.children!.length + 1}`, pts, closed, look);
      g.children!.push(n);
      return n.id;
    },
    /** New groups turn and scale round their middle. */
    done() {
      for (const g of groups.values()) g.anchor = centerOf(g.children!.flatMap((c) => c.geom.points ?? []));
    },
  };
}

/** Applies a script's result to the project (inside an edit). */
/**
 * Applies a script's result to the project (inside an edit). Returns the layers it made (new
 * layers and pieces, not the groups holding them) and the ones it changed (outline or look):
 * motion recipes hand them on to their next step.
 */
function applyToProject(p: { nodes: SceneNode[] }, result: PolishResult, found: Found[], t: number, name: string): { made: string[]; changed: string[] } {
  const made: string[] = [];
  const byId = new Map(found.map((f) => [f.target.id, f]));
  const local = (id: string, shape: ShapeValue): ShapeValue => ({ points: round(mapPoints(invert(byId.get(id)!.world), shape.points)), closed: shape.closed });
  const outlined = new Set(result.outlined ?? []);
  const changedIds = new Set(result.changed.map((c) => c.id));
  for (const c of result.changed) {
    const n = findNode(p.nodes, c.id);
    const f = byId.get(c.id);
    if (!n || !f) continue;
    // Several parts or holes: one compound path, or a plain path when one ring is left.
    if (f.target.parts || (c.parts && c.parts.length > 1)) {
      const rings = (c.parts ?? [c.shape]).map((r) => local(c.id, r));
      // Outline strokes: the layer is the outline of every ring's stroke now.
      if (outlined.has(c.id)) becomeOutline(n, rings[0], f.target.style?.stroke ?? '#000000', f.convert);
      setRings(n, rings);
      continue;
    }
    const sh = local(c.id, c.shape);
    if (outlined.has(c.id)) { becomeOutline(n, sh, f.target.style?.stroke ?? '#000000', f.convert); continue; }
    if (f.convert) {
      // A rectangle or ellipse whose outline changed becomes a path.
      n.type = 'path';
      n.geom = pathGeom(n, sh);
      delete n.base.width; delete n.base.height;
      continue;
    }
    withShapeAt(n, t, (v) => { v.points = sh.points; v.closed = sh.closed; });
  }
  // New layers: pieces of a path (clones of it), or grouped lines (hatching, letters) in a new
  // group that sits where their source is and has its transform, so the lines keep their place.
  const groups = new Map<string, SceneNode>();
  const fresh = freshLayers(p, t, name);
  const packs = packGroups(p, result, t);
  for (const a of result.added) {
    if (!a.from) { made.push(fresh.add(a)); continue; }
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
        if (a.parts && a.parts.length > 1) setRings(piece, a.parts.map((r) => local(a.from!, r)));
        piece.name = `${src.name} outline`;
        delete piece.effects;
        delete piece.mask;
        delete piece.children;
        insertAfter(p.nodes, a.from, [piece]);
        made.push(piece.id);
        continue;
      }
      piece.type = 'path';
      if (a.parts && a.parts.length > 1) setRings(piece, a.parts.map((r) => local(a.from!, r)));
      else piece.geom = pathGeom(src, sh);
      made.push(piece.id);
      // Shatter: into the new group for its pack (in the source's place), else right after the source.
      const pack = a.pack ? packs.place(a.pack, a.from, (a.parts ?? [a.shape]).flatMap((r) => r.points)) : null;
      if (pack) { piece.name = `Piece ${pack.children!.length + 1}`; pack.children!.push(piece); }
      else insertAfter(p.nodes, a.from, [piece]);
      continue;
    }
    let g = groups.get(a.group);
    if (!g) {
      g = {
        id: newId(), name: a.group.startsWith('hatch:') ? `${src.name} hatching` : a.group.startsWith('text:') ? `${src.name} (lines)` : src.name,
        type: 'group', base: { ...defaultBase(), x: src.base.x, y: src.base.y, rotation: src.base.rotation, scale: src.base.scale },
        anchor: { ...src.anchor }, geom: src.geom.transform ? { transform: src.geom.transform } : {}, children: [],
        // It moves, turns, scales and fades like its source did (a text's slide-in stays).
        tracks: Object.fromEntries((['x', 'y', 'rotation', 'scale', 'opacity', 'stretch', 'stretchAngle'] as const).filter((k) => src.tracks[k]?.length).map((k) => [k, structuredClone(src.tracks[k])])),
      };
      if (src.base.opacity !== undefined) g.base.opacity = src.base.opacity;
      groups.set(a.group, g);
      insertAfter(p.nodes, a.from, [g]);
    }
    const st = { ...(f.target.style ?? { fill: 'none', stroke: '#000000', strokeWidth: 1 }), ...(a.style ?? {}) };
    const line: SceneNode = {
      id: newId(), name: `Line ${g.children!.length + 1}`, type: 'path',
      base: defaultBase({ fill: st.fill, stroke: st.stroke, strokeWidth: r2(st.strokeWidth / k) }),
      anchor: { x: sh.points[0].x, y: sh.points[0].y }, geom: { points: sh.points, closed: sh.closed }, tracks: {},
    };
    g.children!.push(line);
    made.push(line.id);
  }
  fresh.done();
  packs.done();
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
  const live = new Set<string>();
  walk(p.nodes, (n) => live.add(n.id));
  const changed = [...new Set([...result.changed.map((c) => c.id), ...(result.restyled ?? []).map((r) => r.id)])].filter((id) => live.has(id));
  return { made: made.filter((id) => live.has(id)), changed };
}

/**
 * New groups for `pack` pieces (Shatter): one per pack and parent, a plain group (no transform of
 * its own) put where the first source was, so each piece, a copy of its source with the source's
 * own transform, stays exactly where it was. Named after the group the sources were in when
 * several shapes were cut together, else after the shape. Its pivot is the pieces' middle.
 */
function packGroups(p: { nodes: SceneNode[] }, result: PolishResult, t: number) {
  const parentOf = new Map<string, SceneNode | null>();
  walk(p.nodes, (n, _d, parent) => parentOf.set(n.id, parent));
  const sources = new Map<string, Set<string>>();
  for (const a of result.added) if (a.pack && a.from) sources.set(a.pack, (sources.get(a.pack) ?? new Set()).add(a.from));
  const made = new Map<string, { g: SceneNode; pts: Vec[]; parent: string | null }>();
  return {
    /** The group a piece from `from` goes in (made on first use); `pts`: the piece's points on the artboard. */
    place(pack: string, from: string, pts: Vec[]): SceneNode | null {
      const src = findNode(p.nodes, from);
      if (!src) return null;
      const parent = parentOf.get(from) ?? null;
      const key = `${pack}|${parent?.id ?? ''}`;
      let entry = made.get(key);
      if (!entry) {
        const several = (sources.get(pack)?.size ?? 0) > 1;
        const g: SceneNode = { id: newId(), name: `${several && parent ? parent.name : src.name} pieces`, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [] };
        insertAfter(p.nodes, from, [g]);
        entry = { g, pts: [], parent: parent?.id ?? null };
        made.set(key, entry);
      }
      entry.pts.push(...pts);
      return entry.g;
    },
    /** Pivots in the middle of the pieces (in the group's coordinates: its parent's). */
    done() {
      for (const { g, pts, parent } of made.values()) {
        if (!pts.length) continue;
        const toLocal = invert(parent ? worldMatrix(p.nodes, parent, t) : [1, 0, 0, 1, 0, 0]);
        g.anchor = centerOf(mapPoints(toLocal, pts.map((q) => ({ x: q.x, y: q.y }))));
      }
    },
  };
}

// ---------- Custom scripts (run in a sandbox, so asynchronously) ----------

/** Time limits for a custom script (ms): a run, and a hover preview. */
export const CUSTOM_LIMIT = { run: 3000, preview: 600 };

/** A script's settings with their defaults filled in (custom scripts get every value). */
const fullValues = (script: PolishScript, values: Record<string, number | boolean | string>) => Object.fromEntries(script.settings.map((st) => [st.key, settingValue(script, values, st.key)]));

export type CustomRun = { ok: true; result: PolishResult } | { ok: false; error: string; line?: number; timeout?: boolean };

/** Runs a custom script in its sandbox on `input` and checks what it sends back. */
export async function runCustom(script: PolishScript, input: PolishInput, limit = CUSTOM_LIMIT.run): Promise<CustomRun> {
  if (!script.custom) return { ok: true, result: runBuiltIn(script, input) };
  if (!script.custom.approved) return { ok: false, error: 'This script came from someone else: read it and press Trust and run first.' };
  const bad = checkCode(script.custom.code);
  if (bad) return { ok: false, error: bad };
  const r = await runInSandbox(script.id, script.custom.code, { ...input, values: fullValues(script, input.values), area: scriptArea(input) }, limit);
  if (!r.ok) return r;
  const clean = cleanResult(r.value, new Set(input.targets.map((t) => t.id)));
  return clean.ok ? { ok: true, result: clean.value } : { ok: false, error: clean.error };
}

/**
 * The box a custom script works in (`input.area`, artboard units): round the lasso; for the
 * selection round the selected shapes; for the whole drawing (or an empty selection) the artboard.
 */
function scriptArea(input: PolishInput): { x: number; y: number; width: number; height: number } {
  const pts = input.lasso === EVERYWHERE
    ? (polishScope() === 'selection' ? input.targets.flatMap((tg) => tg.shape.points) : [])
    : input.lasso.add.flat();
  if (!pts.length) { const p = getState().project; return { x: 0, y: 0, width: p.width, height: p.height }; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Runs a built-in script, with the box it works in (`input.area`, for the Patterns). */
function runBuiltIn(script: PolishScript, input: PolishInput): PolishResult {
  return script.run({ ...input, area: input.area ?? scriptArea(input) });
}

/** Says what went wrong with a custom script, with a button to open it. */
function customError(script: PolishScript, r: { error: string; line?: number }): void {
  showToast(`${script.name}: ${r.line ? `line ${r.line}: ` : ''}${r.error}`, 'error', { label: 'Edit script', run: () => setUi({ scriptEditor: script.id }) });
}

/** What a custom script would do now (the menu's preview), or null when it can't say quickly. */
export async function customPreview(id: string): Promise<{ result: PolishResult; found: Found[]; ms: number } | null> {
  const lasso = activeLasso();
  const script = polishScript(id);
  if (!lasso || !script?.custom?.approved || asksFirst(script)) return null;
  const { found } = prepare(script, polishTargets(lasso));
  const t0 = performance.now();
  const r = await runCustom(script, { lasso, targets: found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: getState().project.background }, CUSTOM_LIMIT.preview);
  return r.ok ? { result: r.result, found, ms: performance.now() - t0 } : null;
}

async function runPolishCustom(id: string, script: PolishScript): Promise<void> {
  const s = getState();
  const lasso = activeLasso();
  if (!lasso) return;
  if (!script.custom!.approved) { setUi({ scriptEditor: id, polishMenu: false }); return; }
  // An empty lasso is fine: a custom script may add shapes there.
  const all = polishTargets(lasso);
  const prep = prepare(script, all);
  const r = await runCustom(script, { lasso, targets: prep.found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: s.project.background });
  if (!r.ok) { customError(script, r); return; }
  if (getState().project !== s.project || getState().time !== s.time) { showToast(`${script.name}: the drawing changed while it ran. Run it again.`); return; }
  commitPolish(id, script, prep.fold(r.result), all, s);
}

// ---------- Asks (core/polish/asks.ts) ----------

/** True when a script asks something that can't be skipped (it can't be previewed before it is answered). */
export const asksFirst = (script: PolishScript | undefined): boolean => !!script?.asks?.some((a) => !a.optional);

/**
 * Answers checked before a script gets them (`cleanAsked`): a layers answer keeps only the
 * script's targets, and a chosen group stands for the targets inside it.
 */
function checkAsked(script: PolishScript, asked: Record<string, AskedValue>, found: Found[], project: Pick<Project, 'nodes'>): Record<string, AskedValue> {
  const targets = new Set(found.map((f) => f.target.id));
  const open: Record<string, unknown> = { ...asked };
  for (const spec of script.asks ?? []) {
    const v = asked[spec.key];
    if (spec.ask !== 'layers' || !Array.isArray(v)) continue;
    open[spec.key] = (v as string[]).flatMap((id) => {
      if (targets.has(id)) return [id];
      const inside: string[] = [];
      const n = findNode(project.nodes, id);
      if (n?.children) walk(n.children, (c) => { if (targets.has(c.id)) inside.push(c.id); });
      return inside;
    });
  }
  return cleanAsked(script.asks ?? [], open, targets);
}

/** A script's asks, one after another in the ask panel (null: cancelled). */
async function askScript(script: PolishScript, found: Found[], project: Pick<Project, 'nodes'>): Promise<Record<string, AskedValue> | null> {
  const specs = script.asks ?? [];
  const asked: Record<string, AskedValue> = {};
  const marks: AskMark[] = [];
  for (const [k, spec] of specs.entries()) {
    const a = await askUser(script.name, askRequestOf(spec, [], k + 1, specs.length, marks.slice()));
    if (!a) return null;
    const v = answerValue(spec, a);
    if (v === undefined) { if (spec.optional) continue; return null; }
    asked[spec.key] = v;
    marks.push(markOf(spec, v));
  }
  return checkAsked(script, asked, found, project);
}

/** A script that asks: the questions first (the menu closes), then the run, as one undo step. Cancel runs nothing. */
async function runPolishAsking(id: string, script: PolishScript): Promise<void> {
  const s = getState();
  const lasso = activeLasso();
  if (!lasso) return;
  if (script.custom && !script.custom.approved) { setUi({ scriptEditor: id, polishMenu: false }); return; }
  const all = polishTargets(lasso);
  const prep = prepare(script, all);
  if (!prep.found.length && !script.makes) { showToast(polishLeftOut(script) || 'Nothing to polish here: no visible, unlocked shapes or text.'); return; }
  setUi({ polishMenu: false });
  const asked = await askScript(script, all, s.project);
  if (!asked) return;
  const changedMeanwhile = () => getState().project !== s.project || getState().time !== s.time;
  if (changedMeanwhile()) { showToast(`${script.name}: the drawing changed while it asked. Run it again.`); return; }
  const input: PolishInput = { lasso, targets: prep.found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: s.project.background, asked };
  const r = await runCustom(script, input);
  if (!r.ok) { customError(script, r); return; }
  if (changedMeanwhile()) { showToast(`${script.name}: the drawing changed while it ran. Run it again.`); return; }
  commitPolish(id, script, prep.fold(r.result), all, s);
}

// Told the id of every script or recipe run from the editor (the Polish menu's Recent group);
// not the plot export's tidy-ups.
const runListeners = new Set<(id: string) => void>();
export function onPolishRun(fn: (id: string) => void): () => void { runListeners.add(fn); return () => { runListeners.delete(fn); }; }
const ran = (id: string) => runListeners.forEach((fn) => fn(id));

/** Runs a script: one undo step. */
export function runPolish(id: string): void {
  const s = getState();
  const lasso = activeLasso();
  const script = polishScript(id);
  if (!lasso || !script) return;
  if (polishScope() === 'selection' && !s.selectedIds.length) { showToast('Select the layers to polish first (or choose Whole drawing).'); return; }
  if (script.asks?.length) { void runPolishAsking(id, script); return; }
  if (script.custom) { void runPolishCustom(id, script); return; }
  const all = polishTargets(lasso);
  const prep = prepare(script, all);
  // Patterns make new shapes, so an empty spot is fine for them.
  // Nothing it can change: say what was left out, if anything was (else that there is nothing here).
  if (!prep.found.length && !script.makes) { showToast(polishLeftOut(script) || 'Nothing to polish here: no visible, unlocked shapes or text.'); return; }
  const result = runBuiltIn(script, { lasso, targets: prep.found.map((f) => f.target), values: polishValues(id), unit: screenUnit(), size: 1, background: getState().project.background });
  commitPolish(id, script, prep.fold(result), all, s);
}

/** Writes a script's result into the project as one undo step (after a run). */
function commitPolish(id: string, script: PolishScript, result: PolishResult, found: Found[], s: ReturnType<typeof getState>): void {
  setUi({ polishLast: id, polishMenu: false });
  ran(id);
  // Recording a recipe: this run is its next step (with the settings it ran with).
  const rec = getState().polishRecording;
  if (rec) setUi({ polishRecording: [...rec, { script: id, values: { ...polishValues(id) } }] });
  const nothing = !result.changed.length && !result.removed.length && !result.added.length && !result.restyled?.length;
  // A script that changes nothing may say why (its note).
  if (nothing) { showToast(withLeftOut(result.note ? `${script.name}: ${result.note}` : `${script.name}: nothing to change${polishScope() === 'lasso' ? ' inside the lasso' : ''}.`, script)); return; }
  if (polishScope() === 'all') versionBefore(`Polish: ${script.name}`);
  // Text layers and grouped lines are made in their source's place (layers inside a group: there).
  let made: string[] = [];
  edit((p) => { made = applyToProject(p, result, found, s.time, script.name).made; }, { label: `Polish: ${script.name}`, meta: { kind: 'polish', steps: [{ script: id, values: { ...polishValues(id) } }] } });
  // Recording a motion recipe: the layers it worked on (the selection, or what it changed, removed or cut).
  const on = polishScope() === 'selection' ? [...s.selectedIds] : [...new Set([...result.changed.map((c) => c.id), ...result.removed, ...result.added.flatMap((a) => (a.from ? [a.from] : []))])];
  noteMotionStep({ kind: 'polish', script: id, values: { ...polishValues(id) } }, on, made);
  foldNewGroups(s.project.nodes);
  const live = new Set<string>();
  walk(getState().project.nodes, (n) => live.add(n.id));
  const sel = getState().selectedIds.filter((x) => live.has(x));
  if (sel.length !== getState().selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null });
  // In Draw, the whole-animation toast (with its "other way" button) has the last word.
  if (!getState().toast?.action) showToast(withLeftOut(result.note ? `${script.name}: ${result.note}` : `${script.name} done.`, script));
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
  versionBefore('plot tidy-up');
  edit((p) => {
    for (const st of steps) {
      const script = polishScript(st.id);
      if (!script || script.custom) continue;
      const found = collectTargets({ ...s.project, nodes: p.nodes }, s.time, { text: true, compound: true });
      const prep = prepare(script, found);
      const result = runBuiltIn(script, { lasso: EVERYWHERE, targets: prep.found.map((f) => f.target), values: st.values, unit: screenUnit(), size: 1, background: getState().project.background });
      applyToProject(p, prep.fold(result), found, s.time, script.name);
    }
  }, { label: steps.length === 1 ? `Polish: ${polishScript(steps[0].id)?.name ?? steps[0].id}` : `Polish: ${steps.length} scripts`, meta: { kind: 'polish', steps: steps.map((st) => ({ script: st.id, values: { ...st.values } })) } });
  foldNewGroups(s.project.nodes);
}

/** The value of one setting of a script (stored or its default). */
export function polishSetting(id: string, key: string): number | boolean | string {
  const script = polishScript(id);
  return script ? settingValue(script, polishValues(id), key) : 0;
}


// ---------- Recipes ----------

/** Runs recipe steps on `p` one after another, on the lasso / selection / whole drawing as the Polish tool is set. */
function runStepsOn(p: { nodes: SceneNode[] }, steps: RecipeStep[], lasso: Lasso, t: number): void {
  const s = getState();
  const inside = insideGroupOf(s);
  const scope = polishScope();
  const only = scope === 'selection' ? new Set(s.selectedIds) : null;
  for (const st of steps) {
    const script = polishScript(st.script);
    if (!script || script.custom) continue;
    // Read again each step: the step before may have changed, removed or added layers.
    const found = collectTargets({ ...s.project, nodes: p.nodes }, t, { inside, only, box: scope === 'lasso' ? lassoBox(lasso) : null, text: true, compound: true });
    const prep = prepare(script, found);
    const result = runBuiltIn(script, { lasso, targets: prep.found.map((f) => f.target), values: st.values, unit: screenUnit(), size: 1, background: s.project.background });
    applyToProject(p, prep.fold(result), found, t, script.name);
  }
}

/** Like runStepsOn, for recipes with custom scripts (they run in a sandbox). Stops at the first error. */
async function runStepsOnAsync(p: { nodes: SceneNode[] }, steps: RecipeStep[], lasso: Lasso, t: number): Promise<{ error: string; line?: number; script: PolishScript; cancelled?: boolean } | null> {
  const s = getState();
  const inside = insideGroupOf(s);
  const scope = polishScope();
  const only = scope === 'selection' ? new Set(s.selectedIds) : null;
  for (const st of steps) {
    const script = polishScript(st.script);
    if (!script) continue;
    const found = collectTargets({ ...s.project, nodes: p.nodes }, t, { inside, only, box: scope === 'lasso' ? lassoBox(lasso) : null, text: true, compound: true });
    const prep = prepare(script, found);
    // A script that asks asks now (the recipe's steps before it are not shown yet).
    let asked: Record<string, AskedValue> | undefined;
    if (script.asks?.length) {
      const got = await askScript(script, found, p);
      if (!got) return { error: 'Cancelled.', script, cancelled: true };
      asked = got;
    }
    const r = await runCustom(script, { lasso, targets: prep.found.map((f) => f.target), values: st.values, unit: screenUnit(), size: 1, background: s.project.background, ...(asked ? { asked } : {}) });
    if (!r.ok) return { ...r, script };
    applyToProject(p, prep.fold(r.result), found, t, script.name);
  }
  return null;
}

/** Recipes that run asynchronously: custom scripts (in their sandbox) or scripts that ask first. */
const hasCustom = (recipe: PolishRecipe) => recipe.steps.some((st) => { const sc = polishScript(st.script); return !!sc?.custom || !!sc?.asks?.length; });

/**
 * What a recipe would do, for the menu's preview: its steps run on a copy, and what changed is
 * given as one result (outlines before the first step and after the last).
 */
export function recipePreview(recipe: PolishRecipe): { result: PolishResult; found: Found[]; ms: number } | null {
  const lasso = activeLasso();
  // Recipes with custom scripts: no hover preview (their scripts run in a sandbox, asynchronously).
  if (!lasso || !recipe.steps.length || hasCustom(recipe)) return null;
  const s = getState();
  const found = polishTargets(lasso);
  const t0 = performance.now();
  const copy = { nodes: structuredClone(s.project.nodes) };
  runStepsOn(copy, recipe.steps, lasso, s.time);
  const scope = polishScope();
  const after = collectTargets({ ...s.project, nodes: copy.nodes }, s.time, { inside: insideGroupOf(s), only: scope === 'selection' ? new Set(s.selectedIds) : null, box: scope === 'lasso' ? lassoBox(lasso) : null, text: true, compound: true });
  const before = new Map(found.map((f) => [f.target.id, f.target]));
  const now = new Map(after.map((f) => [f.target.id, f.target]));
  const result: PolishResult = { changed: [], removed: [], added: [] };
  for (const [id] of before) if (!now.has(id)) result.removed.push(id);
  for (const [id, tg] of now) {
    const was = before.get(id);
    const rings = tg.parts?.map((r) => ({ points: r.points, closed: r.closed }));
    if (!was) result.added.push({ from: id, shape: tg.shape, ...(rings ? { parts: rings } : {}) });
    else if (JSON.stringify(was.parts ?? was.shape) !== JSON.stringify(tg.parts ?? tg.shape)) result.changed.push({ id, shape: tg.shape, ...(rings ? { parts: rings } : {}) });
  }
  return { result, found, ms: performance.now() - t0 };
}

/** Runs a recipe as one undo step, on the lasso / selection / whole drawing like a single script. */
export function runRecipe(recipe: PolishRecipe): void {
  const s = getState();
  const lasso = activeLasso();
  if (!lasso) return;
  if (!recipe.steps.length) { showToast(`${recipe.name} has no steps yet: add some in Settings → Polish scripts.`); return; }
  if (polishScope() === 'selection' && !s.selectedIds.length) { showToast('Select the layers to polish first (or choose Whole drawing).'); return; }
  if (hasCustom(recipe)) { void runRecipeAsync(recipe, lasso); return; }
  const before = s.project;
  // Run on a copy first: when nothing changes there is no undo step.
  const copy = { nodes: structuredClone(before.nodes) };
  runStepsOn(copy, recipe.steps, lasso, s.time);
  setUi({ polishMenu: false });
  ran(recipe.id);
  const rec = getState().polishRecording;
  if (rec) setUi({ polishRecording: [...rec, ...structuredClone(recipe.steps)] });
  if (JSON.stringify(copy.nodes) === JSON.stringify(before.nodes)) { showToast(withLeftOut(`${recipe.name}: nothing to change${polishScope() === 'lasso' ? ' inside the lasso' : ''}.`)); return; }
  versionBefore(`Recipe: ${recipe.name}`);
  // Again inside the edit: it works on the user's own keys (generators' results are written after).
  edit((p) => runStepsOn(p, recipe.steps, lasso, s.time), { label: `Recipe: ${recipe.name}`, meta: { kind: 'polish', steps: structuredClone(recipe.steps) } });
  foldNewGroups(before.nodes);
  const live = new Set<string>();
  walk(getState().project.nodes, (n) => live.add(n.id));
  const sel = getState().selectedIds.filter((x) => live.has(x));
  if (sel.length !== getState().selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null });
  if (!getState().toast?.action) showToast(withLeftOut(`${recipe.name} done (${recipe.steps.length} step${recipe.steps.length === 1 ? '' : 's'}).`));
}

/** A recipe with custom scripts: its steps run on a copy (as the user's own keys), then the copy goes in as one undo step. */
async function runRecipeAsync(recipe: PolishRecipe, lasso: Lasso): Promise<void> {
  const s = getState();
  const unapproved = recipe.steps.map((st) => polishScript(st.script)).find((sc) => sc?.custom && !sc.custom.approved);
  if (unapproved) { setUi({ scriptEditor: unapproved.id, polishMenu: false }); return; }
  const copy = structuredClone(s.project);
  toInputView(copy);
  const raw = JSON.stringify(copy.nodes);
  setUi({ polishMenu: false });
  const err = await runStepsOnAsync(copy, recipe.steps, lasso, s.time);
  if (err) { if (!err.cancelled) customError(err.script, err); return; }
  ran(recipe.id);
  const rec = getState().polishRecording;
  if (rec) setUi({ polishRecording: [...rec, ...structuredClone(recipe.steps)] });
  if (JSON.stringify(copy.nodes) === raw) { showToast(withLeftOut(`${recipe.name}: nothing to change${polishScope() === 'lasso' ? ' inside the lasso' : ''}.`)); return; }
  if (getState().project !== s.project || getState().time !== s.time) { showToast(`${recipe.name}: the drawing changed while it ran. Run it again.`); return; }
  versionBefore(`Recipe: ${recipe.name}`);
  edit((p) => { p.nodes = copy.nodes; }, { label: `Recipe: ${recipe.name}`, meta: { kind: 'polish', steps: structuredClone(recipe.steps) } });
  foldNewGroups(s.project.nodes);
  const live = new Set<string>();
  walk(getState().project.nodes, (n) => live.add(n.id));
  const sel = getState().selectedIds.filter((x) => live.has(x));
  if (sel.length !== getState().selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null });
  if (!getState().toast?.action) showToast(withLeftOut(`${recipe.name} done (${recipe.steps.length} step${recipe.steps.length === 1 ? '' : 's'}).`));
}

// ---------- Polish steps in motion recipes ----------

/**
 * Runs one polish script on the layers `ids` (and what is inside them) of a project being built
 * (a motion recipe's copy, not the editor's project) at time t, and says what it made and changed.
 * Shapes with holes go to the script as it takes them; custom scripts run in their sandbox.
 */
export async function polishStepOn(p: Project, scriptId: string, values: Record<string, number | boolean | string>, ids: string[], t: number, asked?: Record<string, AskedValue>): Promise<{ made: string[]; changed: string[]; note?: string } | { error: string }> {
  // A polish recipe: its steps in a row, each on what the one before made (or the same layers).
  if (isRecipeId(scriptId)) {
    const recipe = knownRecipe(scriptId);
    if (!recipe) return { error: `There is no polish recipe “${scriptId}” on this device.` };
    let on = ids, made: string[] = [];
    const changed = new Set<string>(), notes: string[] = [];
    for (const st of recipe.steps) {
      const r = await polishStepOn(p, st.script, st.values, on, t);
      if ('error' in r) return { error: `${recipe.name}: ${r.error}` };
      if (r.made.length) { made = r.made; on = r.made; }
      r.changed.forEach((id) => changed.add(id));
      if (r.note) notes.push(r.note);
    }
    return { made, changed: [...changed], ...(notes.length ? { note: notes.join(' ') } : {}) };
  }
  const script = polishScript(scriptId);
  if (!script) return { error: `There is no polish script “${scriptId}” in this menagori.` };
  const found = collectTargets(p, t, { only: new Set(ids), text: true, compound: true });
  const prep = prepare(script, found);
  // The box round the layers: where scripts that make shapes work.
  const pts = prep.found.flatMap((f) => (f.target.parts ?? [f.target.shape]).flatMap((r) => r.points));
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const area = pts.length ? { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) } : { x: 0, y: 0, width: p.width, height: p.height };
  const input: PolishInput = { lasso: EVERYWHERE, targets: prep.found.map((f) => f.target), values, unit: screenUnit(), size: 1, background: p.background, area, ...(asked && script.asks?.length ? { asked: checkAsked(script, asked, found, p) } : {}) };
  let result: PolishResult;
  if (script.custom) {
    const r = await runCustom(script, input);
    if (!r.ok) return { error: `${script.name}: ${r.line ? `line ${r.line}: ` : ''}${r.error}` };
    result = r.result;
  } else result = script.run(input);
  const out = applyToProject(p, prep.fold(result), found, t, script.name);
  return { ...out, ...(result.note ? { note: result.note } : {}) };
}

/** Starts recording polish runs as recipe steps, or stops and returns what was recorded. */
export function toggleRecording(): RecipeStep[] | null {
  const rec = getState().polishRecording;
  if (rec) { setUi({ polishRecording: null }); return rec; }
  setUi({ polishRecording: [] });
  showToast('Recording: every script you run now becomes a step. Press Stop to save them as a recipe.');
  return null;
}
