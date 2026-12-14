// FoxPack scenes: menagori projects (assets) placed as instances, each playing one of its named
// clips (or the whole animation) from a start time, at a speed, looping or not, at a depth.
// A camera moves over the scene; layers further away move less (parallax) and zoom less.
// sceneDrawList turns a scene at time t into a draw list, the same thing menagori draws, so
// FoxPack's WebGL renderer draws scenes and single assets alike.

import { drawList, layerMatrix, mulMat } from './drawList';
import type { DrawItem, DrawLayer, DrawList, Mat2D } from './drawList';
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
   * (moves half as much); below 1 is in front: 0 moves twice as much, -1 three times (see
   * `parallax`). Far ones are drawn first.
   */
  depth: number;
  /** Motion in steps: frames per second of its animation (e.g. 8 for a choppy hand-made look); none = smooth. */
  step?: number;
  hidden?: boolean;
  /** Can't be picked or dragged in the preview (still editable in its panel). */
  locked?: boolean;
  /** The group it belongs to (a folder in the scene list). */
  group?: string;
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
  /** Follows an instance: on the followed axes the camera's look point comes from it, not from x / y. */
  follow?: CameraFollow;
}

/**
 * The camera follows an instance. The instance may move freely inside a zone around the middle
 * of the picture; when it pushes past the zone's edge the camera moves with it, catching up over
 * `lag` seconds. Axes are the picture's (left–right, up–down). Zoom and turn keep their keys.
 */
export interface CameraFollow {
  /** The instance id. */
  target: string;
  /** Follow left–right / up–down. */
  x: boolean;
  y: boolean;
  /** Size of the free zone, % of the picture's width / height (0 = always in the middle). */
  zoneW: number;
  zoneH: number;
  /** Seconds to catch up (0 = at once). */
  lag: number;
}

export const FOLLOW_DEFAULTS: Omit<CameraFollow, 'target'> = { x: true, y: true, zoneW: 30, zoneH: 30, lag: 0.3 };

/**
 * How strongly each depth follows the camera. `strength` scales depth's effect for the whole
 * scene (0 = flat, 1 = natural (`parallax`), 2 = twice as strong); `depths` sets the amount of one
 * depth outright (1 = moves fully with the camera, 0 = stays put) and / or names it ("Sky",
 * "Foreground").
 */
export interface Parallax {
  strength?: number;
  depths?: DepthSetting[];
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
  /**
   * Groups of instances: folders in the scene list that hide, lock and move together. Drawing
   * order still follows depth (a group can hold instances at several depths).
   */
  groups?: InstanceGroup[];
  /** How much each depth follows the camera (none = natural, see `parallax`). */
  parallax?: Parallax;
}

export interface InstanceGroup { id: string; name: string; hidden?: boolean; locked?: boolean; /** Folded in the scene list. */ closed?: boolean }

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

/**
 * How strongly a layer at this depth follows the camera (1 at the main plane). Behind it (depth
 * above 1) as a distance: 1 / depth. In front (below 1, zero and negative too) each step adds one
 * more camera move: 2 − depth (0 → 2, −1 → 3). Both sides meet smoothly at 1.
 */
export const parallax = (depth: number) => (depth >= 1 ? 1 / depth : 2 - depth);

const sameDepth = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** A depth's own amount, if the scene sets one. */
/** One depth's own settings: how much it moves, a name. An entry has at least one of them. */
export interface DepthSetting { depth: number; amount?: number; label?: string }

const depthSetting = (scene: Scene, depth: number) => scene.parallax?.depths?.find((d) => sameDepth(d.depth, depth));
export const parallaxOverride = (scene: Scene, depth: number): number | undefined => depthSetting(scene, depth)?.amount;
/** A depth's name, if it has one. */
export const depthLabel = (scene: Scene, depth: number): string | undefined => depthSetting(scene, depth)?.label;
/** The named depths, nearest first. */
export const depthLabels = (scene: Scene): { depth: number; label: string }[] =>
  (scene.parallax?.depths ?? []).filter((d) => d.label).map((d) => ({ depth: d.depth, label: d.label! })).sort((a, b) => a.depth - b.depth);

/** Changes a depth's settings; an entry left with nothing is removed, and so are empty parallax settings. */
function updateDepthSetting(scene: Scene, depth: number, fn: (d: DepthSetting) => void): void {
  const p = (scene.parallax ??= {});
  const rest = (p.depths ?? []).filter((d) => !sameDepth(d.depth, depth));
  const e: DepthSetting = { ...depthSetting(scene, depth), depth };
  fn(e);
  if (e.amount === undefined) delete e.amount;
  if (!e.label) delete e.label;
  p.depths = e.amount !== undefined || e.label ? [...rest, e].sort((a, b) => a.depth - b.depth) : rest;
  if (!p.depths.length) delete p.depths;
  if (p.strength === undefined && !p.depths) delete scene.parallax;
}

