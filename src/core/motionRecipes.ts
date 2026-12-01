// Motion recipes: steps run one after another on the layers the Motion tool works on, as one undo
// step. A step is a motion script, a polish script or a select step; each step hands on the
// layers it made (Shatter's pieces) or worked on, so *Shatter → Burst* needs nothing in between.
// The runner works on a project copy; polish steps come in as a function (they need the editor's
// sandbox for custom scripts: state/polish.ts `polishStepOn`). See docs/motion-scripts.md →
// Recipes and docs/plans/motion-recipes.md.

import { drawList } from './drawList';
import { motionScript, motionValues } from './motionScripts/index';
import { computeMotion, writeResult } from './motionScripts/run';
import { contentPoints, layerMatrices } from './worldPoints';
import { walk } from './tree';
import { bodiesStep, forceStep, worldStep } from './physics/edit';
import type { BodyStagger, WorldPatch } from './physics/edit';
import type { BodySettings, ForceSettings } from './physics/settings';
import { seeded } from './motionScripts/scripts';
import type { Project, Vec } from './types';

export type StepValues = Record<string, number | boolean | string>;
/** Part of a set of layers, by where their drawing is (halves of the box round all of them) or by size. */
export type RecipePart = 'upper' | 'lower' | 'left' | 'right' | 'largest' | 'smallest';

export type MotionRecipeStep =
  | { kind?: 'motion'; script: string; values?: StepValues }
  | { kind: 'polish'; script: string; values?: StepValues }
  | { kind: 'select'; what: 'made' | 'changed' | 'start'; part?: RecipePart }
  /** The layers become physical (their settings, `at` in seconds from the start; `stagger` spreads their starts). */
  | { kind: 'physics'; op: 'body'; values?: Partial<BodySettings>; stagger?: BodyStagger }
  /** A new force point set to a preset (Burst, Gather…): at the layers' middle, or a share of the box round them ({ x: 0.5, y: 1 }: middle bottom). */
  | { kind: 'physics'; op: 'force'; preset: string; values?: Partial<ForceSettings>; where?: 'middle' | Vec }
  /** The world: gravity, backwards, a floor, walls, how long physics runs. */
  | { kind: 'physics'; op: 'world'; values: WorldPatch };

export interface MotionRecipe { id: string; name: string; tip?: string; steps: MotionRecipeStep[] }

export const MOTION_RECIPE_PREFIX = 'mrecipe:';
export const isMotionRecipeId = (id: string): boolean => id.startsWith(MOTION_RECIPE_PREFIX);

