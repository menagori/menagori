// Changing a project's physics world (pure: functions take a project and change it). The editor's
// commands (state/physics.ts) and motion recipes' physics steps (core/motionRecipes.ts) both use
// these, so a recipe makes exactly what the buttons make. See docs/physics.md.

import { newId } from '../ids';
import { emptyGroup } from '../groups';
import { findNode, walk } from '../tree';
import { defaultBody, defaultForce, DEFAULT_PHYSICS, PHYSICS_KIND, physicsOf, physicsSettings } from './settings';
import type { BodySettings, ForceSettings, PhysicsSettings } from './settings';
import { FORCES } from './presets';
import type { Generator, Project, SceneNode, Vec } from '../types';

export const settingsOf = (g: Generator): PhysicsSettings => physicsSettings(g);
export const save = (g: Generator, s: PhysicsSettings): void => { g.settings = { ...s }; g.from = Math.min(...s.bodies.map((b) => (b.start === 'time' ? b.at : 0)), g.to); };

/** The project's physics world, made when there is none (running to the end of the animation). */
export function worldOf(p: Project): Generator {
  let g = physicsOf(p);
  if (!g) {
    g = { id: newId('ph'), kind: PHYSICS_KIND, label: 'Physics', from: 0, to: p.duration, settings: { ...DEFAULT_PHYSICS, bodies: [], forces: [] } };
    (p.generators ??= []).push(g);
  }
  return g;
}

/** An empty group: nothing to collide with (a force point is one). */
export const isEmptyGroup = (n: SceneNode): boolean => n.type === 'group' && !n.children?.length;

/** Hidden layers, pouch contents (they shape nothing) and empty groups (force points) can't be physical. */
export const canBeBody = (n: SceneNode): boolean => !n.hidden && !n.pouchContent && !isEmptyGroup(n);

/** a is inside b (b is one of a's groups). */
export function isInside(nodes: SceneNode[], a: string, b: string): boolean {
  const outer = findNode(nodes, b);
  let found = false;
  if (outer?.children) walk(outer.children, (n) => { if (n.id === a) found = true; });
  return found;
}

/** A floor at the bottom of the artboard (a solid guide). */
export function addFloorTo(p: Project): void {
  p.guides = [...(p.guides ?? []), { id: newId('g'), axis: 'y', pos: p.height - 4, solid: true }];
}

/** Walls at both sides of the artboard (solid guides). */
export function addWallsTo(p: Project): void {
  p.guides = [...(p.guides ?? []), { id: newId('g'), axis: 'x', pos: 4, solid: true }, { id: newId('g'), axis: 'x', pos: p.width - 4, solid: true }];
}

/**
 * Puts the layers in the world from time t (outermost only). With `floor`, adds one when nothing
 * is solid; returns whether it did.
 */
export function addBodies(p: Project, ids: string[], t: number, floor: boolean): boolean {
  const g = worldOf(p);
  const s = settingsOf(g);
  for (const id of ids) {
    const n = findNode(p.nodes, id);
    if (!n || !canBeBody(n) || s.bodies.some((b) => b.id === id) || s.forces.some((f) => f.id === id)) continue;
    // Only the outermost: a layer inside a physical group moves with it.
    s.bodies = s.bodies.filter((b) => !isInside(p.nodes, b.id, id));
    if (s.bodies.some((b) => isInside(p.nodes, id, b.id))) continue;
    s.bodies.push(defaultBody(id, t));
  }
  let added = false;
  if (floor && !(p.guides ?? []).some((gd) => gd.solid)) { addFloorTo(p); added = true; }
  save(g, s);
  return added;
}

// ---------- Motion recipes' physics steps ----------

/** When each layer starts: `by` the order (top first, bottom first, middle out, random), spread `over` seconds. */
export interface BodyStagger { by: 'top' | 'bottom' | 'middle' | 'random'; over: number }