/** Names a depth (an empty name removes it). */
export function setDepthLabel(scene: Scene, depth: number, label: string | undefined): void {
  updateDepthSetting(scene, depth, (d) => { d.label = label?.trim() || undefined; });
}

/** Moves a depth: its instances and its settings (they win over settings already at the new depth). */
export function moveDepth(scene: Scene, from: number, to: number): void {
  if (sameDepth(from, to)) return;
  for (const i of scene.instances) if (sameDepth(i.depth, from)) i.depth = to;
  const s = depthSetting(scene, from);
  if (!s) return;
  updateDepthSetting(scene, from, (d) => { delete d.amount; delete d.label; });
  updateDepthSetting(scene, to, (d) => { if (s.amount !== undefined) d.amount = s.amount; if (s.label) d.label = s.label; });
}

/** What a depth gets from the scene's strength alone (no amount of its own). */
export function parallaxNatural(scene: Scene, depth: number): number {
  const s = scene.parallax?.strength ?? 1;
  return Math.max(0, 1 + (parallax(depth) - 1) * s);
}

/** How strongly a layer at this depth follows the camera's move and zoom in this scene (1 = fully). */
export function parallaxAt(scene: Scene, depth: number): number {
  return Math.max(0, parallaxOverride(scene, depth) ?? parallaxNatural(scene, depth));
}

/** Sets (or, with undefined, clears) a depth's own amount. */
export function setParallaxDepth(scene: Scene, depth: number, amount: number | undefined): void {
  updateDepthSetting(scene, depth, (d) => { d.amount = amount; });
}

// ---------- The camera at a moment, following an instance ----------

type V2 = { x: number; y: number };
const rot = (p: V2, deg: number): V2 => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return { x: c * p.x - s * p.y, y: s * p.x + c * p.y }; };

/** The look point that puts the instance in the middle of the picture (its depth's parallax taken into account). */
function followPoint(scene: Scene, inst: Instance, t: number): V2 {
  const k = Math.max(0.05, parallaxAt(scene, inst.depth));
  const C = { x: scene.width / 2, y: scene.height / 2 };
  const ti = stepped(t, inst.step ?? scene.step);
  return { x: C.x + (propAt(inst, 'x', ti) - C.x) / k, y: C.y + (propAt(inst, 'y', ti) - C.y) / k };
}

/** Follow paths, per camera object, kept while what they depend on stays the same. */
const followCache = new WeakMap<Camera, { sig: string; xs: number[]; ys: number[] }>();

/**
 * The look point of a following camera at frame n. The path is worked out frame by frame from
 * the start (the free zone and catching up depend on where the camera was), once per camera
 * object, so any frame can still be drawn on its own.
 */
function followAtFrame(scene: Scene, cam: Camera, f: CameraFollow, inst: Instance, n: number): V2 {
  const sig = JSON.stringify([f, inst.depth, inst.step, inst.base.x, inst.base.y, inst.tracks.x, inst.tracks.y, cam.base, cam.tracks, scene.fps, scene.step, scene.width, scene.height, scene.parallax]);
  let c = followCache.get(cam);
  if (!c || c.sig !== sig) {
    c = { sig, xs: [], ys: [] };
    followCache.set(cam, c);
  }
  const fps = Math.max(1, scene.fps), dt = 1 / fps;
  const own = (t: number): V2 => ({ x: propAt(cam, 'x', t), y: propAt(cam, 'y', t) });
  const k = Math.max(0.05, parallaxAt(scene, inst.depth));
  for (let i = c.xs.length; i <= n; i++) {
    const t = i * dt;
    const turn = propAt(cam, 'rotation', t), zoom = propAt(cam, 'zoom', t);
    const T = followPoint(scene, inst, t), O = own(t);
    let P: V2;
    if (i === 0) P = T;
    else {
      P = { x: c.xs[i - 1], y: c.ys[i - 1] };
      // How far the instance is from the middle, along the picture's axes, in look-point units.
      const s = Math.max(0.01, 1 + (zoom - 1) * k) * k;
      const hx = ((f.zoneW / 100) * scene.width) / 2 / s, hy = ((f.zoneH / 100) * scene.height) / 2 / s;
      const d = rot({ x: T.x - P.x, y: T.y - P.y }, -turn);
      const ex = d.x > hx ? d.x - hx : d.x < -hx ? d.x + hx : 0;
      const ey = d.y > hy ? d.y - hy : d.y < -hy ? d.y + hy : 0;
      const e = rot({ x: ex, y: ey }, turn);
      const a = f.lag > 0 ? 1 - Math.exp(-dt / f.lag) : 1;
      P = { x: P.x + e.x * a, y: P.y + e.y * a };
    }
    // Axes not followed keep the camera's own keys.
    const p = rot(P, -turn), o = rot(O, -turn);
    P = rot({ x: f.x ? p.x : o.x, y: f.y ? p.y : o.y }, turn);
    c.xs.push(P.x); c.ys.push(P.y);
  }
  return { x: c.xs[n], y: c.ys[n] };
}

