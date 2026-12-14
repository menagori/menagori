// Checks for custom polish scripts (they run in a sandbox: state/scriptSandbox.ts). Nothing a script
// sends back is trusted: its settings and results are rebuilt from known fields only, with finite
// numbers and size caps, and anything else is refused with a plain message.

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishResult, SettingSpec, TargetStyle } from './types';

/** Custom script ids start with this, so they never clash with built-in scripts or recipes. */
export const CUSTOM_PREFIX = 'custom:';
export const isCustomId = (id: string): boolean => id.startsWith(CUSTOM_PREFIX);

export const MAX_CODE = 100_000;
const MAX_POINTS = 200_000;
const MAX_COORD = 1e7;

/** A problem with the code before it runs, or null. */
export function checkCode(code: string): string | null {
  if (code.length > MAX_CODE) return `The script is too long (over ${MAX_CODE.toLocaleString('en')} characters).`;
  if (/\bimport\s*\(/.test(code)) return 'Scripts can’t load other code (import).';
  return null;
}

type Out<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** The settings a script declares, checked (bad entries are left out, up to 12 settings). */
export function cleanSettings(raw: unknown): SettingSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: SettingSpec[] = [];
  const keys = new Set<string>();
  for (const s of raw.slice(0, 12)) {
    if (!isObj(s) || typeof s.key !== 'string' || !/^[A-Za-z_][\w-]{0,29}$/.test(s.key) || keys.has(s.key)) continue;
    const base = { key: s.key, label: str(s.label, 40) || s.key, tip: str(s.tip, 200) };
    if (s.kind === 'number') {
      if (!num(s.min) || !num(s.max) || s.min >= s.max) continue;
      const unit = s.unit === 'px' || s.unit === 'len' || s.unit === '°' ? s.unit : '';
      const def = num(s.default) ? Math.min(s.max, Math.max(s.min, s.default)) : s.min;
      out.push({ ...base, kind: 'number', unit, min: s.min, max: s.max, ...(num(s.step) && s.step > 0 ? { step: s.step } : {}), default: def });
    } else if (s.kind === 'toggle') {
      out.push({ ...base, kind: 'toggle', default: s.default === true });
    } else if (s.kind === 'choice') {
      const options = (Array.isArray(s.options) ? s.options : []).slice(0, 20).filter(isObj).filter((o) => typeof o.value === 'string').map((o) => ({ value: str(o.value, 40), label: str(o.label, 40) || str(o.value, 40) }));
      if (!options.length) continue;
      out.push({ ...base, kind: 'choice', options, default: options.some((o) => o.value === s.default) ? (s.default as string) : options[0].value });
    } else continue;
    keys.add(s.key);
  }
  return out;
}

const vec = (v: unknown): Vec | null => (isObj(v) && num(v.x) && num(v.y) && Math.abs(v.x) < MAX_COORD && Math.abs(v.y) < MAX_COORD ? { x: v.x, y: v.y } : null);

function shape(v: unknown, budget: { left: number }): Out<ShapeValue> {
  if (!isObj(v) || !Array.isArray(v.points)) return fail('a shape needs points: [{ x, y }, …]');
  if (v.points.length > budget.left) return fail(`too many points (at most ${MAX_POINTS.toLocaleString('en')} in all)`);
  budget.left -= v.points.length;
  const points: PathPoint[] = [];
  for (const p of v.points) {
    const at = vec(p);
    if (!at) return fail('a point is not { x, y } with finite numbers');
    const q = p as Record<string, unknown>;
    const pt: PathPoint = at;
    if (q.in !== undefined) { const h = vec(q.in); if (!h) return fail('a point’s “in” handle is not { x, y }'); pt.in = h; }
    if (q.out !== undefined) { const h = vec(q.out); if (!h) return fail('a point’s “out” handle is not { x, y }'); pt.out = h; }
    if (num(q.radius) && q.radius > 0 && q.radius < MAX_COORD) pt.radius = q.radius;
    points.push(pt);
  }
  const closed = v.closed === true;
  if (points.length < (closed ? 3 : 2)) return fail(`a ${closed ? 'closed shape needs 3' : 'line needs 2'} points or more (to delete a layer, put its id in removed)`);
  return { ok: true, value: { points, closed } };
}

/** At most this many rings in one entry's `parts` (a shape with holes or several parts). */
const MAX_RINGS = 500;

/** `parts` of a changed / added entry: rings checked like shapes. Absent: null; bad: an error. */
function rings(v: unknown, budget: { left: number }): Out<ShapeValue[]> | null {
  if (v === undefined) return null;
  if (!Array.isArray(v) || !v.length) return fail('parts must be a list of shapes (the outside first, then its holes)');
  if (v.length > MAX_RINGS) return fail(`too many parts (at most ${MAX_RINGS})`);
  const out: ShapeValue[] = [];
  for (const [k, r] of v.entries()) {
    const s = shape(r, budget);
    if (!s.ok) return fail(`parts[${k}]: ${s.error}`);
    out.push(s.value);
  }
  return { ok: true, value: out };
}

/** How a custom script takes shapes with holes or several parts (`const parts = 'each' | 'whole'`), or undefined. */
export const cleanParts = (v: unknown): 'each' | 'whole' | undefined => (v === 'each' || v === 'whole' ? v : undefined);

