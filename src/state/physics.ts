// Physics in the editor: loading the engine (lazily: planck.js stays out of the first download),
// and the commands the Physics section, the canvas and the guides call.

import { edit, getState, showToast } from './store';
import { newId } from '../core/ids';
import { inputView, makeEditable } from '../core/generators';
import { findNode, walk } from '../core/tree';
import { bodyOf, defaultBody, DEFAULT_PHYSICS, PHYSICS_KIND, physicsOf, physicsSettings } from '../core/physics/settings';
import type { BodySettings, PhysicsSettings } from '../core/physics/settings';
import type { Generator, Guide, Keyframe, Project, SceneNode } from '../core/types';

let loading: Promise<void> | null = null;
let loaded = false;

/** Loads the physics engine (once). Projects with physics show their saved result until then. */
export function ensurePhysics(): Promise<void> {
  loading ??= import('../core/physics/generator').then(() => { loaded = true; });
  return loading;
}
export const physicsReady = () => loaded;

/** Starts loading when the browser is idle, so it is there before anyone presses Physics. */
export function preloadPhysics(): void {
  const idle = (globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
  if (idle) idle(() => void ensurePhysics()); else setTimeout(() => void ensurePhysics(), 1500);
}

const settingsOf = (g: Generator) => physicsSettings(g);
const save = (g: Generator, s: PhysicsSettings) => { g.settings = { ...s }; g.from = Math.min(...s.bodies.map((b) => (b.start === 'time' ? b.at : 0)), g.to); };

function worldOf(p: Project): Generator {
  let g = physicsOf(p);
  if (!g) {
    g = { id: newId('ph'), kind: PHYSICS_KIND, label: 'Physics', from: 0, to: p.duration, settings: { ...DEFAULT_PHYSICS, bodies: [] } };
    (p.generators ??= []).push(g);
  }
  return g;
}

/** Hidden layers and pouch contents can't be physical (pouch contents shape nothing). */
const canBeBody = (n: SceneNode) => !n.hidden && !n.pouchContent;

/** Makes the layers physical, starting at the playhead. Adds a floor if there is nothing to land on. */
export async function makePhysical(ids: string[]): Promise<void> {
  if (!ids.length) { showToast('Select the layers that should fall, bounce or roll.'); return; }
  await ensurePhysics();
  const t = getState().time;
  let floor = false;
  edit((p) => {
    const g = worldOf(p);
    const s = settingsOf(g);
    for (const id of ids) {
      const n = findNode(p.nodes, id);
      if (!n || !canBeBody(n) || s.bodies.some((b) => b.id === id)) continue;
      // Only the outermost: a layer inside a physical group moves with it.
      s.bodies = s.bodies.filter((b) => !isInside(p.nodes, b.id, id));
      if (s.bodies.some((b) => isInside(p.nodes, id, b.id))) continue;
      s.bodies.push(defaultBody(id, t));
    }
    if (!(p.guides ?? []).some((gd) => gd.solid)) {
      p.guides = [...(p.guides ?? []), { id: newId('g'), axis: 'y', pos: p.height - 4, solid: true }];
      floor = true;
    }
    save(g, s);
  });
  if (floor) showToast('Added a floor at the bottom (a solid guide): drag it to move it. Guides you make solid are floors and walls.');
}

/** a is inside b (b is one of a's groups). */
function isInside(nodes: SceneNode[], a: string, b: string): boolean {
  const outer = findNode(nodes, b);
  let found = false;
  if (outer?.children) walk(outer.children, (n) => { if (n.id === a) found = true; });
  return found;
}

/** Takes layers out of physics: they get their own keys back. */
export function removePhysical(ids: string[]): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.bodies = s.bodies.filter((b) => !ids.includes(b.id));
    if (!s.bodies.length) p.generators = p.generators!.filter((x) => x !== g);
    else save(g, s);
  });
}

/** Changes one physical layer's settings. */
export function setBody(id: string, patch: Partial<BodySettings>, history = true): void {
  edit((p) => {
    const g = physicsOf(p);
    if (!g) return;
    const s = settingsOf(g);
    s.bodies = s.bodies.map((b) => (b.id === id ? { ...b, ...patch } : b));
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
    if (s.bodies.length === 1 && s.bodies[0].id === id) { makeEditable(p, g.id); return; }
    // The result (what is shown now) becomes its keys; then it leaves the world.
    const n = findNode(p.nodes, id)!;
    for (const prop of Object.keys(shown.driven ?? {}) as (keyof SceneNode['tracks'])[]) {
      const keys = shown.tracks[prop];
      if (keys?.length) n.tracks[prop] = keys.map((k, i): Keyframe => ({ ...k, id: `${k.id}e${i}` })); else delete n.tracks[prop];
    }
    s.bodies = s.bodies.filter((b) => b.id !== id);
    save(g, s);
  });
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
  save(g, s);
}

// ---------- Floors and walls (solid guides) ----------

/** A floor at the bottom of the artboard (a solid guide). */
export function addFloor(): void {
  edit((p) => { p.guides = [...(p.guides ?? []), { id: newId('g'), axis: 'y', pos: p.height - 4, solid: true }]; });
}

/** Walls at both sides of the artboard. */
export function addWalls(): void {
  edit((p) => { p.guides = [...(p.guides ?? []), { id: newId('g'), axis: 'x', pos: 4, solid: true }, { id: newId('g'), axis: 'x', pos: p.width - 4, solid: true }]; });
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

export { bodyOf, physicsOf };
