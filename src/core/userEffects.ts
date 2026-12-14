// My effects: a layer's animation saved as an effect of your own, to use on any other layer
// (Effects panel → Mine). Keys are kept relative to the layer's resting look (its values with no
// animation): moves and turns as offsets, size and fading as multiples, progress (draw on, text
// reveal) as it is. Applied, they are built on the target's values at the playhead, like the
// built-in effects, so a slide-in made at one spot slides any layer into its own place.
// Settings when applying: Length (stretches the timing), Distance (moves and motion path
// curves), Strength (turns, slants, size and fading), Flip (left ↔ right or up ↔ down).
// Saved in the browser (ui/userEffectsPrefs.ts); shared as .menagori-effect.json (data only).

import { resolveProps } from './interpolate';
import type { Preset } from './presets';
import type { Bezier, EasingName, Keyframe, PropName, PropValue, SceneNode, Vec } from './types';

/** How a property is kept: an offset from rest, a multiple of rest, or as it is (0…1 progress, colours). */
type Kind = 'offset' | 'factor' | 'absolute';
const KIND: Partial<Record<PropName, Kind>> = {
  x: 'offset', y: 'offset', rotation: 'offset', skew: 'offset', blur: 'offset', stretch: 'offset', stretchAngle: 'offset', dashOffset: 'offset',
  scale: 'factor', opacity: 'factor', fillOpacity: 'factor', width: 'factor', height: 'factor', strokeWidth: 'factor',
  draw: 'absolute', reveal: 'absolute', textStart: 'absolute', fill: 'absolute', stroke: 'absolute',
};
/** Props Distance scales (and Flip turns round); Strength scales the rest of the offsets and the factors. */
const DISTANCE: PropName[] = ['x', 'y'];

export const USER_EFFECT_PREFIX = 'my:';

/** One saved key: seconds from the effect's start, the kept value, its easing and motion path handles. */
export interface UserStep { t: number; v: number | string; e: EasingName; b?: Bezier; pi?: Vec; po?: Vec }

export interface UserEffect {
  id: string;
  name: string;
  /** Seconds from the first key to the last, as saved. */
  length: number;
  /** Per property; `factor` steps hold multiples, `offset` steps differences. */
  tracks: Partial<Record<PropName, { kind: Kind; steps: UserStep[] }>>;
}

export interface UserEffectSettings {
  /** Seconds; 0 or missing: as saved. */
  length?: number;
  /** % of the saved moves (100: as saved). */
  distance?: number;
  /** % of the saved turns, slants, size and fading changes (100: as saved). */
  strength?: number;
  flip?: 'none' | 'h' | 'v';
}

const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/** The layer's resting values: what it looks like with no animation. */
function restOf(node: SceneNode): Record<string, PropValue> {
  return resolveProps({ ...node, tracks: {} }, 0) as unknown as Record<string, PropValue>;
}

/**
 * A layer's keys as an effect. `only`: keys to take (by property and id; from a timeline
 * selection), else every key of every property it can keep. Null when there is nothing to save.
 */
export function effectFromNode(node: SceneNode, name: string, id: string, only?: { prop: PropName; keyId: string }[]): UserEffect | null {
  const rest = restOf(node);
  const picked = (Object.entries(node.tracks) as [PropName, Keyframe[] | undefined][])
    .filter(([prop, keys]) => !!keys?.length && !!KIND[prop])
    .map(([prop, keys]) => [prop, keys!.filter((k) => !only || only.some((o) => o.prop === prop && o.keyId === k.id))] as const)
    .filter(([, keys]) => keys.length > 0);
  if (!picked.length) return null;
  const t0 = Math.min(...picked.flatMap(([, keys]) => keys.map((k) => k.time)));
  const t1 = Math.max(...picked.flatMap(([, keys]) => keys.map((k) => k.time)));
  const tracks: UserEffect['tracks'] = {};
  for (const [prop, keys] of picked) {
    let kind = KIND[prop]!;
    const r = rest[prop];
    if (typeof keys[0].value !== 'number') { if (kind !== 'absolute') continue; }
    // A factor of nothing can't be kept as a multiple: keep the difference instead.
    if (kind === 'factor' && (typeof r !== 'number' || Math.abs(r) < 1e-9)) kind = 'offset';
    const steps = keys.map((k): UserStep => {
      const v = k.value;
      const kept = typeof v !== 'number' || kind === 'absolute' ? v : kind === 'factor' ? v / (r as number) : v - ((r as number) ?? 0);
      return {
        t: round(k.time - t0), v: typeof kept === 'number' ? round(kept) : (kept as string), e: k.easing,
        ...(k.bezier ? { b: [...k.bezier] as Bezier } : {}), ...(k.pathIn ? { pi: { ...k.pathIn } } : {}), ...(k.pathOut ? { po: { ...k.pathOut } } : {}),
      };
    });
    if (steps.some((s) => typeof s.v !== 'number' && typeof s.v !== 'string')) continue;
    tracks[prop] = { kind, steps };
  }
  if (!Object.keys(tracks).length) return null;
  return { id, name: name.trim() || 'My effect', length: round(t1 - t0), tracks };
}

/**
 * The effect as a preset (category Mine), with these settings, so it applies, previews and
 * makes an effect bar like any other.
 */
