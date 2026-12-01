// The Motion tool (⇧Q): what the motion scripts work on (the time lasso, the selected layers or
// the whole animation), running one (one undo step), its hover preview and the recent scripts.
// The scripts are in core/motionScripts (pure). See docs/motion-scripts.md.

import { noteMotionStep } from './motionRecording';
import { motionScript, motionValues } from '../core/motionScripts/index';
import { computeMotion, runMotionScript, writeResult } from '../core/motionScripts/run';
import { pushRecent } from '../core/polish/recipes';
import { walk } from '../core/tree';
import type { SceneNode } from '../core/types';
import { edit, getState, setUi, showToast } from './store';
import { checkMotion } from '../core/motionCheck';
import type { MotionFinding } from '../core/motionCheck';
import { loopSeamless } from './actions';

/** What the scripts work on now: layer ids and a stretch of time, or null (with why). */
export function motionScope(s = getState()): { ids: string[]; start: number; end: number } | { none: string } {
  const scope = s.toolOptions.motionScope ?? 'range';
  const D = s.project.duration;
  const play = s.playRange ?? { from: 0, to: D };
  if (scope === 'range') {
    const l = s.motionLasso;
    if (!l || !l.ids.length || l.to - l.from < 1e-4) return { none: 'Drag across layers and a stretch of time in the timeline' };
    return { ids: l.ids, start: l.from, end: l.to };
  }
  if (scope === 'selection') {
    if (!s.selectedIds.length) return { none: 'Select the layers first' };
    return { ids: [...s.selectedIds], start: play.from, end: play.to };
  }
  // The whole animation: every animated layer.
  const ids: string[] = [];
  walk(s.project.nodes, (n) => { if (Object.values(n.tracks).some((k) => k?.length)) ids.push(n.id); });
  if (!ids.length) return { none: 'Nothing is animated yet' };
  return { ids, start: 0, end: D };
}

/** The settings of a script as the user left them (defaults for the rest). */
export const motionValuesNow = (id: string) => {
  const sc = motionScript(id);
  return sc ? motionValues(sc, getState().toolOptions.motionValues?.[id]) : {};
};

export function setMotionValue(id: string, key: string, v: number | boolean | string): void {
  const o = getState().toolOptions;
  const all = { ...(o.motionValues ?? {}) };
  all[id] = { ...(all[id] ?? {}), [key]: v };
  setUi({ toolOptions: { ...o, motionValues: all }, motionPreview: null });
}

// ---------- Recent scripts (this device) ----------

const RECENT_KEY = 'velori.ui.motionRecent.v1';
let recent: string[] = [];
try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); if (Array.isArray(r)) recent = r.filter((x): x is string => typeof x === 'string'); } catch { /* none */ }
export const motionRecent = (): string[] => recent.filter((id) => !!motionScript(id));
function noteRecent(id: string) {
  recent = pushRecent(recent, id);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* storage unavailable */ }
}

// ---------- Run and preview ----------

/**
 * Runs a script on the current scope: one undo step, then a toast with what it did. `override`:
 * settings to use instead of the user's (a Motion check fix).
 */
export function runMotion(id: string, override?: Record<string, number | boolean | string>): void {
  const sc = motionScript(id);
  if (!sc) return;
  const scope = motionScope();
  if ('none' in scope) { showToast(scope.none); return; }
  const values = override ? motionValues(sc, override) : motionValuesNow(id);
  let note: string | undefined, changed = 0;
  edit((draft) => {
    const r = computeMotion(draft, sc, scope.ids, { start: scope.start, end: scope.end }, values);
    note = r.result.note;
    changed = r.changed.length;
    writeResult(draft, r.result);
  }, { label: sc.name, only: scope.ids, meta: { kind: 'motion', steps: [{ script: id, values }] } });
  if (changed) noteMotionStep({ script: id, values }, scope.ids);
  setUi({ motionLast: id, motionPreview: null });
  noteRecent(id);
  showToast(changed ? note ?? sc.name : note ?? 'Nothing changed');
}

