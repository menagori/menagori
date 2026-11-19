// Named animation clips: stretches of the one timeline (idle 0–1 s, jump 1–1.6 s…), each played
// and exported as an animation of its own, or all together in one SVG that switches between them.

import { remapGenerators } from './generators';
import { newId } from './ids';
import { trimTo } from './retime';
import type { AnimClip, Project } from './types';

export const clipLoops = (c: AnimClip) => c.loop !== false;

/** The project cut down to one clip (it starts at 0 and lasts as long as the clip). */
export function clipProject(p: Project, c: AnimClip): Project {
  const out: Project = structuredClone(p);
  delete out.clips;
  const a = Math.max(0, Math.min(p.duration, c.from)), b = Math.max(0, Math.min(p.duration, c.to));
  if (b - a > 1e-4 && (a > 1e-4 || b < p.duration - 1e-4)) trimTo(out, a, b);
  out.name = `${p.name} · ${c.name}`;
  return out;
}

/** A name not used by another clip ("jump", "jump 2" …). */
export function uniqueClipName(clips: AnimClip[], want: string): string {
  const base = want.trim() || 'clip';
  if (!clips.some((c) => c.name === base)) return base;
  for (let i = 2; ; i++) if (!clips.some((c) => c.name === `${base} ${i}`)) return `${base} ${i}`;
}

export function makeClip(clips: AnimClip[], from: number, to: number, name?: string): AnimClip {
  return { id: newId('c'), name: uniqueClipName(clips, name ?? `clip ${clips.length + 1}`), from: Math.min(from, to), to: Math.max(from, to) };
}

/** A file-name-safe version of a clip name. */
export const clipFileName = (s: string) => s.trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';

/** Moves clip edges with the timeline when time is changed: `map` turns an old time into the new one. */
export function remapClips(p: Project, map: (t: number) => number): void {
  remapGenerators(p, map);
  if (!p.clips?.length) return;
  p.clips = p.clips
    .map((c) => ({ ...c, from: Number(map(c.from).toFixed(6)), to: Number(map(c.to).toFixed(6)) }))
    .map((c) => ({ ...c, from: Math.max(0, Math.min(p.duration, c.from)), to: Math.max(0, Math.min(p.duration, c.to)) }))
    .filter((c) => c.to - c.from > 1e-4);
  if (!p.clips.length) delete p.clips;
}
