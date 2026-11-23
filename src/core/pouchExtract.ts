// A Shape Pouch's skin made into an ordinary layer, to change by hand (like extracting a smear).
// The new layer is keyed frame by frame from the skin the pouch drew; the pouch is removed, so the
// picture stays the same but later changes to the shapes no longer reshape the skin.
//
// - The skin is one loop on every frame: outline keys (editable points), held between frames
//   and written only where the skin changes. Otherwise (parts pinched off, holes): path data
//   keys, which play and export exactly but can't be edited point by point.
// - Frames without a skin: the layer is hidden then (opacity keys).
// - "Skin": the layer goes behind the shapes. "Clip the shapes": the layer becomes their mask
//   (masks aren't drawn). "Both": a drawn skin behind and a mask copy.

import { pouchSkinD } from './drawList';
import { newId } from './ids';
import { parsePathData } from './pathPoints';
import type { Keyframe, Project, SceneNode, ShapeValue } from './types';
import { defaultBase } from './types';

/** Skin quality for extraction: as fine as still and video exports. */
const QUALITY = 1.6;

const t6 = (t: number) => Number(t.toFixed(6));

function find(nodes: SceneNode[], id: string): SceneNode | null {
  for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; }
  return null;
}

/** Hold keys for a value per frame, written only where it changes. */
function holdKeys<T>(times: number[], values: T[]): Keyframe[] {
  const out: Keyframe[] = [];
  let last = '';
  values.forEach((v, i) => {
    const sig = JSON.stringify(v);
    if (sig === last) return;
    last = sig;
    out.push({ id: newId('k'), time: times[i], value: structuredClone(v) as Keyframe['value'], easing: 'hold' });
  });
  return out;
}

/**
 * Extracts the pouch of group `id` (mutates the project). Returns the new layers' ids, or null
 * when there is no pouch or it never draws a skin.
 */
export function extractPouch(p: Project, id: string): string[] | null {
  const g = find(p.nodes, id);
  const o = g?.pouch;
  if (!g || !o) return null;
  const F = Math.max(1, Math.round(p.duration * p.fps));
  const times = Array.from({ length: F + 1 }, (_, f) => t6((f / F) * p.duration));
  const ds = times.map((t) => pouchSkinD(g, t, p.fps, QUALITY));
  const firstD = ds.find((d) => d);
  if (!firstD) return null;
  // Hold the last skin over frames without one (the layer is hidden there anyway).
  let prev = firstD;
  const held = ds.map((d) => (d ? (prev = d) : prev));
  const shapes = held.map((d) => parsePathData(d));
  const editable = shapes.every((s) => s && s.closed && s.points.length > 2);

  const make = (name: string, fill: string, stroke: string, strokeWidth: number): SceneNode => {
    const n: SceneNode = {
      id: newId('n'), name, type: 'path',
      base: defaultBase({ fill, stroke, strokeWidth: Math.max(strokeWidth, 0.0001) }),
      anchor: { x: g.anchor.x, y: g.anchor.y }, geom: {}, tracks: {},
    };
    if (stroke === 'none' || strokeWidth <= 0) { n.base.stroke = 'none'; n.base.strokeWidth = 1; }
    if (editable) {
      const first = shapes[0] as ShapeValue;
      n.geom = { points: structuredClone(first.points), closed: true };
      n.tracks.shape = holdKeys(times, shapes as ShapeValue[]);
    } else {
      n.geom = { d: held[0], closed: true };
      n.tracks.pathData = holdKeys(times, held);
    }
    // One key is just a value; frames without a skin hide it.
    if (n.tracks.shape?.length === 1) delete n.tracks.shape;
    if (n.tracks.pathData?.length === 1) delete n.tracks.pathData;
    if (ds.some((d) => !d)) n.tracks.opacity = holdKeys(times, ds.map((d) => (d ? 1 : 0)));
    return n;
  };

  const kids = g.children ?? [];
  const made: SceneNode[] = [];
  if (o.use !== 'clip') made.push(make('Pouch skin', o.fill, o.stroke, o.strokeWidth));
  if (o.use !== 'skin') {
    const mask = make('Pouch mask', '#ffffff', 'none', 0);
    made.push(mask);
    for (const c of kids) if (!c.mask) c.mask = { id: mask.id };
  }
  // Behind the shapes: a group's list draws in order, so first is furthest back.
  g.children = [...made, ...kids];
  for (const c of kids) delete c.pouchContent;
  delete g.pouch;
  return made.map((m) => m.id);
}