export function userPreset(fx: UserEffect, settings: UserEffectSettings = {}): Preset {
  const timeScale = settings.length && fx.length > 0 ? settings.length / fx.length : 1;
  const dist = (settings.distance ?? 100) / 100, strength = (settings.strength ?? 100) / 100;
  const flip = settings.flip ?? 'none';
  const sign = (prop: PropName) => (flip === 'h' && (prop === 'x' || prop === 'rotation' || prop === 'skew')) || (flip === 'v' && (prop === 'y' || prop === 'rotation' || prop === 'skew')) ? -1 : 1;
  const handle = (h: Vec | undefined) => (h ? { x: round(h.x * dist * (flip === 'h' ? -1 : 1), 2), y: round(h.y * dist * (flip === 'v' ? -1 : 1), 2) } : undefined);
  return {
    id: `${USER_EFFECT_PREFIX}${fx.id}`,
    label: fx.name,
    icon: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z',
    category: 'Mine',
    build(p, start) {
      const plan: ReturnType<Preset['build']> = {};
      const props = p as unknown as Record<string, PropValue>;
      for (const [prop, tr] of Object.entries(fx.tracks) as [PropName, UserEffect['tracks'][PropName]][]) {
        if (!tr) continue;
        const base = props[prop];
        plan[prop] = tr.steps.map((s) => {
          let v: PropValue = s.v;
          if (typeof s.v === 'number' && tr.kind !== 'absolute') {
            const b = typeof base === 'number' ? base : 0;
            if (tr.kind === 'factor') v = round(b * (1 + (s.v - 1) * strength));
            else v = round(b + s.v * sign(prop) * (DISTANCE.includes(prop) ? dist : strength));
            if (prop === 'opacity' || prop === 'fillOpacity') v = Math.max(0, Math.min(1, v as number));
            if (prop === 'scale' || prop === 'width' || prop === 'height' || prop === 'strokeWidth') v = Math.max(0, v as number);
          }
          return { t: start + s.t * timeScale, v, e: s.e, ...(s.b ? { b: s.b } : {}), ...(prop === 'x' ? { pi: handle(s.pi), po: handle(s.po) } : {}) };
        });
      }
      return plan;
    },
  };
}

// ---------- Files (.menagori-effect.json) ----------

const FORMAT = 'menagori-effect';

/** One or more effects as a file's text. */
export function effectsToFile(list: UserEffect[]): string {
  return JSON.stringify({ format: FORMAT, version: 1, effects: list }, null, 2);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const EASINGS: EasingName[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'hold', 'custom'];
const vec = (v: unknown): Vec | undefined => (v && typeof v === 'object' && isNum((v as Vec).x) && isNum((v as Vec).y) ? { x: (v as Vec).x, y: (v as Vec).y } : undefined);

/** Effects read from a file's text, checked (unknown properties and broken steps are left out). Throws on a file that isn't one. */
export function effectsFromFile(text: string): UserEffect[] {
  const data = JSON.parse(text);
  if (!data || data.format !== FORMAT || !Array.isArray(data.effects)) throw new Error('This is not a menagori effect file.');
  const out: UserEffect[] = [];
  for (const e of data.effects) {
    if (!e || typeof e.name !== 'string' || !e.tracks || typeof e.tracks !== 'object') continue;
    const tracks: UserEffect['tracks'] = {};
    for (const [prop, tr] of Object.entries(e.tracks) as [PropName, { kind?: unknown; steps?: unknown }][]) {
      if (!KIND[prop] || !tr || !Array.isArray(tr.steps) || !['offset', 'factor', 'absolute'].includes(tr.kind as string)) continue;
      const steps: UserStep[] = [];
      for (const s of tr.steps as Record<string, unknown>[]) {
        if (!s || !isNum(s.t) || s.t < 0 || !(isNum(s.v) || typeof s.v === 'string') || !EASINGS.includes(s.e as EasingName)) continue;
        const b = Array.isArray(s.b) && s.b.length === 4 && s.b.every(isNum) ? (s.b as Bezier) : undefined;
        steps.push({ t: s.t, v: s.v as number | string, e: s.e as EasingName, ...(b ? { b } : {}), ...(vec(s.pi) ? { pi: vec(s.pi) } : {}), ...(vec(s.po) ? { po: vec(s.po) } : {}) });
      }
      if (steps.length) tracks[prop] = { kind: tr.kind as Kind, steps: steps.sort((a, b) => a.t - b.t) };
    }
    if (!Object.keys(tracks).length) continue;
    const length = Math.max(0, ...Object.values(tracks).flatMap((tr) => tr!.steps.map((s) => s.t)));
    out.push({ id: typeof e.id === 'string' ? e.id : Math.random().toString(36).slice(2), name: e.name.slice(0, 60), length, tracks });
  }
  return out;
}

// ---------- My curves (the easing curve editor) ----------

export interface UserCurve { id: string; name: string; bezier: Bezier }

const CURVES_FORMAT = 'menagori-curves';

export function curvesToFile(list: UserCurve[]): string {
  return JSON.stringify({ format: CURVES_FORMAT, version: 1, curves: list }, null, 2);
}

/** Curves from stored data or a file: kept only with a name and four numbers (time handles 0…1). */
export function readCurves(v: unknown): UserCurve[] {
  if (!Array.isArray(v)) return [];
  return v.filter((c) => c && typeof c.name === 'string' && Array.isArray(c.bezier) && c.bezier.length === 4 && c.bezier.every(isNum) && c.bezier[0] >= 0 && c.bezier[0] <= 1 && c.bezier[2] >= 0 && c.bezier[2] <= 1)
    .map((c) => ({ id: typeof c.id === 'string' ? c.id : Math.random().toString(36).slice(2), name: c.name.slice(0, 40), bezier: [...c.bezier] as Bezier }));
}

export function curvesFromFile(text: string): UserCurve[] {
  const data = JSON.parse(text);
  if (!data || data.format !== CURVES_FORMAT) throw new Error('This is not a menagori curves file.');
  return readCurves(data.curves);
}
