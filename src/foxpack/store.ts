// FoxPack's editor state: the open scene, what is selected, the playhead, the loaded assets,
// undo / redo, and autosave of scenes to the browser's database (next to Keyfox's projects).

import { useSyncExternalStore } from 'react';
import { listLibrary, loadFromLibrary, saveToLibrary } from '../state/library';
import { BUNDLE_EXTENSION, makeBundle, parseBundle, planImport, serializeBundle } from '../core/bundle';
import { staticSvg } from '../core/svgExport';
import type { ProjectMeta } from '../state/library';
import { idbAll, idbDelete, idbPut } from '../state/imageStore';
import { newInstance, newScene, newShot, propAt, sequenceAt } from '../core/scene';
import type { Camera, CameraProp, InstanceProp, Scene } from '../core/scene';
import type { EasingName, Keyframe, Project } from '../core/types';
import { newId } from '../core/ids';
import { migrateLookToEffects } from './effects';
import { addMediaFile, getMedia, putMedia } from './audio';
import type { SoundClip } from '../core/sound';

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
  /** The shot whose camera is in use (shown and edited); null = the scene camera. */
  shot: string | null;
  /** Watching the edit: the sequence playhead (seconds). null = editing the scene in scene time. */
  seq: number | null;
  /** The preview: through the camera, or pulled back to show (and move) the camera's frame. */
  view: 'camera' | 'overview';
}

let state: FPState = { scene: newScene(), scenes: [], selected: null, time: 0, playing: false, library: [], assets: new Map(), assetsVersion: 0, effectErrors: {}, shot: null, seq: null, view: 'camera' };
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
/** The camera in use: the active shot's, or the scene's. */
export function activeCamera(s: Scene, shot = state.shot): Camera {
  return (shot && s.shots?.find((x) => x.id === shot)?.camera) || s.camera;
}
export function setCameraValue(p: CameraProp, v: number, history = true): void {
  editScene((s) => setValue(activeCamera(s), p, v, state.time), history);
}

// ---------- shots ----------

