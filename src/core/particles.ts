// Particles: an instance can emit copies of its asset (snowflakes, leaves, sparks, confetti).
// Nothing is simulated step by step: particle n is born at a known time with random values
// from (seed, n), so any frame can be drawn on its own, scrubbing and export alike.

import type { DrawItem, DrawLayer } from './drawList';

export interface Particles {
  /** New particles per second. */
  rate: number;
  /** Extra particles all at once when the instance starts. */
  burst?: number;
  /** Seconds each particle lives. */
  life: number;
  /** Emitter area (scene units, centred on the instance position): particles start anywhere inside. */
  width: number;
  height: number;
  /** Speed (units per second) and direction (degrees: 0 = up, 90 = right, 180 = down), ± spread. */
  speed: number;
  speedVar?: number;
  direction: number;
  spread: number;
  /** Pull downwards (units per second²); negative floats up. */
  gravity: number;
  /** Side-to-side drift (units) and how many times a second. */
  sway?: number;
  swayRate?: number;
  /** Turning (degrees per second, each particle between ±spin). */
  spin: number;
  /** Size: the instance's scale times 1 ± sizeVar. */
  sizeVar: number;
  /** Fade in / out over this part of the life (0..0.5). */
  fade: number;
  /** Start full (as if it had been emitting before the scene began). */
  prewarm: boolean;
  seed: number;
}

export const PARTICLE_DEFAULTS: Particles = {
  rate: 20, life: 4, width: 400, height: 0, speed: 120, speedVar: 0.3, direction: 180, spread: 15,
  gravity: 0, sway: 0, swayRate: 0.5, spin: 0, sizeVar: 0.3, fade: 0.15, prewarm: true, seed: 1,
};

export const PARTICLE_PRESETS: { name: string; set: Partial<Particles> }[] = [
  { name: 'Snow', set: { rate: 30, life: 8, height: 0, speed: 60, speedVar: 0.4, direction: 180, spread: 10, gravity: 0, sway: 30, swayRate: 0.4, spin: 40, sizeVar: 0.5, fade: 0.1, prewarm: true, burst: 0 } },
  { name: 'Rain', set: { rate: 120, life: 1.2, height: 0, speed: 900, speedVar: 0.15, direction: 190, spread: 2, gravity: 0, sway: 0, spin: 0, sizeVar: 0.3, fade: 0.05, prewarm: true, burst: 0 } },
  { name: 'Leaves', set: { rate: 4, life: 7, height: 0, speed: 70, speedVar: 0.4, direction: 160, spread: 25, gravity: 10, sway: 60, swayRate: 0.3, spin: 120, sizeVar: 0.3, fade: 0.1, prewarm: true, burst: 0 } },
  { name: 'Sparks', set: { rate: 40, life: 1.2, width: 20, height: 0, speed: 380, speedVar: 0.5, direction: 0, spread: 35, gravity: 600, sway: 0, spin: 0, sizeVar: 0.5, fade: 0.3, prewarm: false, burst: 0 } },
  { name: 'Confetti burst', set: { rate: 0, burst: 120, life: 3, width: 40, height: 40, speed: 700, speedVar: 0.6, direction: 0, spread: 70, gravity: 900, sway: 15, swayRate: 1.5, spin: 360, sizeVar: 0.4, fade: 0.2, prewarm: false } },
];

/** Never more than this many at once (keeps a typo in the rate from freezing the page). */
export const MAX_PARTICLES = 3000;

/** Repeatable random number in [0, 1) from integers. */
export function rand(seed: number, n: number, k: number): number {
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(n | 0, 0x165667b1) ^ Math.imul(k + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface Particle {
  /** Which one (bursts are negative-free: they get their own numbers). */
  n: number;
  age: number;
  /** Position relative to the emitter centre. */
  x: number;
  y: number;
  rotation: number;
  size: number;
  opacity: number;
}

/** The particles alive at time t of an emitter that starts at `start`. */
export function particlesAt(p: Particles, start: number, t: number): Particle[] {
  const out: Particle[] = [];
  const life = Math.max(0.01, p.life);
  const one = (n: number, born: number) => {
    const age = t - born;
    if (age < 0 || age >= life) return;
    const r = (k: number) => rand(p.seed, n, k);
    const ox = (r(0) - 0.5) * p.width, oy = (r(1) - 0.5) * p.height;
    const dir = ((p.direction + (r(2) - 0.5) * 2 * p.spread) * Math.PI) / 180;
    const speed = p.speed * (1 + (r(3) - 0.5) * 2 * (p.speedVar ?? 0));
    const vx = Math.sin(dir) * speed, vy = -Math.cos(dir) * speed;
    const sway = p.sway ? p.sway * Math.sin(2 * Math.PI * ((p.swayRate ?? 0.5) * age + r(4))) : 0;
    const k = age / life, f = Math.max(0.001, p.fade);
    const opacity = Math.min(1, k / f, (1 - k) / f);
    out.push({
      n, age,
      x: ox + vx * age + sway,
      y: oy + vy * age + 0.5 * p.gravity * age * age,
      rotation: r(5) * 360 + (r(6) - 0.5) * 2 * p.spin * age,
      size: Math.max(0.01, 1 + (r(7) - 0.5) * 2 * p.sizeVar),
      opacity: Math.max(0, opacity),
    });
  };
  // Steady flow: particle n is born at start + n / rate (before the start too, when pre-warmed).
  if (p.rate > 0) {
    const from = p.prewarm ? -Infinity : start;
    const n0 = Math.ceil((Math.max(from, t - life) - start) * p.rate - 1e-9);
    const n1 = Math.floor((t - start) * p.rate + 1e-9);
    for (let n = Math.max(n0, n1 - MAX_PARTICLES + 1); n <= n1; n++) one(n * 2, start + n / p.rate);
  }
  // A burst: all born at the start (odd numbers, so they differ from the flow's).
  const b = Math.min(MAX_PARTICLES, Math.max(0, Math.round(p.burst ?? 0)));
  if (b && t >= start && t < start + life) for (let i = 0; i < b; i++) one(i * 2 + 1, start);
  return out;
}

/**
 * The particles as layers: each a copy of the asset's drawing at its own age (from `body(age)`),
 * centred on its spot, inside a box the size of the emitter area.
 */
export function particleLayers(p: Particles, ps: Particle[], asset: { width: number; height: number }, scale: number, body: (age: number) => DrawItem[], idPrefix: string): DrawLayer[] {
  return ps.map((q) => ({
    kind: 'layer', id: `${idPrefix}-${q.n}`,
    x: p.width / 2 + q.x - asset.width / 2, y: p.height / 2 + q.y - asset.height / 2,
    anchor: { x: asset.width / 2, y: asset.height / 2 },
    rotation: q.rotation, scale: scale * q.size, opacity: q.opacity,
    body: body(q.age),
  }));
}
