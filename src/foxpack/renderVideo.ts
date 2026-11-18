// Scene → video file: every frame drawn with the WebGL renderer (on its own canvas, so the
// preview is untouched), supersampled for smooth edges, then encoded to MP4 or WebM.

import { GLRenderer } from './gl/renderer';
import { lightAt, sceneDepths, sequenceDrawList, sequenceDuration } from '../core/scene';
import { resolveEffects } from './effects';
import type { Scene } from '../core/scene';
import type { Project } from '../core/types';
import { encodeVideoFrames } from '../ui/videoEncode';
import { mixScene, RATE } from './audio';

export interface SceneVideoOptions {
  format: 'mp4' | 'webm';
  /** Output height in pixels (width follows the scene's shape). */
  height: number;
  /** 1 = draft, 2 = smooth (default), 3 = finest. */
  supersample: number;
  /** WebM only: keep transparency (no background). */
  transparent?: boolean;
  /** Put the scene's sounds in the file (default true). */
  sound?: boolean;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export const videoSize = (scene: Scene, height: number) => ({ width: even((scene.width * height) / scene.height), height: even(height) });
/** Frames of the video: the edit (shots in order) or, without shots, the whole scene. */
export const frameCount = (scene: Scene) => Math.max(1, Math.round(sequenceDuration(scene) * scene.fps));

export async function renderSceneVideo(scene: Scene, assets: Map<string, Project>, o: SceneVideoOptions, progress: (done: number, total: number, label: string) => void, check: () => void): Promise<{ blob: Blob; filename: string }> {
  const { width: w, height: h } = videoSize(scene, o.height);
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const r = new GLRenderer(canvas);
  const alpha = o.format === 'webm' && !!o.transparent;
  const px = alpha ? new Uint8Array(w * h * 4) : null;
  const flipped = alpha ? new Uint8ClampedArray(w * h * 4) : null;
  try {
    if (o.sound !== false && scene.sounds?.length) progress(0, frameCount(scene), 'Mixing sound');
    const mix = o.sound === false ? null : await mixScene(scene, frameCount(scene) / scene.fps);
    const blob = await encodeVideoFrames({
      format: o.format, width: w, height: h, fps: scene.fps, frames: frameCount(scene), progress, check,
      ...(mix ? { audio: { channels: mix, sampleRate: RATE } } : {}),
      frame: async (i) => {
        const { list, t } = sequenceDrawList(scene, i / scene.fps, assets);
        r.render(list, { width: w, height: h, supersample: o.supersample, transparent: alpha, effects: resolveEffects(scene, t), depths: sceneDepths(scene), light: lightAt(scene, t), time: i / scene.fps, frame: i });
        return canvas as CanvasImageSource;
      },
      alphaPixels: alpha
        ? () => {
            // WebGL rows run bottom-up; the encoder wants top-down.
            const gl = r.gl;
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px!);
            for (let y = 0; y < h; y++) flipped!.set(px!.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
            return flipped!;
          }
        : undefined,
    });
    const base = (scene.name || 'scene').replace(/[^\w.-]+/g, '-');
    return { blob, filename: `${base}.${o.format}` };
  } finally {
    r.dispose();
  }
}