const COLOUR = /^(none|#[0-9a-f]{3,8}|[a-z]{3,20}|(rgb|hsl)a?\([\d\s.,%/-]{1,40}\))$/i;
function style(v: unknown): Partial<TargetStyle> | null {
  if (!isObj(v)) return null;
  const s: Partial<TargetStyle> = {};
  if (typeof v.fill === 'string' && COLOUR.test(v.fill)) s.fill = v.fill;
  if (typeof v.stroke === 'string' && COLOUR.test(v.stroke)) s.stroke = v.stroke;
  if (num(v.strokeWidth) && v.strokeWidth >= 0 && v.strokeWidth <= 1000) s.strokeWidth = v.strokeWidth;
  return Object.keys(s).length ? s : null;
}

/**
 * A script's result, rebuilt from what it sent: only targets it was given may be changed,
 * removed, restyled or copied from. Null / undefined means "nothing to change".
 */
export function cleanResult(raw: unknown, targetIds: Set<string>): Out<PolishResult> {
  if (raw === null || raw === undefined) return { ok: true, value: { changed: [], removed: [], added: [] } };
  if (!isObj(raw)) return fail('run() must return an object like { changed: [], removed: [], added: [] } (h.result() makes one).');
  const budget = { left: MAX_POINTS };
  const out: PolishResult = { changed: [], removed: [], added: [] };
  const list = (k: string): unknown[] | null => (raw[k] === undefined ? [] : Array.isArray(raw[k]) ? (raw[k] as unknown[]) : null);
  const changed = list('changed'), removed = list('removed'), added = list('added'), restyled = list('restyled');
  if (!changed || !removed || !added || !restyled) return fail('changed, removed, added and restyled must be lists.');
  for (const [i, c] of changed.entries()) {
    if (!isObj(c) || typeof c.id !== 'string' || !targetIds.has(c.id)) return fail(`changed[${i}]: the id is not one of input.targets.`);
    // With parts (a shape with holes or several parts), shape is its first part.
    const ps = rings(c.parts, budget);
    if (ps && !ps.ok) return fail(`changed[${i}]: ${ps.error}.`);
    if (ps?.ok) { out.changed.push(ps.value.length > 1 ? { id: c.id, shape: ps.value[0], parts: ps.value } : { id: c.id, shape: ps.value[0] }); continue; }
    const s = shape(c.shape, budget);
    if (!s.ok) return fail(`changed[${i}]: ${s.error}.`);
    out.changed.push({ id: c.id, shape: s.value });
  }
  for (const [i, id] of removed.entries()) {
    if (typeof id !== 'string' || !targetIds.has(id)) return fail(`removed[${i}]: not an id from input.targets.`);
    out.removed.push(id);
  }
  for (const [i, a] of added.entries()) {
    if (!isObj(a)) return fail(`added[${i}]: must be an object like { shape, style }.`);
    if (a.from !== undefined && (typeof a.from !== 'string' || !targetIds.has(a.from))) return fail(`added[${i}]: “from” must be an id from input.targets (the new shape looks like it), or left out.`);
    const ps = rings(a.parts, budget);
    if (ps && !ps.ok) return fail(`added[${i}]: ${ps.error}.`);
    const s = ps?.ok ? { ok: true as const, value: ps.value[0] } : shape(a.shape, budget);
    if (!s.ok) return fail(`added[${i}]: ${s.error}.`);
    const st = style(a.style);
    const group = str(a.group, 40);
    const parts = ps?.ok && ps.value.length > 1 ? { parts: ps.value } : {};
    out.added.push({ ...(typeof a.from === 'string' ? { from: a.from } : {}), shape: s.value, ...parts, ...(st ? { style: st } : {}), ...(group ? { group } : {}) });
  }
  const rs: { id: string; style: Partial<TargetStyle> }[] = [];
  for (const [i, r] of restyled.entries()) {
    if (!isObj(r) || typeof r.id !== 'string' || !targetIds.has(r.id)) return fail(`restyled[${i}]: the id is not one of input.targets.`);
    const st = style(r.style);
    if (st) rs.push({ id: r.id, style: st });
  }
  if (rs.length) out.restyled = rs;
  const note = str(raw.note, 200);
  if (note) out.note = note;
  return { ok: true, value: out };
}

// ---------- Script files ----------

/** `kind`: 'motion' for a custom motion script (missing: a polish script, as older files). */
export interface CustomScriptFile { name: string; tip: string; code: string; kind?: 'motion' }
const FILE_TAG = 'menagori-script';

export function scriptToFile(s: CustomScriptFile): string {
  return JSON.stringify({ [FILE_TAG]: 1, ...(s.kind === 'motion' ? { kind: 'motion' } : {}), name: s.name, tip: s.tip, code: s.code }, null, 2);
}

/** A script read from a .menagori-script.json, or null when the text is not one. */
export function scriptFromFile(text: string): CustomScriptFile | null {
  try {
    const d = JSON.parse(text);
    if (!isObj(d) || d[FILE_TAG] !== 1 || typeof d.code !== 'string' || d.code.length > MAX_CODE) return null;
    return { name: str(d.name, 60).trim() || 'Imported script', tip: str(d.tip, 200), code: d.code, ...(d.kind === 'motion' ? { kind: 'motion' as const } : {}) };
  } catch {
    return null;
  }
}