/** The camera's values at t: its keys, with the look point from the instance it follows (if any). */
export function cameraNow(scene: Scene, cam: Camera, t: number): CamValues {
  const v = cameraAt(cam, t);
  const f = cam.follow;
  const inst = f && (f.x || f.y) ? scene.instances.find((i) => i.id === f.target) : undefined;
  if (!f || !inst) return v;
  const u = Math.max(0, t) * Math.max(1, scene.fps), n = Math.floor(u), w = u - n;
  const a = followAtFrame(scene, cam, f, inst, n);
  const p = w > 1e-6 ? (() => { const b = followAtFrame(scene, cam, f, inst, n + 1); return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w }; })() : a;
  return { ...v, x: p.x, y: p.y };
}

/** The camera layer's matrix for a depth's parallax k: the look point lands in the middle, zoom and turn around it. */
function cameraLayerAt(C: V2, c: CamValues, k: number): Omit<DrawLayer, 'id' | 'body' | 'kind' | 'opacity'> {
  const look = { x: C.x + (c.x - C.x) * k, y: C.y + (c.y - C.y) * k };
  return { x: C.x - look.x, y: C.y - look.y, anchor: look, rotation: -c.rotation, scale: 1 + (c.zoom - 1) * k };
}

const invMat = (m: Mat2D): Mat2D => {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
};

/**
 * The scene at time t as a draw list (assets that are missing are skipped).
 * `overview`: pulled back to show more than the camera sees. Every layer is placed as this
 * camera sees it (its parallax), then the camera's picture is shown at its frame on the main
 * plane, as seen from the overview's look point and zoom. So inside the frame is exactly what
 * the camera films, and outside it carries on.
 */
