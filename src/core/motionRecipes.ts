// Motion recipes: steps run one after another on the layers the Motion tool works on, as one undo
// step. A step is a motion script, a polish script or a select step; each step hands on the
// layers it made (Shatter's pieces) or worked on, so *Shatter → Burst* needs nothing in between.
// The runner works on a project copy; polish steps come in as a function (they need the editor's
// sandbox for custom scripts: state/polish.ts `polishStepOn`). See docs/motion-scripts.md →
// Recipes and docs/plans/motion-recipes.md.

import { drawList } from './drawList';
import { motionScript, motionValues } from './motionScripts/index';
import { computeMotion, writeResult } from './motionScripts/run';
import type { MotionResult, MotionScript } from './motionScripts/types';
import { contentPoints, layerMatrices } from './worldPoints';
import { walk } from './tree';
import { bodiesStep, forceStep, worldStep } from './physics/edit';
import type { BodyStagger, WorldPatch } from './physics/edit';
import type { BodySettings, ForceSettings } from './physics/settings';
import { seeded } from './motionScripts/scripts';
import type { Project, Vec } from './types';
import type { SettingSpec } from './polish/types';
import { polishScript } from './polish/index';
import type { AskedValue } from './polish/types';
import { answerValue, askRequestOf, markOf } from './polish/asks';

export type StepValues = Record<string, number | boolean | string>;
/** Part of a set of layers, by where their drawing is (halves of the box round all of them) or by size. */
export type RecipePart = 'upper' | 'lower' | 'left' | 'right' | 'largest' | 'smallest' | 'lowest' | 'highest';

export type MotionRecipeStep =
  /** `line: 'asked'`: the first line an ask step got goes in as `ax`, `ay`, `bx`, `by` (and all as `lines`), for scripts that move along it. */
  | { kind?: 'motion'; script: string; values?: StepValues; line?: 'asked' }
  /**
   * `line: 'asked'`: the lines an ask step got go to the script's first line ask, and in as `lines`
   * ("ax ay bx by;…", the first also as `ax`, `ay`, `bx`, `by`) for scripts that read values.
   * `asked`: the script's asks by key → the recipe answer (an ask step's `key`) to use instead of
   * asking. The script's other asks are asked at this step.
   */
  | { kind: 'polish'; script: string; values?: StepValues; line?: 'asked'; asked?: Record<string, string> }
  /** `made`: what the last step that made layers made; `changed`: what the step before changed; `start`: the layers the recipe started on. `invert`: all of them but the part. */
  | { kind: 'select'; what: 'made' | 'changed' | 'start'; part?: RecipePart; invert?: boolean }
  /** Stops and asks: settings of later steps (`step`: its index in the recipe), before anything runs when it comes first. */
  | { kind: 'ask'; ask: 'settings'; fields: { step: number; key: string; label?: string }[]; text?: string }
  /** Stops and asks for a point (a force point `where: 'asked'`), a line (a polish step `line: 'asked'`; `many`: one or more) or layers to click (the next step works on them). */
  | { kind: 'ask'; ask: 'point' | 'line' | 'layers'; text: string; many?: boolean; key?: string }
  /** The layers become physical (their settings, `at` in seconds from the start; `stagger` spreads their starts). */
  | { kind: 'physics'; op: 'body'; values?: Partial<BodySettings>; stagger?: BodyStagger }
  /** A new force point set to a preset (Burst, Gather…): at the layers' middle, or a share of the box round them ({ x: 0.5, y: 1 }: middle bottom). */
  | { kind: 'physics'; op: 'force'; preset: string; values?: Partial<ForceSettings>; where?: 'middle' | 'asked' | { asked: string } | Vec }
  /** The world: gravity, backwards, a floor, walls, how long physics runs. */
  | { kind: 'physics'; op: 'world'; values: WorldPatch };

