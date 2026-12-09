// Live scripts (motion plan, Phase 8): a motion script kept on layers as a generator. It runs again
// whenever what it reads changes (the layers' own keys, their parents, its settings, its code), and
// what it returns is written as ordinary keys over the layers' own (core/generators.ts), so every
// export still only sees keys. See docs/motion-scripts.md → Live scripts.
//
// Built-in scripts run at once. Custom scripts run in the sandbox, which answers later: `run` asks
// for a run (`setLiveRequester`, set by state/liveScripts.ts) and meanwhile gives the last result
// it has. When the answer comes, `putLiveResult` keeps it and the editor runs the generators again,
// which now find it. Results are kept per input (a few per generator), so undo and redo find theirs.

import { layersKey, registerGenerator, seedGenerators } from './generators';
import type { GenOutput } from './generators';
import { layerBoxes } from './contentBox';
import { motionScript, motionValues } from './motionScripts/index';
import { motionInput } from './motionScripts/run';
import { toSandboxInput } from './motionScripts/validate';
import type { SandboxMotionInput } from './motionScripts/validate';
import { checkCode } from './polish/validate';
import { sortKeys } from './interpolate';
import { lookupNode } from './tree';
import { hashText } from './versions';
import type { Generator, Keyframe, Project, PropName } from './types';

export const LIVE_KIND = 'script' as const;

export interface LiveSettings {
  /** The motion script's id (built-in or the user's own). */
  script: string;
  /** Its name when added, for when the script isn't on this device. */
  name: string;
  /** The layers it works on. */
  layers: string[];
  /** The properties it writes on each of `layers` (what it set when added, and anything it sets later). */
  props: PropName[];
  /**
   * Tracks it writes on other layers (inside its layers: a walk cycle turns the figure's bones),
   * as { id, prop }; kept the same way.
   */
  more?: { id: string; prop: PropName }[];
  /** Its settings, by key (the script's defaults fill the rest). */
  values: Record<string, number | boolean | string>;
}

export const liveSettings = (g: Generator): LiveSettings => {
  const s = g.settings as Partial<LiveSettings>;
  return { script: s.script ?? '', name: s.name ?? 'Script', layers: s.layers ?? [], props: s.props ?? [], values: s.values ?? {}, ...(s.more?.length ? { more: s.more } : {}) };
};

/** Every { id, prop } it writes: its layers' props, then the tracks on other layers. */
export function liveWrites(s: LiveSettings): { id: string; prop: PropName }[] {
  const out = s.layers.flatMap((id) => s.props.map((prop) => ({ id, prop })));
  for (const w of s.more ?? []) if (!out.some((o) => o.id === w.id && o.prop === w.prop)) out.push(w);
  return out;
}

/** The settings with what a run set added to what it writes (unchanged when nothing is new). */
export function withWrites(s: LiveSettings, set: LiveSet): LiveSettings {
  const props = [...s.props], more = [...(s.more ?? [])];
  for (const x of set) {
    if (s.layers.includes(x.id)) { if (!props.includes(x.prop)) props.push(x.prop); }
    else if (!more.some((m) => m.id === x.id && m.prop === x.prop)) more.push({ id: x.id, prop: x.prop });
  }
  return { ...s, props, ...(more.length ? { more } : {}) };
}

/** The tracks a run sets: { layer, prop, keys }. */
export type LiveSet = { id: string; prop: PropName; keys: Keyframe[] }[];

/** What the editor's sandbox runner gets: the script, its input as plain data, and what its result may touch. */
export interface LiveRequest {
  genId: string;
  key: string;
  scriptId: string;
  code: string;
  input: SandboxMotionInput;
  check: { range: { start: number; end: number }; fps: number; targets: { id: string }[] };
}

let requester: ((r: LiveRequest) => void) | null = null;
/** Who runs custom scripts (the editor's sandbox). Without one, custom live scripts keep their last result. */
export function setLiveRequester(fn: ((r: LiveRequest) => void) | null): void { requester = fn; }

/** Results per generator, oldest first: by input key, with the error of a failed run. */
type Entry = { key: string; set: LiveSet; error?: { error: string; line?: number } };
const results = new Map<string, Entry[]>();
const KEEP = 8;
let seq = 0;
const seqOf = new Map<string, number>();

function remember(genId: string, e: Entry): void {
  const list = (results.get(genId) ?? []).filter((x) => x.key !== e.key);
  list.push(e);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  results.set(genId, list);
  seqOf.set(genId, ++seq);
}

/** The latest good result's tracks (what is shown while a run is under way). */
const lastSet = (genId: string): LiveSet => {
  const list = results.get(genId) ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].error) return list[i].set;
  return [];
};

/**
 * A run's answer: the tracks it set (checked), or why it failed (the last good result stays). Then
 * run the generators again (`refreshGenerators` in the store).
 */
