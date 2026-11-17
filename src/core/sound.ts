// Sound in FoxPack scenes: clips of audio files placed in time, with trim, volume and fades.
// A clip follows the edit (music under the cut: its start is in the video's time) or the scene
// (a sound tied to the action: heard whenever a shot shows that moment, again if shots repeat it).
// Without shots the two are the same. This file works out where each piece of a clip is heard.

import type { Scene } from './scene';
import { shotLength, shotStarts } from './scene';

export interface SoundClip {
  id: string;
  name: string;
  /** The audio file (its id in the media store). */
  media: string;
  /** When it starts: in the video's time (follow 'edit') or scene time (follow 'scene'). */
  start: number;
  /** Seconds skipped at the beginning of the file. */
  trim: number;
  /** How long it plays (seconds). */
  length: number;
  /** 1 = as recorded. */
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** Repeat the file (from the trim point) to fill the length. */
  loop?: boolean;
  follow: 'edit' | 'scene';
  muted?: boolean;
}

/** A piece of a clip as heard: from clip time `from` to `to`, starting at `at` in the output. */
export interface SoundPiece { clip: SoundClip; at: number; from: number; to: number }

/**
 * Where each clip is heard in the output. `edit`: the video's time (the shots one after another);
 * otherwise scene time straight through (editing the scene, or a scene without shots).
 */
export function soundPieces(scene: Scene, edit: boolean): SoundPiece[] {
  const out: SoundPiece[] = [];
  const shots = edit ? scene.shots ?? [] : [];
  const starts = shotStarts(scene);
  for (const clip of scene.sounds ?? []) {
    if (clip.muted || !(clip.length > 0)) continue;
    if (!shots.length || clip.follow === 'edit') { out.push({ clip, at: clip.start, from: 0, to: clip.length }); continue; }
    // Following the scene: wherever a shot shows the clip's stretch of scene time.
    shots.forEach((sh, i) => {
      const a = Math.max(sh.from, clip.start), b = Math.min(sh.to, clip.start + clip.length, sh.from + shotLength(sh));
      if (b - a > 1e-6) out.push({ clip, at: starts[i] + (a - sh.from), from: a - clip.start, to: b - clip.start });
    });
  }
  return out;
}

/** Loudness of a clip at clip time u: its volume, faded in and out (straight ramps). */
export function envelope(c: SoundClip, u: number): number {
  let g = c.volume;
  if (c.fadeIn > 0 && u < c.fadeIn) g *= Math.max(0, u / c.fadeIn);
  if (c.fadeOut > 0 && u > c.length - c.fadeOut) g *= Math.max(0, (c.length - u) / c.fadeOut);
  return g;
}

/** The clip times in [from, to] where the loudness changes slope (for gain ramps). */
export function envelopePoints(c: SoundClip, from: number, to: number): number[] {
  const pts = [from, to, c.fadeIn, c.length - c.fadeOut].filter((u) => u >= from && u <= to);
  return [...new Set(pts.map((u) => Number(u.toFixed(6))))].sort((a, b) => a - b);
}

/** Where in the file clip time u is (looping from the trim point when the clip loops). */
export function fileTime(c: SoundClip, u: number, fileDuration: number): number {
  const t = c.trim + u;
  if (!c.loop || t < fileDuration) return t;
  const span = Math.max(1e-3, fileDuration - c.trim);
  return c.trim + ((t - c.trim) % span);
}

/** Loudness peaks of audio samples, for drawing a waveform: n buckets of max |sample|. */
export function peaks(channels: Float32Array[], n: number, from = 0, to = channels[0]?.length ?? 0): number[] {
  const out = new Array<number>(n).fill(0);
  const len = Math.max(1, to - from);
  for (const ch of channels) {
    for (let b = 0; b < n; b++) {
      const s = from + Math.floor((b * len) / n), e = Math.min(to, from + Math.floor(((b + 1) * len) / n));
      let m = out[b];
      for (let i = s; i < e; i++) { const v = Math.abs(ch[i]); if (v > m) m = v; }
      out[b] = m;
    }
  }
  return out;
}
