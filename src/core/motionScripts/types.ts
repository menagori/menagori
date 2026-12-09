// Motion scripts: one-click changes to animation (the Motion tool, ⇧Q), the way polish scripts
// change drawings. Each script is pure: it gets the layers' tracks inside a stretch of time and
// returns new tracks. The runner (run.ts) splits every track at the range's two edges first, so
// a script that only rewrites keys inside the range leaves the motion outside it as it was.
// See docs/motion-scripts.md.

import type { SettingSpec } from '../polish/types';
import type { Keyframe, PropName, SceneNode, Tracks, Vec } from '../types';
import type { Mat2D } from '../drawList';

export type { SettingSpec };

/** A layer as a motion script sees it. */
export interface MotionTarget {
  id: string;
  name: string;
  /**
   * A copy of the layer (its own tracks split at the range's edges, children untouched): use it
   * to read values (`positionAt` for a curved motion path, `valueAt` for one track).
   */
  node: SceneNode;
  /** Its tracks (the same objects as `node.tracks`). */
  tracks: Tracks;
  /** Its place in the Layers panel, top first (0, 1, 2 …). */
  order: number;
  /** Where its pivot is on the artboard at the range's start. */
  at: Vec;
  /** Its parent's matrix to the artboard at the range's start (to turn a move on the artboard into its own x and y). */
  parent: Mat2D;
}

export interface MotionInput {
  /** The stretch of time to work on (seconds). */
  range: { start: number; end: number };
  fps: number;
  /** The animation's length. */
  duration: number;
  targets: MotionTarget[];
  values: Record<string, number | boolean | string>;
}

export interface MotionResult {
  /**
   * New tracks, whole (keys outside the range are normally left as they came). An empty list
   * removes the track. Tracks not listed stay as they were (without the edge keys).
   */
  set: { id: string; prop: PropName; keys: Keyframe[] }[];
  /** The animation needs to be at least this long (Stagger pushes motion later). */
  duration?: number;
  /** Said after running, in plain words. */
  note?: string;
}

export interface MotionScript {
  id: string;
  name: string;
  /** What it does, in one sentence. */
  tip: string;
  settings: SettingSpec[];
  run(input: MotionInput): MotionResult;
  /**
   * A custom script (the user's own JavaScript): `run` is not called; the code runs in the
   * sandbox (state/scriptSandbox.ts) with the motion helpers (sandboxApi.ts) and its result is
   * checked (validate.ts). See docs/motion-scripts.md → Custom motion scripts.
   */
  custom?: { code: string; approved: boolean; imported?: boolean };
}
