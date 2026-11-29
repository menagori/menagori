// Physics settings: one physics world per project, stored as a generator (core/generators.ts)
// of kind 'physics'. Only physical layers (listed in `bodies`) and solid guides take part.
// Units are the artboard's: pixels, seconds, degrees. (The backend converts to metres.)

import type { Generator, Project } from '../types';

export interface BodySettings {
  /** The physical layer. */
  id: string;
  /**
   * 'time': physics moves it from `at` on. 'hit': it waits where it is at 0 s until a physical
   * layer hits it. 'never': a solid obstacle (a ramp, a paddle, a moving platform): it only ever
   * follows its own keys, pushing physical layers it meets; physics writes nothing on it.
   */
  start: 'time' | 'hit' | 'never';
  /** Seconds (start 'time'). */
  at: number;
  /** Launch speed along `direction`, px/s. 0 = just drops. */
  force: number;
  /** Degrees on the artboard: 0 = right, −90 = up, 90 = down. */
  direction: number;
  /** Turns per second at the start; negative turns the other way. */
  spin: number;
  /** 0 = lands dead … 1 = bounces back as high as it fell. */
  bounciness: number;
  /** 0 = ice … 1 = rubber. */
  friction: number;
  /** Heavier bodies push lighter ones further. */
  weight: number;
  /** Slows it in the air: 0 = none. */
  airDrag: number;
  /** It stops once it is slower than this (px/s). */
  rest: number;
  /** 0 = rigid … 1 = jelly: how much it flattens when it lands (uses Stretch). */
  squash: number;
  /** Stretches along its path when it moves fast (0 = off). */
  speedStretch: number;
  /** Off: it only hits solid guides, and passes through other physical layers. */
  hitsOthers: boolean;
  /** Takes the speed and spin its own animation has at the start, plus the throw. */
  fromMotion: boolean;
}

/**
 * A force point: an empty group (its pivot is where the force is) that pushes physical layers
 * away or pulls them in. It moves like any layer, so a keyed or path-following force point
 * moves the force. A hidden one does nothing.
 */
export interface ForceSettings {
  /** The empty group. */
  id: string;
  kind: 'push' | 'pull';
  /**
   * 'once': a kick at `at` (strength = px/s of speed given at the point).
   * 'steady': from `at` to `until` (strength = px/s² at the point, like gravity).
   */
  when: 'once' | 'steady';
  strength: number;
  /** Seconds. */
  at: number;
  /** Seconds ('steady' only). */
  until: number;
  /** px: layers further away feel nothing. 0 = everywhere (then nothing fades). */
  reach: number;
  /** 0 = the same everywhere in reach … 1 = softer further away, nothing at the edge. */
  fade: number;
  /** Only these physical layers (absent = all of them). */
  only?: string[];
}

export interface PhysicsSettings {
  /** px/s². */
  gravity: number;
  /** Degrees: 90 = down. */
  gravityAngle: number;
  bodies: BodySettings[];
  forces: ForceSettings[];
  /**
   * Played backwards: the run is made as usual, then written mirrored in time over the physics
   * window (from the earliest start to *Ends at*), so the layers end where they were drawn.
   */
  backwards: boolean;
}

export const PHYSICS_KIND = 'physics' as const;
export const PX_PER_M = 50;

export const DEFAULT_PHYSICS: Omit<PhysicsSettings, 'bodies' | 'forces'> = { gravity: 980, gravityAngle: 90, backwards: false };

export function defaultBody(id: string, at: number): BodySettings {
  return {
    id, start: 'time', at, force: 0, direction: -45, spin: 0,
    bounciness: 0.5, friction: 0.4, weight: 1, airDrag: 0.02, rest: 4,
    squash: 0.3, speedStretch: 0, hitsOthers: true, fromMotion: true,
  };
}

/** A new force point: a burst at `at` (presets.FORCES 'burst'). */
export function defaultForce(id: string, at: number, until: number): ForceSettings {
  return { id, kind: 'push', when: 'once', strength: 600, at, until, reach: 400, fade: 0.5 };
}

/** Guide defaults. */
/** 0: the layers' own bounciness decides (bounciness mixes as the larger of the two). */
export const GUIDE_BOUNCINESS = 0;
export const GUIDE_FRICTION = 0.6;

/** The project's physics world (there is at most one). */
export const physicsOf = (p: Project): Generator | undefined => p.generators?.find((g) => g.kind === PHYSICS_KIND);

/** Settings with defaults filled in (files may lack newer fields). */
export function physicsSettings(g: Generator): PhysicsSettings {
  const s = g.settings as Partial<PhysicsSettings>;
  return {
    gravity: s.gravity ?? DEFAULT_PHYSICS.gravity,
    gravityAngle: s.gravityAngle ?? DEFAULT_PHYSICS.gravityAngle,
    backwards: s.backwards ?? false,
    bodies: (s.bodies ?? []).map((b) => ({ ...defaultBody(b.id, b.at ?? 0), ...b })),
    forces: (s.forces ?? []).map((f) => ({ ...defaultForce(f.id, f.at ?? 0, f.until ?? g.to), ...f })),
  };
}

/** When the physics window starts: the earliest start of a moving layer ('hit' layers wait from 0 s). */
export function physicsStart(s: Pick<PhysicsSettings, 'bodies'>, end: number): number {
  const starts = s.bodies.filter((b) => b.start !== 'never').map((b) => (b.start === 'time' ? b.at : 0));
  return Math.max(0, Math.min(end, ...starts));
}

export const bodyOf = (g: Generator | undefined, id: string): BodySettings | undefined =>
  g ? physicsSettings(g).bodies.find((b) => b.id === id) : undefined;

export const forceOf = (g: Generator | undefined, id: string): ForceSettings | undefined =>
  g ? physicsSettings(g).forces.find((f) => f.id === id) : undefined;

/**
 * How much of a force's strength a body at distance d gets (0…1): all of it within reach when
 * fade is 0; with fade, less further out (a smooth curve, not 1/d², so nothing near the point
 * flies off at a huge speed), none at the edge when fade is 1. Reach 0: everywhere, no fade.
 */
export function forceFactor(f: Pick<ForceSettings, 'reach' | 'fade'>, d: number): number {
  if (f.reach <= 0) return 1;
  if (d > f.reach) return 0;
  const u = d / f.reach, smooth = u * u * (3 - 2 * u);
  return Math.max(0, 1 - Math.max(0, Math.min(1, f.fade)) * smooth);
}
