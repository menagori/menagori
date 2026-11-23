// Which tools and Properties sections exist only for animation. A still (project.mode 'still')
// never shows them; the Draw / Animate views and the Settings window (later phases) build on
// this table, see docs/plans/draw-animate-polish-groups.md.

import type { ToolId } from '../state/store';
import { useEditor } from '../state/store';
import { isStill } from '../core/projectMode';

/** Tools that only make sense with a timeline (Pose writes rotation keys). */
export const TIME_ONLY_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['pose']);

/** Properties sections (their `Sec` ids) that only make sense with a timeline. */
export const TIME_ONLY_SECTIONS: ReadonlySet<string> = new Set([
  'p-animation', 'p-clips', 'timing', 'effects', 'motion', 'morph', 'smear', 'physics', 'joint', 'bend',
]);

/** True while the open project is a still. */
export const useStill = (): boolean => isStill(useEditor().project);
