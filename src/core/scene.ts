// FoxPack scenes: Keyfox projects (assets) placed as instances, each playing one of its named
// clips (or the whole animation) from a start time, at a speed, looping or not, at a depth.
// A camera moves over the scene; layers further away move less (parallax) and zoom less.
// sceneDrawList turns a scene at time t into a draw list, the same thing Keyfox draws, so
// FoxPack's WebGL renderer draws scenes and single assets alike.

import { drawList } from './drawList';
import type { DrawItem, DrawLayer, DrawList } from './drawList';
import { newId } from './ids';
import { valueAt } from './interpolate';
import type { Keyframe, Project } from './types';
import { particleLayers, particlesAt } from './particles';
import type { Particles } from './particles';
import type { SoundClip } from './sound';

export type InstanceProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
export type CameraProp = 'x' | 'y' | 'zoom' | 'rotation';

export interface Instance {
  id: string;
  name: string;
  /** The asset: a project in the library (its id). */
  asset: string;
  /** Which named clip it plays (clip id); none = the whole animation. */
  clip?: string;
  /** Scene time when it starts playing (seconds). Before that it shows its first frame. */
  start: number;
  /** Playback speed (1 = as made, 0.5 = half speed). */
  speed: number;
  loop: boolean;
  /**
   * Distance from the camera: 1 = the main plane (moves with the camera), 2 = twice as far
   * (moves half as much), 0.5 = closer (moves twice as much). Far ones are drawn first.
   */
  depth: number;
  /** Motion in steps: frames per second of its animation (e.g. 8 for a choppy hand-made look); none = smooth. */
  step?: number;
  hidden?: boolean;
  /** Emits copies of the asset instead of showing one (snow, sparks …); the placement is the emitter's. */
  particles?: Particles;
  /** Placement: where the asset's centre goes, its size, turn and opacity (keyframes override). */
  base: Record<InstanceProp, number>;
  tracks: Partial<Record<InstanceProp, Keyframe[]>>;
}

export interface Camera {
  /** The scene point the camera looks at (the centre of the picture at rest is width/2, height/2). */
  base: Record<CameraProp, number>;
  tracks: Partial<Record<CameraProp, Keyframe[]>>;
}

/**
 * A shot: a stretch of scene time (from–to) seen through its own camera. The sequence plays the
 * shots in order, so the edit can cut between angles on the same action or jump ahead.
 * Camera keys are in scene time, like everything else.
 */
export interface Shot {
  id: string;
  name: string;
  from: number;
  to: number;
  camera: Camera;
  /** How it starts: a cut, or a dip through the background colour (half out, half in). */
  transition?: 'cut' | 'dip';
  /** Length of the dip, seconds (default 0.5). */
  dip?: number;
}

/** The look of the scene by depth: atmosphere and focus. Numbers take keyframes. (Picture-wide effects are in `effects`.) */
export type LookProp = 'fog' | 'fogNear' | 'fogFar' | 'blur' | 'focus' | 'focusRange' | 'light' | 'lightAngle' | 'lightHeight';

export const LOOK_DEFAULTS: Record<LookProp, number> = {
  fog: 0, fogNear: 1, fogFar: 6,
  blur: 0, focus: 1, focusRange: 1,
  // Light: strength (0 = off), where it comes from (degrees, 0 = top, clockwise), how high (degrees).
  light: 0, lightAngle: -45, lightHeight: 45,
};

/** The scene light at t, for shading faces with heights (FoxPack's renderer). */
export function lightAt(scene: Scene, t: number): { strength: number; angle: number; elevation: number } {
  return { strength: lookAt(scene, 'light', t), angle: lookAt(scene, 'lightAngle', t), elevation: lookAt(scene, 'lightHeight', t) };
}

/** A slider of an effect. */
export interface EffectParamDef { id: string; label: string; default: number; min?: number; max?: number; step?: number; title?: string }

