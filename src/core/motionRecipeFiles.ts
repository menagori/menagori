// Your own motion recipes: checking a recipe that comes from storage or a file (nothing in it is
// trusted: unknown steps and values are dropped), the share file (.menagori-motion-recipe.json, with
// the code of any custom polish or motion scripts it uses), and the recorder's rule for the select steps
// between recorded steps. Pure. See docs/motion-scripts.md → Recipes.

import { MOTION_RECIPE_PREFIX, pickPart } from './motionRecipes';
import type { MotionRecipe, MotionRecipeStep, RecipePart, StepValues } from './motionRecipes';
import type { BodySettings, ForceSettings } from './physics/settings';
import type { Project, Vec } from './types';
import { cleanPreviewSvg } from './recipePreview';

/** Ids of your own recipes start with this (ready-made ones don't). */
export const MY_RECIPE_PREFIX = `${MOTION_RECIPE_PREFIX}my-`;
export const isMyRecipe = (id: string): boolean => id.startsWith(MY_RECIPE_PREFIX);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
/** Position parts first: the recorder tries them in this order (equal pieces are all "largest"). */
const PARTS: RecipePart[] = ['upper', 'lower', 'left', 'right', 'lowest', 'highest', 'largest', 'smallest'];
const MAX_STEPS = 60;
/** Answer keys (ask steps' `key`, polish steps' `asked`): like a script's ask keys. */
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;

/** Setting values: numbers, toggles and short words only. */
function cleanValues(v: unknown): StepValues | undefined {
  if (!isObj(v)) return undefined;
  const out: StepValues = {};
  for (const [k, x] of Object.entries(v).slice(0, 40)) {
    const key = k.slice(0, 40);
    if (num(x) || typeof x === 'boolean') out[key] = x;
    else if (typeof x === 'string') out[key] = x.slice(0, 2000);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Only the named fields of a settings object, numbers and toggles and known words. */
function pick<T>(v: unknown, keys: Record<string, 'n' | 'b' | string[]>): Partial<T> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, kind] of Object.entries(keys)) {
    const x = v[k];
    if (kind === 'n' ? num(x) : kind === 'b' ? typeof x === 'boolean' : typeof x === 'string' && kind.includes(x)) out[k] = x;
  }
  return Object.keys(out).length ? (out as Partial<T>) : undefined;
}

const BODY_KEYS: Record<string, 'n' | 'b' | string[]> = { start: ['time', 'hit', 'never'], at: 'n', force: 'n', direction: 'n', spin: 'n', bounciness: 'n', friction: 'n', weight: 'n', airDrag: 'n', rest: 'n', squash: 'n', hitsOthers: 'b' };
const FORCE_KEYS: Record<string, 'n' | 'b' | string[]> = { kind: ['push', 'pull'], when: ['once', 'pulse', 'steady'], strength: 'n', at: 'n', until: 'n', reach: 'n', fade: 'n', swirl: 'n', every: 'n', spread: 'n' };
const vec = (v: unknown): Vec | null => (isObj(v) && num(v.x) && num(v.y) ? { x: v.x, y: v.y } : null);

