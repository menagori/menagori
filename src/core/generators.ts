// Generators: stored settings that write keys (physics, pins, look at, hold, springs, skins).
//
// Everything stays keyframes: a generator's result is written into `node.tracks`, which every
// renderer, export and FoxPack reads as usual. What the user made by hand is kept under it in
// `node.driven[prop].input`, so it stays editable, and turning the generator off or deleting it
// gives it back exactly.
//
// Editing works on the hand keys without any action knowing about generators: the store's
// `edit()` calls `toInputView` before the edit (every driven track shows its input), and
// `fromInputView` after it (what the edit left becomes the input, and the generators run again).
// Undo snapshots, autosave, exports and FoxPack only ever see the results.

import { walk } from './tree';
import type { Generator, GeneratorKind, Keyframe, PropName, Project, SceneNode } from './types';

/** One property a generator writes. */
export interface GenTarget { nodeId: string; prop: PropName }
export interface GenOutput extends GenTarget { keys: Keyframe[] }

export interface GeneratorImpl {
  kind: GeneratorKind;
  /** Run order between kinds (lower first): what others follow runs first. */
  rank: number;
  /** The properties it writes now (layers that no longer exist are left out). Empty: the generator is removed. */
  writes(project: Project, g: Generator): GenTarget[];
  /** Other layers whose motion it follows (their parents count too). For ordering and caching. */
  reads(project: Project, g: Generator): string[];
  /**
   * The keys it writes. `project` shows each written track as it is so far (the user's keys, or
   * what an earlier generator made of them); it must not be changed.
   */
  run(project: Project, g: Generator): GenOutput[];
  /** Cache key; by default the generator and every layer it reads or writes (and their parents). */
  cacheKey?(project: Project, g: Generator): string;
  /** Moves times kept in its settings when the timeline is retimed (from / to move by themselves). */
  remapTimes?(g: Generator, map: (t: number) => number): void;
  /**
   * False when it can't run on this device now (a live script whose script isn't here, or isn't
   * trusted): its props are left exactly as they are, like a kind this build doesn't know.
   */
  ready?(g: Generator): boolean;
  /**
   * For a kind whose results can come later (run elsewhere: a sandbox, a worker): take the tracks
   * it wrote in `project` as its result for the inputs they have (`view`: the project's input
   * view), so a project opened, or undo and redo, needs no run. See `seedGenerators`.
   */
  seed?(project: Project, g: Generator, view: Project): void;
}

const impls = new Map<string, GeneratorImpl>();
export function registerGenerator(impl: GeneratorImpl): void { impls.set(impl.kind, impl); }
export const generatorImpl = (kind: string) => impls.get(kind);

/** Lets every generator that answers later keep the results a project already holds (open, undo, redo). */
export function seedGenerators(project: Project): void {
  const gens = (project.generators ?? []).filter((g) => !g.off && impls.get(g.kind)?.seed);
  if (!gens.length) return;
  const view = inputView(project);
  for (const g of gens) impls.get(g.kind)!.seed!(project, g, view);
}

/** Last results per generator (not saved: after opening a file the first run computes them). */
const cache = new Map<string, { key: string; out: GenOutput[] }>();
export function clearGeneratorCache(): void { cache.clear(); }

const byId = (project: Project) => {
  const m = new Map<string, { node: SceneNode; parent: SceneNode | null; order: number }>();
  let i = 0;
  walk(project.nodes, (node, _d, parent) => { m.set(node.id, { node, parent, order: i++ }); });
  return m;
};

/** A generator this build and device can run now (its kind is known and it is ready). */
const canRun = (g: Generator): boolean => { const im = impls.get(g.kind); return !!im && im.ready?.(g) !== false; };

/**
 * A driven prop is frozen when one of its generators can't run here (a kind from a newer menagori,
 * or a live script whose script isn't on this device): it is left exactly as it is. (A generator
 * that is gone is not a reason: its props get their input back.)
 */
function frozen(by: string[], gens: Map<string, Generator>): boolean {
  return by.some((id) => { const g = gens.get(id); return !!g && !canRun(g); });
}

/** Whether a generator's props are left as they are (it can't run here). */
export const isFrozen = (g: Generator): boolean => !canRun(g);

/** Before an edit: every driven track shows the user's own keys. */
export function toInputView(project: Project): void {
  const gens = new Map((project.generators ?? []).map((g) => [g.id, g]));
  walk(project.nodes, (n) => {
    if (!n.driven) return;
    for (const [prop, d] of Object.entries(n.driven) as [PropName, NonNullable<SceneNode['driven']>[PropName]][]) {
      if (!d || frozen(d.by, gens)) continue;
      if (d.input.length) n.tracks[prop] = d.input; else delete n.tracks[prop];
    }
  });
}