/**
 * A picture-wide effect, run as a pass over the finished picture, in list order. `type` is a
 * built-in effect (FoxPack's effect list) or 'custom': then `code` is GLSL and `customParams` its sliders.
 * Every slider value takes keyframes.
 */
export interface SceneEffect {
  id: string;
  type: string;
  enabled: boolean;
  name?: string;
  params: { base: Record<string, number>; tracks: Partial<Record<string, Keyframe[]>> };
  code?: string;
  customParams?: EffectParamDef[];
}

export interface Look {
  base: Partial<Record<LookProp, number>>;
  tracks: Partial<Record<LookProp, Keyframe[]>>;
  /** Fog colour (usually the sky's). */
  fogColor?: string;
}

export interface Scene {
  format: 'foxpack';
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  /** Motion in steps for the whole scene (frames per second); none = smooth. Instances can set their own. */
  step?: number;
  camera: Camera;
  instances: Instance[];
  look?: Look;
  /** Picture-wide effects (grading, bloom, custom GLSL …), applied in this order. */
  effects?: SceneEffect[];
  /** The edit: shots played in order. None = the scene plays straight through with its camera. */
  shots?: Shot[];
  /** Sound clips (see core/sound.ts). */
  sounds?: SoundClip[];
}

export function newScene(name = 'Untitled scene'): Scene {
  return {
    format: 'foxpack', version: 1, id: newId('s'), name, width: 1920, height: 1080, fps: 30, duration: 5, background: '#e7e5e4',
    camera: { base: { x: 960, y: 540, zoom: 1, rotation: 0 }, tracks: {} },
    instances: [],
  };
}

export function newInstance(scene: Scene, asset: Project, assetId: string): Instance {
  const fit = Math.min(1, (scene.width * 0.5) / asset.width, (scene.height * 0.5) / asset.height);
  return {
    id: newId('i'), name: asset.name, asset: assetId, start: 0, speed: 1, loop: true, depth: 1,
    base: { x: scene.width / 2, y: scene.height / 2, scale: Number(fit.toFixed(3)), rotation: 0, opacity: 1 },
    tracks: {},
  };
}

/** A value of an instance or the camera at time t. */
export function propAt<P extends string>(o: { base: Record<P, number>; tracks: Partial<Record<P, Keyframe[]>> }, p: P, t: number): number {
  return valueAt(o.tracks[p], t, o.base[p]) as number;
}

const stepped = (t: number, fps?: number) => (fps && fps > 0 ? Math.floor(t * fps + 1e-6) / fps : t);

/** The moment of the asset an instance shows at scene time t (within its clip). */
export function instanceTime(inst: Instance, asset: Project, t: number, sceneStep?: number): number {
  return playTime(inst, asset, t - inst.start, sceneStep);
}

/** The moment of the asset `elapsed` seconds into playing it (clip, speed, steps, loop). */
function playTime(inst: Instance, asset: Project, elapsed: number, sceneStep?: number): number {
  const clip = inst.clip ? asset.clips?.find((c) => c.id === inst.clip) : undefined;
  const from = clip ? clip.from : 0, to = clip ? clip.to : asset.duration;
  const len = Math.max(1e-6, to - from);
  let local = Math.max(0, elapsed * Math.max(0, inst.speed));
  local = stepped(local, inst.step ?? sceneStep);
  if (inst.loop) local = local % len;
  else local = Math.min(local, len);
  return from + local;
}

/**
 * An asset's drawing at moment t, kept for later frames: the same moment comes back (loops,
 * particles of the same age), and then so do the renderer's cached triangles. Per asset object
 * (a reloaded asset starts afresh), at most ASSET_FRAMES moments each.
 */
const frameCache = new WeakMap<Project, Map<number, DrawItem[]>>();
const ASSET_FRAMES = 400;
export function assetFrame(asset: Project, t: number): DrawItem[] {
  let m = frameCache.get(asset);
  if (!m) { m = new Map(); frameCache.set(asset, m); }
  const key = Math.round(t * 1e4);
  let items = m.get(key);
  if (items) { m.delete(key); m.set(key, items); return items; } // most recent last
  items = drawList(asset, key / 1e4).items;
  m.set(key, items);
  if (m.size > ASSET_FRAMES) m.delete(m.keys().next().value!);
  return items;
}

