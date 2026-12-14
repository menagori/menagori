// Preview pictures for motion recipes: a small looping animated SVG of what a recipe does, made by
// running it on a copy (a sample logo, or the user's selection) with fixed answers to its ask
// steps. Ready-made recipes ship theirs (public/recipe-previews/, made by
// src/showcases/makeRecipePreviews.ts); your own get one with *Make preview picture* or *SVG…*.
// Pictures are untrusted (they travel in shared files): `cleanPreviewSvg` checks them, and the
// editor only ever shows them as <img> (no scripts run there, nothing outside loads).

import { animatedSvg } from './svgExport';
import { fromInputView, toInputView } from './generators';
import { runRecipeOn } from './motionRecipes';
import type { AskRunner, MotionRecipe, PolishStepRunner } from './motionRecipes';
import { POLISH_SCRIPTS } from './polish/index';
import { collectTargets, mapPoints } from './polish/targets';
import { foldResult, forScript, ringsGeom } from './polish/compound';
import { invert } from './meshGroup';
import { pathNode } from './shapes';
import { findNode, insertAfter, removeNode, walk } from './tree';
import { defaultBase } from './types';
import type { Project, SceneNode, Vec } from './types';

/** Largest picture kept (characters). */
export const PREVIEW_MAX = 200_000;

/** A preview picture if it is a plain SVG that can't run or load anything, else null. */
export function cleanPreviewSvg(svg: unknown): string | null {
  if (typeof svg !== 'string' || svg.length > PREVIEW_MAX) return null;
  const s = svg.trim();
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>$/i.test(s)) return null;
  // No scripts, no embedded pages, no handlers, no outside files.
  if (/<script|<foreignObject|<iframe|<object|<embed|\son[a-z]+\s*=|javascript:|@import|(href|src)\s*=\s*["']?\s*(https?:|data:|\/\/)|url\(\s*["']?\s*(https?:|data:|\/\/)/i.test(s)) return null;
  return s;
}

/**
 * The sample drawing previews are made on: a ring with a hole and a rounded square, on an artboard
 * of an everyday size (physics strengths are in px/s: on a tiny artboard a burst would throw
 * everything out of view). The picture is shown scaled down anyway.
 */
export function sampleProject(): Project {
  const k = 2.8;
  const ring: SceneNode = {
    id: 'sample-ring', name: 'Ring', type: 'path', base: defaultBase({ fill: '#e8590c', stroke: 'none', strokeWidth: 1 }), anchor: { x: 95 * k, y: 90 * k }, tracks: {},
    geom: ringsGeom({}, [
      { closed: true, points: circlePts(95 * k, 90 * k, 48 * k) },
      { closed: true, points: circlePts(95 * k, 90 * k, 20 * k).reverse() },
    ]),
  };
  const square = pathNode('Square', [{ x: 160, y: 50 }, { x: 230, y: 50 }, { x: 230, y: 130 }, { x: 160, y: 130 }].map((p) => ({ x: p.x * k, y: p.y * k, radius: 10 * k })), true, { fill: '#1971c2', stroke: 'none', strokeWidth: 1 });
  square.id = 'sample-square';
  return { format: 'menagori', version: 1, name: 'Recipe preview', mode: 'still', width: 320 * k, height: 200 * k, fps: 30, duration: 1, background: '#ffffff', nodes: [ring, square] };
}

function circlePts(cx: number, cy: number, r: number) {
  return Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return { x: Math.round((cx + r * Math.cos(a)) * 100) / 100, y: Math.round((cy + r * Math.sin(a)) * 100) / 100 }; });
}

/** The box round the top-level layers' points (enough for the sample and for placing answers). */
function contentBox(p: Project): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of collectTargets(p, 0, { compound: true })) for (const r of f.target.parts ?? [f.target.shape]) for (const q of r.points) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return x0 <= x1 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: p.width, y1: p.height };
}

/** Fixed answers to a recipe's ask steps, from where the drawing is: the recipe's own settings, a point left of the middle, slanted cuts, the layers as they are. */
export function sampleAsker(p: Project): AskRunner {
  const b = contentBox(p);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, w = b.x1 - b.x0, h = b.y1 - b.y0;
  const cut = (k: number): [Vec, Vec] => [{ x: b.x0 - 10, y: cy - h * 0.35 + k }, { x: b.x1 + 10, y: cy - h * 0.05 + k }];
  return async (req) => {
    if (req.ask === 'settings') return { values: [] };
    if (req.ask === 'point') return req.many ? { points: [{ x: cx - w * 0.3, y: cy + h * 0.1 }, { x: cx + w * 0.3, y: cy - h * 0.1 }] } : { point: { x: cx - w * 0.3, y: cy + h * 0.1 } };
    if (req.ask === 'line') return req.many ? { lines: [cut(0), cut(h * 0.35)] } : { line: cut(h * 0.15) };
    return { layers: req.layers };
  };
}

/**
 * A polish step for previews without the editor: built-in scripts only (custom ones need the
 * sandbox), results written simply (new pieces as plain layers with their source's look, where it
 * was; changed outlines; removed layers). Enough to draw what a recipe does.
 */
