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

export interface PhysicsSettings {
  /** px/s². */
  gravity: number;
  /** Degrees: 90 = down. */
  gravityAngle: number;
  bodies: BodySettings[];
}

export const PHYSICS_KIND = 'physics' as const;
export const PX_PER_M = 50;

export const DEFAULT_PHYSICS: Omit<PhysicsSettings, 'bodies'> = { gravity: 980, gravityAngle: 90 };

export function defaultBody(id: string, at: number): BodySettings {
  return {
    id, start: 'time', at, force: 0, direction: -45, spin: 0,
    bounciness: 0.5, friction: 0.4, weight: 1, airDrag: 0.02, rest: 4,
    squash: 0.3, speedStretch: 0, hitsOthers: true, fromMotion: true,
  };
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
    bodies: (s.bodies ?? []).map((b) => ({ ...defaultBody(b.id, b.at ?? 0), ...b })),
  };
}

export const bodyOf = (g: Generator | undefined, id: string): BodySettings | undefined =>
  g ? physicsSettings(g).bodies.find((b) => b.id === id) : undefined;