export function putLiveResult(genId: string, key: string, set: LiveSet | null, error?: { error: string; line?: number }): void {
  remember(genId, set ? { key, set } : { key, set: lastSet(genId), error });
}

/** The latest run's error, if it failed. */
export function liveError(genId: string): { error: string; line?: number } | undefined {
  const list = results.get(genId);
  return list?.[list.length - 1]?.error;
}

/** Whether the result for these inputs is there (else a run is under way or yet to be asked for). */
export const liveHas = (genId: string, key: string): boolean => !!results.get(genId)?.some((e) => e.key === key);

/** Forgets every result (tests). */
export function clearLiveResults(): void { results.clear(); seqOf.clear(); }

/** The script a live script runs, if it is on this device. */
export const liveScriptOf = (g: Generator) => motionScript(liveSettings(g).script);

/** Everything a run depends on: the script (its code), its range and settings, and the layers it works on. */
export function liveKey(project: Project, g: Generator): string {
  const s = liveSettings(g), sc = motionScript(s.script);
  const code = sc?.custom ? hashText(sc.custom.code) : sc ? 'built-in' : 'none';
  return JSON.stringify([s.script, code, g.from, g.to, sc ? motionValues(sc, s.values) : s.values, s.layers, project.fps, project.duration, layersKey(project, [...s.layers, ...(s.more ?? []).map((m) => m.id)])]);
}

const range = (g: Generator) => ({ start: g.from, end: g.to });

/** The keys it writes: what the result set for each of its layers and props, the track as it is for the rest. */
function outputs(project: Project, s: LiveSettings, set: LiveSet): GenOutput[] {
  const out: GenOutput[] = [];
  for (const { id, prop } of liveWrites(s)) {
    const n = lookupNode(project.nodes, id);
    if (!n) continue;
    const mine = [...set].reverse().find((x) => x.id === id && x.prop === prop);
    const keys = mine ? sortKeys(mine.keys.filter((k) => Number.isFinite(k.time)).map((k) => ({ ...k, time: Number(k.time.toFixed(6)) }))) : n.tracks[prop] ?? [];
    out.push({ nodeId: id, prop, keys });
  }
  return out;
}

registerGenerator({
  kind: LIVE_KIND,
  // After everything else: it sees what physics, constraints, springs and bends made.
  rank: 6,
  writes: (project, g) => liveWrites(liveSettings(g)).filter((w) => !!lookupNode(project.nodes, w.id)).map((w) => ({ nodeId: w.id, prop: w.prop })),
  reads: () => [],
  seed: (project, g, view) => seed(project, g, view),
  ready: (g) => { const sc = liveScriptOf(g); return !!sc && (!sc.custom || sc.custom.approved); },
  cacheKey: (project, g) => {
    const sc = liveScriptOf(g), key = liveKey(project, g);
    // A custom script's result not there yet: the key says which result is shown meanwhile, so
    // a newer one (even for older inputs) is picked up when it comes.
    return sc?.custom && !liveHas(g.id, key) ? `${key}#waiting${seqOf.get(g.id) ?? 0}` : key;
  },
  run: (project, g) => {
    const s = liveSettings(g), sc = motionScript(s.script);
    if (!sc) return outputs(project, s, []);
    const values = motionValues(sc, s.values);
    if (!sc.custom) {
      const input = motionInput(project, s.layers, range(g), values);
      return outputs(project, s, sc.run(input).set as LiveSet);
    }
    const key = liveKey(project, g);
    const hit = results.get(g.id)?.find((e) => e.key === key);
    if (hit) return outputs(project, s, hit.set);
    const bad = checkCode(sc.custom.code);
    if (bad) { putLiveResult(g.id, key, null, { error: bad }); return outputs(project, s, lastSet(g.id)); }
    if (requester) {
      const input = motionInput(project, s.layers, range(g), values);
      requester({ genId: g.id, key, scriptId: sc.id, code: sc.custom.code, input: toSandboxInput(input, layerBoxes(project, input.range.start)), check: { range: input.range, fps: input.fps, targets: input.targets.map((t) => ({ id: t.id })) } });
    }
    return outputs(project, s, lastSet(g.id));
  },
});

/**
 * Keeps the results a project already holds (opened from a file, or undo / redo): a custom live
 * script's written tracks are the result for the inputs they have, so nothing runs again until
 * something changes. (Through `seedGenerators`, which every kind that answers later shares.)
 */
export const seedLive = (project: Project): void => seedGenerators(project);

function seed(project: Project, g: Generator, view: Project): void {
  if (!liveScriptOf(g)?.custom) return;
  const key = liveKey(view, g);
  if (liveHas(g.id, key)) return;
  const set: LiveSet = [];
  for (const { id, prop } of liveWrites(liveSettings(g))) {
    const n = lookupNode(project.nodes, id);
    if (n) set.push({ id, prop, keys: (n.tracks[prop] ?? []).map((k) => ({ ...k })) });
  }
  remember(g.id, { key, set });
}
