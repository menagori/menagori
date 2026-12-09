// Physics in the editor: loading the engine (lazily: planck.js stays out of the first download),
// and the commands the Physics section, the canvas and the guides call.

import { noteMotionStep } from './motionRecording';
import { edit, getState, insideGroupOf, setUi, showToast } from './store';
import { newId } from '../core/ids';
import { inputView, makeEditable, seedGenerators } from '../core/generators';
import { findNode, walk } from '../core/tree';
import { bodyOf, defaultForce, forceOf, physicsOf } from '../core/physics/settings';
import type { BodySettings, ForceSettings, PhysicsSettings } from '../core/physics/settings';
import { addInto, emptyGroup } from '../core/groups';
import { addBodies, addFloorTo, addWallsTo, isEmptyGroup, save, settingsOf, worldOf } from '../core/physics/edit';
import { layersBox } from '../core/placement';
import { parentMatrix } from '../core/rigSpace';
import type { Generator, Guide, Keyframe, Project, SceneNode, Vec } from '../core/types';

let loading: Promise<void> | null = null;
let loaded = false;

/** Loads the physics engine (once). Projects with physics show their saved result until then. */
export function ensurePhysics(): Promise<void> {
  loading ??= Promise.all([import('../core/physics/generator'), import('./physicsWorker')]).then(() => {
    loaded = true;
    // Big worlds keep the keys they saved until something they read changes.
    seedGenerators(getState().project);
  });
  return loading;
}
export const physicsReady = () => loaded;

/** Starts loading when the browser is idle, so it is there before anyone presses Physics. */
export function preloadPhysics(): void {
  const idle = (globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
  if (idle) idle(() => void ensurePhysics()); else setTimeout(() => void ensurePhysics(), 1500);
}

/** The world is gone once nothing is in it. */
function saveOrDrop(p: Project, g: Generator, s: PhysicsSettings): void {
  if (!s.bodies.length && !s.forces.length) p.generators = p.generators!.filter((x) => x !== g);
  else save(g, s);
}

/** Makes the layers physical, starting at the playhead. Adds a floor if there is nothing to land on. */
export async function makePhysical(ids: string[]): Promise<void> {
  if (!ids.length) { showToast('Select the layers that should fall, bounce or roll.'); return; }
  await ensurePhysics();
  const t = getState().time;
  let floor = false;
  edit((p) => { floor = addBodies(p, ids, t, true); }, { meta: { kind: 'motion', steps: [{ kind: 'physics', op: 'body' }] } });
  noteMotionStep({ kind: 'physics', op: 'body' }, ids);
  if (floor) noteMotionStep({ kind: 'physics', op: 'world', values: { floor: true } }, []);
  if (floor) showToast('Added a floor at the bottom (a solid guide): drag it to move it. Guides you make solid are floors and walls.');
}

/** Takes layers out of physics: they get their own keys back. */
export function removePhysical(ids: string[]): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.bodies = s.bodies.filter((b) => !ids.includes(b.id));
    saveOrDrop(p, g, s);
  });
}

/** Changes a physical layer's settings, or those of several at once (one undo step). */
export function setBody(id: string | string[], patch: Partial<BodySettings>, history = true): void {
  const ids = Array.isArray(id) ? id : [id];
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.bodies = s.bodies.map((b) => (ids.includes(b.id) ? { ...b, ...patch } : b));
    save(g, s);
  }, { history });
}

/** Changes the whole world's settings (gravity, end). */
export function setWorld(patch: Partial<Omit<PhysicsSettings, 'bodies'>> & { to?: number }, history = true): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const { to, ...rest } = patch;
    const s = { ...settingsOf(g), ...rest };
    if (to !== undefined) g.to = Math.max(0, Math.min(p.duration, to));
    save(g, s);
  }, { history });
}

/** Make editable: this layer's motion becomes ordinary keys and it leaves physics. */
export function makeBodyEditable(id: string): void {
  const shown = findNode(getState().project.nodes, id);
  if (!shown) return;
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    if (s.bodies.length === 1 && s.bodies[0].id === id && !s.forces.length) { makeEditable(p, g.id); return; }
    detachBodies(p, [id]);
  });
}

/**
 * The physical layers among `ids` (and inside them) leave the world, keeping the motion shown
 * now as ordinary keys (Make editable). Call inside edit(). Returns how many left.
 */
export function detachBodies(p: Project, ids: string[]): number {
  const g = physicsOf(p);
  if (!g) return 0;
  const s = settingsOf(g);
  const shownNodes = getState().project.nodes;
  const under = new Set<string>();
  for (const id of ids) { const n = findNode(p.nodes, id); if (n) walk([n], (x) => { under.add(x.id); }); }
  const leaving = s.bodies.filter((b) => under.has(b.id));
  for (const b of leaving) {
    const n = findNode(p.nodes, b.id), shown = findNode(shownNodes, b.id);
    if (!n || !shown) continue;
    for (const prop of Object.keys(shown.driven ?? {}) as (keyof SceneNode['tracks'])[]) {
      const keys = shown.tracks[prop];
      if (keys?.length) n.tracks[prop] = keys.map((k, i): Keyframe => ({ ...k, id: `${k.id}e${i}` })); else delete n.tracks[prop];
    }
  }
  s.bodies = s.bodies.filter((b) => !under.has(b.id));
  saveOrDrop(p, g, s);
  return leaving.length;
}

