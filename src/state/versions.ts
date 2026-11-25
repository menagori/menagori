// Project versions (file history), kept per library project in IndexedDB: `versionMeta` (what the
// list shows) and `versions` (the project, its reference images as `idb:<id>`: the images store
// keeps every image once, and images are never deleted from it, so versions can share them).
//
// Automatic versions: when a project is opened, every 10 minutes of editing, and before big
// one-shot changes (Polish on the whole drawing, recipes, imports, Optimize); an unchanged
// project is not saved again. Named versions (Save version…, ⌥⌘S) are kept until deleted. Which
// automatic ones are kept: core/versions.ts.

import { withCurrentFormat } from '../core/projectFile';
import { hashText, slimReferences, versionsToPrune } from '../core/versions';
import type { FileVersion, VersionMeta } from '../core/versions';
import { newId } from '../core/ids';
import type { Project } from '../core/types';
import { getImage, idbAll, idbDelete, idbGet, idbPut, putImage } from './imageStore';
import { getState, projectThumb, replaceAsStep, replaceProject, saveCurrentToLibrary, setUi, showToast, subscribe } from './store';

const TEN_MIN = 10 * 60 * 1000;
/** Versions before big changes: at most one per this long (undo covers the moments in between). */
const BEFORE_GAP = 2 * 60 * 1000;

/** Newest version per project (hash and time), so unchanged projects are not saved twice. */
const newest = new Map<string, { hash: string; at: number }>();
/** Images written to the images store in this session. */
const stored = new Set<string>();
let chain: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
/** Lets the Versions window list again after a save. */
export const onVersionsChange = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export async function listVersions(projectId: string): Promise<VersionMeta[]> {
  const all = await idbAll<VersionMeta>('versionMeta').catch(() => [] as VersionMeta[]);
  return all.filter((v) => v.projectId === projectId).sort((a, b) => b.at - a.at);
}

async function newestOf(projectId: string): Promise<{ hash: string; at: number } | null> {
  if (newest.has(projectId)) return newest.get(projectId)!;
  const [v] = await listVersions(projectId);
  const n = v ? { hash: v.hash, at: v.at } : null;
  if (n) newest.set(projectId, n);
  return n;
}

interface SaveOptions { name?: string; reason?: string; auto: boolean; project?: Project; projectId?: string; at?: number }

/**
 * Saves a version of the open project (or `project` under `projectId`). An automatic one is
 * skipped when nothing changed since the newest version; a named one of an unchanged project
 * names that version. Returns the version (null when skipped).
 */
export function saveVersion(o: SaveOptions): Promise<VersionMeta | null> {
  // The project is taken now: the save itself waits for the ones before it.
  const project = o.project ?? getState().project;
  const projectId = o.projectId ?? getState().projectId;
  const run = async (): Promise<VersionMeta | null> => {
    const slim = slimReferences(project);
    const text = JSON.stringify(slim);
    const hash = hashText(text);
    const last = await newestOf(projectId);
    if (last?.hash === hash && !o.at) {
      if (o.auto) return null;
      const [top] = await listVersions(projectId);
      if (top && top.hash === hash) {
        const named: VersionMeta = { ...top, name: o.name, auto: false };
        delete named.reason;
        await idbPut('versionMeta', top.id, named);
        changed();
        return named;
      }
    }
    for (const r of project.references ?? []) {
      if (r.src.startsWith('idb:') || stored.has(r.id)) continue;
      await putImage(r.id, r.src);
      stored.add(r.id);
    }
    const meta: VersionMeta = { id: newId('v'), projectId, at: o.at ?? Date.now(), auto: o.auto, ...(o.name ? { name: o.name } : {}), ...(o.auto && o.reason ? { reason: o.reason } : {}), size: text.length, hash, thumb: projectThumb(project) };
    await idbPut('versions', meta.id, slim);
    await idbPut('versionMeta', meta.id, meta);
    if (!last || meta.at >= last.at) newest.set(projectId, { hash, at: meta.at });
    await prune(projectId);
    changed();
    return meta;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => null);
  return p;
}

async function prune(projectId: string): Promise<void> {
  const drop = versionsToPrune(await listVersions(projectId), Date.now());
  for (const id of drop) {
    await idbDelete('versionMeta', id);
    await idbDelete('versions', id);
  }
}

/** An automatic version before a big change, unless one was saved a moment ago. */
export function versionBefore(reason: string): void {
  const n = newest.get(getState().projectId);
  if (n && Date.now() - n.at < BEFORE_GAP) return;
  if (!getState().project.nodes.length) return;
  void saveVersion({ auto: true, reason: `Before ${reason}` }).catch(() => {});
}

/** Asks for a name and saves a named version of the open project. */
export async function saveNamedVersion(name?: string): Promise<void> {
  const n = name ?? prompt('Name this version (for example “Before colours”):', '');
  if (n === null || n === undefined) return;
  try {
    await saveVersion({ auto: false, name: n.trim() || 'Saved version' });
    showToast(`Version “${n.trim() || 'Saved version'}” saved. Find it under Versions.`);
  } catch {
    showToast('The version could not be saved (is the browser storage full?).', 'error');
  }
}

