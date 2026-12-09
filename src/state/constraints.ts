// Constraints in the editor (Pin, Look at, Hold, Then throw): the commands the Pose tool bar, the
// right-click menu and Properties → Constraints call. The constraints themselves are generators
// (core/constraints.ts); see docs/rigging.md → Constraints.

import { edit, getState, setUi, showToast } from './store';
import { askUser } from './asking';
import { ensurePhysics } from './physics';
import { newId } from '../core/ids';
import { addGenerator, makeEditable, removeGenerator, setGeneratorOff } from '../core/generators';
import { constraintLayer, followProblem, holdSettings, isConstraint, pinChain } from '../core/constraints';
import type { ConstraintKind } from '../core/constraints';
import { bonesOf } from '../core/rig';
import { findNode } from '../core/tree';
import { addBodies, save, settingsOf } from '../core/physics/edit';
import { bodyOf, physicsOf } from '../core/physics/settings';
import type { Generator, Project } from '../core/types';

const nameOf = (p: Project, id: string) => findNode(p.nodes, id)?.name ?? 'it';

/** The constraints on a layer (pins on a bone, looks and holds on the layer). */
export function constraintsOn(p: Project, id: string): Generator[] {
  return (p.generators ?? []).filter((g) => isConstraint(g) && constraintLayer(g) === id);
}

/**
 * Pin: the end of the bone (a hand or foot) stays where it is on the artboard from the playhead
 * for a second (drag the range in Properties → Constraints). Its chain turns to keep it there.
 */
export function pinBone(boneId: string | null = getState().selectedId): void {
  const s = getState();
  if (!boneId) { showToast('Select a hand or foot of a rig first (the Pose tool shows them).'); return; }
  const bones = bonesOf(s.project.nodes);
  const b = bones.get(boneId);
  if (!b) { showToast('Pins work on rigs: select a hand or foot (a group inside a figure).'); return; }
  if (b.children.length >= 2) { showToast('That bone splits into several (hips, a torso): pin a hand or foot instead.'); return; }
  const t = s.time;
  const g: Generator = { id: newId('pin'), kind: 'pin', label: 'Stays on the spot', from: t, to: Math.min(s.project.duration, t + 1), settings: { bone: boneId, blend: 4 } };
  if (g.to - g.from < 1e-3) { showToast('Move the playhead before the end: the pin starts there.'); return; }
  edit((p) => addGenerator(p, g));
  const n = pinChain(getState().project, g).length;
  showToast(`${nameOf(s.project, boneId)} stays on the spot from here for 1 s${n > 1 ? `; the ${n} bones up to it turn to keep it there` : ''}. Change how long under Properties → Constraints.`);
}

/** Asks for the layer to follow (Look at, Hold), by clicking it on the canvas. */
async function askTarget(title: string, text: string, layer: string): Promise<string | null> {
  const a = await askUser(title, { ask: 'layers', text, layers: [] });
  if (!a || !('layers' in a) || !a.layers.length) return null;
  const target = a.layers[a.layers.length - 1];
  const why = followProblem(getState().project, layer, target);
  if (why) { showToast(why); return null; }
  return target;
}

/** Look at: the layer keeps facing another one (the way it faces it now) from the playhead on. */
export async function addLookAt(layer: string | null = getState().selectedId): Promise<void> {
  if (!layer) { showToast('Select the layer that should keep facing something (a head, an eye).'); return; }
  const target = await askTarget('Keeps facing', 'Click the layer it should keep facing.', layer);
  if (!target) return;
  const s = getState();
  edit((p) => addGenerator(p, { id: newId('look'), kind: 'lookAt', label: `Keeps facing ${nameOf(p, target)}`, from: s.time, to: s.project.duration, settings: { layer, target, offset: 0, strength: 1, blend: 4 } }));
  setUi({ selectedId: layer, selectedIds: [layer] });
  showToast(`${nameOf(s.project, layer)} keeps facing ${nameOf(s.project, target)} from here on, the way it faces it now.`);
}

/** Look at a spot: the layer keeps facing a point you click (drag its mark to move it later). */
export async function addLookAtPoint(layer: string | null = getState().selectedId): Promise<void> {
  if (!layer) { showToast('Select the layer that should keep facing something (a head, an eye).'); return; }
  const a = await askUser('Keeps facing', { ask: 'point', text: 'Click the spot it should keep facing. You can drag the spot later.', layers: [layer] });
  if (!a || !('point' in a)) return;
  const s = getState(), point = { x: a.point.x, y: a.point.y };
  edit((p) => addGenerator(p, { id: newId('look'), kind: 'lookAt', label: 'Keeps facing a spot', from: s.time, to: s.project.duration, settings: { layer, point, offset: 0, strength: 1, blend: 4 } }));
  setUi({ selectedId: layer, selectedIds: [layer] });
  showToast(`${nameOf(s.project, layer)} keeps facing that spot from here on, the way it faces it now. Drag the spot's mark to move it.`);
}

