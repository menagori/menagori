// Smooth bends in the editor: Add bones, Bind to bones, the "Bends with bones" section's Softness,
// Unbind and Make editable. The skin itself is a generator (core/skin.ts); see docs/rigging.md →
// Smooth bends.

import { edit, getState, setUi, showToast } from './store';
import { makeEditable, removeGenerator } from '../core/generators';
import { addBones, bindSkin, canSkin, chainOf, skinOf } from '../core/skin';
import { findNode } from '../core/tree';
import { bonesOf } from '../core/rig';

/** Add bones: `count` bones along the selected shape's middle, and the shape bound to them. The Pose tool comes up. */
export function addBonesTo(layer: string | null = getState().selectedId, count = 3): void {
  const s = getState();
  const node = layer ? findNode(s.project.nodes, layer) : null;
  if (!node || !canSkin(node)) { showToast('Select one drawn shape to bend (a noodle arm, a tail: drawn with the Pencil or the Pen, or a box).'); return; }
  let error = '', ids: string[] = [];
  edit((p) => { const r = addBones(p, node.id, count, s.time); if ('error' in r) error = r.error; else ids = r.bones; });
  if (error) { showToast(error); return; }
  setUi({ tool: 'pose', selectedId: ids[ids.length - 1], selectedIds: [ids[ids.length - 1]] });
  showToast(`${ids.length} bones along ${node.name}: drag its end with the Pose tool and it bends smoothly. Softness is under Properties → Bends with bones (select the shape).`);
}

/** Bind to bones: the selected shape follows the selected chain of bones (as they are now). */
export function bindToBones(ids = getState().selectedIds): void {
  const s = getState();
  const shapes = ids.filter((id) => canSkin(findNode(s.project.nodes, id)) && !bonesOf(s.project.nodes).has(id));
  const chain = chainOf(s.project, ids.filter((id) => !shapes.includes(id)));
  if (shapes.length !== 1 || !chain) { showToast('Select one drawn shape and the bones it should bend with (one chain: upper arm, forearm…).'); return; }
  let error: string | null = null;
  edit((p) => { error = bindSkin(p, shapes[0], chain, s.time); });
  if (error) showToast(error);
  else showToast(`Bound to ${chain.length} ${chain.length === 1 ? 'bone' : 'bones'}: pose them and the shape bends with them.`);
}

/** The pairs a selection can bind (for the menu): one drawn shape and a chain of bones. */
export function canBindSelection(ids: string[]): boolean {
  const p = getState().project;
  const shapes = ids.filter((id) => canSkin(findNode(p.nodes, id)) && !bonesOf(p.nodes).has(id));
  return shapes.length === 1 && !!chainOf(p, ids.filter((id) => !shapes.includes(id)));
}

export function setSkinSoftness(layer: string, softness: number, history = true): void {
  edit((p) => { const g = skinOf(p, layer); if (g) g.settings = { ...g.settings, softness }; }, { history });
}

/** Unbind: the shape keeps its own outline again; the bones stay (bone-only ones can be deleted). */
export function unbindSkin(layer: string): void {
  edit((p) => { const g = skinOf(p, layer); if (g) removeGenerator(p, g.id); });
}

/** Make editable: the bent outlines become the shape's own keys; it no longer follows the bones. */
export function makeSkinEditable(layer: string): void {
  edit((p) => { const g = skinOf(p, layer); if (g) makeEditable(p, g.id); });
}
