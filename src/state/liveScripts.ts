// Live scripts in the editor: Keep live (the Motion menu), Properties → Live scripts, and the
// runner that answers core/liveScripts.ts's requests in the sandbox. See docs/motion-scripts.md →
// Live scripts.

import { edit, getState, refreshGenerators, setUi, showToast } from './store';
import { motionScope, motionValuesNow, runMotionOn } from './motion';
import { runInSandbox } from './scriptSandbox';
import { newId } from '../core/ids';
import { addGenerator, inputView, makeEditable, removeGenerator, setGeneratorOff } from '../core/generators';
import { LIVE_KIND, liveHas, liveKey, liveSettings, putLiveResult, seedLive, liveWrites, setLiveRequester, withWrites } from '../core/liveScripts';
import type { LiveRequest, LiveSet, LiveSettings } from '../core/liveScripts';
import { motionScript } from '../core/motionScripts/index';
import { cleanMotionResult } from '../core/motionScripts/validate';
import type { Generator, Project } from '../core/types';

/** How long one run of a live script may take (ms). */
export const LIVE_LIMIT = 3000;

// ---------- The runner ----------

/** Per live script: the input being run now, and the newest one waiting (older waiting ones are dropped). */
const running = new Map<string, string>();
const waiting = new Map<string, LiveRequest>();
let settledWaiters: (() => void)[] = [];

function request(req: LiveRequest): void {
  if (liveHas(req.genId, req.key) || running.get(req.genId) === req.key) return;
  if (running.has(req.genId)) { waiting.set(req.genId, req); return; }
  void go(req);
}

async function go(req: LiveRequest): Promise<void> {
  running.set(req.genId, req.key);
  const r = await runInSandbox<unknown>(req.scriptId, req.code, req.input, LIVE_LIMIT, 'motion');
  let set: LiveSet | null = null;
  if (!r.ok) putLiveResult(req.genId, req.key, null, { error: r.error, line: r.line });
  else {
    const clean = cleanMotionResult(r.value, req.check);
    if (!clean.ok) putLiveResult(req.genId, req.key, null, { error: clean.error });
    else { set = clean.value.set as LiveSet; putLiveResult(req.genId, req.key, set); }
  }
  running.delete(req.genId);
  const next = waiting.get(req.genId);
  waiting.delete(req.genId);
  if (next && !liveHas(next.genId, next.key)) void go(next);
  // Written now: with any props it sets for the first time added to what it writes.
  refreshGenerators((p) => {
    const g = p.generators?.find((x) => x.id === req.genId);
    if (!g || !set) return;
    const s = liveSettings(g), next = withWrites(s, set);
    if (JSON.stringify(next) !== JSON.stringify(s)) g.settings = { ...g.settings, ...next };
  });
  if (!running.size) { const w = settledWaiters; settledWaiters = []; for (const f of w) f(); }
}

setLiveRequester(request);

/** Resolves when no live script is running (exports wait for this, so they get the latest keys). */
export function liveSettled(): Promise<void> {
  if (!running.size) return Promise.resolve();
  return new Promise((ok) => settledWaiters.push(ok));
}

/** A custom script changed (edited, trusted, added or deleted): live scripts using it run again. */
export function scriptsChanged(): void {
  const p = getState().project;
  if (!p.generators?.some((g) => g.kind === LIVE_KIND)) return;
  seedLive(p);
  refreshGenerators();
}

// ---------- Commands ----------

/** The live scripts working on a layer (one of its layers, or a layer it writes, like a figure's bones). */
export const liveOn = (p: Project, id: string): Generator[] => (p.generators ?? []).filter((g) => g.kind === LIVE_KIND && (liveSettings(g).layers.includes(id) || liveWrites(liveSettings(g)).some((w) => w.id === id)));

/**
 * Keep live: runs the script on the Motion tool's scope once, then keeps it on those layers as a
 * generator, so it runs again whenever their keys change. One undo step.
 */
export async function keepLive(id: string): Promise<void> {
  const sc = motionScript(id);
  if (!sc) return;
  if (sc.custom && !sc.custom.approved) { setUi({ scriptEditor: sc.id, motionMenu: null }); showToast('This script came from someone else: read it, then press Trust.'); return; }
  const scope = motionScope();
  if ('none' in scope) { showToast(scope.none); return; }
  const s = getState(), view = inputView(s.project), values = motionValuesNow(id);
  const r = await runMotionOn(view, sc, scope.ids, { start: scope.start, end: scope.end }, values);
  if (!r.ok) { showToast(`${sc.name}: ${r.line ? `line ${r.line}: ` : ''}${r.error}`, 'error', sc.custom ? { label: 'Edit script', run: () => setUi({ scriptEditor: sc.id, motionMenu: null }) } : undefined); return; }
  if (getState().project !== s.project) { showToast(`${sc.name}: the animation changed while it ran. Try again.`); return; }
  if (!r.result.set.length) { showToast(`${sc.name} changes nothing here yet, so there is nothing to keep live.`); return; }
  const settings: LiveSettings = withWrites({ script: sc.id, name: sc.name, layers: [...scope.ids], props: [], values }, r.result.set as LiveSet);
  const g: Generator = { id: newId('live'), kind: LIVE_KIND, label: `${sc.name} (live)`, from: scope.start, to: scope.end, settings: settings as unknown as Record<string, unknown> };
  // Its first result is the run just made: no second run.
  if (sc.custom) putLiveResult(g.id, liveKey(view, g), r.result.set as LiveSet);
  edit((p) => addGenerator(p, g), { label: `Keep ${sc.name} live` });
  setUi({ motionMenu: null, motionPreview: null, selectedId: scope.ids[0], selectedIds: [...scope.ids] });
  showToast(`${sc.name} is live: change the keys and it runs again. Properties → Live scripts has its settings.`);
}

function change(id: string, fn: (g: Generator, s: LiveSettings) => void, history = true): void {
  edit((p) => { const g = p.generators?.find((x) => x.id === id); if (g) fn(g, liveSettings(g)); }, { history });
}

/** A setting of a live script (it runs again). */
export function setLiveValue(id: string, key: string, v: number | boolean | string): void {
  change(id, (g, s) => { g.settings = { ...g.settings, values: { ...s.values, [key]: v } }; });
}

/** Its stretch of time. */
export function setLiveRange(id: string, patch: { from?: number; to?: number }, history = true): void {
  change(id, (g) => {
    const D = getState().project.duration;
    const from = Math.max(0, Math.min(D, patch.from ?? g.from)), to = Math.max(0, Math.min(D, patch.to ?? g.to));
    g.from = Math.min(from, to); g.to = Math.max(from, to);
  }, history);
}

export function setLiveOff(id: string, off: boolean): void { edit((p) => setGeneratorOff(p, id, off)); }
/** Its result becomes ordinary keys; the live script goes. */
export function makeLiveEditable(id: string): void { edit((p) => makeEditable(p, id), { label: 'Made a live script\'s keys editable' }); }
/** Removes it: the layers get their own keys back. */
export function removeLive(id: string): void { edit((p) => removeGenerator(p, id), { label: 'Removed a live script' }); }