/** One step, rebuilt from known fields; null when it is not a step this menagori knows. */
export function cleanStep(raw: unknown): MotionRecipeStep | null {
  if (!isObj(raw)) return null;
  const values = cleanValues(raw.values);
  const script = str(raw.script, 80);
  const kind = raw.kind ?? 'motion';
  if (kind === 'motion') return script ? { script, ...(values ? { values } : {}), ...(raw.line === 'asked' ? { line: 'asked' as const } : {}) } : null;
  if (kind === 'polish') {
    // `asked`: the script's ask keys → the recipe's answer keys.
    const asked = isObj(raw.asked) ? Object.fromEntries(Object.entries(raw.asked).filter(([k, v]) => KEY.test(k) && typeof v === 'string' && KEY.test(v)).slice(0, 8)) as Record<string, string> : {};
    return script ? { kind: 'polish', script, ...(values ? { values } : {}), ...(raw.line === 'asked' ? { line: 'asked' as const } : {}), ...(Object.keys(asked).length ? { asked } : {}) } : null;
  }
  if (kind === 'select') {
    if (raw.what !== 'made' && raw.what !== 'changed' && raw.what !== 'start') return null;
    const part = PARTS.includes(raw.part as RecipePart) ? (raw.part as RecipePart) : undefined;
    return { kind: 'select', what: raw.what, ...(part ? { part } : {}), ...(part && raw.invert === true ? { invert: true } : {}) };
  }
  if (kind === 'ask') {
    const text = str(raw.text, 300);
    if (raw.ask === 'settings') {
      const fields = (Array.isArray(raw.fields) ? raw.fields : []).slice(0, 12).filter(isObj)
        .filter((f) => num(f.step) && f.step >= 0 && f.step < MAX_STEPS && typeof f.key === 'string')
        .map((f) => ({ step: Math.round(f.step as number), key: str(f.key, 40), ...(typeof f.label === 'string' && f.label.trim() ? { label: str(f.label, 40) } : {}) }));
      return { kind: 'ask', ask: 'settings', fields, ...(text ? { text } : {}) };
    }
    if (raw.ask === 'point' || raw.ask === 'line' || raw.ask === 'layers') return { kind: 'ask', ask: raw.ask, text: text || 'Your turn: then press Continue.', ...(raw.ask !== 'layers' && raw.many === true ? { many: true } : {}), ...(typeof raw.key === 'string' && KEY.test(raw.key) ? { key: raw.key } : {}) };
    return null;
  }
  if (kind === 'physics') {
    if (raw.op === 'body') {
      const st = isObj(raw.stagger) && ['top', 'bottom', 'middle', 'random'].includes(raw.stagger.by as string) && num(raw.stagger.over) ? { by: raw.stagger.by as 'top', over: Math.max(0, Math.min(60, raw.stagger.over)) } : undefined;
      const v = pick<BodySettings>(raw.values, BODY_KEYS);
      return { kind: 'physics', op: 'body', ...(v ? { values: v } : {}), ...(st ? { stagger: st } : {}) };
    }
    if (raw.op === 'force') {
      const preset = str(raw.preset, 40) || 'burst';
      const where = raw.where === 'asked' || raw.where === 'middle' ? raw.where : isObj(raw.where) && typeof raw.where.asked === 'string' && KEY.test(raw.where.asked) ? { asked: raw.where.asked } : vec(raw.where) ?? 'middle';
      const v = pick<ForceSettings>(raw.values, FORCE_KEYS);
      return { kind: 'physics', op: 'force', preset, where, ...(v ? { values: v } : {}) };
    }
    if (raw.op === 'world') {
      const w = isObj(raw.values) ? raw.values : {};
      return { kind: 'physics', op: 'world', values: { ...(num(w.gravity) ? { gravity: w.gravity } : {}), ...(typeof w.backwards === 'boolean' ? { backwards: w.backwards } : {}), ...(w.floor === true ? { floor: true } : {}), ...(w.walls === true ? { walls: true } : {}), ...(num(w.length) && w.length > 0 ? { length: Math.min(600, w.length) } : {}) } };
    }
  }
  return null;
}

/** A recipe from storage or a file, rebuilt from known fields (`id` kept when it is one of yours, else made). */
export function cleanMotionRecipe(raw: unknown, newId?: () => string): MotionRecipe | null {
  if (!isObj(raw) || !Array.isArray(raw.steps)) return null;
  const steps = raw.steps.slice(0, MAX_STEPS).map(cleanStep).filter((s): s is MotionRecipeStep => !!s);
  const id = typeof raw.id === 'string' && isMyRecipe(raw.id) ? raw.id.slice(0, 80) : newId ? `${MY_RECIPE_PREFIX}${newId()}` : null;
  if (!id) return null;
  const preview = cleanPreviewSvg(raw.preview);
  return { id, name: str(raw.name, 60).trim() || 'My recipe', ...(str(raw.tip, 200) ? { tip: str(raw.tip, 200) } : {}), steps, ...(preview ? { preview } : {}) };
}

// ---------- Share files ----------

/** A custom polish script a shared recipe uses: its code comes along (and comes in untrusted). */
/** A custom script a shared recipe brings (`kind: 'motion'` for a motion step's; else a polish step's). */
export interface SharedScript { id: string; name: string; tip: string; code: string; kind?: 'motion' }
const FILE_TAG = 'menagori-motion-recipe';