/** Hold: the layer moves with another one (a ball in a hand) from the playhead on. */
export async function addHold(layer: string | null = getState().selectedId): Promise<void> {
  if (!layer) { showToast('Select the layer to be held (a ball, a cup).'); return; }
  const target = await askTarget('Moves with', 'Click what holds it (a hand).', layer);
  if (!target) return;
  const s = getState();
  edit((p) => addGenerator(p, { id: newId('hold'), kind: 'hold', label: `Moves with ${nameOf(p, target)}`, from: s.time, to: s.project.duration, settings: { layer, target, throw: false } }));
  setUi({ selectedId: layer, selectedIds: [layer] });
  showToast(`${nameOf(s.project, layer)} moves with ${nameOf(s.project, target)} from here. Set when it lets go under Properties → Constraints.`);
}

/** Changes a constraint's range or settings. A thrown hold's physics starts where it lets go. */
export function setConstraint(id: string, patch: { from?: number; to?: number; settings?: Record<string, unknown> }, history = true): void {
  edit((p) => {
    const g = p.generators?.find((x) => x.id === id);
    if (!g) return;
    if (patch.from !== undefined) g.from = Math.max(0, Math.min(p.duration, patch.from));
    if (patch.to !== undefined) g.to = Math.max(0, Math.min(p.duration, patch.to));
    if (g.to < g.from) [g.from, g.to] = [g.to, g.from];
    if (patch.settings) g.settings = { ...g.settings, ...patch.settings };
    if (g.kind === 'hold' && holdSettings(g).throw) syncThrow(p, g);
  }, { history });
}

/** A thrown hold's body starts at the release. */
function syncThrow(p: Project, g: Generator): void {
  const world = physicsOf(p);
  if (!world) return;
  const s = settingsOf(world), layer = holdSettings(g).layer;
  s.bodies = s.bodies.map((b) => (b.id === layer ? { ...b, start: 'time', at: g.to, fromMotion: true } : b));
  save(world, s);
}

/**
 * Then throw: at the hold's end, physics takes the layer over with the speed and spin it has
 * there (or, off, it stays where it is let go). A floor is added when nothing is solid.
 */
export async function setThrow(id: string, on: boolean): Promise<void> {
  if (on) await ensurePhysics();
  let floor = false;
  edit((p) => {
    const g = p.generators?.find((x) => x.id === id);
    if (!g || g.kind !== 'hold') return;
    const layer = holdSettings(g).layer;
    g.settings = { ...g.settings, throw: on };
    if (on) {
      floor = addBodies(p, [layer], g.to, true);
      syncThrow(p, g);
    } else dropBody(p, layer);
  });
  if (on) showToast(`Thrown when it lets go: physics takes it from there${floor ? ', and a floor was added to land on' : ''}. Its bounce and weight are under Properties → Physics.`);
}

export function setConstraintOff(id: string, off: boolean): void { edit((p) => setGeneratorOff(p, id, off)); }
export function makeConstraintEditable(id: string): void { edit((p) => makeEditable(p, id)); }

/** The layer leaves physics (the world goes once nothing is in it). */
function dropBody(p: Project, layer: string): void {
  const world = physicsOf(p);
  if (!world) return;
  const s = settingsOf(world);
  s.bodies = s.bodies.filter((b) => b.id !== layer);
  if (!s.bodies.length && !s.forces.length) p.generators = p.generators!.filter((x) => x !== world); else save(world, s);
}

/** Removes a constraint (the layers get their own keys back); a thrown hold's physics goes too. One undo step. */
export function removeConstraint(id: string): void {
  edit((p) => {
    const g = p.generators?.find((x) => x.id === id);
    if (g?.kind === 'hold' && holdSettings(g).throw) dropBody(p, holdSettings(g).layer);
    removeGenerator(p, id);
  });
}

export const CONSTRAINT_WORDS: Record<ConstraintKind, string> = { pin: 'Stays on the spot', lookAt: 'Keeps facing', hold: 'Moves with' };

/** A hold whose layer physics takes over when it lets go. */
export const isThrown = (p: Project, g: Generator): boolean => g.kind === 'hold' && holdSettings(g).throw && !!bodyOf(physicsOf(p), holdSettings(g).layer);
