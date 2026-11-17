// FoxPack's editor state: the open scene, what is selected, the playhead, the loaded assets,
// undo / redo, and autosave of scenes to the browser's database (next to Keyfox's projects).

import { useSyncExternalStore } from 'react';
import { listLibrary, loadFromLibrary } from '../state/library';
import type { ProjectMeta } from '../state/library';
import { idbAll, idbDelete, idbPut } from '../state/imageStore';
import { newInstance, newScene, propAt } from '../core/scene';
import type { CameraProp, InstanceProp, Scene } from '../core/scene';
import type { Keyframe, Project } from '../core/types';
import { newId } from '../core/ids';
import { migrateLookToEffects } from './effects';

export interface FPState {
  scene: Scene;
  scenes: { id: string; name: string }[];
  /** An instance id, 'camera', 'look', 'effects', or null (the scene itself). */
  selected: string | null;
  time: number;
  playing: boolean;
  library: ProjectMeta[];
  assets: Map<string, Project>;
  /** Bumped when assets reload, so views redraw. */
  assetsVersion: number;
  /** Effects that did not compile in the last preview: effect id → message. */
  effectErrors: Record<string, string>;
}

let state: FPState = { scene: newScene(), scenes: [], selected: null, time: 0, playing: false, library: [], assets: new Map(), assetsVersion: 0, effectErrors: {} };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const getFP = () => state;
export const useFP = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
export function setFP(patch: Partial<FPState>): void { state = { ...state, ...patch }; emit(); }

// ---------- editing with undo ----------

let past: Scene[] = [];
let future: Scene[] = [];
let gestureOpen = false;

/** Changes the scene (on a copy). history false: part of a drag (see beginGesture). */
export function editScene(fn: (s: Scene) => void, history = true): void {
  const next = structuredClone(state.scene);
  fn(next);
  if (history && !gestureOpen) { past.push(state.scene); if (past.length > 200) past.shift(); future = []; }
  state = { ...state, scene: next };
  emit();
  scheduleSave();
}
/** A drag is one undo step: call this once when it starts. */
export function beginGesture(): void { past.push(state.scene); future = []; gestureOpen = true; }
export function endGesture(): void { gestureOpen = false; }
export function undo(): void { const p = past.pop(); if (!p) return; future.push(state.scene); state = { ...state, scene: p }; emit(); scheduleSave(); }
export function redo(): void { const f = future.pop(); if (!f) return; past.push(state.scene); state = { ...state, scene: f }; emit(); scheduleSave(); }

// ---------- values with keyframes (same rule as Keyfox: once a value has keys, changing it keys it at the playhead) ----------

type Keyed<P extends string> = { base: Record<P, number>; tracks: Partial<Record<P, Keyframe[]>> };

function keyAtTime(keys: Keyframe[] | undefined, t: number): Keyframe | undefined { return keys?.find((k) => Math.abs(k.time - t) < 1e-4); }

export function setValue<P extends string>(o: Keyed<P>, p: P, v: number, t: number): void {
  const keys = o.tracks[p];
  if (!keys?.length) { o.base[p] = v; return; }
  const k = keyAtTime(keys, t);
  if (k) k.value = v;
  else { keys.push({ id: newId('k'), time: Number(t.toFixed(6)), value: v, easing: 'easeInOut' }); keys.sort((a, b) => a.time - b.time); }
}

export function toggleKey<P extends string>(o: Keyed<P>, p: P, t: number): void {
  const keys = o.tracks[p] ?? [];
  const k = keyAtTime(keys, t);
  if (k) {
    const rest = keys.filter((x) => x !== k);
    if (rest.length) o.tracks[p] = rest;
    else { o.base[p] = k.value as number; delete o.tracks[p]; }
    return;
  }
  const v = propAt(o, p, t);
  o.tracks[p] = [...keys, { id: newId('k'), time: Number(t.toFixed(6)), value: v, easing: 'easeInOut' as const }].sort((a, b) => a.time - b.time);
}
export const hasKeyAt = <P extends string>(o: Keyed<P>, p: P, t: number) => !!keyAtTime(o.tracks[p], t);

export function setInstanceValue(id: string, p: InstanceProp, v: number, history = true): void {
  editScene((s) => { const i = s.instances.find((x) => x.id === id); if (i) setValue(i, p, v, state.time); }, history);
}
export function setCameraValue(p: CameraProp, v: number, history = true): void {
  editScene((s) => setValue(s.camera, p, v, state.time), history);
}

// ---------- assets ----------

/** Reads the library and loads every asset the scene uses (again, so changes made in Keyfox show up). */
export async function refreshAssets(): Promise<void> {
  const library = await listLibrary().catch(() => [] as ProjectMeta[]);
  const ids = new Set([...state.scene.instances.map((i) => i.asset), ...library.map((m) => m.id)]);
  const assets = new Map<string, Project>();
  await Promise.all([...ids].map(async (id) => { const p = await loadFromLibrary(id).catch(() => null); if (p) assets.set(id, p); }));
  setFP({ library, assets, assetsVersion: state.assetsVersion + 1 });
}

export function addInstance(assetId: string): void {
  const a = state.assets.get(assetId);
  if (!a) return;
  const inst = newInstance(state.scene, a, assetId);
  if (a.clips?.length) inst.clip = a.clips[0].id;
  editScene((s) => { s.instances.push(inst); });
  setFP({ selected: inst.id });
}

export function removeSelected(): void {
  const id = state.selected;
  if (!id || id === 'camera' || id === 'look' || id === 'effects') return;
  editScene((s) => { s.instances = s.instances.filter((i) => i.id !== id); });
  setFP({ selected: null });
}

// ---------- scenes in the database ----------

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveScene(); }, 400);
}
async function saveScene(): Promise<void> {
  const s = state.scene;
  await idbPut('scenes', s.id, s).catch(() => {});
  localStorage.setItem('foxpack.current', s.id);
  if (!state.scenes.some((x) => x.id === s.id && x.name === s.name)) await listScenes();
}
export async function listScenes(): Promise<void> {
  const all = await idbAll<Scene>('scenes').catch(() => [] as Scene[]);
  setFP({ scenes: all.map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)) });
}
export async function openScene(id: string): Promise<void> {
  const all = await idbAll<Scene>('scenes').catch(() => [] as Scene[]);
  const s = all.find((x) => x.id === id);
  if (!s) return;
  past = []; future = [];
  // Scenes saved before effects kept grading in the Look: it becomes effects.
  const moved = migrateLookToEffects(s);
  setFP({ scene: s, selected: null, time: 0, playing: false });
  if (moved) scheduleSave();
  localStorage.setItem('foxpack.current', s.id);
  await refreshAssets();
}
export function createScene(): void {
  past = []; future = [];
  const s = newScene(`Scene ${state.scenes.length + 1}`);
  setFP({ scene: s, selected: null, time: 0, playing: false });
  scheduleSave();
}
export async function deleteScene(): Promise<void> {
  await idbDelete('scenes', state.scene.id).catch(() => {});
  await listScenes();
  const next = state.scenes[0];
  if (next) await openScene(next.id); else createScene();
}

/** Opens the last scene (or a new one) and loads the library. */
export async function startFoxPack(): Promise<void> {
  await listScenes();
  const last = localStorage.getItem('foxpack.current');
  if (last && state.scenes.some((s) => s.id === last)) await openScene(last);
  else if (state.scenes[0]) await openScene(state.scenes[0].id);
  else { createScene(); await refreshAssets(); }
}