export function sceneDrawList(scene: Scene, t: number, assets: Map<string, Project>, camera: Camera = scene.camera, overview?: CamValues): DrawList {
  const cv = cameraNow(scene, camera, stepped(t, scene.step));
  const C = { x: scene.width / 2, y: scene.height / 2 };
  // Picture of the camera → overview picture (identity without an overview).
  const toView = overview
    ? mulMat(layerMatrix({ kind: 'layer', id: '', opacity: 1, body: [], ...cameraLayerAt(C, { ...overview, rotation: 0 }, 1) }), invMat(layerMatrix({ kind: 'layer', id: '', opacity: 1, body: [], ...cameraLayerAt(C, cv, 1) })))
    : null;
  // Far first; equal depths keep their order.
  const order = scene.instances.map((inst, i) => ({ inst, i })).filter(({ inst }) => instanceShown(scene, inst)).sort((a, b) => b.inst.depth - a.inst.depth || a.i - b.i);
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
    let camera: DrawLayer = { kind: 'layer', id: `cam-${inst.id}`, ...cameraLayerAt(C, cv, parallaxAt(scene, inst.depth)), opacity: 1, body: [placed] };
    if (toView) {
      // One turn + scale + move: written back as a layer with its anchor at the origin.
      const m = mulMat(toView, layerMatrix(camera));
      camera = { ...camera, x: m[4], y: m[5], anchor: { x: 0, y: 0 }, rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI, scale: Math.hypot(m[0], m[1]) };
    }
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

/**
 * Depth of each instance's camera layer (by its draw-list id, `cam-<instance id>`), and the
 * nearest and furthest depth of the visible instances: what effects read with depth(uv).
 */
export function sceneDepths(scene: Scene): { layers: Map<string, number>; near: number; far: number } {
  const shown = scene.instances.filter((i) => instanceShown(scene, i));
  const layers = new Map(shown.map((i) => [`cam-${i.id}`, i.depth] as const));
  const ds = shown.map((i) => i.depth);
  return { layers, near: ds.length ? Math.min(...ds) : 1, far: ds.length ? Math.max(...ds) : 1 };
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

// ---------- Keys on the timeline: copy, paste, delete, move (a timeline dot = every key of one thing at one time) ----------

/** Something with keyed numbers: an instance, a camera. */
export interface KeyedThing { base: Record<string, number>; tracks: Partial<Record<string, Keyframe[]>> }

/** A copied key: which thing it came from, its property, and its time after the earliest copied key. */
export interface CopiedSceneKey { owner: string; prop: string; dt: number; key: Keyframe }

const sameTime = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const atAny = (t: number, times: number[]) => times.some((x) => sameTime(x, t));

/**
 * Which keys: every property's key at these times, or a test of property and time (a timeline
 * row's dot is all of a thing's keys at a time; a value's own row picks one property's).
 */
export type KeyPick = number[] | ((prop: string, time: number) => boolean);
const picks = (p: KeyPick, prop: string, time: number) => (Array.isArray(p) ? atAny(time, p) : p(prop, time));

/** Copies the picked keys of several things; times become offsets from the earliest one. */
export function copySceneKeys(from: { owner: string; o: KeyedThing; times: KeyPick }[]): CopiedSceneKey[] {
  const out: (CopiedSceneKey & { t: number })[] = [];
  for (const { owner, o, times } of from) {
    for (const [prop, ks] of Object.entries(o.tracks)) {
      for (const k of ks ?? []) if (picks(times, prop, k.time)) out.push({ owner, prop, dt: 0, t: k.time, key: structuredClone(k) });
    }
  }
  const t0 = Math.min(...out.map((c) => c.t));
  return out.map(({ t, ...c }) => ({ ...c, dt: Number((t - t0).toFixed(6)) }));
}

/**
 * Pastes copied keys onto a thing, the earliest at `at`. Properties the thing doesn't have (a
 * camera's zoom on an instance) are skipped, so are keys past `duration`; a key already at that
 * time is replaced. Returns the times that got keys.
 */
export function pasteSceneKeys(o: KeyedThing, keys: CopiedSceneKey[], at: number, duration: number): number[] {
  const times = new Set<number>();
  for (const c of keys) {
    if (!(c.prop in o.base) && !(c.prop in o.tracks)) continue;
    const t = Number((at + c.dt).toFixed(6));
    if (t > duration + 1e-4) continue;
    const ks = (o.tracks[c.prop] ??= []);
    const clash = ks.findIndex((x) => sameTime(x.time, t));
    if (clash >= 0) ks.splice(clash, 1);
    ks.push({ ...structuredClone(c.key), id: newId('k'), time: t });
    ks.sort((a, b) => a.time - b.time);
    times.add(t);
  }
  return [...times];
}

/** Deletes a thing's picked keys. A property left with no keys keeps the value of its earliest deleted key. */
export function deleteKeysAtTimes(o: KeyedThing, times: KeyPick): void {
  for (const [prop, ks] of Object.entries(o.tracks)) {
    if (!ks) continue;
    const gone = ks.filter((k) => picks(times, prop, k.time));
    if (!gone.length) continue;
    const rest = ks.filter((k) => !gone.includes(k));
    if (rest.length) o.tracks[prop] = rest;
    else { o.base[prop] = gone[0].value as number; delete o.tracks[prop]; }
  }
}

/** Moves a thing's picked keys (times as in `original`) by dt, starting from `original`'s keys; other keys at a landing time are replaced. */
export function moveKeyTimesFrom(o: KeyedThing, original: KeyedThing, times: KeyPick, dt: number): void {
  o.tracks = structuredClone(original.tracks);
  for (const [prop, ks] of Object.entries(o.tracks)) {
    if (!ks) continue;
    const moving = ks.filter((k) => picks(times, prop, k.time));
    if (!moving.length) continue;
    for (const k of moving) k.time = Number((k.time + dt).toFixed(6));
    const kept = ks.filter((k) => moving.includes(k) || !moving.some((m) => sameTime(m.time, k.time)));
    kept.sort((a, b) => a.time - b.time);
    ks.splice(0, ks.length, ...kept);
  }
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

// ---------- The scene list: order, groups, hiding and locking ----------

export const groupOf = (scene: Scene, inst: Instance): InstanceGroup | undefined => (inst.group ? scene.groups?.find((g) => g.id === inst.group) : undefined);
/** Drawn: neither it nor its group is hidden. */
export const instanceShown = (scene: Scene, inst: Instance): boolean => !inst.hidden && !groupOf(scene, inst)?.hidden;
/** Can't be picked in the preview: it or its group is locked. */
export const instanceLocked = (scene: Scene, inst: Instance): boolean => !!inst.locked || !!groupOf(scene, inst)?.locked;

/** Instances front first: nearer depths first, and at one depth the later drawn (in front) first. */
export function listOrder(scene: Scene, insts = scene.instances): Instance[] {
  const at = new Map(scene.instances.map((x, n) => [x.id, n]));
  return [...insts].sort((a, b) => a.depth - b.depth || at.get(b.id)! - at.get(a.id)!);
}

export type ListItem = { kind: 'instance'; inst: Instance } | { kind: 'group'; group: InstanceGroup; members: Instance[] };

/** The scene list, front first: instances outside groups, and groups where their frontmost member is. */
export function sceneList(scene: Scene): ListItem[] {
  const out: ListItem[] = [];
  const seen = new Set<string>();
  for (const inst of listOrder(scene)) {
    const g = groupOf(scene, inst);
    if (!g) out.push({ kind: 'instance', inst });
    else if (!seen.has(g.id)) { seen.add(g.id); out.push({ kind: 'group', group: g, members: listOrder(scene, scene.instances.filter((i) => i.group === g.id)) }); }
  }
  return out;
}

/** Drops groups with no instances (and the list of groups when none are left). */
export function pruneGroups(scene: Scene): void {
  if (!scene.groups) return;
  scene.groups = scene.groups.filter((g) => scene.instances.some((i) => i.group === g.id));
  for (const i of scene.instances) if (i.group && !scene.groups.some((g) => g.id === i.group)) delete i.group;
  if (!scene.groups.length) delete scene.groups;
}

/** Puts instances (and the members of groups among the ids) into a new group. Returns its id. */
export function groupInstances(scene: Scene, ids: string[], name = 'Group'): string {
  const g: InstanceGroup = { id: newId('grp'), name };
  const members = new Set(ids.flatMap((id) => (scene.groups?.some((x) => x.id === id) ? scene.instances.filter((i) => i.group === id).map((i) => i.id) : [id])));
  (scene.groups ??= []).push(g);
  for (const i of scene.instances) if (members.has(i.id)) i.group = g.id;
  pruneGroups(scene);
  return g.id;
}

/** Takes a group's instances out of it and removes it. */
export function ungroup(scene: Scene, groupId: string): void {
  for (const i of scene.instances) if (i.group === groupId) delete i.group;
  pruneGroups(scene);
}

/**
 * Moves an instance or a group in the scene list, above (in front of) or below (behind) another
 * row, or into a group. Drawing order follows depth, so a moved instance takes the depth of the
 * instance it lands next to (and its group); a moved group shifts all its depths by the same
 * amount, keeping their spread. Dropping into a group keeps the depth.
 */
export function moveInList(scene: Scene, dragged: string, target: string, where: 'above' | 'below' | 'into'): void {
  const isGroup = (id: string) => !!scene.groups?.some((g) => g.id === id);
  const members = (gid: string) => listOrder(scene, scene.instances.filter((i) => i.group === gid));
  if (dragged === target) return;
  if (!isGroup(dragged) && where === 'into' && isGroup(target)) {
    const inst = scene.instances.find((i) => i.id === dragged);
    if (inst) inst.group = target;
    pruneGroups(scene);
    return;
  }
  // The instance it lands next to: for a group row, its frontmost member (above) or backmost (below).
  const ref = isGroup(target) ? (where === 'below' ? members(target).at(-1) : members(target)[0]) : scene.instances.find((i) => i.id === target);
  if (!ref) return;
  const moving = isGroup(dragged) ? members(dragged) : scene.instances.filter((i) => i.id === dragged);
  if (!moving.length || moving.includes(ref)) return;
  if (isGroup(dragged)) {
    const delta = ref.depth - moving[0].depth;
    for (const m of moving) m.depth = Number((m.depth + delta).toFixed(6));
  } else {
    moving[0].depth = ref.depth;
    const g = isGroup(target) ? undefined : ref.group;
    if (g) moving[0].group = g; else delete moving[0].group;
  }
  // In the array, later = in front: above → just after ref, below → just before it (drawing order, back first).
  const rest = scene.instances.filter((i) => !moving.includes(i));
  const at = rest.indexOf(ref) + (where === 'below' ? 0 : 1);
  rest.splice(at, 0, ...[...moving].reverse());
  scene.instances = rest;
  pruneGroups(scene);
}
