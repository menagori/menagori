// The Fill tool's editor side (B): the areas of the drawing at the playhead, worked out once per
// change and kept while the pointer moves; making a fill from the areas a stroke picked (one
// undo step, under its lines, in their group); recolouring a fill the tool made. The geometry is
// in core/fillArea.ts; the canvas side is ui/FillOverlay.tsx. See docs/plans/fill-tool.md.

import { buildFillAreas, fillLinesFromScene, fillPlacement, fillShape } from '../core/fillArea';
import type { FillAreas, FillShape } from '../core/fillArea';
import { sceneLinesWithIds } from '../core/extendTrim';
import { pointInRing } from '../core/arrangement';
import { placeInside } from '../core/groups';
import { newId } from '../core/ids';
import { pathNode } from '../core/shapes';
import { findNode, walk } from '../core/tree';
import { defaultBase } from '../core/types';
import type { Project, SceneNode, Vec } from '../core/types';
import { edit, getState, insideGroupOf, rememberColor } from './store';
import type { EditorState } from './store';

/** Close gaps (artboard px) and Skip small bits (artboard px) when not set. */
export const FILL_GAP = 4;
export const FILL_SKIP = 6;

export const fillGapOf = (s: Pick<EditorState, 'toolOptions'>) => s.toolOptions.fillGap ?? FILL_GAP;
export const fillSkipOf = (s: Pick<EditorState, 'toolOptions'>) => s.toolOptions.fillSkip ?? FILL_SKIP;
/** The Fill tool's colour: its own, else the project's fill colour. */
export const fillColorOf = (s: Pick<EditorState, 'toolOptions'>) => s.toolOptions.fillToolColor ?? s.toolOptions.fillColor;

/** A filled layer's outline on the artboard (to find what a click lands on). */
interface Filled { id: string; bucket: boolean; rings: Vec[][] }

interface FillScene {
  areas: FillAreas;
  /** Filled layers, bottom to top. */
  filled: Filled[];
}

let cache: { project: Project; time: number; scope: string | null; gap: number; skip: number; scene: FillScene } | null = null;

/** The ids of the layers inside a group (all the way down). */
function idsUnder(nodes: SceneNode[], groupId: string): Set<string> {
  const out = new Set<string>();
  const g = findNode(nodes, groupId);
  if (g?.children) walk(g.children, (n) => { out.add(n.id); });
  return out;
}

/**
 * The areas of the drawing now: every visible layer at the playhead (inside the group you are in,
 * if any) except fills the tool made (they are fills, not borders), with the artboard's edge.
 * Worked out once per change of the project, time, group, Close gaps or Skip small bits.
 */
export function fillSceneNow(): FillScene {
  const s = getState();
  const scope = insideGroupOf(s);
  const gap = fillGapOf(s), skip = fillSkipOf(s);
  if (cache && cache.project === s.project && cache.time === s.time && cache.scope === scope && cache.gap === gap && cache.skip === skip) return cache.scene;
  const bucket = new Set<string>();
  walk(s.project.nodes, (n) => { if (n.bucketFill) bucket.add(n.id); });
  const under = scope ? idsUnder(s.project.nodes, scope) : null;
  const all = sceneLinesWithIds(s.project, s.time, null).filter((l) => !under || under.has(l.id));
  const filled: Filled[] = [];
  for (const l of all) {
    if (!l.filled) continue;
    const last = filled[filled.length - 1];
    if (last?.id === l.id) last.rings.push(l.pts);
    else filled.push({ id: l.id, bucket: bucket.has(l.id), rings: [l.pts] });
  }
  const lines = fillLinesFromScene(all.filter((l) => !bucket.has(l.id)));
  const areas = buildFillAreas(lines, { gap, skip, artboard: { width: s.project.width, height: s.project.height } });
  const scene = { areas, filled };
  cache = { project: s.project, time: s.time, scope, gap, skip, scene };
  return scene;
}

/** The fill the tool made that is on top at this point (no other filled layer above it there), or null. */
export function bucketFillAt(p: Vec): string | null {
  const { filled } = fillSceneNow();
  for (let i = filled.length - 1; i >= 0; i--) {
    const f = filled[i];
    // Even-odd is close enough here: fills the tool made have holes only where nothing is.
    const inside = f.rings.reduce((n, r) => (pointInRing(p, r) ? n + 1 : n), 0) % 2 === 1;
    if (inside) return f.bucket ? f.id : null;
  }
  return null;
}

// Shapes already made from these areas (the hover preview shows the real result; makeFill then
// reuses it), per scene.
let shapes: { scene: FillScene; byKey: Map<string, FillShape | null> } | null = null;

/** The shape the picked areas make (for the preview and for makeFill), kept per scene. */
export function fillShapeOf(picked: Iterable<number>): FillShape | null {
  const scene = fillSceneNow();
  if (shapes?.scene !== scene) shapes = { scene, byKey: new Map() };
  const key = [...new Set(picked)].sort((a, b) => a - b).join(',');
  if (!shapes.byKey.has(key)) {
    if (shapes.byKey.size > 40) shapes.byKey.clear();
    shapes.byKey.set(key, fillShape(scene.areas, key ? key.split(',').map(Number) : []));
  }
  return shapes.byKey.get(key)!;
}

/** The shape for these areas if it was already made, else undefined (does not make it). */
export function fillShapeIfReady(picked: number[]): FillShape | null | undefined {
  const key = [...new Set(picked)].sort((a, b) => a - b).join(',');
  return shapes?.scene === fillSceneNow() ? shapes.byKey.get(key) : undefined;
}

/**
 * A new fill from the areas a stroke picked: one layer in the tool's colour, no outline, in the
 * deepest group of its lines just below the lowest of them. One undo step. Returns its id.
 */
export function makeFill(picked: number[]): string | null {
  const shape = fillShapeOf(picked);
  if (!shape) return null;
  const s = getState();
  const color = fillColorOf(s);
  const style: Partial<SceneNode['base']> = { fill: color, stroke: 'none', strokeWidth: 0 };
  let node: SceneNode;
  if (shape.parts.length === 1) node = pathNode('Fill', shape.parts[0], true, style);
  else {
    const all = shape.parts.flat();
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    node = {
      id: newId(), name: 'Fill', type: 'path', base: defaultBase(style),
      anchor: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
      geom: { d: shape.d }, tracks: {},
    };
  }
  node.bucketFill = true;
  const scope = insideGroupOf(s);
  const t = s.time;
  edit((p) => {
    const { parentId, index } = fillPlacement(p.nodes, shape.ids, scope);
    const parent = parentId ? findNode(p.nodes, parentId) : null;
    if (parent) {
      const placed = placeInside(node, p, parent.id, t);
      parent.children = [...(parent.children ?? [])];
      parent.children.splice(index, 0, placed);
    } else p.nodes.splice(index, 0, node);
  }, { label: 'Fill' });
  rememberColor(color);
  return node.id;
}

/** Gives a fill the tool made the tool's colour (one undo step). */
export function recolourFill(id: string): void {
  const color = fillColorOf(getState());
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    n.base = { ...n.base, fill: color };
    if (n.tracks.fill) n.tracks = { ...n.tracks, fill: undefined };
  }, { label: 'Recoloured fill', only: [id] });
  rememberColor(color);
}
