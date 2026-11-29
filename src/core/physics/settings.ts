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
  /**
   * Go home: 0 = off … 1 = snaps back fast. From `homeAt` on, a spring pulls the layer back to
   * where it was when physics took it over (place and turn); gravity stops pulling it then.
   */
  home: number;
  /** Seconds: when it starts going home. */
  homeAt: number;
  /** 0 = settles straight … 1 = wobbles a lot on the way. */
  homeWobble: number;
  /** It ends exactly on its place: the last moments are eased onto it (hits on the way can push it off). */
  homeExact: boolean;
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
   * 'pulse': a kick every `every` s from `at` until `until`.
   * 'steady': from `at` to `until` (strength = px/s² at the point, like gravity).
   */
  when: 'once' | 'pulse' | 'steady';
  strength: number;
  /** Seconds. */
  at: number;
  /** Seconds ('steady' only). */
  until: number;
  /** px: layers further away feel nothing. 0 = everywhere (then nothing fades). */
  reach: number;
  /** 0 = the same everywhere in reach … 1 = softer further away, nothing at the edge. */
  fade: number;
  /**
   * −1…1: layers also go round the point (positive: clockwise on the artboard). A kick is turned
   * sideways by swirl × 90°. A steady force steers each layer's speed round the point towards
   * swirl × the speed of a circle at its distance: with a pull, 1 circles, less spirals in.
   */
  swirl: number;
  /** Seconds between kicks ('pulse'). */
  every: number;
  /** px/s: a kick ('once', 'pulse') spreads out from the point at this speed, reaching nearer layers first (a shockwave). 0 = everywhere at once. */
  spread: number;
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
    home: 0, homeAt: at + 1, homeWobble: 0, homeExact: true,
  };
}

/** A new force point: a burst at `at` (presets.FORCES 'burst'). */
export function defaultForce(id: string, at: number, until: number): ForceSettings {
  return { id, kind: 'push', when: 'once', strength: 600, at, until, reach: 400, fade: 0.5, swirl: 0, every: 1, spread: 0 };
}

/** Kicks of a force ('once': one at `at`; 'pulse': every `every` s from `at` while before `until` and `end`). */
export function kickTimes(f: Pick<ForceSettings, 'when' | 'at' | 'until' | 'every'>, end: number): number[] {
  if (f.when === 'steady') return [];
  if (f.when === 'once') return f.at <= end + 1e-9 ? [f.at] : [];
  const out: number[] = [];
  const step = Math.max(0.05, f.every);
  for (let t = f.at; t < Math.min(f.until, end + 1e-9) - 1e-9 && out.length < 1000; t = f.at + out.length * step) out.push(t);
  return out;
}

/**
 * Which way a kick pushes a layer that is (dx, dy) from the point, at distance d: straight
 * out (push) or in (pull), turned sideways by the swirl (by swirl × 90°, the same way round for
 * both). A unit vector.
 */
export function forceDirection(f: Pick<ForceSettings, 'kind' | 'swirl'>, dx: number, dy: number, d: number): { x: number; y: number } {
  const rx = dx / d, ry = dy / d, sign = f.kind === 'push' ? 1 : -1;
  const s = Math.max(-1, Math.min(1, f.swirl ?? 0)), c = Math.cos((s * Math.PI) / 2), si = Math.sin((s * Math.PI) / 2);
  // The tangent (−ry, rx) is clockwise on the artboard (y points down).
  return { x: sign * c * rx - si * ry, y: sign * c * ry + si * rx };
}

/**
 * The spring that takes a layer home: ω (rad/s) and the damping ratio. Strength 0.5 settles in
 * about half a second; wobble 0 is critically damped (no overshoot), 1 swings back and forth.
 */
export function homeSpring(b: Pick<BodySettings, 'home' | 'homeWobble'>): { w: number; zeta: number } {
  return { w: 2 + 18 * Math.max(0, Math.min(1, b.home)), zeta: 1 - 0.85 * Math.max(0, Math.min(1, b.homeWobble)) };
}

/** How long before *Ends at* a layer is eased onto its place (Lands exactly). */
export const HOME_EASE = 0.25;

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