/** Size of what an instance shows (the asset's artboard, or a particle emitter's area). */
export function instanceBox(inst: Instance, asset: { width: number; height: number }): { width: number; height: number } {
  return inst.particles ? { width: Math.max(1, inst.particles.width), height: Math.max(1, inst.particles.height) } : { width: asset.width, height: asset.height };
}

/** A look value at time t (its default when not set). */
export function lookAt(scene: Scene, p: LookProp, t: number): number {
  const l = scene.look;
  return valueAt(l?.tracks[p], t, l?.base[p] ?? LOOK_DEFAULTS[p]) as number;
}

/** How much fog covers a layer at this depth (0..1). */
export function fogAt(scene: Scene, depth: number, t: number): number {
  const amount = lookAt(scene, 'fog', t);
  if (!(amount > 0)) return 0;
  const near = lookAt(scene, 'fogNear', t), far = lookAt(scene, 'fogFar', t);
  const f = far > near ? (depth - near) / (far - near) : depth >= far ? 1 : 0;
  return Math.min(1, Math.max(0, f)) * Math.min(1, amount);
}

/** Blur (in scene pixels) of a layer at this depth: none at the focus depth, full blur at focusRange away and beyond. */
export function blurAt(scene: Scene, depth: number, t: number): number {
  const max = lookAt(scene, 'blur', t);
  if (!(max > 0)) return 0;
  const d = Math.abs(depth - lookAt(scene, 'focus', t)) / Math.max(0.05, lookAt(scene, 'focusRange', t));
  return max * Math.min(1, d);
}

/** How strongly a layer at this depth follows the camera (1 at the main plane). */
export const parallax = (depth: number) => 1 / Math.max(0.05, depth);

/** The scene at time t as a draw list (assets that are missing are skipped). */
export function sceneDrawList(scene: Scene, t: number, assets: Map<string, Project>, camera: Camera = scene.camera): DrawList {
  const cam = (p: CameraProp) => propAt(camera, p, stepped(t, scene.step));
  const cx = cam('x'), cy = cam('y'), zoom = cam('zoom'), crot = cam('rotation');
  const C = { x: scene.width / 2, y: scene.height / 2 };
  // Far first; equal depths keep their order.
  const order = scene.instances.map((inst, i) => ({ inst, i })).filter(({ inst }) => !inst.hidden).sort((a, b) => b.inst.depth - a.inst.depth || a.i - b.i);
  const items: DrawItem[] = [];
  for (const { inst } of order) {
    const asset = assets.get(inst.asset);
    if (!asset) continue;
    const ti = stepped(t, inst.step ?? scene.step);
    const at = instanceTime(inst, asset, t, scene.step);
    const v = (p: InstanceProp) => propAt(inst, p, ti);
    let placed: DrawLayer;
    if (inst.particles) {
      // The emitter: its area sits on the position; the particles move in the scene's units
      // (scale sizes each particle, not the paths they take).
      const ps = inst.particles, box = instanceBox(inst, asset);
      // Particles of the same age look the same: each moment of the asset (to the frame) is drawn once.
      const body = (age: number) => assetFrame(asset, playTime(inst, asset, Math.round(age * scene.fps) / scene.fps, scene.step));
      placed = {
        kind: 'layer', id: inst.id,
        x: v('x') - box.width / 2, y: v('y') - box.height / 2,
        anchor: { x: box.width / 2, y: box.height / 2 },
        rotation: v('rotation'), scale: 1, opacity: v('opacity'),
        body: particleLayers(ps, particlesAt(ps, inst.start, ti), asset, v('scale'), body, inst.id),
      };
    } else {
      placed = {
        kind: 'layer', id: inst.id,
        x: v('x') - asset.width / 2, y: v('y') - asset.height / 2,
        anchor: { x: asset.width / 2, y: asset.height / 2 },
        rotation: v('rotation'), scale: v('scale'), opacity: v('opacity'),
        body: assetFrame(asset, at),
      };
    }
    // The camera, as this depth sees it: the point it looks at lands in the middle of the picture.
    const k = parallax(inst.depth);
    const look = { x: C.x + (cx - C.x) * k, y: C.y + (cy - C.y) * k };
    const camera: DrawLayer = {
      kind: 'layer', id: `cam-${inst.id}`,
      x: C.x - look.x, y: C.y - look.y, anchor: look,
      rotation: -crot, scale: 1 + (zoom - 1) * k, opacity: 1,
      body: [placed],
    };
    // Atmosphere: far layers fade into the fog colour; out of focus ones blur.
    const tl = stepped(t, scene.step);
    const fog = fogAt(scene, inst.depth, tl);
    let item: DrawItem = camera;
    if (fog > 0.001) item = { kind: 'tint', color: scene.look?.fogColor ?? scene.background, amount: fog, body: [item] };
    const blur = blurAt(scene, inst.depth, tl);
    if (blur > 0.25) item = { kind: 'blur', radius: blur, body: [item] };
    items.push(item);
  }
  return { width: scene.width, height: scene.height, background: scene.background, items };
}