export function motionRecipeToFile(r: MotionRecipe, scripts: SharedScript[] = []): string {
  return JSON.stringify({ [FILE_TAG]: 1, name: r.name, ...(r.tip ? { tip: r.tip } : {}), steps: r.steps, ...(r.preview ? { preview: r.preview } : {}), ...(scripts.length ? { scripts } : {}) }, null, 2);
}

/** Reads a share file: the recipe (with a new id) and the scripts it brings, or null. */
export function motionRecipeFromFile(text: string, newId: () => string): { recipe: MotionRecipe; scripts: SharedScript[] } | null {
  try {
    const d = JSON.parse(text);
    if (!isObj(d) || d[FILE_TAG] !== 1) return null;
    const recipe = cleanMotionRecipe({ ...d, id: undefined }, newId);
    if (!recipe) return null;
    const scripts = (Array.isArray(d.scripts) ? d.scripts : []).slice(0, 20).filter(isObj)
      .filter((s) => typeof s.id === 'string' && typeof s.code === 'string' && s.code.length <= 100_000)
      .map((s) => ({ id: str(s.id, 80), name: str(s.name, 60) || 'Imported script', tip: str(s.tip, 200), code: s.code as string, ...(s.kind === 'motion' ? { kind: 'motion' as const } : {}) }));
    return { recipe, scripts };
  } catch {
    return null;
  }
}

// ---------- Recording ----------

/**
 * What a recording knows between steps: the layers the recipe would be working on now (`current`),
 * what the last step that made layers made, and the layers the recording started on.
 */
export interface RecorderState { steps: MotionRecipeStep[]; current: string[] | null; made: string[]; start: string[] | null }
export const newRecorder = (): RecorderState => ({ steps: [], current: null, made: [], start: null });

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The select step a recorded step needs, run on `ids`, given what the recipe would be working on:
 * none when it is the same layers; *made* / *start* when it is exactly those; a part of them
 * (upper half, lowest…, or all but one) when it is one; else *made* (and `guessed`: the editor can
 * fix it).
 */
export function selectFor(rec: RecorderState, ids: string[], project: Project, t: number): { step: MotionRecipeStep | null; guessed: boolean } {
  if (!rec.current || same(ids, rec.current)) return { step: null, guessed: false };
  if (rec.made.length && same(ids, rec.made)) return { step: { kind: 'select', what: 'made' }, guessed: false };
  if (rec.start && same(ids, rec.start)) return { step: { kind: 'select', what: 'start' }, guessed: false };
  for (const what of ['made', 'start'] as const) {
    const pool = what === 'made' ? rec.made : rec.start ?? [];
    if (!pool.length || !ids.every((id) => pool.includes(id))) continue;
    for (const part of PARTS) {
      const got = pickPart(project, pool, part, t);
      if (same(got, ids)) return { step: { kind: 'select', what, part }, guessed: false };
      const rest = pool.filter((id) => !got.includes(id));
      if (got.length && same(rest, ids)) return { step: { kind: 'select', what, part, invert: true }, guessed: false };
    }
  }
  return { step: { kind: 'select', what: 'made' }, guessed: true };
}

/**
 * Adds a recorded step that ran on `ids` and made `made` (a select step before it when needed).
 * World steps need no layers. Returns the new state and whether a select step was a guess.
 */
export function recordStep(rec: RecorderState, step: MotionRecipeStep, ids: string[], made: string[], project: Project, t: number): { rec: RecorderState; guessed: boolean } {
  const steps = rec.steps.slice();
  let guessed = false;
  const needsLayers = !(step.kind === 'physics' && step.op === 'world');
  let current = rec.current;
  if (needsLayers) {
    const sel = selectFor(rec, ids, project, t);
    if (sel.step) steps.push(sel.step);
    guessed = sel.guessed;
    current = ids;
  }
  steps.push(step);
  const start = rec.start ?? (needsLayers ? ids : null);
  // Pieces go on to the next step; a force point is made, but the layers stay the ones worked on.
  const forcePoint = step.kind === 'physics' && step.op === 'force';
  if (made.length && !forcePoint) current = made;
  return { rec: { steps, current, made: made.length ? made : rec.made, start }, guessed };
}