export const previewPolish: PolishStepRunner = async (p, scriptId, values, ids, t) => {
  const sc = POLISH_SCRIPTS.find((s) => s.id === scriptId);
  if (!sc) return { error: `“${scriptId}” can't be previewed here.` };
  const found = collectTargets(p, t, { only: new Set(ids), compound: true });
  const prep = forScript(sc, found);
  const byId = new Map(found.map((f) => [f.target.id, f]));
  const raw = sc.run({ lasso: { add: [[{ x: -1e7, y: -1e7 }, { x: 1e7, y: -1e7 }, { x: 1e7, y: 1e7 }, { x: -1e7, y: 1e7 }]], sub: [] }, targets: prep.found.map((f) => f.target), values, unit: 1 });
  const r = foldResult(raw, prep.rings, (id) => byId.get(id)?.target.parts);
  const local = (id: string, pts: { x: number; y: number }[]) => mapPoints(invert(byId.get(id)!.world), pts);
  const made: string[] = [];
  for (const a of r.added) {
    if (!a.from || !byId.has(a.from)) continue;
    const src = findNode(p.nodes, a.from)!;
    const rings = (a.parts ?? [a.shape]).map((ring) => ({ points: local(a.from!, ring.points), closed: ring.closed }));
    const piece: SceneNode = { ...structuredClone(src), id: `pv${made.length}-${src.id}`, name: `Piece ${made.length + 1}`, type: 'path', geom: ringsGeom(src.geom, rings), tracks: structuredClone(src.tracks) };
    delete piece.tracks.shape;
    insertAfter(p.nodes, a.from, [piece]);
    made.push(piece.id);
  }
  for (const c of r.changed) {
    const n = findNode(p.nodes, c.id);
    if (n && byId.has(c.id)) { n.type = 'path'; n.geom = ringsGeom(n.geom, (c.parts ?? [c.shape]).map((ring) => ({ points: local(c.id, ring.points), closed: ring.closed }))); }
  }
  for (const id of r.removed) removeNode(p.nodes, id);
  return { made, changed: r.changed.map((c) => c.id), ...(r.note ? { note: r.note } : {}) };
};

/**
 * A recipe's preview picture: run on a copy of `project` (its top-level layers), starting a moment
 * in so the drawing is seen whole first, held at the end, looping. Physics recipes need the engine
 * registered (core/physics/generator) before this is called. Null when the recipe can't run on it
 * or the picture would be too big.
 */
export async function recipePreviewSvg(recipe: MotionRecipe, project: Project = sampleProject(), polish: PolishStepRunner = previewPolish): Promise<{ svg: string } | { error: string }> {
  const p = structuredClone(project);
  p.mode = 'animated';
  // Fewer frames: baked physics writes a key a frame, and a small looping picture doesn't need 30.
  p.fps = Math.min(p.fps, 15);
  toInputView(p);
  // The top-level layers; for a selection, the selected layers inside its wrap.
  const top = p.nodes.length === 1 && p.nodes[0].id === 'preview-wrap' ? p.nodes[0].children ?? [] : p.nodes;
  const ids = top.filter((n) => !n.hidden).map((n) => n.id);
  const start = 0.3;
  if (p.duration < start + 0.1) p.duration = start + 0.1;
  const r = await runRecipeOn(p, recipe, { ids, start, end: p.duration }, polish, sampleAsker(p));
  if (!r.ok) return { error: r.error };
  fromInputView(p);
  // Hold the last moment a little before it loops.
  p.duration = Math.round((p.duration + 0.6) * 10) / 10;
  const svg = cleanPreviewSvg(animatedSvg(p, { loop: true }));
  return svg ? { svg } : { error: 'The picture would be too big: try fewer pieces or a shorter recipe.' };
}

/**
 * The user's selection as a small project of its own for a preview: the selected layers (and what
 * is in them) in a group moved so they sit in the middle of an artboard just round them.
 */
export function selectionProject(project: Project, ids: string[], boxOf: { x0: number; y0: number; x1: number; y1: number }): Project {
  const keep = new Set(ids);
  const picked: SceneNode[] = [];
  walk(project.nodes, (n) => { if (keep.has(n.id)) picked.push(structuredClone(n)); });
  // Only the outermost of what was picked (a group brings its insides).
  const inside = new Set<string>();
  for (const n of picked) walk(n.children ?? [], (c) => inside.add(c.id));
  const top = picked.filter((n) => !inside.has(n.id));
  const pad = 40, w = boxOf.x1 - boxOf.x0, h = boxOf.y1 - boxOf.y0;
  const wrap: SceneNode = { id: 'preview-wrap', name: 'Selection', type: 'group', base: defaultBase({ x: pad - boxOf.x0, y: pad - boxOf.y0 }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: top };
  // A wrap with layers in it: the recipe works on what is inside (its top-level layer would be the wrap).
  return { ...project, name: 'Recipe preview', generators: undefined, guides: undefined, clips: undefined, width: Math.ceil(w + 2 * pad), height: Math.ceil(h + 2 * pad), nodes: [wrap] };
}
