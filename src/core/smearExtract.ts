// Smears made into ordinary layers, to change by hand. The new layers are keyed frame by frame
// from what the smear drew; after that they no longer follow the shape they came from (its
// smear is turned off), so changing its animation later leaves them as they are.

import { applyShift } from './shift';
import { newId } from './ids';
import { resolveProps } from './interpolate';
import { parsePathData } from './pathPoints';
import { ECHO_FADE, echoCount, echoGap, LINE_DEFAULTS, linesAt, trailD } from './smear';
import type { Keyframe, PathPoint, Project, SceneNode, ShapeValue, Smear, Tracks } from './types';

export type SmearPart = 'echoes' | 'trail' | 'lines';

const t6 = (t: number) => Number(t.toFixed(6));
const TRANSFORM = ['x', 'y', 'rotation', 'scale'] as const;

/** The list the node is in and the groups around it (outermost first). */
function locate(nodes: SceneNode[], id: string, ancestors: SceneNode[] = []): { list: SceneNode[]; ancestors: SceneNode[] } | null {
  for (const n of nodes) {
    if (n.id === id) return { list: nodes, ancestors };
    if (n.children) { const hit = locate(n.children, id, [...ancestors, n]); if (hit) return hit; }
  }
  return null;
}

/** A copy of n's transform (its moves, turns and scale with their keyframes), on a new layer. */
function movingLike(n: SceneNode, name: string): SceneNode {
  const tracks: Tracks = {};
  for (const k of TRANSFORM) if (n.tracks[k]?.length) tracks[k] = n.tracks[k]!.map((kf) => ({ ...structuredClone(kf), id: newId('k') }));
  return {
    id: newId('n'),
    name,
    type: 'path',
    base: { ...n.base, width: undefined, height: undefined, shape: undefined, pathData: undefined },
    anchor: { ...n.anchor },
    geom: n.geom.transform ? { transform: n.geom.transform } : {},
    tracks,
    ...(n.autoOrient ? { autoOrient: true } : {}),
  };
}

/** Frame times of the whole animation. */
const frameTimes = (p: Project) => { const F = Math.max(1, Math.round(p.duration * p.fps)); return Array.from({ length: F + 1 }, (_, f) => t6((f / F) * p.duration)); };

/** Hold keys for a value per frame, written only where it changes. */
function holdKeys<T extends number | string | ShapeValue>(times: number[], values: T[]): Keyframe[] {
  const out: Keyframe[] = [];
  let last = '';
  values.forEach((v, i) => {
    const sig = JSON.stringify(v);
    if (sig === last) return;
    last = sig;
    out.push({ id: newId('k'), time: times[i], value: structuredClone(v), easing: 'hold' });
  });
  return out;
}

/** Turns one part of a layer's smear into layers of their own. Returns the new layers' ids (empty when there was nothing to extract). */
export function extractSmear(p: Project, id: string, part: SmearPart): string[] {
  const where = locate(p.nodes, id);
  const n = where?.list.find((x) => x.id === id);
  if (!where || !n?.smear) return [];
  const made = part === 'echoes' ? echoLayers(n, p.fps) : part === 'trail' ? trailLayer(p, n, where.ancestors) : linesLayers(p, n, where.ancestors);
  if (!made.length) return [];
  const at = where.list.indexOf(n);
  const front = part === 'lines' && !!n.smear.lines?.front;
  where.list.splice(front ? at + 1 : at, 0, ...made);
  // The smear part is now a layer: the shape no longer draws it.
  const sm: Smear = { ...n.smear };
  if (part === 'echoes') { delete sm.echoes; delete sm.echoGap; }
  if (part === 'trail') { delete sm.length; delete sm.count; delete sm.separation; }
  if (part === 'lines') delete sm.lines;
  if (!(sm.echoes! > 0) && !(sm.length! > 0) && !sm.lines) delete n.smear; else n.smear = sm;
  return made.map((m) => m.id);
}

/** Echoes: copies of the layer playing a little late, each fainter (farthest first, so they stack behind). */
function echoLayers(n: SceneNode, fps: number): SceneNode[] {
  const count = echoCount(n);
  if (!count) return [];
  const out: SceneNode[] = [];
  for (let k = count; k >= 1; k--) {
    const copy = renew(structuredClone(n));
    delete copy.smear;
    delete copy.effects;
    copy.name = `${n.name} echo ${k}`;
    applyShift(copy, structuredClone(copy), (k * echoGap(n)) / fps);
    const fade = ECHO_FADE ** k;
    copy.base = { ...copy.base, opacity: copy.base.opacity * fade };
    if (copy.tracks.opacity) copy.tracks.opacity = copy.tracks.opacity.map((kf) => ({ ...kf, value: (kf.value as number) * fade }));
    out.push(copy);
  }
  return out;
}