/** The layer tree with only the layers in `keep` (and the groups they are in). */
function pruned(nodes: SceneNode[], keep: Set<string>): SceneNode[] {
  const out: SceneNode[] = [];
  for (const n of nodes) {
    if (keep.has(n.id)) out.push(n);
    else if (n.children?.length) { const c = pruned(n.children, keep); if (c.length) out.push({ ...n, children: c }); }
  }
  return out;
}

/** Shows (or clears, with null) what a script would do: ghosts of the changed layers at a few moments. */
export function previewMotion(id: string | null): void {
  if (!id) { if (getState().motionPreview) setUi({ motionPreview: null }); return; }
  const sc = motionScript(id);
  const scope = motionScope();
  if (!sc || 'none' in scope) { setUi({ motionPreview: null }); return; }
  const s = getState();
  const r = runMotionScript(s.project, sc, scope.ids, { start: scope.start, end: scope.end }, motionValuesNow(id));
  if (!r.changed.length) { setUi({ motionPreview: { nodes: [], times: [], note: r.result.note } }); return; }
  setUi({ motionPreview: { nodes: pruned(r.project.nodes, new Set(r.changed)), times: previewTimes(r.result.set, scope.start, scope.end, s.project.fps), note: r.result.note } });
}

/**
 * The moments to show ghosts at: where the script put keys inside the range (an overshoot's
 * peak, a stagger's new start), filled up with even steps, at most 12, at least a frame apart.
 */
function previewTimes(set: { keys: { time: number }[] }[], start: number, end: number, fps: number): number[] {
  const MAX = 12, span = end - start;
  const keyed = [...new Set(set.flatMap((x) => x.keys.map((k) => k.time)).filter((t) => t > start + 1e-6 && t < end - 1e-6))].sort((a, b) => a - b);
  const even = Array.from({ length: 6 }, (_, i) => start + (span * (i + 0.5)) / 6);
  const pick = keyed.length > MAX - 4 ? keyed.filter((_, i) => i % Math.ceil(keyed.length / (MAX - 4)) === 0) : keyed;
  const out: number[] = [];
  for (const t of [...pick, ...even].sort((a, b) => a - b)) if (!out.length || t - out[out.length - 1] >= 1 / fps) out.push(t);
  return out.slice(0, MAX);
}


/** For the tool's bar: how many layers and which stretch the scripts will work on, in words. */
export function motionScopeText(): string {
  const sc = motionScope();
  if ('none' in sc) return sc.none;
  const n = sc.ids.length;
  return `${n} layer${n === 1 ? '' : 's'}, ${sc.start.toFixed(2)}–${sc.end.toFixed(2)} s`;
}


// ---------- Motion check ----------

/** Checks the animation and opens the list of findings at `at` (screen px). */
export function openMotionCheck(at: { left: number; top: number }): void {
  const s = getState();
  const findings = checkMotion(s.project, { loops: s.loop });
  setUi({ motionCheck: { findings, ...at }, motionMenu: null, motionPreview: null });
}

/** Checks again (after a fix), keeping the list where it is. */
function recheck(): void {
  const s = getState();
  if (s.motionCheck) setUi({ motionCheck: { ...s.motionCheck, findings: checkMotion(s.project, { loops: s.loop }) } });
}

/** Shows what a finding is about: its layers selected, its stretch marked, the playhead on it. */
export function showFinding(f: MotionFinding): void {
  const o = getState().toolOptions;
  setUi({ selectedId: f.ids[0], selectedIds: [...f.ids], motionLasso: { ids: [...f.ids], from: f.start, to: f.end }, toolOptions: { ...o, motionScope: 'range' }, time: f.start, playing: false });
}

/** Runs a finding's fix on exactly its layers and stretch of time (one undo step), then checks again. */
export function fixFinding(f: MotionFinding): void {
  if (!f.fix) return;
  if ('action' in f.fix) { loopSeamless(f.ids); recheck(); return; }
  showFinding(f);
  runMotion(f.fix.script, f.fix.values ?? {});
  recheck();
}
