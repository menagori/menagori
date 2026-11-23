// .foxpack bundles: a scene with every asset it uses, in one file, to move a scene to another
// browser or computer, or keep it safe. Opening one never overwrites your work: assets already
// in the library unchanged are reused, ones that differ come in as copies.

import { projectMode } from './projectMode';
import { parseProject } from './projectFile';
import type { Scene } from './scene';
import type { Project } from './types';

export const BUNDLE_EXTENSION = '.foxpack';

export interface Bundle {
  format: 'foxpack-bundle';
  version: 1;
  scene: Scene;
  /** The assets the scene uses, by their library id. */
  assets: Record<string, Project>;
  /** Sound files the scene uses, by id: the file's bytes in base64. */
  media?: Record<string, { name: string; type: string; duration: number; data: string }>;
}

/** Tracing pictures stay behind: they are not part of the drawing. */
const forBundle = (p: Project): Project => ({ ...p, references: [] });

export function makeBundle(scene: Scene, assets: Map<string, Project>): Bundle {
  const out: Record<string, Project> = {};
  for (const i of scene.instances) {
    const a = assets.get(i.asset);
    if (a && !out[i.asset]) out[i.asset] = forBundle(a);
  }
  return { format: 'foxpack-bundle', version: 1, scene, assets: out };
}

export const serializeBundle = (b: Bundle) => JSON.stringify(b);

/** Reads a bundle file; throws a readable error when it is not one. */
export function parseBundle(text: string): Bundle {
  let d: Partial<Bundle>;
  try { d = JSON.parse(text) as Partial<Bundle>; } catch { throw new Error('This file is not valid JSON.'); }
  if (!d || d.format !== 'foxpack-bundle') throw new Error('This is not a FoxPack file.');
  if (d.version !== 1) throw new Error(`Unsupported FoxPack file version: ${String(d.version)}.`);
  const s = d.scene as Scene | undefined;
  if (!s || s.format !== 'foxpack' || !Array.isArray(s.instances) || !s.camera || !(s.width > 0) || !(s.height > 0)) throw new Error('The FoxPack file is damaged (no scene in it).');
  const assets: Record<string, Project> = {};
  for (const [id, p] of Object.entries(d.assets ?? {})) {
    try { assets[id] = parseProject(JSON.stringify(p)); } catch (e) { throw new Error(`The asset “${(p as Project)?.name ?? id}” in this file is damaged: ${(e as Error).message}`); }
  }
  const media: Bundle['media'] = {};
  for (const [id, m] of Object.entries(d.media ?? {})) if (m && typeof m.data === 'string' && typeof m.name === 'string') media[id] = { name: m.name, type: String(m.type ?? ''), duration: Number(m.duration) || 0, data: m.data };
  return { format: 'foxpack-bundle', version: 1, scene: s, assets, ...(Object.keys(media).length ? { media } : {}) };
}

export interface BundleImport {
  /** The scene to open (asset ids pointing at what is in the library after saving `save`). */
  scene: Scene;
  /** Assets to put in the library: id → project. */
  save: [string, Project][];
  /** Assets that differed from the library's and came in as copies (their names). */
  copies: string[];
}

/**
 * What opening a bundle does to the library. `existing` looks up a library asset; `sceneTaken`
 * says whether a scene with that id is already saved; `freshId` makes new ids.
 */
export function planImport(b: Bundle, existing: (id: string) => Project | undefined, sceneTaken: (id: string) => boolean, freshId: (prefix: string) => string): BundleImport {
  const remap = new Map<string, string>();
  const save: [string, Project][] = [];
  const copies: string[] = [];
  // Mode compared as read (older files have none; opening a file fills it in).
  const norm = (x: Project) => { const { mode: _m, ...rest } = forBundle(x); return JSON.stringify({ ...rest, mode: projectMode(x) }); };
  const same = (a: Project, c: Project) => norm(a) === norm(c);
  for (const [id, p] of Object.entries(b.assets)) {
    const have = existing(id);
    if (!have) { save.push([id, p]); continue; }
    if (same(have, p)) continue;
    const nid = freshId('p');
    remap.set(id, nid);
    save.push([nid, { ...p, name: `${p.name} (from ${b.scene.name})` }]);
    copies.push(p.name);
  }
  const scene: Scene = structuredClone(b.scene);
  for (const i of scene.instances) i.asset = remap.get(i.asset) ?? i.asset;
  if (sceneTaken(scene.id)) { scene.id = freshId('s'); scene.name = `${scene.name} (opened)`; }
  return { scene, save, copies };
}