/** The camera layers of a scene's draw list (one per instance, through any fog / blur around them), in drawing order. */
export function cameraLayers(list: DrawList): DrawLayer[] {
  const out: DrawLayer[] = [];
  const visit = (it: DrawItem) => {
    if (it.kind === 'layer') out.push(it);
    else if (it.kind === 'tint' || it.kind === 'blur') it.body.forEach(visit);
  };
  list.items.forEach(visit);
  return out;
}

// ---------- Shots and the sequence ----------

export const shotLength = (s: Shot) => Math.max(0, s.to - s.from);

/** How long the edit runs: the shots one after another (the scene's length when it has none). */
export function sequenceDuration(scene: Scene): number {
  return scene.shots?.length ? scene.shots.reduce((a, s) => a + shotLength(s), 0) : scene.duration;
}

/** Where each shot starts in the sequence. */
export function shotStarts(scene: Scene): number[] {
  const out: number[] = [];
  let at = 0;
  for (const s of scene.shots ?? []) { out.push(at); at += shotLength(s); }
  return out;
}

/** A new shot over scene time from–to, starting with this camera (copied). */
export function newShot(scene: Scene, from: number, to: number, camera: Camera): Shot {
  return { id: newId('sh'), name: `Shot ${(scene.shots?.length ?? 0) + 1}`, from, to, camera: structuredClone(camera) };
}

export interface SequenceMoment {
  /** The shot (null: the scene has no shots). */
  shot: Shot | null;
  index: number;
  /** Scene time shown. */
  t: number;
  /** How far the picture has dipped into the background colour (0..1). */
  dip: number;
}

/** What the edit shows at sequence time T. */
export function sequenceAt(scene: Scene, T: number): SequenceMoment {
  const shots = scene.shots ?? [];
  if (!shots.length) return { shot: null, index: -1, t: T, dip: 0 };
  const starts = shotStarts(scene);
  let i = shots.length - 1;
  for (let k = 0; k < shots.length; k++) if (T < starts[k] + shotLength(shots[k]) - 1e-9) { i = k; break; }
  const sh = shots[i];
  const u = Math.max(0, Math.min(shotLength(sh), T - starts[i]));
  const half = (s: Shot) => (s.transition === 'dip' ? Math.max(0.01, s.dip ?? 0.5) / 2 : 0);
  let dip = 0;
  // Into this shot: the dip ends half its length in.
  const hin = half(sh);
  if (hin && u < hin) dip = 1 - u / hin;
  // Out of it: the next shot's dip starts half its length before the end.
  const next = shots[i + 1];
  const hout = next ? half(next) : 0;
  const left = shotLength(sh) - u;
  if (hout && left < hout) dip = Math.max(dip, 1 - left / hout);
  return { shot: sh, index: i, t: sh.from + u, dip: Math.min(1, dip) };
}

