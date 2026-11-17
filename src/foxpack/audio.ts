// FoxPack's sound: audio files kept in the browser's database, decoded once, and played by
// scheduling each clip's pieces (see core/sound.ts) on a Web Audio graph: live in the preview,
// or offline into a mix for the video file.

import { idbGet, idbPut } from '../state/imageStore';
import { newId } from '../core/ids';
import { envelope, envelopePoints, fileTime, peaks, soundPieces } from '../core/sound';
import type { SoundClip, SoundPiece } from '../core/sound';
import type { Scene } from '../core/scene';

/** A sound file in the database. */
export interface MediaEntry { id: string; name: string; type: string; data: Blob; duration: number }

/** Mixing and decoding rate (Opus needs 48 kHz). */
export const RATE = 48000;

const buffers = new Map<string, Promise<AudioBuffer | null>>();
const peakCache = new Map<string, number[]>();

/** Decodes audio at the mixing rate. */
async function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, 1, RATE);
  return ctx.decodeAudioData(data);
}

/** Stores an audio file; returns its entry (throws when the browser cannot read it). */
export async function addMediaFile(file: File): Promise<MediaEntry> {
  const data = await file.arrayBuffer();
  let buf: AudioBuffer;
  try { buf = await decode(data.slice(0)); } catch { throw new Error(`“${file.name}” is not a sound file this browser can read (try MP3, WAV, OGG or M4A).`); }
  const entry: MediaEntry = { id: newId('m'), name: file.name.replace(/\.[^.]+$/, ''), type: file.type || 'audio/*', data: new Blob([data], { type: file.type }), duration: buf.duration };
  await idbPut('media', entry.id, entry);
  buffers.set(entry.id, Promise.resolve(buf));
  return entry;
}

export const getMedia = (id: string) => idbGet<MediaEntry>('media', id);
export async function putMedia(e: MediaEntry): Promise<void> { await idbPut('media', e.id, e); }

/** A sound file decoded (cached); null when it is missing. */
export function mediaBuffer(id: string): Promise<AudioBuffer | null> {
  let p = buffers.get(id);
  if (!p) {
    p = getMedia(id).then(async (e) => (e ? decode(await e.data.arrayBuffer()) : null)).catch(() => null);
    buffers.set(id, p);
  }
  return p;
}

/** The decoded files a scene's sounds use. */
export async function sceneBuffers(scene: Scene): Promise<Map<string, AudioBuffer>> {
  const out = new Map<string, AudioBuffer>();
  await Promise.all([...new Set((scene.sounds ?? []).map((c) => c.media))].map(async (id) => { const b = await mediaBuffer(id); if (b) out.set(id, b); }));
  return out;
}

/** Waveform of a whole file (for the timeline): 4000 buckets, the loudest = 1. */
export function mediaPeaks(id: string, buf: AudioBuffer): number[] {
  let p = peakCache.get(id);
  if (!p) {
    const ch: Float32Array[] = [];
    for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
    p = peaks(ch, 4000);
    // Scaled to the loudest moment, so quiet recordings still show their shape.
    const top = Math.max(1e-6, ...p);
    p = p.map((v) => v / top);
    peakCache.set(id, p);
  }
  return p;
}

/**
 * Plays the pieces heard from output time `from` on, starting at context time `when`.
 * Returns the sources (stop them to silence it).
 */
export function schedulePieces(ctx: BaseAudioContext, dest: AudioNode, pieces: SoundPiece[], bufs: Map<string, AudioBuffer>, from: number, when: number): AudioScheduledSourceNode[] {
  const out: AudioScheduledSourceNode[] = [];
  for (const p of pieces) {
    const buf = bufs.get(p.clip.media);
    if (!buf) continue;
    // The part of the piece still ahead (clip times a..b).
    const a = Math.max(p.from, p.from + (from - p.at)), b = p.to;
    if (b - a < 1e-4) continue;
    const startAt = when + Math.max(0, p.at - from);
    playClip(ctx, dest, p.clip, buf, a, b, startAt, out);
  }
  return out;
}

/** Clip times a..b, from context time t0, with its loudness ramps (and loops of the file). */
function playClip(ctx: BaseAudioContext, dest: AudioNode, c: SoundClip, buf: AudioBuffer, a: number, b: number, t0: number, out: AudioScheduledSourceNode[]): void {
  const gain = ctx.createGain();
  gain.connect(dest);
  const pts = envelopePoints(c, a, b);
  gain.gain.setValueAtTime(envelope(c, pts[0]), t0);
  for (const u of pts.slice(1)) gain.gain.linearRampToValueAtTime(envelope(c, u), t0 + (u - a));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const off = fileTime(c, a, buf.duration);
  if (c.loop) {
    src.loop = true;
    src.loopStart = Math.min(c.trim, buf.duration);
    src.loopEnd = buf.duration;
  } else if (off >= buf.duration) return;
  src.connect(gain);
  src.start(t0, off, c.loop ? undefined : Math.min(b - a, buf.duration - off));
  if (c.loop) src.stop(t0 + (b - a));
  out.push(src);
}

/** The scene's sound mixed for the video: `duration` seconds of the edit, stereo at 48 kHz. Null when silent. */
export async function mixScene(scene: Scene, duration: number): Promise<Float32Array[] | null> {
  const pieces = soundPieces(scene, true);
  if (!pieces.length) return null;
  const bufs = await sceneBuffers(scene);
  if (!bufs.size) return null;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * RATE)), RATE);
  schedulePieces(ctx, ctx.destination, pieces, bufs, 0, 0);
  const r = await ctx.startRendering();
  return [r.getChannelData(0), r.getChannelData(1)];
}

/** Live playback in the preview. */
export class LivePlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private token = 0;

  /** Plays the scene's sound from output time `from` (edit: the video's time; else scene time). */
  async start(scene: Scene, edit: boolean, from: number): Promise<void> {
    this.stop();
    const token = ++this.token;
    const pieces = soundPieces(scene, edit);
    if (!pieces.length) return;
    const bufs = await sceneBuffers(scene);
    if (token !== this.token) return;
    if (!this.ctx) this.ctx = new AudioContext({ sampleRate: RATE });
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    if (token !== this.token) return;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sources = schedulePieces(this.ctx, this.master, pieces, bufs, from, this.ctx.currentTime + 0.03);
  }

  stop(): void {
    this.token++;
    for (const s of this.sources) { try { s.stop(); } catch { /* already stopped */ } }
    this.sources = [];
    this.master?.disconnect();
    this.master = null;
  }
}
