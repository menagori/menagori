// Still and animated projects. Every project starts as a still (a picture: no timeline, still
// exports); "Add animation" makes it animated, "Make still" flattens it back to one moment.
// A still is an ordinary Project with mode 'still': same model, same renderers.

import type { BaseProps, Project, SceneNode, ShapeValue } from './types';
import { morphDAt } from './morph';
import { parsePathData } from './pathPoints';
import { resolveProps } from './interpolate';
import { geomAtSize, sizeAnimated } from './size';

export type ProjectMode = 'still' | 'animated';

/** True when anything in the project moves or is tied to time (keys, effects, clips, physics, smears…). */
export function hasAnimation(p: Project): boolean {
  if (p.clips?.length || p.generators?.length) return true;
  const moving = (n: SceneNode): boolean =>
    Object.values(n.tracks ?? {}).some((k) => !!k?.length)
    || !!n.effects?.length
    || !!n.smear
    || !!n.bend?.keys.length
    || !!(n.driven && Object.keys(n.driven).length)
    || (n.children ?? []).some(moving);
  return p.nodes.some(moving);
}

/** The project's mode: the saved one, else (older files) animated when anything in it moves. */
export const projectMode = (p: Project): ProjectMode => p.mode ?? (hasAnimation(p) ? 'animated' : 'still');
export const isStill = (p: Project): boolean => projectMode(p) === 'still';

/** The base properties a flattened layer keeps (everything that is not a shape or path value). */
function stillBase(p: BaseProps, keepSize: boolean): BaseProps {
  const { shape: _s, pathData: _d, width, height, stretch, stretchAngle, ...rest } = p;
  return {
    ...rest,
    ...(keepSize && width != null ? { width } : {}),
    ...(keepSize && height != null ? { height } : {}),
    ...(stretch ? { stretch, stretchAngle: stretchAngle ?? 0 } : {}),
  };
}

/** One layer as it is at time t, with nothing left that depends on time. */
function flattenNode(node: SceneNode, t: number): SceneNode {
  const p = resolveProps(node, t);
  const n: SceneNode = { ...node, geom: { ...node.geom } };
  // A size that was animated is baked into the outline; a static detached size stays as it was.
  const animatedSize = sizeAnimated(node);
  if (animatedSize && p.width != null && p.height != null) n.geom = { ...geomAtSize(node, p.width, p.height) };
  n.base = stillBase(p, !animatedSize && (node.base.width != null || node.base.height != null));
  const shapeKeys = node.tracks.shape;
  if (shapeKeys?.length) {
    // On a key (or before the first / after the last): that key's own outline, with its own
    // points. Between keys: the exact outline the morph draws then.
    const at = shapeKeys.find((k) => Math.abs(k.time - t) < 1e-6)
      ?? (t <= shapeKeys[0].time ? shapeKeys[0] : t >= shapeKeys[shapeKeys.length - 1].time ? shapeKeys[shapeKeys.length - 1] : null);
    const parsed = at ? (at.value as ShapeValue) : parsePathData(morphDAt(shapeKeys, t));
    if (parsed) { n.geom.points = structuredClone(parsed.points).map(({ pin: _pin, ...q }) => q); n.geom.closed = parsed.closed; delete n.geom.d; }
    else { n.geom.d = morphDAt(shapeKeys, t); delete n.geom.points; }
  }
  else if (node.tracks.pathData?.length && p.pathData != null) n.geom.d = p.pathData;
  delete n.geom.dFrames;
  n.tracks = {};
  for (const k of ['effects', 'smear', 'bend', 'driven', 'autoOrient', 'widthDraw'] as const) delete n[k];
  if (node.children) n.children = node.children.map((c) => flattenNode(c, t));
  return n;
}

/**
 * The project as a still picture of the moment t: every property is fixed at its value then, and
 * keys, effects, clips, physics and smears are gone. It draws like the animated project at t,
 * except for things that only exist in motion (smear echoes and trails).
 */
export function flattenAt(project: Project, t: number): Project {
  const { clips: _c, generators: _g, ...rest } = project;
  return { ...structuredClone(rest), nodes: project.nodes.map((n) => flattenNode(structuredClone(n), t)), mode: 'still' };
}
