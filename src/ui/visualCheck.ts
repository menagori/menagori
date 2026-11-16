// Runs the "no visible change" check in the browser: draws both versions of the project at the
// chosen moments (the same way video exports draw frames) and compares them.

import { checkTimes, diffFrames } from '../core/visualCheck';
import type { CheckFrame } from '../core/visualCheck';
import type { Project } from '../core/types';
import { drawFrame } from './exporter';

export interface CheckResult {
  frames: CheckFrame[];
  /** The frame that changed most, as pictures (data URLs): before, after, and the difference. */
  worst: { t: number; before: string; after: string; diff: string } | null;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Drawing size: small artboards are checked at 2×, big ones scaled down to about 640 px. */
function sizeFor(p: Project): { w: number; h: number; s: number } {
  const s = Math.min(2, 640 / Math.max(p.width, p.height));
  return { w: Math.max(1, Math.round(p.width * s)), h: Math.max(1, Math.round(p.height * s)), s };
}

export async function runVisualCheck(before: Project, after: Project, progress?: (done: number, total: number) => void, cancelled?: () => boolean): Promise<CheckResult | null> {
  const times = checkTimes(before, after);
  const { w, h } = sizeFor(before);
  const mk = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d', { willReadFrequently: true })!; };
  const ca = mk(), cb = mk();
  const frames: CheckFrame[] = [];
  let worstI = -1, worstR = 0;
  for (let i = 0; i < times.length; i++) {
    if (cancelled?.()) return null;
    const t = times[i];
    await drawFrame(ca, before, t, w, h, false);
    await drawFrame(cb, after, t, w, h, false);
    const d = diffFrames(ca.getImageData(0, 0, w, h).data, cb.getImageData(0, 0, w, h).data, w, h);
    frames.push({ t, changed: d.changed, ratio: d.ratio });
    if (d.changed && d.ratio > worstR) { worstR = d.ratio; worstI = i; }
    progress?.(i + 1, times.length);
    if (i % 2 === 1) await tick();
  }
  if (worstI < 0) return { frames, worst: null };
  // Pictures of the frame that changed most.
  const t = times[worstI];
  await drawFrame(ca, before, t, w, h, false);
  await drawFrame(cb, after, t, w, h, false);
  const A = ca.getImageData(0, 0, w, h), B = cb.getImageData(0, 0, w, h);
  const { mask } = diffFrames(A.data, B.data, w, h);
  const D = new ImageData(w, h);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (mask[p]) { D.data[i] = 230; D.data[i + 1] = 40; D.data[i + 2] = 40; D.data[i + 3] = 255; }
    else { const g = 255 - (255 - (B.data[i] + B.data[i + 1] + B.data[i + 2]) / 3) * 0.25; D.data[i] = D.data[i + 1] = D.data[i + 2] = g; D.data[i + 3] = 255; }
  }
  const url = (ctx: CanvasRenderingContext2D) => ctx.canvas.toDataURL('image/png');
  const before64 = url(ca), after64 = url(cb);
  ca.putImageData(D, 0, 0);
  return { frames, worst: { t, before: before64, after: after64, diff: url(ca) } };
}