/** The ready-made recipes (the Motion menu's *Ready-made* group). */
export const READY_MADE: MotionRecipe[] = [
  {
    id: `${MOTION_RECIPE_PREFIX}shatter-burst`, name: 'Shatter & burst',
    tip: 'Cuts the selected shapes (a logo, a group) into pieces that fly apart, turning and fading',
    steps: [{ kind: 'polish', script: 'shatter', values: { count: 24, style: 'shards' } }, { script: 'burst', values: { distance: 320, ripple: 30, length: 1.2 } }],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}assemble`, name: 'Assemble',
    tip: 'Cuts the selected shapes into pieces that fly in from all round and land as the drawing',
    steps: [{ kind: 'polish', script: 'shatter', values: { count: 24, style: 'shards' } }, { script: 'burst', values: { distance: 320, ripple: 30, length: 1.2, assemble: true } }],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}crack-burst`, name: 'Crack & burst',
    tip: 'Cracks the selected shapes like hit glass, then the pieces burst out from the middle in a wave',
    steps: [{ kind: 'polish', script: 'shatter', values: { count: 30, style: 'cracked' } }, { script: 'burst', values: { distance: 260, ripple: 80, spin: 60, length: 1.6 } }],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}shatter-burst-physics`, name: 'Shatter & burst (physics)',
    tip: 'Cuts the selected shapes into pieces that a burst throws apart; they fall, bounce and pile up on a floor',
    steps: [
      { kind: 'polish', script: 'shatter', values: { count: 24, style: 'shards' } },
      { kind: 'physics', op: 'world', values: { floor: true, length: 3 } },
      { kind: 'physics', op: 'body', values: { bounciness: 0.4 } },
      { kind: 'physics', op: 'force', preset: 'burst', where: 'middle' },
    ],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}assemble-physics`, name: 'Assemble (physics)',
    tip: 'Pieces tumble in from all round, knock together and land as the drawing (a burst played backwards)',
    steps: [
      { kind: 'polish', script: 'shatter', values: { count: 24, style: 'shards' } },
      { kind: 'physics', op: 'world', values: { backwards: true, gravity: 0, length: 2 } },
      { kind: 'physics', op: 'body' },
      { kind: 'physics', op: 'force', preset: 'burst', where: 'middle' },
    ],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}crumble`, name: 'Crumble',
    tip: 'Cracks the selected shapes and lets the pieces fall away one after another from the top, onto a floor',
    steps: [
      { kind: 'polish', script: 'shatter', values: { count: 30, style: 'cracked' } },
      { kind: 'physics', op: 'world', values: { floor: true, length: 3.5 } },
      { kind: 'physics', op: 'body', values: { bounciness: 0.2 }, stagger: { by: 'top', over: 1.5 } },
    ],
  },
];

/** True when a recipe has physics steps (the engine has to be loaded before its result is made). */
export const usesPhysics = (r: MotionRecipe): boolean => r.steps.some((st) => st.kind === 'physics');

export const motionRecipe = (id: string): MotionRecipe | undefined => READY_MADE.find((r) => r.id === id);

/** The layers' drawings on the artboard at t: each one's box. */
function boxes(project: Project, ids: string[], t: number): Map<string, { x0: number; y0: number; x1: number; y1: number }> {
  const mats = layerMatrices(drawList(project, t).items);
  const out = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
  for (const id of ids) {
    const at = mats.get(id);
    if (!at) continue;
    const pts: Vec[] = contentPoints(at.item.body, at.world);
    if (!pts.length) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    out.set(id, { x0, y0, x1, y1 });
  }
  return out;
}

/**
 * Part of a set of layers: the ones whose drawing's middle is in the upper / lower / left / right
 * half of the box round all of them, or the largest / smallest one (by its box).
 */
export function pickPart(project: Project, ids: string[], part: RecipePart, t: number): string[] {
  const b = boxes(project, ids, t);
  const list = ids.filter((id) => b.has(id));
  if (!list.length) return [];
  const mid = (id: string) => { const x = b.get(id)!; return { x: (x.x0 + x.x1) / 2, y: (x.y0 + x.y1) / 2 }; };
  const size = (id: string) => { const x = b.get(id)!; return (x.x1 - x.x0) * (x.y1 - x.y0); };
  if (part === 'largest' || part === 'smallest') {
    const sorted = list.slice().sort((p, q) => size(q) - size(p));
    return [part === 'largest' ? sorted[0] : sorted[sorted.length - 1]];
  }
  const all = list.map((id) => b.get(id)!);
  const cx = (Math.min(...all.map((x) => x.x0)) + Math.max(...all.map((x) => x.x1))) / 2;
  const cy = (Math.min(...all.map((x) => x.y0)) + Math.max(...all.map((x) => x.y1))) / 2;
  return list.filter((id) => {
    const m = mid(id);
    return part === 'upper' ? m.y < cy : part === 'lower' ? m.y >= cy : part === 'left' ? m.x < cx : m.x >= cx;
  });
}

/** What the Motion tool works on: layers and a stretch of time. */
export interface RecipeScope { ids: string[]; start: number; end: number }

/** A polish step: runs a polish script on layers of the project (mutating it) at time t. */
export type PolishStepRunner = (p: Project, script: string, values: StepValues, ids: string[], t: number) => Promise<{ made: string[]; changed: string[]; note?: string } | { error: string }>;

export type RecipeRun =
  | { ok: true; layers: string[]; notes: string[]; animated: boolean; longer: number | null }
  | { ok: false; error: string };

/**
 * Runs a recipe on `project` (changed in place: give it a copy). Each step gets the layers the step
 * before made, else the ones it worked on; a select step picks others. Stops with an error at the
 * first step that has nothing to work on or changes nothing (the copy is then thrown away).
 * `animated`: a still project became animated; `longer`: the animation's new length when a step
 * ran past its end.
 */
export async function runRecipeOn(project: Project, recipe: MotionRecipe, scope: RecipeScope, polish: PolishStepRunner): Promise<RecipeRun> {
  const was = project.duration;
  let current = scope.ids.slice(), made: string[] = [], changed: string[] = [];
  let animated = false;
  const notes: string[] = [];
  const live = () => { const s = new Set<string>(); walk(project.nodes, (n) => s.add(n.id)); return s; };
  for (const [i, step] of recipe.steps.entries()) {
    const label = `Step ${i + 1}`;
    if (step.kind === 'select') {
      let pick = step.what === 'made' ? made : step.what === 'changed' ? changed : scope.ids;
      const alive = live();
      pick = pick.filter((id) => alive.has(id));
      if (step.part) pick = pickPart(project, pick, step.part, scope.start);
      if (!pick.length) return { ok: false, error: `${label} (select): there are no layers to select there.` };
      current = pick;
      continue;
    }
    if (step.kind === 'physics') {
      // Physics plays over time: a still picture becomes an animation.
      if (project.mode !== 'animated') { project.mode = 'animated'; animated = true; }
      if (step.op === 'world') { worldStep(project, scope.start, step.values); continue; }
      if (!current.length) return { ok: false, error: `${label} (physics): there are no layers to work on.` };
      const b = boxes(project, current, scope.start);
      if (step.op === 'body') {
        const mids = new Map([...b].map(([id, x]) => [id, { x: (x.x0 + x.x1) / 2, y: (x.y0 + x.y1) / 2 }]));
        const bodies = bodiesStep(project, current, scope.start, step.values ?? {}, step.stagger, mids, seeded(7));
        if (!bodies.length) return { ok: false, error: `${label} (physics): none of these layers can be physical (empty groups and hidden layers can't).` };
        made = []; changed = bodies;
        continue;
      }
      // A force point: made (a select step can pick it), but the next step keeps working on the layers.
      const all = [...b.values()];
      if (!all.length) return { ok: false, error: `${label} (force point): these layers draw nothing to aim at.` };
      const x0 = Math.min(...all.map((x) => x.x0)), y0 = Math.min(...all.map((x) => x.y0)), x1 = Math.max(...all.map((x) => x.x1)), y1 = Math.max(...all.map((x) => x.y1));
      const share = step.where && step.where !== 'middle' ? step.where : { x: 0.5, y: 0.5 };
      const id = forceStep(project, { x: x0 + (x1 - x0) * share.x, y: y0 + (y1 - y0) * share.y }, scope.start, step.preset, step.values ?? {});
      made = [id]; changed = [];
      continue;
    }
    if (!current.length) return { ok: false, error: `${label}: there are no layers left to work on.` };
    if (step.kind === 'polish') {
      const r = await polish(project, step.script, step.values ?? {}, current, scope.start);
      if ('error' in r) return { ok: false, error: r.error };
      if (!r.made.length && !r.changed.length) return { ok: false, error: r.note ?? `${label}: nothing to change.` };
      made = r.made; changed = r.changed;
      const alive = live();
      // Pieces go on; layers a step removed (Shatter's originals) drop out.
      current = r.made.length ? r.made : current.filter((id) => alive.has(id));
      if (r.note) notes.push(r.note);
      continue;
    }
    const sc = motionScript(step.script);
    if (!sc) return { ok: false, error: `There is no motion script “${step.script}” in this Velori.` };
    // A still picture starts to move: it becomes an animation.
    if (project.mode !== 'animated') { project.mode = 'animated'; animated = true; }
    const { result, changed: moved } = computeMotion(project, sc, current, { start: scope.start, end: Math.max(scope.end, scope.start) }, motionValues(sc, step.values));
    if (!moved.length) return { ok: false, error: result.note ? `${sc.name}: ${result.note}` : `${sc.name}: nothing to change.` };
    writeResult(project, result);
    made = []; changed = moved;
    if (result.note) notes.push(result.note);
  }
  return { ok: true, layers: current, notes, animated, longer: project.duration > was + 1e-9 ? project.duration : null };
}
