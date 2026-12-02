// Named asks: what a polish script asks the user before it runs (points, lines, layers; one or
// many; optional), each under a key, answered in `input.asked`. Built-in scripts set
// `PolishScript.asks`; a custom script writes `const asks = [...]`. The editor asks them one
// after another in the ask panel (ui/RecipeAsk.tsx); motion recipes ask them at their polish step
// or hand in answers their own ask steps got (by key). Pure. See docs/polish.md → Asks.

import type { AskAnswer, AskMark, AskRequest } from '../motionRecipes';
import type { AskSpec, AskedValue } from './types';
import type { Vec } from '../types';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;
export const MAX_ASKS = 8;

/** A script's asks as declared, rebuilt from known fields (bad entries are left out, keys unique). */
export function cleanAsks(raw: unknown): AskSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: AskSpec[] = [];
  for (const a of raw) {
    if (out.length >= MAX_ASKS || !isObj(a)) continue;
    if (typeof a.key !== 'string' || !KEY.test(a.key) || out.some((x) => x.key === a.key)) continue;
    if (a.ask !== 'point' && a.ask !== 'line' && a.ask !== 'layers') continue;
    const text = typeof a.text === 'string' && a.text.trim() ? a.text.slice(0, 300) : a.ask === 'point' ? 'Click on the canvas.' : a.ask === 'line' ? 'Drag across the drawing.' : 'Click the layers to use.';
    out.push({
      key: a.key, ask: a.ask, text,
      ...(a.many === true && a.ask !== 'layers' ? { many: true } : {}),
      ...(a.optional === true ? { optional: true } : {}),
      ...(typeof a.label === 'string' && a.label.trim() ? { label: a.label.slice(0, 40) } : {}),
    });
  }
  return out;
}

/** The ask panel's question for one ask (`n` of `of`), with earlier answers shown as `marks`. */
export function askRequestOf(spec: AskSpec, layers: string[], n: number, of: number, marks: AskMark[]): AskRequest {
  return {
    ask: spec.ask, text: spec.text, layers,
    ...(spec.many ? { many: true } : {}), ...(spec.optional ? { optional: true } : {}),
    label: spec.label ?? spec.key, ...(of > 1 ? { progress: [n, of] as [number, number] } : {}), marks,
  };
}

/** An answer from the panel as the script gets it (undefined: skipped, or the wrong kind). */
export function answerValue(spec: AskSpec, a: AskAnswer): AskedValue | undefined {
  if (spec.ask === 'point') {
    const pts = 'points' in a ? a.points : 'point' in a ? [a.point] : [];
    if (!pts.length) return undefined;
    return spec.many ? pts : pts[0];
  }
  if (spec.ask === 'line') {
    const ls = 'lines' in a ? a.lines : 'line' in a ? [a.line] : [];
    if (!ls.length) return undefined;
    return spec.many ? ls : ls[0];
  }
  return 'layers' in a ? a.layers : undefined;
}

/** An answer drawn on the canvas while the next is asked (its label, points, lines or layers). */
export function markOf(spec: AskSpec, v: AskedValue): AskMark {
  const label = spec.label ?? spec.key;
  if (spec.ask === 'layers') return { label, layers: v as string[] };
  if (spec.ask === 'point') return { label, points: spec.many ? (v as Vec[]) : [v as Vec] };
  return { label, lines: spec.many ? (v as [Vec, Vec][]) : [v as [Vec, Vec]] };
}

const pt = (v: unknown): v is Vec => isObj(v) && typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y) && Math.abs(v.x) < 1e7 && Math.abs(v.y) < 1e7;
const line = (v: unknown): v is [Vec, Vec] => Array.isArray(v) && v.length === 2 && pt(v[0]) && pt(v[1]);

/**
 * Answers checked against what was asked before a script gets them: the right kind, finite
 * numbers, at most 100 of a many, and layers only among `allowed` (the script's own targets).
 * Wrong or empty answers are left out; a skipped optional ask stays missing.
 */
export function cleanAsked(specs: AskSpec[], asked: Record<string, unknown>, allowed: Set<string>): Record<string, AskedValue> {
  const out: Record<string, AskedValue> = {};
  for (const s of specs) {
    const v = asked[s.key];
    if (v === undefined) continue;
    if (s.ask === 'point') {
      if (s.many && Array.isArray(v)) { const list = v.filter(pt).slice(0, 100); if (list.length) out[s.key] = list; }
      else if (!s.many && pt(v)) out[s.key] = { x: v.x, y: v.y };
    } else if (s.ask === 'line') {
      if (s.many && Array.isArray(v)) { const list = v.filter(line).slice(0, 100); if (list.length) out[s.key] = list; }
      else if (!s.many && line(v)) out[s.key] = v;
    } else if (Array.isArray(v)) {
      const ids = v.filter((x): x is string => typeof x === 'string' && allowed.has(x));
      if (ids.length) out[s.key] = [...new Set(ids)];
    }
  }
  return out;
}
