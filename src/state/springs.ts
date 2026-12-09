// Springy parts in the editor: the Joint section's Springy switch and settings, and the Pose tool
// bar's Springy (the selected bone and everything hanging from it). The springs themselves are
// generators (core/springs.ts); see docs/rigging.md → Springy parts.

import { edit, getState, showToast } from './store';
import { newId } from '../core/ids';
import { addGenerator, removeGenerator } from '../core/generators';
import { boneAndBelow, canBeSpringy, DEFAULT_SPRING, SPRING_KIND, springOf } from '../core/springs';
import type { SpringSettings } from '../core/springs';
import type { Project } from '../core/types';

function springOn(p: Project, bone: string, patch: Partial<SpringSettings> = {}): void {
  const g = springOf(p, bone);
  if (g) { g.settings = { ...g.settings, ...patch }; return; }
  addGenerator(p, { id: newId('spring'), kind: SPRING_KIND, label: 'Springy', from: 0, to: p.duration, settings: { ...DEFAULT_SPRING, ...patch, bone } });
}

/** Makes the bones springy (or not). One undo step. */
export function setSpringy(ids: string[], on: boolean): void {
  edit((p) => {
    for (const id of ids) {
      if (on && canBeSpringy(p, id)) springOn(p, id);
      else if (!on) { const g = springOf(p, id); if (g) removeGenerator(p, g.id); }
    }
  });
}

/** Changes a springy bone's settings, and those of the springy bones hanging from it (a whole tail at once). */
export function setSpring(bone: string, patch: Partial<SpringSettings>, history = true): void {
  edit((p) => { for (const b of boneAndBelow(p, bone)) { const g = springOf(p, b); if (g) g.settings = { ...g.settings, ...patch }; } }, { history });
}

/**
 * Pose tool bar → Springy: the selected bone and every bone hanging from it become springy (a
 * tail, hair) with the same settings; pressed again on a springy bone, they stop being springy.
 */
export function toggleSpringyBelow(id: string | null = getState().selectedId): void {
  const p = getState().project;
  if (!id || !canBeSpringy(p, id)) { showToast('Select a bone that hangs from another one (a tail, an ear, hair): it lags and wobbles when the body moves.'); return; }
  const ids = boneAndBelow(p, id);
  const on = !springOf(p, id);
  const like = springOf(p, id);
  edit((d) => {
    for (const b of ids) {
      if (on) springOn(d, b, like ? (like.settings as Partial<SpringSettings>) : {});
      else { const g = springOf(d, b); if (g) removeGenerator(d, g.id); }
    }
  });
  showToast(on
    ? `${ids.length === 1 ? 'Springy' : `${ids.length} bones springy`}: ${ids.length === 1 ? 'it lags' : 'they lag'} behind when the body moves and wobble back. Press Play. Stiffness, Wobble and Droop are under Properties → Joint.`
    : 'Not springy any more: back to its own keys.');
}