/** A new shot from the playhead (2 s, or to the end), starting with the camera in use. */
export function addShot(): void {
  const s0 = state.scene;
  const from = Math.min(state.time, Math.max(0, s0.duration - 0.5));
  const to = Math.min(s0.duration, from + 2);
  const sh = newShot(s0, Number(from.toFixed(3)), Number(to.toFixed(3)), activeCamera(s0));
  editScene((s) => { (s.shots ??= []).push(sh); });
  setFP({ shot: sh.id, time: sh.from, seq: null, selected: 'shots' });
}
export function removeShot(id: string): void {
  editScene((s) => { s.shots = s.shots?.filter((x) => x.id !== id); if (!s.shots?.length) delete s.shots; });
  if (state.shot === id) setFP({ shot: null });
  if (!state.scene.shots?.length) setFP({ seq: null });
}
export function moveShot(id: string, by: number): void {
  editScene((s) => {
    const l = s.shots ?? [], i = l.findIndex((x) => x.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
  });
}
/** Look through a shot's camera (null: the scene camera); the playhead goes into its time. */
export function lookThroughShot(id: string | null): void {
  const sh = id ? state.scene.shots?.find((x) => x.id === id) : undefined;
  const time = sh && (state.time < sh.from || state.time > sh.to) ? sh.from : state.time;
  setFP({ shot: sh ? sh.id : null, time, seq: null });
}
/** Moves the sequence playhead: the scene time and the shot follow. */
export function setSeq(T: number): void {
  const m = sequenceAt(state.scene, T);
  setFP({ seq: T, time: m.t, shot: m.shot?.id ?? null });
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
  if (!id || id === 'camera' || id === 'look' || id === 'effects' || id === 'shots' || id === 'sounds') return;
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
  setFP({ scene: s, selected: null, time: 0, playing: false, shot: null, seq: null });
  if (moved) scheduleSave();
  localStorage.setItem('foxpack.current', s.id);
  await refreshAssets();
}
export function createScene(): void {
  past = []; future = [];
  const s = newScene(`Scene ${state.scenes.length + 1}`);
  setFP({ scene: s, selected: null, time: 0, playing: false, shot: null, seq: null });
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
  // Sent from Keyfox (Use in FoxPack): place that asset in the open scene.
  const url = new URL(location.href);
  const add = url.searchParams.get('add');
  if (add) {
    url.searchParams.delete('add');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (!state.assets.has(add)) await refreshAssets();
    if (state.assets.has(add)) addInstance(add);
  }
}

// ---------- .foxpack files ----------

/** The open scene with its assets, as a .foxpack file. */
export async function sceneBundleFile(): Promise<{ blob: Blob; filename: string }> {
  const b = makeBundle(state.scene, state.assets);
  // Sound files travel inside, as base64.
  for (const id of new Set((state.scene.sounds ?? []).map((c) => c.media))) {
    const m = await getMedia(id).catch(() => null);
    if (!m) continue;
    const bytes = new Uint8Array(await m.data.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    (b.media ??= {})[id] = { name: m.name, type: m.type, duration: m.duration, data: btoa(bin) };
  }
  const base = (state.scene.name || 'scene').replace(/[^\w.-]+/g, '-');
  return { blob: new Blob([serializeBundle(b)], { type: 'application/json' }), filename: `${base}${BUNDLE_EXTENSION}` };
}

/** Opens a .foxpack file: its assets go into the library (never over yours), its scene opens. Returns a note for the user. */
export async function openBundleFile(file: File): Promise<string> {
  const b = parseBundle(await file.text());
  const scenes = await idbAll<Scene>('scenes').catch(() => [] as Scene[]);
  const lib = new Map<string, Project>();
  await Promise.all(Object.keys(b.assets).map(async (id) => { const p = await loadFromLibrary(id).catch(() => undefined); if (p) lib.set(id, p); }));
  const plan = planImport(b, (id) => lib.get(id), (id) => scenes.some((x) => x.id === id), newId);
  for (const [id, p] of plan.save) {
    let thumb = '';
    try { thumb = staticSvg(p, 0, { scale: Math.min(1, 240 / Math.max(p.width, p.height)) }); } catch { /* no picture */ }
    await saveToLibrary(id, p, thumb);
  }
  // Sound files: ids are unique to each file, so one already here is the same one.
  for (const [id, m] of Object.entries(b.media ?? {})) {
    if (await getMedia(id).catch(() => null)) continue;
    const bin = atob(m.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await putMedia({ id, name: m.name, type: m.type, duration: m.duration, data: new Blob([bytes], { type: m.type }) });
  }
  await idbPut('scenes', plan.scene.id, plan.scene);
  await listScenes();
  await openScene(plan.scene.id);
  const added = plan.save.length - plan.copies.length;
  return [
    `Opened “${plan.scene.name}”.`,
    added ? `${added} asset${added > 1 ? 's' : ''} added to the library.` : '',
    plan.copies.length ? `Your library had other versions of ${plan.copies.join(', ')}: the file's versions came in as copies.` : '',
  ].filter(Boolean).join(' ');
}

// ---------- easing of keys ----------

/** The keyed things the selection stands for: an instance, the camera in use, the look, or every effect. */
export function keyedOf(s: Scene, selected: string | null, shot: string | null): Keyed<string>[] {
  if (selected === 'camera' || selected === 'shots') return [activeCamera(s, shot) as unknown as Keyed<string>];
  if (selected === 'look') return s.look ? [s.look as unknown as Keyed<string>] : [];
  if (selected === 'effects') return (s.effects ?? []).map((e) => e.params as unknown as Keyed<string>);
  const i = s.instances.find((x) => x.id === selected);
  return i ? [i as unknown as Keyed<string>] : [];
}

/** Keys of the selection at time t. */
export function keysAt(s: Scene, selected: string | null, shot: string | null, t: number): Keyframe[] {
  return keyedOf(s, selected, shot).flatMap((o) => (Object.values(o.tracks) as (Keyframe[] | undefined)[]).flatMap((ks) => (ks ?? []).filter((k) => Math.abs(k.time - t) < 1e-4)));
}

/** How the selection's keys at the playhead move on to the next ones. */
export function setEasingAt(easing: EasingName): void {
  const { selected, shot, time } = state;
  editScene((s) => { for (const k of keysAt(s, selected, shot, time)) { k.easing = easing; delete k.bezier; } });
}

// ---------- sound ----------

/** Adds a sound file as a clip at the playhead (the edit's time when watching the edit). */
export async function addSound(file: File): Promise<void> {
  const e = await addMediaFile(file);
  const at = state.seq !== null && state.scene.shots?.length ? state.seq : state.time;
  const clip: SoundClip = { id: newId('snd'), name: e.name, media: e.id, start: Number(at.toFixed(3)), trim: 0, length: Number(e.duration.toFixed(3)), volume: 1, fadeIn: 0, fadeOut: 0, follow: 'edit' };
  editScene((s) => { (s.sounds ??= []).push(clip); });
  setFP({ selected: 'sounds', assetsVersion: state.assetsVersion + 1 });
}
export function removeSound(id: string): void {
  editScene((s) => { s.sounds = s.sounds?.filter((c) => c.id !== id); if (!s.sounds?.length) delete s.sounds; });
}