/** `preview`: your own recipe's picture, a small looping animated SVG (core/recipePreview.ts; ready-made ones are files). */
export interface MotionRecipe { id: string; name: string; tip?: string; steps: MotionRecipeStep[]; preview?: string }

export const MOTION_RECIPE_PREFIX = 'mrecipe:';
export const isMotionRecipeId = (id: string): boolean => id.startsWith(MOTION_RECIPE_PREFIX);

/** The ready-made recipes (the Motion menu's *Ready-made* group). */
export const READY_MADE: MotionRecipe[] = [
  {
    id: `${MOTION_RECIPE_PREFIX}shatter-burst`, name: 'Shatter & burst',
    tip: 'Cuts the selected shapes (a logo, a group) into pieces that fly apart, turning and fading. It asks how many pieces and how far they fly',
    steps: [
      { kind: 'ask', ask: 'settings', text: 'How many pieces, and how far should they fly?', fields: [{ step: 1, key: 'count', label: 'Pieces' }, { step: 2, key: 'distance', label: 'Distance' }] },
      { kind: 'polish', script: 'shatter', values: { count: 24, style: 'shards' } },
      { script: 'burst', values: { distance: 320, ripple: 30, length: 1.2 } },
    ],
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
    id: `${MOTION_RECIPE_PREFIX}burst-from-point`, name: 'Burst from a point',
    tip: 'Click where the hit comes from: the selected shapes break into pieces that are thrown away from that point and fall onto a floor',
    steps: [
      { kind: 'ask', ask: 'point', text: 'Click where the burst comes from (on the drawing, or beside it to throw the pieces the other way).' },
      { kind: 'polish', script: 'shatter', values: { count: 24, style: 'cracked' } },
      { kind: 'physics', op: 'world', values: { floor: true, length: 3 } },
      { kind: 'physics', op: 'body', values: { bounciness: 0.35 } },
      { kind: 'physics', op: 'force', preset: 'burst', where: 'asked' },
    ],
  },
  {
    id: `${MOTION_RECIPE_PREFIX}slice-slide`, name: 'Slice & slide',
    tip: 'Drag one or more cuts across the selected shapes: the bottom part stays, the parts above slide off along the cuts one after another, from the top, onto a floor',
    steps: [
      { kind: 'ask', ask: 'line', many: true, text: 'Drag where to cut; drag again for more cuts. Slanted cuts slide best.' },
      { kind: 'polish', script: 'slice', line: 'asked' },
      { kind: 'physics', op: 'world', values: { floor: true, length: 3.5 } },
      { kind: 'select', what: 'made', part: 'lowest' },
      { kind: 'physics', op: 'body', values: { start: 'never' } },
      { kind: 'select', what: 'made', part: 'lowest', invert: true },
      { kind: 'physics', op: 'body', values: { friction: 0.1, bounciness: 0.2 }, stagger: { by: 'top', over: 1 } },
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

/** Your own recipes (ui/motionRecipePrefs.ts keeps them and tells core). */
let mine: MotionRecipe[] = [];
export function setMyMotionRecipes(list: MotionRecipe[]): void { mine = list; }
export const myMotionRecipes = (): MotionRecipe[] => mine;

export const motionRecipe = (id: string): MotionRecipe | undefined => READY_MADE.find((r) => r.id === id) ?? mine.find((r) => r.id === id);

/** The layers' drawings on the artboard at t: each one's box, and the middle of its points (`mx`, `my`: two halves of a corner-to-corner cut share a box, not a middle). */
function boxes(project: Project, ids: string[], t: number): Map<string, { x0: number; y0: number; x1: number; y1: number; mx: number; my: number }> {
  const mats = layerMatrices(drawList(project, t).items);
  const out = new Map<string, { x0: number; y0: number; x1: number; y1: number; mx: number; my: number }>();
  for (const id of ids) {
    const at = mats.get(id);
    if (!at) continue;
    const pts: Vec[] = contentPoints(at.item.body, at.world);
    if (!pts.length) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sx = 0, sy = 0;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); sx += p.x; sy += p.y; }
    out.set(id, { x0, y0, x1, y1, mx: sx / pts.length, my: sy / pts.length });
  }
  return out;
}

/**
 * Part of a set of layers: the ones whose drawing's middle (the middle of its points) is above /
 * below / left / right of the average of all their middles, the lowest / highest one, or the
 * largest / smallest one (by its box).
 */
export function pickPart(project: Project, ids: string[], part: RecipePart, t: number): string[] {
  const b = boxes(project, ids, t);
  const list = ids.filter((id) => b.has(id));
  if (!list.length) return [];
  const mid = (id: string) => { const x = b.get(id)!; return { x: x.mx, y: x.my }; };
  const size = (id: string) => { const x = b.get(id)!; return (x.x1 - x.x0) * (x.y1 - x.y0); };
  if (part === 'largest' || part === 'smallest') {
    const sorted = list.slice().sort((p, q) => size(q) - size(p));
    return [part === 'largest' ? sorted[0] : sorted[sorted.length - 1]];
  }
  if (part === 'lowest' || part === 'highest') {
    const sorted = list.slice().sort((p, q) => mid(q).y - mid(p).y);
    return [part === 'lowest' ? sorted[0] : sorted[sorted.length - 1]];
  }
  // Halves at the average of the layers' middles, so two parts of one cut always split.
  const cx = list.reduce((s, id) => s + mid(id).x, 0) / list.length, cy = list.reduce((s, id) => s + mid(id).y, 0) / list.length;
  return list.filter((id) => {
    const m = mid(id);
    return part === 'upper' ? m.y < cy : part === 'lower' ? m.y >= cy : part === 'left' ? m.x < cx : m.x >= cx;
  });
}

/** What the Motion tool works on: layers and a stretch of time. */
export interface RecipeScope { ids: string[]; start: number; end: number }

/** A setting an ask step shows: which step and key, its label, its spec and the value it has now. */
export interface AskField { step: number; key: string; label: string; spec: SettingSpec; value: number | boolean | string }
/** What an ask step asks the user (`layers`: the ones the recipe is working on now). */
/** An earlier answer drawn on the canvas while the next one is asked. */
export interface AskMark { label: string; points?: Vec[]; lines?: [Vec, Vec][]; layers?: string[] }
/**
 * What an ask step (or a polish script's ask, core/polish/asks.ts) asks the user. `layers`: the
 * ones being worked on (a layers ask starts with them chosen); `label` and `progress` ("2 of 3")
 * for a script's asks; `optional`: it can be skipped; `marks`: earlier answers to show.
 */
export type AskRequest =
  | { ask: 'settings'; text?: string; fields: AskField[] }
  | { ask: 'point' | 'line' | 'layers'; text: string; layers: string[]; many?: boolean; optional?: boolean; label?: string; progress?: [number, number]; marks?: AskMark[] };
export type AskAnswer = { values: { step: number; key: string; value: number | boolean | string }[] } | { point: Vec } | { points: Vec[] } | { line: [Vec, Vec] } | { lines: [Vec, Vec][] } | { layers: string[] } | { skip: true };
/**
 * Shows an ask step and waits for the answer (null: cancelled). `shown`: the project as the steps
 * before it left it, when they changed anything (the editor shows it while asking).
 */
export type AskRunner = (req: AskRequest, shown: Project | null) => Promise<AskAnswer | null>;

/** The settings a step's script has (polish or motion), for ask steps. */
function stepSettings(step: MotionRecipeStep | undefined): SettingSpec[] {
  if (!step || step.kind === 'select' || step.kind === 'ask' || step.kind === 'physics') return [];
  return (step.kind === 'polish' ? polishScript(step.script)?.settings : motionScript(step.script)?.settings) ?? [];
}

/** A polish step: runs a polish script on layers of the project (mutating it) at time t, with the answers to its asks. */
export type PolishStepRunner = (p: Project, script: string, values: StepValues, ids: string[], t: number, asked?: Record<string, AskedValue>) => Promise<{ made: string[]; changed: string[]; note?: string } | { error: string }>;

/**
 * A motion step's runner (custom motion scripts run in the editor's sandbox: async). Without one,
 * built-in scripts run here and custom ones can't.
 */
export type MotionStepRunner = (p: Project, script: MotionScript, ids: string[], range: { start: number; end: number }, values: Record<string, number | boolean | string>) => Promise<{ ok: true; result: MotionResult; changed: string[] } | { ok: false; error: string; line?: number }>;

export type RecipeRun =
  | { ok: true; layers: string[]; notes: string[]; animated: boolean; longer: number | null }
  | { ok: false; error: string; cancelled?: boolean };

/** Asked lines as values: the first as `ax`, `ay`, `bx`, `by`, all of them as `lines` ("ax ay bx by;…"). */
const lineValues = (lines: [Vec, Vec][]): StepValues => ({ ax: lines[0][0].x, ay: lines[0][0].y, bx: lines[0][1].x, by: lines[0][1].y, lines: lines.map(([p, q]) => `${p.x} ${p.y} ${q.x} ${q.y}`).join(';') });

/**
 * Runs a recipe on `project` (changed in place: give it a copy). Each step gets the layers the step
 * before made, else the ones it worked on; a select step picks others. Stops with an error at the
 * first step that has nothing to work on or changes nothing (the copy is then thrown away).
 * `animated`: a still project became animated; `longer`: the animation's new length when a step
 * ran past its end.
 */
export async function runRecipeOn(project: Project, recipe: MotionRecipe, scope: RecipeScope, polish: PolishStepRunner, ask?: AskRunner, motion?: MotionStepRunner): Promise<RecipeRun> {
  const was = project.duration;
  let current = scope.ids.slice(), made: string[] = [], changed: string[] = [];
  let animated = false, touched = false;
  let point: Vec | null = null, lines: [Vec, Vec][] = [];
  // Ask steps' answers by key (point, points, lines or layers), for polish steps' `asked` and force points.
  const answers: Record<string, AskedValue> = {};
  const notes: string[] = [];
  // Answers to settings asks change later steps: on a copy of the steps.
  const steps: MotionRecipeStep[] = structuredClone(recipe.steps);
  const live = () => { const s = new Set<string>(); walk(project.nodes, (n) => s.add(n.id)); return s; };
  for (const [i, step] of steps.entries()) {
    const label = `Step ${i + 1}`;
    if (step.kind === 'ask') {
      if (step.ask === 'settings') {
        const fields: AskField[] = [];
        for (const f of step.fields) {
          const target = steps[f.step];
          const spec = stepSettings(target).find((st) => st.key === f.key);
          if (!spec || !target || target.kind === 'select' || target.kind === 'ask' || target.kind === 'physics') continue;
          const v = target.values?.[f.key];
          fields.push({ step: f.step, key: f.key, label: f.label ?? spec.label, spec, value: v ?? spec.default });
        }
        // Run without anyone to ask (tests, preview pictures): the recipe's own values.
        if (!ask || !fields.length) continue;
        const a = await ask({ ask: 'settings', ...(step.text ? { text: step.text } : {}), fields }, touched ? project : null);
        if (!a) return { ok: false, error: 'Cancelled.', cancelled: true };
        if ('values' in a) for (const v of a.values) {
          const target = steps[v.step];
          if (target && (target.kind === 'polish' || target.kind === undefined || target.kind === 'motion')) target.values = { ...(target.values ?? {}), [v.key]: v.value };
        }
        continue;
      }
      if (!ask) return { ok: false, error: `${label}: this recipe needs you to ${step.ask === 'point' ? 'click a point' : step.ask === 'line' ? 'draw a line' : 'click layers'}.` };
      const a = await ask({ ask: step.ask, text: step.text, layers: current, ...(step.many ? { many: true } : {}) }, touched ? project : null);
      if (!a) return { ok: false, error: 'Cancelled.', cancelled: true };
      if (step.key) {
        const v = answerValue({ key: step.key, ask: step.ask, text: step.text, ...(step.many ? { many: true } : {}) }, a);
        if (v !== undefined) answers[step.key] = v;
      }
      if ('point' in a) point = a.point;
      else if ('points' in a) point = a.points[0] ?? point;
      else if ('line' in a) lines = [a.line];
      else if ('lines' in a) lines = a.lines;
      else if ('layers' in a) {
        const alive = live();
        const picked = a.layers.filter((id) => alive.has(id));
        if (!picked.length) return { ok: false, error: `${label}: no layers were clicked.` };
        current = picked;
      }
      continue;
    }
    if (step.kind === 'select') {
      let pick = step.what === 'made' ? made : step.what === 'changed' ? changed : scope.ids;
      const alive = live();
      pick = pick.filter((id) => alive.has(id));
      if (step.part) {
        const part = pickPart(project, pick, step.part, scope.start);
        pick = step.invert ? pick.filter((id) => !part.includes(id)) : part;
      }
      if (!pick.length) return { ok: false, error: `${label} (select): there are no layers to select there.` };
      current = pick;
      continue;
    }
    if (step.kind === 'physics') {
      // Physics plays over time: a still picture becomes an animation.
      if (project.mode !== 'animated') { project.mode = 'animated'; animated = true; }
      touched = true;
      if (step.op === 'world') { worldStep(project, scope.start, step.values); continue; }
      if (!current.length) return { ok: false, error: `${label} (physics): there are no layers to work on.` };
      const b = boxes(project, current, scope.start);
      if (step.op === 'body') {
        const mids = new Map([...b].map(([id, x]) => [id, { x: (x.x0 + x.x1) / 2, y: (x.y0 + x.y1) / 2 }]));
        const bodies = bodiesStep(project, current, scope.start, step.values ?? {}, step.stagger, mids, seeded(7));
        if (!bodies.length) return { ok: false, error: `${label} (physics): none of these layers can be physical (empty groups and hidden layers can't).` };
        changed = bodies;
        continue;
      }
      // A force point: made (a select step can pick it), but the next step keeps working on the layers.
      const all = [...b.values()];
      if (!all.length) return { ok: false, error: `${label} (force point): these layers draw nothing to aim at.` };
      const x0 = Math.min(...all.map((x) => x.x0)), y0 = Math.min(...all.map((x) => x.y0)), x1 = Math.max(...all.map((x) => x.x1)), y1 = Math.max(...all.map((x) => x.y1));
      // At an asked point: the last one (`'asked'`), or a named one (`{ asked: key }`; the first of several).
      const named = step.where && typeof step.where === 'object' && 'asked' in step.where ? answers[step.where.asked] : undefined;
      const namedPt = Array.isArray(named) ? (named[0] as Vec | undefined) : (named as Vec | undefined);
      const asked = step.where === 'asked' ? point : step.where && typeof step.where === 'object' && 'asked' in step.where ? (namedPt && typeof namedPt === 'object' && 'x' in namedPt ? namedPt : null) : undefined;
      if (asked === null) return { ok: false, error: `${label} (force point): it needs a point, asked for by an ask step before it.` };
      const share = step.where && typeof step.where === 'object' && 'x' in step.where ? step.where : { x: 0.5, y: 0.5 };
      const at = asked ?? { x: x0 + (x1 - x0) * share.x, y: y0 + (y1 - y0) * share.y };
      const id = forceStep(project, at, scope.start, step.preset, step.values ?? {});
      made = [id]; changed = [];
      continue;
    }
    if (!current.length) return { ok: false, error: `${label}: there are no layers left to work on.` };
    if (step.kind === 'polish') {
      if (step.line === 'asked' && !lines.length) return { ok: false, error: `${label}: it needs a line: drag one in an earlier step (an Ask: line step, or a script that asks for one).` };
      const asked: StepValues = step.line === 'asked' ? lineValues(lines) : {};
      const values = { ...(step.values ?? {}), ...asked };
      // The script's own asks: an answer the recipe has (by key, or the lines it asked for), else asked now.
      const specs = polishScript(step.script)?.asks ?? [];
      const given: Record<string, AskedValue> = {};
      const marks: AskMark[] = [];
      let linesUsed = false;
      for (const [k, spec] of specs.entries()) {
        const from = step.asked?.[spec.key];
        let v: AskedValue | undefined = from !== undefined ? answers[from] : undefined;
        if (v === undefined && step.line === 'asked' && spec.ask === 'line' && !linesUsed && lines.length) { v = spec.many ? lines : lines[0]; linesUsed = true; }
        if (v === undefined) {
          if (!ask) { if (spec.optional) continue; return { ok: false, error: `${label}: ${polishScript(step.script)?.name ?? step.script} needs you to answer “${spec.label ?? spec.key}”.` }; }
          const a = await ask(askRequestOf(spec, current, k + 1, specs.length, marks.slice()), touched ? project : null);
          if (!a) return { ok: false, error: 'Cancelled.', cancelled: true };
          v = answerValue(spec, a);
          // A line asked here is the recipe's asked line from now on, as an ask step's would be:
          // later steps set to "Along your line(s)" use it.
          if (spec.ask === 'line' && v !== undefined) lines = spec.many ? (v as [Vec, Vec][]) : [v as [Vec, Vec]];
        }
        if (v === undefined) { if (spec.optional) continue; return { ok: false, error: `${label}: no answer to “${spec.label ?? spec.key}”.` }; }
        given[spec.key] = v;
        marks.push(markOf(spec, v));
      }
      const r = await polish(project, step.script, values, current, scope.start, given);
      if ('error' in r) return { ok: false, error: r.error };
      if (!r.made.length && !r.changed.length) return { ok: false, error: r.note ?? `${label}: nothing to change.` };
      touched = true;
      if (r.made.length) made = r.made;
      changed = r.changed;
      const alive = live();
      // Pieces go on; layers a step removed (Shatter's originals) drop out.
      current = r.made.length ? r.made : current.filter((id) => alive.has(id));
      if (r.note) notes.push(r.note);
      continue;
    }
    const sc = motionScript(step.script);
    if (!sc) return { ok: false, error: `There is no motion script “${step.script}” in this menagori.` };
    // A still picture starts to move: it becomes an animation.
    if (project.mode !== 'animated') { project.mode = 'animated'; animated = true; }
    if (step.line === 'asked' && !lines.length) return { ok: false, error: `${sc.name}: it needs a line: drag one in an earlier step (an Ask: line step, or a script that asks for one).` };
    const range = { start: scope.start, end: Math.max(scope.end, scope.start) };
    // The asked line goes in beside the settings (a script's own settings are kept to what it declares).
    const values = { ...motionValues(sc, step.values), ...(step.line === 'asked' ? lineValues(lines) : {}) };
    if (sc.custom && !motion) return { ok: false, error: `${sc.name}: your own scripts run only in the editor.` };
    const ran = motion ? await motion(project, sc, current, range, values) : { ok: true as const, ...computeMotion(project, sc, current, range, values) };
    if (!ran.ok) return { ok: false, error: `${sc.name}: ${ran.line ? `line ${ran.line}: ` : ''}${ran.error}` };
    const { result, changed: moved } = ran;
    if (!moved.length) return { ok: false, error: result.note ? `${sc.name}: ${result.note}` : `${sc.name}: nothing to change.` };
    writeResult(project, result);
    touched = true;
    changed = moved;
    if (result.note) notes.push(result.note);
  }
  return { ok: true, layers: current, notes, animated, longer: project.duration > was + 1e-9 ? project.duration : null };
}