/** The edit at sequence time T as a draw list. */
export function sequenceDrawList(scene: Scene, T: number, assets: Map<string, Project>): { list: DrawList; t: number } {
  const m = sequenceAt(scene, T);
  const list = sceneDrawList(scene, m.t, assets, m.shot?.camera);
  if (m.dip > 0.001) list.items = [{ kind: 'tint', color: scene.background, amount: m.dip, body: list.items }];
  return { list, t: m.t };
}

/** When an instance stops changing in scene time: the end of its clip, or never while it loops (the scene's end). */
export function instanceEnd(inst: Instance, asset: Project | undefined, sceneDuration: number): number {
  if (inst.loop || !asset || !(inst.speed > 0)) return sceneDuration;
  const clip = inst.clip ? asset.clips?.find((c) => c.id === inst.clip) : undefined;
  const len = clip ? clip.to - clip.from : asset.duration;
  return Math.min(sceneDuration, inst.start + len / inst.speed);
}

/** Moves every key of a keyed thing that sits at `from` to `to` (a key already at `to` is replaced). */
export function moveKeysAt(o: { tracks: Partial<Record<string, Keyframe[]>> }, from: number, to: number): void {
  for (const ks of Object.values(o.tracks)) {
    if (!ks) continue;
    const k = ks.find((x) => Math.abs(x.time - from) < 1e-4);
    if (!k) continue;
    const clash = ks.findIndex((x) => x !== k && Math.abs(x.time - to) < 1e-4);
    if (clash >= 0) ks.splice(clash, 1);
    k.time = Number(to.toFixed(6));
    ks.sort((a, b) => a.time - b.time);
  }
}

/** Shifts an instance in scene time: when it starts and all its keys. */
export function shiftInstance(inst: Instance, dt: number): void {
  inst.start = Math.max(0, Number((inst.start + dt).toFixed(6)));
  for (const ks of Object.values(inst.tracks)) for (const k of ks ?? []) k.time = Number((k.time + dt).toFixed(6));
}

// ---------- Overview: the camera's frame seen from further back ----------

export interface CamValues { x: number; y: number; zoom: number; rotation: number }

export const cameraAt = (cam: Camera, t: number): CamValues => ({ x: propAt(cam, 'x', t), y: propAt(cam, 'y', t), zoom: propAt(cam, 'zoom', t), rotation: propAt(cam, 'rotation', t) });

/** Corners of what a camera sees on the main plane (depth 1), in scene units, clockwise from top-left. */
export function cameraFrame(scene: Scene, c: CamValues): { x: number; y: number }[] {
  const hw = scene.width / 2 / Math.max(0.01, c.zoom), hh = scene.height / 2 / Math.max(0.01, c.zoom);
  const a = (c.rotation * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos }));
}

/** A camera pulled back far enough to show the picture's area and this camera's frame, with a margin. */
export function overviewCamera(scene: Scene, c: CamValues): Camera {
  const pts = [...cameraFrame(scene, c), { x: 0, y: 0 }, { x: scene.width, y: scene.height }];
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  const zoom = 0.85 * Math.min(scene.width / Math.max(1, x1 - x0), scene.height / Math.max(1, y1 - y0));
  return { base: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom: Math.min(1, zoom), rotation: 0 }, tracks: {} };
}

/** Where a point of the main plane lands in the picture of a camera at rest-turn 0 (the overview). */
export function onPicture(scene: Scene, view: CamValues, p: { x: number; y: number }): { x: number; y: number } {
  return { x: scene.width / 2 + (p.x - view.x) * view.zoom, y: scene.height / 2 + (p.y - view.y) * view.zoom };
}