/** After an edit: what the edit left is the input; the generators write their results again. */
export function fromInputView(project: Project): void {
  const gens = new Map((project.generators ?? []).map((g) => [g.id, g]));
  walk(project.nodes, (n) => {
    if (!n.driven) return;
    for (const [prop, d] of Object.entries(n.driven) as [PropName, NonNullable<SceneNode['driven']>[PropName]][]) {
      if (!d || frozen(d.by, gens)) continue;
      d.input = n.tracks[prop] ?? [];
    }
  });
  runGenerators(project);
}

/**
 * Writes every generator's result, in order. The project's driven tracks must show their input
 * (as after `fromInputView`, or a project with no generators run yet).
 */
export function runGenerators(project: Project): void {
  const nodes = byId(project);
  const all = project.generators ?? [];
  const gens = new Map(all.map((g) => [g.id, g]));
  // Who writes what now; generators with nothing left to write go.
  const targets = new Map<string, GenTarget[]>();
  for (const g of all) {
    const impl = impls.get(g.kind);
    if (!impl) continue;
    const ts = impl.writes(project, g).filter((t) => nodes.has(t.nodeId));
    targets.set(g.id, ts);
  }
  const keep = all.filter((g) => !impls.has(g.kind) || (targets.get(g.id)?.length ?? 0) > 0);
  if (keep.length !== all.length) { project.generators = keep; for (const g of all) if (!keep.includes(g)) { gens.delete(g.id); cache.delete(g.id); } }
  if (project.generators && !project.generators.length) delete project.generators;

  // Run order: by kind, then parents before children (the first layer each writes).
  const order = (project.generators ?? []).filter((g) => impls.has(g.kind)).map((g) => {
    const ts = targets.get(g.id)!;
    return { g, rank: impls.get(g.kind)!.rank, at: Math.min(...ts.map((t) => nodes.get(t.nodeId)!.order)) };
  }).sort((a, b) => a.rank - b.rank || a.at - b.at);

  // Driven entries: exactly the props written now, `by` in run order. New ones take the keys
  // there now as their input; ones no longer written get their input back.
  const want = new Map<string, Map<PropName, string[]>>();
  for (const { g } of order) for (const t of targets.get(g.id)!) {
    if (!want.has(t.nodeId)) want.set(t.nodeId, new Map());
    const m = want.get(t.nodeId)!;
    m.set(t.prop, [...(m.get(t.prop) ?? []), g.id]);
  }
  for (const [id, { node }] of nodes) {
    const w = want.get(id);
    if (node.driven) {
      for (const prop of Object.keys(node.driven) as PropName[]) {
        const d = node.driven[prop]!;
        if (frozen(d.by, gens)) continue; // a kind this build can't run: leave it
        if (!w?.has(prop)) {
          if (d.input.length) node.tracks[prop] = d.input; else delete node.tracks[prop];
          delete node.driven[prop];
        }
      }
      if (!Object.keys(node.driven).length) delete node.driven;
    }
    if (!w) continue;
    for (const [prop, by] of w) {
      node.driven ??= {};
      const d = node.driven[prop];
      if (d) d.by = by; else node.driven[prop] = { by, input: node.tracks[prop] ?? [] };
    }
  }

  // Run: each sees the tracks as the ones before it left them.
  for (const { g } of order) {
    if (g.off || !canRun(g)) continue;
    const impl = impls.get(g.kind)!;
    const key = impl.cacheKey ? impl.cacheKey(project, g) : defaultCacheKey(project, g, impl);
    const hit = cache.get(g.id);
    const out = hit && hit.key === key ? hit.out : impl.run(project, g);
    if (!hit || hit.key !== key) cache.set(g.id, { key, out });
    for (const o of out) {
      const n = nodes.get(o.nodeId)?.node;
      const d = n?.driven?.[o.prop];
      if (!n || !d?.by.includes(g.id) || frozen(d.by, gens)) continue;
      if (o.keys.length) n.tracks[o.prop] = o.keys.map((k) => ({ ...k })); else delete n.tracks[o.prop];
    }
  }
}

function defaultCacheKey(project: Project, g: Generator, im: GeneratorImpl): string {
  return JSON.stringify([g, project.fps, project.duration, layersKey(project, [...im.writes(project, g).map((t) => t.nodeId), ...im.reads(project, g)])]);
}

/** What a run depends on in these layers and their parents (each one's own values, keys and drawing). */
export function layersKey(project: Project, layerIds: string[]): string {
  const nodes = byId(project);
  const ids = new Set<string>();
  const add = (id: string) => { for (let e = nodes.get(id); e && !ids.has(e.node.id); e = e.parent ? nodes.get(e.parent.id) : undefined) ids.add(e.node.id); };
  for (const id of layerIds) add(id);
  return JSON.stringify([...ids].sort().map((id) => { const n = nodes.get(id)!.node; return [id, n.base, n.anchor, n.tracks, n.geom, n.type]; }));
}