/** Physical copies (duplicate): the copy starts from the original's own keys and joins the world with its settings. Call inside edit(). */
export function joinCopies(p: Project, pairs: { from: string; to: string }[]): void {
  const g = physicsOf(p);
  if (!g) return;
  const s = settingsOf(g);
  const src = inputView(getState().project);
  for (const { from, to } of pairs) {
    const b = s.bodies.find((x) => x.id === from);
    const own = findNode(src.nodes, from), copy = findNode(p.nodes, to);
    if (!b || !own || !copy) continue;
    // The copy was made from what is shown (the result): give it the original's own keys, moved the same.
    const shown = findNode(getState().project.nodes, from)!;
    for (const prop of ['x', 'y', 'rotation', 'stretch', 'stretchAngle'] as const) {
      if (!shown.driven?.[prop]) continue;
      const d = prop === 'x' || prop === 'y' ? (copy.base[prop] - own.base[prop]) : 0;
      const keys = own.tracks[prop];
      if (keys?.length) copy.tracks[prop] = keys.map((k) => ({ ...k, id: newId('k'), value: typeof k.value === 'number' ? k.value + d : k.value })); else delete copy.tracks[prop];
    }
    s.bodies.push({ ...b, id: to });
  }
  // A copied force point pushes too, with the same settings.
  for (const { from, to } of pairs) {
    const f = s.forces.find((x) => x.id === from);
    if (f && findNode(p.nodes, to)) s.forces.push({ ...f, id: to });
  }
  save(g, s);
}

// ---------- Force points ----------

/**
 * A new force point (an empty group that pushes or pulls physical layers): a Burst at the
 * playhead, at `at` on the artboard, or else at the middle of the selection, or of the artboard.
 * Selected layers that aren't physical yet become physical first (no floor is added: a burst
 * usually wants the pieces to fly). One undo step.
 */
export async function addForcePoint(at?: Vec): Promise<void> {
  await ensurePhysics();
  const st = getState();
  const t = st.time;
  const sel = st.selectedIds.map((id) => findNode(st.project.nodes, id)).filter((n): n is SceneNode => !!n && !isEmptyGroup(n));
  let where = at;
  if (!where && sel.length) {
    // The middle of the selection on the artboard (each layer seen through the groups around it).
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of sel) {
      const b = layersBox([n], t, parentMatrix(st.project.nodes, n.id, t));
      if (b) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    }
    if (x0 <= x1) where = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  where ??= { x: st.project.width / 2, y: st.project.height / 2 };
  let n = 0;
  walk(st.project.nodes, (x) => { if (forceOf(physicsOf(st.project), x.id)) n++; });
  const node = emptyGroup(n ? `Force point ${n + 1}` : 'Force point', where);
  const inside = insideGroupOf();
  let made = 0;
  edit((p) => {
    addInto(p, inside, [node], t);
    const before = settingsOf(worldOf(p)).bodies.length;
    addBodies(p, sel.map((x) => x.id), t, false);
    const g = worldOf(p), s = settingsOf(g);
    made = s.bodies.length - before;
    s.forces.push(defaultForce(node.id, t, g.to));
    save(g, s);
  });
  // Recorded at the layers' middle (or where it was put, as a share of the box round them: the middle when unknown).
  noteMotionStep({ kind: 'physics', op: 'force', preset: 'burst', where: 'middle' }, sel.map((x) => x.id), [node.id]);
  setUi({ selectedId: node.id, selectedIds: [node.id], selectedKeys: [] });
  showToast(made
    ? `Force point added, and ${made === 1 ? 'the selected layer is' : `the ${made} selected layers are`} physical now. Press Play: they burst away from it.`
    : settingsOf(worldOf(getState().project)).bodies.length
      ? 'Force point added: it pushes physical layers away. Drag it, or its ring to change how far it reaches.'
      : 'Force point added. It moves physical layers only: select some layers and press Make physical.');
}

/** Changes a force point's settings. */
export function setForce(id: string, patch: Partial<ForceSettings>, history = true): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.forces = s.forces.map((f) => (f.id === id ? { ...f, ...patch } : f));
    save(g, s);
  }, { history });
}

/** It stops being a force point (an ordinary empty group again). */
export function removeForce(id: string): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.forces = s.forces.filter((f) => f.id !== id);
    saveOrDrop(p, g, s);
  });
}

// ---------- Floors and walls (solid guides) ----------

/** A floor at the bottom of the artboard (a solid guide). */
export function addFloor(): void {
  edit((p) => addFloorTo(p), { meta: { kind: 'motion', steps: [{ kind: 'physics', op: 'world', values: { floor: true } }] } });
  noteMotionStep({ kind: 'physics', op: 'world', values: { floor: true } }, []);
}

/** Walls at both sides of the artboard. */
export function addWalls(): void {
  edit((p) => addWallsTo(p), { meta: { kind: 'motion', steps: [{ kind: 'physics', op: 'world', values: { walls: true } }] } });
  noteMotionStep({ kind: 'physics', op: 'world', values: { walls: true } }, []);
}

/** Makes a guide solid (a floor or wall for physics) or plain again; or changes its bounciness / friction. */
export function setGuidePhysics(id: string, patch: Partial<Pick<Guide, 'solid' | 'bounciness' | 'friction'>>, history = true): void {
  edit((p) => {
    p.guides = (p.guides ?? []).map((g) => {
      if (g.id !== id) return g;
      const n = { ...g, ...patch };
      if (!n.solid) { delete n.solid; delete n.bounciness; delete n.friction; }
      return n;
    });
  }, { history });
}

export { bodyOf, forceOf, physicsOf };