/** New ids for a layer, everything inside it and all their keyframes. */
function renew(n: SceneNode): SceneNode {
  n.id = newId('n');
  for (const keys of Object.values(n.tracks)) for (const k of keys ?? []) k.id = newId('k');
  n.children?.forEach(renew);
  return n;
}

/** Trail: the drawn-out outline, frame by frame, behind the shape (hidden while it doesn't smear). */
function trailLayer(p: Project, n: SceneNode, ancestors: SceneNode[]): SceneNode[] {
  const times = frameTimes(p);
  const shapes: (ShapeValue | null)[] = times.map((t) => { const d = trailD(n, ancestors, t, p.fps); const s = d ? parsePathData(d) : null; return s && s.points.length > 1 ? s : null; });
  const first = shapes.find((s) => s);
  if (!first) return [];
  const m = movingLike(n, `${n.name} trail`);
  // Same paint as the shape (its colours keep animating), shown only while there is a trail.
  for (const k of ['fill', 'stroke', 'strokeWidth', 'fillOpacity'] as const) if (n.tracks[k]?.length) m.tracks[k] = n.tracks[k]!.map((kf) => ({ ...kf, id: newId('k') }));
  if (n.strokeStyle) m.strokeStyle = structuredClone(n.strokeStyle);
  m.geom = { ...m.geom, points: structuredClone(first.points), closed: true };
  const held: ShapeValue[] = [];
  let prev = first;
  for (const s of shapes) { if (s) prev = s; held.push(prev); }
  m.tracks.shape = holdKeys(times, held);
  m.tracks.opacity = holdKeys(times, times.map((t, i) => (shapes[i] ? resolveProps(n, t).opacity : 0)));
  return [m];
}

/** Motion lines: a group with one layer per line, each keyed frame by frame (hidden while that line isn't there). */
function linesLayers(p: Project, n: SceneNode, ancestors: SceneNode[]): SceneNode[] {
  const ml = n.smear?.lines;
  if (!ml?.count) return [];
  const times = frameTimes(p);
  const perFrame = times.map((t) => linesAt(n, ancestors, t, p.fps));
  const op = Math.min(1, Math.max(0, ml.opacity ?? LINE_DEFAULTS.opacity));
  const fillShows = n.base.fill !== 'none' || !!n.tracks.fill?.length;
  const color = ml.color || (fillShows ? (n.base.fill === 'none' ? '#000000' : n.base.fill) : (n.base.stroke === 'none' ? '#000000' : n.base.stroke));
  const colorTrack = ml.color ? undefined : fillShows ? n.tracks.fill : n.tracks.stroke;
  const indices = [...new Set(perFrame.flatMap((ls) => ls.map((l) => l.index)))].sort((a, b) => a - b);
  const layers: SceneNode[] = [];
  for (const li of indices) {
    const pts = perFrame.map((ls) => ls.find((l) => l.index === li)?.points ?? null);
    const first = pts.find((x) => x);
    if (!first) continue;
    const m = movingLike(n, `line ${layers.length + 1}`);
    m.base = { ...m.base, fill: 'none', fillOpacity: 1, stroke: color, strokeWidth: Math.max(0.1, ml.width ?? LINE_DEFAULTS.width), draw: 1, dashOffset: 0 };
    m.strokeStyle = { cap: ml.cap ?? 'round', join: 'round' };
    if (colorTrack?.length) m.tracks.stroke = colorTrack.map((kf) => ({ ...kf, id: newId('k') }));
    const asShape = (v: { x: number; y: number }[]): ShapeValue => ({ points: v.map((q): PathPoint => ({ x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 })), closed: false });
    m.geom = { ...m.geom, points: asShape(first).points, closed: false };
    let prev = asShape(first);
    m.tracks.shape = holdKeys(times, pts.map((x) => (x ? (prev = asShape(x)) : prev)));
    m.tracks.opacity = holdKeys(times, times.map((t, i) => (pts[i] ? resolveProps(n, t).opacity * op : 0)));
    layers.push(m);
  }
  if (!layers.length) return [];
  const group: SceneNode = {
    id: newId('n'),
    name: `${n.name} motion lines`,
    type: 'group',
    base: { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1, fill: 'none', stroke: 'none', strokeWidth: 0, draw: 1, fillOpacity: 1, reveal: 1, dashOffset: 0 },
    anchor: { x: n.anchor.x + n.base.x, y: n.anchor.y + n.base.y },
    geom: {},
    tracks: {},
    children: layers,
  };
  return [group];
}