/** A version's project, with its reference images filled back in. */
async function loadVersion(id: string): Promise<Project | null> {
  const p = withCurrentFormat(await idbGet<Project>('versions', id));
  if (!p) return null;
  if (!p.references?.some((r) => r.src.startsWith('idb:'))) return p;
  const refs = await Promise.all(p.references.map(async (r) => {
    if (!r.src.startsWith('idb:')) return r;
    const src = await getImage(r.src.slice(4)).catch(() => null);
    return src ? { ...r, src } : r;
  }));
  return { ...p, references: refs };
}

export const versionLabel = (v: Pick<VersionMeta, 'at' | 'name'>): string => v.name ?? new Date(v.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Puts a version in place of the open project (one undo step); the current state is saved as a version first. */
export async function restoreVersion(v: VersionMeta): Promise<void> {
  const p = await loadVersion(v.id);
  if (!p) { showToast('That version could not be found.', 'error'); return; }
  await saveVersion({ auto: true, reason: 'Before restoring' }).catch(() => null);
  const name = getState().project.name;
  replaceAsStep({ ...p, name }, `Restored ${versionLabel(v)}`);
  setUi({ versionsOf: null });
  showToast(`Restored the version from ${versionLabel(v)}. Undo (⌘Z) goes back.`);
}

/** Opens a version as a new project (the open one is saved first). */
export async function openVersionCopy(v: VersionMeta): Promise<void> {
  const p = await loadVersion(v.id);
  if (!p) { showToast('That version could not be found.', 'error'); return; }
  await saveCurrentToLibrary();
  const when = new Date(v.at).toLocaleDateString(undefined, { dateStyle: 'medium' });
  replaceProject({ ...p, name: `${p.name} (${v.name ?? when})` });
  setUi({ versionsOf: null, projectsOpen: false });
  showToast(`Opened a copy: ${getState().project.name}`);
}

export async function renameVersion(v: VersionMeta, name: string): Promise<void> {
  const clean = name.trim();
  const next: VersionMeta = clean ? { ...v, name: clean, auto: false } : { ...v, name: undefined };
  if (clean) delete next.reason; else delete next.name;
  await idbPut('versionMeta', v.id, next);
  changed();
}

export async function deleteVersion(v: VersionMeta): Promise<void> {
  await idbDelete('versionMeta', v.id);
  await idbDelete('versions', v.id);
  newest.delete(v.projectId);
  changed();
}

/** Deletes every version of a project (when the project is deleted). */
export async function deleteVersionsOf(projectId: string): Promise<void> {
  for (const v of await listVersions(projectId)) {
    await idbDelete('versionMeta', v.id);
    await idbDelete('versions', v.id);
  }
  newest.delete(projectId);
}

// ---------- Project files ----------

const IN_FILE_KEY = 'velori.ui.versionsInFile.v1';
/** Save project file includes the versions (on by default). Per device. */
export function versionsInFile(): boolean {
  try { return localStorage.getItem(IN_FILE_KEY) !== '0'; } catch { return true; }
}
export function setVersionsInFile(on: boolean): void {
  try { localStorage.setItem(IN_FILE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
}

/** The open project's versions for its file, oldest first, and the image data they use. */
export async function versionsForSave(projectId: string): Promise<{ versions: FileVersion[]; images: Record<string, string> }> {
  const list = (await listVersions(projectId)).reverse();
  const versions: FileVersion[] = [];
  const images: Record<string, string> = {};
  for (const v of list) {
    const p = withCurrentFormat(await idbGet<Project>('versions', v.id));
    if (!p) continue;
    versions.push({ at: v.at, ...(v.name ? { name: v.name } : {}), auto: v.auto, ...(v.reason ? { reason: v.reason } : {}), project: p });
    for (const r of p.references ?? []) {
      if (images[r.id] || !r.src.startsWith('idb:')) continue;
      const src = await getImage(r.id).catch(() => null);
      if (src) images[r.id] = src;
    }
  }
  return { versions, images };
}

/** Versions read from a project file go back into the library, under the project they came with. */
export async function addVersionsFromFile(projectId: string, versions: FileVersion[], images: Record<string, string>): Promise<void> {
  for (const [id, src] of Object.entries(images)) { await putImage(id, src); stored.add(id); }
  for (const v of versions) await saveVersion({ auto: v.auto, name: v.name, reason: v.reason, project: v.project, projectId, at: v.at });
}

// ---------- Automatic versions ----------

let started = false;
/** Starts the automatic versions (once, at start-up). */
export function startAutoVersions(): void {
  if (started) return;
  started = true;
  let id = getState().projectId;
  let project = getState().project;
  let dirty = false;
  const opened = () => { if (getState().project.nodes.length) void saveVersion({ auto: true, reason: 'Opened' }).catch(() => {}); };
  // The project open at start counts as opened (once its pictures are back from storage).
  setTimeout(opened, 1500);
  subscribe(() => {
    const s = getState();
    if (s.projectId !== id) { id = s.projectId; project = s.project; dirty = false; opened(); return; }
    if (s.project !== project) { project = s.project; dirty = true; }
  });
  setInterval(() => {
    if (!dirty) return;
    const n = newest.get(id);
    if (n && Date.now() - n.at < TEN_MIN) return;
    dirty = false;
    if (!getState().project.nodes.length) return;
    void saveVersion({ auto: true, reason: 'While editing' }).catch(() => {});
  }, 60_000);
}