// ---------- Editing generators (call inside edit(); the runner then tidies up) ----------

/** Adds a generator (its props become driven on the next run, keeping the keys there now). */
export function addGenerator(project: Project, g: Generator): void {
  (project.generators ??= []).push(g);
}

/** Removes a generator: the layers get their own keys back. */
export function removeGenerator(project: Project, id: string): void {
  project.generators = (project.generators ?? []).filter((g) => g.id !== id);
  cache.delete(id);
}

/** Turns a generator off or on (kept; off shows the layers' own keys). */
export function setGeneratorOff(project: Project, id: string, off: boolean): void {
  const g = project.generators?.find((x) => x.id === id);
  if (g) { if (off) g.off = true; else delete g.off; }
}

/**
 * Make editable: the result becomes ordinary keys and the generator goes. Call inside edit(),
 * where tracks show the input: this writes the result (as last run) into them.
 */
export function makeEditable(project: Project, id: string): void {
  const g = project.generators?.find((x) => x.id === id);
  if (!g) return;
  if (!canRun(g)) {
    // Its props were left as they are (the result it last made): they become the keys.
    walk(project.nodes, (n) => { for (const d of Object.values(n.driven ?? {})) if (d?.by.includes(id)) d.input = n.tracks[(Object.entries(n.driven!).find(([, x]) => x === d)![0]) as PropName] ?? []; });
    removeGenerator(project, id);
    return;
  }
  const hit = cache.get(id);
  const out = hit?.out ?? (g.off ? [] : impls.get(g.kind)?.run(project, g) ?? []);
  const nodes = byId(project);
  for (const o of out) {
    const n = nodes.get(o.nodeId)?.node;
    if (!n) continue;
    if (o.keys.length) n.tracks[o.prop] = o.keys.map((k, i) => ({ ...k, id: `${k.id}e${i}` })); else delete n.tracks[o.prop];
  }
  removeGenerator(project, id);
}

/** The keys the user edits for a prop: the input when a generator writes it. */
export function editableKeys(node: SceneNode, prop: PropName): Keyframe[] | undefined {
  const d = node.driven?.[prop];
  return d ? d.input : node.tracks[prop];
}

/** The generators writing a layer, with the props each writes. */
export function generatorsOn(project: Project, nodeId: string): { g: Generator; props: PropName[] }[] {
  let node: SceneNode | null = null;
  walk(project.nodes, (n) => { if (n.id === nodeId) node = n; });
  const driven = (node as SceneNode | null)?.driven;
  if (!driven) return [];
  const out = new Map<string, PropName[]>();
  for (const [prop, d] of Object.entries(driven) as [PropName, { by: string[] }][]) for (const id of d.by) out.set(id, [...(out.get(id) ?? []), prop]);
  return (project.generators ?? []).filter((g) => out.has(g.id)).map((g) => ({ g, props: out.get(g.id)! }));
}

// ---------- What the editing UI shows ----------

const views = new WeakMap<Project, Project>();

/**
 * The project as the user edits it: driven tracks show the user's own keys (the timeline's
 * diamonds, the graph editor, key buttons, key selection). Shares everything that isn't driven
 * and is the same object when nothing is. The canvas and exports use the project itself.
 */
export function inputView(project: Project): Project {
  const hit = views.get(project);
  if (hit) return hit;
  const gens = new Map((project.generators ?? []).map((g) => [g.id, g]));
  const fix = (list: SceneNode[]): SceneNode[] => {
    let changed = false;
    const out = list.map((n) => {
      const kids = n.children ? fix(n.children) : undefined;
      let tracks = n.tracks;
      if (n.driven) {
        tracks = { ...n.tracks };
        for (const [prop, d] of Object.entries(n.driven) as [PropName, NonNullable<SceneNode['driven']>[PropName]][]) {
          if (!d || frozen(d.by, gens)) continue;
          if (d.input.length) tracks[prop] = d.input; else delete tracks[prop];
        }
      }
      if (kids === n.children && tracks === n.tracks) return n;
      changed = true;
      return { ...n, tracks, ...(kids ? { children: kids } : {}) };
    });
    return changed ? out : list;
  };
  const nodes = fix(project.nodes);
  const view = nodes === project.nodes ? project : { ...project, nodes };
  views.set(project, view);
  return view;
}

/** Time edits (stretch, cut, trim): generators' ranges move with the timeline, like clips. */
export function remapGenerators(p: Project, map: (t: number) => number): void {
  for (const g of p.generators ?? []) {
    const r = (t: number) => Math.max(0, Math.min(p.duration, Number(map(t).toFixed(6))));
    g.from = r(g.from); g.to = Math.max(g.from, r(g.to));
    impls.get(g.kind)?.remapTimes?.(g, map);
  }
}