/**
 * Makes the layers physical from t (the ones that already are keep their settings) and sets
 * `patch` on all of them (`at` is seconds from t). `stagger` spreads their starts by where their
 * drawing is (`mids`: each layer's middle on the artboard). Returns the layers that are physical
 * now from these.
 */
export function bodiesStep(p: Project, ids: string[], t: number, patch: Partial<BodySettings>, stagger: BodyStagger | undefined, mids: Map<string, Vec>, rnd: () => number): string[] {
  addBodies(p, ids, t, false);
  const g = worldOf(p), s = settingsOf(g);
  const mine = s.bodies.filter((b) => ids.includes(b.id));
  // The order they start in, and so when (0 … 1 of `over`).
  const share = new Map<string, number>();
  if (stagger && stagger.over > 0 && mine.length > 1) {
    const ys = mine.map((b) => mids.get(b.id)?.y ?? 0), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const xs = mine.map((b) => mids.get(b.id)?.x ?? 0), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (y0 + y1) / 2;
    const far = Math.max(1e-6, ...mine.map((b) => { const m = mids.get(b.id) ?? { x: cx, y: cy }; return Math.hypot(m.x - cx, m.y - cy); }));
    for (const b of mine) {
      const m = mids.get(b.id) ?? { x: cx, y: cy };
      const k = stagger.by === 'random' ? rnd() : stagger.by === 'middle' ? Math.hypot(m.x - cx, m.y - cy) / far : y1 > y0 ? (m.y - y0) / (y1 - y0) : 0;
      share.set(b.id, stagger.by === 'bottom' ? 1 - k : k);
    }
  }
  const at = t + (patch.at ?? 0);
  s.bodies = s.bodies.map((b) => (ids.includes(b.id) ? { ...b, ...patch, at: at + (share.get(b.id) ?? 0) * (stagger?.over ?? 0) } : b));
  save(g, s);
  return mine.map((b) => b.id);
}

/**
 * A new force point (an empty group at the top level) at `where` on the artboard, set to a preset
 * (Burst, Gather…) and `patch` (`at` is seconds from t). Returns its id.
 */
export function forceStep(p: Project, where: Vec, t: number, preset: string, patch: Partial<ForceSettings>): string {
  let n = 0;
  const world = physicsOf(p);
  walk(p.nodes, (x) => { if (world && settingsOf(world).forces.some((f) => f.id === x.id)) n++; });
  const node = emptyGroup(n ? `Force point ${n + 1}` : 'Force point', where);
  p.nodes.push(node);
  const g = worldOf(p), s = settingsOf(g);
  const set = FORCES.find((f) => f.id === preset)?.set ?? {};
  s.forces.push({ ...defaultForce(node.id, t, g.to), ...set, ...patch, id: node.id, at: t + (patch.at ?? 0) });
  save(g, s);
  return node.id;
}

/** What a world step may set: the rest is left as it is. `length`: seconds physics runs from t (the animation gets that long). */
export interface WorldPatch { gravity?: number; backwards?: boolean; floor?: boolean; walls?: boolean; length?: number }

/** Sets the world's settings named in `w`; a floor or walls only when there are no solid guides of that kind yet. */
export function worldStep(p: Project, t: number, w: WorldPatch): void {
  const g = worldOf(p), s = settingsOf(g);
  if (w.gravity !== undefined) s.gravity = w.gravity;
  if (w.backwards !== undefined) s.backwards = w.backwards;
  if (w.length !== undefined) {
    const end = t + Math.max(0.1, w.length);
    if (end > p.duration) p.duration = Math.ceil(end * 10 - 1e-6) / 10;
    g.to = Math.min(p.duration, end);
  }
  if (w.floor && !(p.guides ?? []).some((gd) => gd.solid && gd.axis === 'y')) addFloorTo(p);
  if (w.walls && !(p.guides ?? []).some((gd) => gd.solid && gd.axis === 'x')) addWallsTo(p);
  save(g, s);
}
