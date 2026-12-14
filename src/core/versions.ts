// Project versions (file history): which versions to keep, and versions inside a project file.
// The library side (IndexedDB, automatic saves, restore) is in state/versions.ts.

import type { Project } from './types';

/** A saved version, without its project (what the Versions list shows). */
export interface VersionMeta {
  id: string;
  projectId: string;
  /** When it was saved (ms). */
  at: number;
  /** A name given by the user (named versions are kept until deleted). */
  name?: string;
  /** Saved by menagori (on open, every 10 minutes of editing, before big changes). */
  auto: boolean;
  /** Why menagori saved it ("Before Polish: Join ends"); automatic versions only. */
  reason?: string;
  /** Size of the stored project (JSON characters), for the size cap. */
  size: number;
  /** A hash of the project, so an unchanged project is not saved twice. */
  hash: string;
  /** Small SVG picture. */
  thumb: string;
}

const DAY = 24 * 60 * 60 * 1000;
/** Automatic versions are kept for this many days (one per day after the first). */
export const KEEP_DAYS = 30;
/** The automatic versions of one project may take this much room (JSON characters); the oldest go first. */
export const SIZE_CAP = 40_000_000;

const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/**
 * The versions to delete: named ones are kept; automatic ones are all kept for a day, then the
 * last of each calendar day up to KEEP_DAYS, then dropped; then the oldest automatic ones go
 * until all of them fit in `cap`. The newest automatic version is always kept.
 */
export function versionsToPrune(list: VersionMeta[], now: number, cap = SIZE_CAP): string[] {
  const autos = list.filter((v) => v.auto).sort((a, b) => b.at - a.at);
  const drop = new Set<string>();
  const daysSeen = new Set<string>();
  autos.forEach((v, i) => {
    const age = now - v.at;
    const day = dayOf(v.at);
    if (i === 0 || age <= DAY) { daysSeen.add(day); return; }
    if (age > KEEP_DAYS * DAY) { drop.add(v.id); return; }
    if (daysSeen.has(day)) drop.add(v.id); else daysSeen.add(day);
  });
  let total = autos.filter((v) => !drop.has(v.id)).reduce((s, v) => s + v.size, 0);
  for (let i = autos.length - 1; i > 0 && total > cap; i--) {
    const v = autos[i];
    if (drop.has(v.id)) continue;
    drop.add(v.id);
    total -= v.size;
  }
  return [...drop];
}

/** A short hash of a string (FNV-1a, 32 bit, as hex), for spotting an unchanged project. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + text.length.toString(36);
}

/** The project with its reference images' data swapped for `idb:<id>` (the image store has them). */
export function slimReferences(p: Project): Project {
  const refs = p.references;
  if (!refs?.length || refs.every((r) => r.src.startsWith('idb:'))) return p;
  return { ...p, references: refs.map((r) => ({ ...r, src: `idb:${r.id}` })) };
}

// ---------- Versions in a project file ----------

/** A version as written into a .menagori.json (an optional `versions` array beside the project). */
export interface FileVersion { at: number; name?: string; auto: boolean; reason?: string; project: Project }

/**
 * Versions for a project file: each version's reference images are written once, in `images`
 * (id → data), and only when the project itself does not carry them.
 */
export function versionsForFile(project: Project, versions: FileVersion[], images: Record<string, string>): { versions: FileVersion[]; versionImages?: Record<string, string> } {
  const own = new Set((project.references ?? []).map((r) => r.id));
  const need: Record<string, string> = {};
  const out = versions.map((v) => {
    const p = slimReferences(v.project);
    for (const r of p.references ?? []) if (!own.has(r.id) && images[r.id]) need[r.id] = images[r.id];
    return { at: v.at, ...(v.name ? { name: v.name } : {}), auto: v.auto, ...(v.reason ? { reason: v.reason } : {}), project: p };
  });
  return { versions: out, ...(Object.keys(need).length ? { versionImages: need } : {}) };
}

/**
 * The versions in a parsed project file (empty when it has none), each checked like a project by
 * `parse`; damaged ones are left out. `images`: the reference images they use (id → data).
 */
export function versionsFromFile(data: unknown, parse: (text: string) => Project): { versions: FileVersion[]; images: Record<string, string> } {
  const d = data as { versions?: unknown; versionImages?: unknown } | null;
  const versions: FileVersion[] = [];
  if (d && Array.isArray(d.versions)) {
    for (const v of d.versions as Partial<FileVersion>[]) {
      if (!v || !Number.isFinite(v.at) || !v.project) continue;
      try {
        versions.push({ at: v.at!, ...(typeof v.name === 'string' && v.name ? { name: v.name.slice(0, 80) } : {}), auto: v.auto !== false, ...(typeof v.reason === 'string' ? { reason: v.reason.slice(0, 80) } : {}), project: parse(JSON.stringify(v.project)) });
      } catch { /* a damaged version is left out */ }
    }
  }
  const images: Record<string, string> = {};
  if (d && d.versionImages && typeof d.versionImages === 'object') {
    for (const [id, src] of Object.entries(d.versionImages as Record<string, unknown>)) if (typeof src === 'string' && /^data:image\//.test(src)) images[id] = src;
  }
  return { versions, images };
}
