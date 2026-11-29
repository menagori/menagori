// Physics presets: what a layer is made of (material) and what the world is like (gravity).
// A preset only sets ordinary settings; changing any of them afterwards makes it "Custom".

import type { BodySettings, ForceSettings, PhysicsSettings } from './settings';

export type MaterialFields = Pick<BodySettings, 'bounciness' | 'friction' | 'weight' | 'airDrag' | 'squash' | 'speedStretch'>;

export interface MaterialPreset {
  id: string;
  label: string;
  /** What it feels like, for the menu's tooltip. */
  hint: string;
  set: MaterialFields;
}

export const MATERIALS: MaterialPreset[] = [
  // What a new physical layer starts with (settings.defaultBody).
  { id: 'plain', label: 'Plain', hint: 'Where every physical layer starts: a medium bounce and a little squash', set: { bounciness: 0.5, friction: 0.4, weight: 1, airDrag: 0.02, squash: 0.3, speedStretch: 0 } },
  { id: 'rubber', label: 'Rubber ball', hint: 'Bouncy and grippy, squashes a little', set: { bounciness: 0.8, friction: 0.8, weight: 1, airDrag: 0.02, squash: 0.4, speedStretch: 0 } },
  { id: 'tennis', label: 'Tennis ball', hint: 'Lively but light', set: { bounciness: 0.7, friction: 0.6, weight: 0.6, airDrag: 0.05, squash: 0.25, speedStretch: 0 } },
  { id: 'cartoon', label: 'Cartoon', hint: 'Squashes on every landing and stretches when it flies', set: { bounciness: 0.6, friction: 0.5, weight: 1, airDrag: 0.02, squash: 0.6, speedStretch: 0.4 } },
  { id: 'jelly', label: 'Jelly', hint: 'Wobbles flat on every hit', set: { bounciness: 0.5, friction: 0.7, weight: 1, airDrag: 0.02, squash: 0.9, speedStretch: 0.3 } },
  { id: 'bowling', label: 'Bowling ball', hint: 'Heavy: barely bounces and knocks everything over', set: { bounciness: 0.1, friction: 0.3, weight: 8, airDrag: 0, squash: 0, speedStretch: 0 } },
  { id: 'wood', label: 'Wooden crate', hint: 'Lands with a thud, slides a little, tips over', set: { bounciness: 0.15, friction: 0.55, weight: 2, airDrag: 0.02, squash: 0, speedStretch: 0 } },
  { id: 'metal', label: 'Metal', hint: 'Heavy and hard, a small clink of a bounce', set: { bounciness: 0.25, friction: 0.3, weight: 6, airDrag: 0, squash: 0, speedStretch: 0 } },
  { id: 'stone', label: 'Stone', hint: 'Heavy, rough, stays where it lands', set: { bounciness: 0.05, friction: 0.8, weight: 5, airDrag: 0, squash: 0, speedStretch: 0 } },
  { id: 'ice', label: 'Ice cube', hint: 'Slides and slides', set: { bounciness: 0.1, friction: 0.02, weight: 1, airDrag: 0, squash: 0, speedStretch: 0 } },
  { id: 'feather', label: 'Feather', hint: 'Light; the air slows it right down', set: { bounciness: 0.05, friction: 0.5, weight: 0.1, airDrag: 3, squash: 0, speedStretch: 0 } },
];

export type WorldFields = Pick<PhysicsSettings, 'gravity' | 'gravityAngle'>;

export interface WorldPreset { id: string; label: string; hint: string; set: WorldFields }

export const WORLDS: WorldPreset[] = [
  { id: 'earth', label: 'Earth', hint: 'Normal falling (980 px/s²: 100 px is a metre)', set: { gravity: 980, gravityAngle: 90 } },
  { id: 'moon', label: 'Moon', hint: 'A sixth of Earth: slow, floaty arcs', set: { gravity: 160, gravityAngle: 90 } },
  { id: 'floaty', label: 'Floaty', hint: 'Gentle, dreamy falling', set: { gravity: 400, gravityAngle: 90 } },
  { id: 'heavy', label: 'Heavy', hint: 'Snappy, cartoon-fast falling', set: { gravity: 2200, gravityAngle: 90 } },
  { id: 'space', label: 'Space', hint: 'No gravity: things drift until they hit something', set: { gravity: 0, gravityAngle: 90 } },
  { id: 'upside', label: 'Upside down', hint: 'Everything falls up', set: { gravity: 980, gravityAngle: -90 } },
  { id: 'wind', label: 'Sideways', hint: 'Everything falls to the right, as in a strong wind', set: { gravity: 600, gravityAngle: 0 } },
];

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const sameAngle = (a: number, b: number) => near(((a - b) % 360 + 360) % 360, 0);

/** The material preset these settings are exactly, or null (Custom). */
export function materialOf(b: MaterialFields): MaterialPreset | null {
  return MATERIALS.find((m) => (Object.keys(m.set) as (keyof MaterialFields)[]).every((k) => near(b[k], m.set[k]))) ?? null;
}

/** The world preset these settings are exactly, or null (Custom). Without gravity, its direction doesn't matter. */
export function worldOf(w: WorldFields): WorldPreset | null {
  return WORLDS.find((p) => near(w.gravity, p.set.gravity) && (p.set.gravity === 0 || sameAngle(w.gravityAngle, p.set.gravityAngle))) ?? null;
}

export type ForceFields = Pick<ForceSettings, 'kind' | 'when' | 'strength' | 'reach' | 'fade' | 'swirl' | 'every' | 'spread'>;

export interface ForcePreset { id: string; label: string; hint: string; set: ForceFields }

const kick = { swirl: 0, every: 1, spread: 0 };

/** Kinds of force point. 'burst' is exactly settings.defaultForce. */
export const FORCES: ForcePreset[] = [
  { id: 'burst', label: 'Burst', hint: 'One kick outwards: the pieces fly apart (with gravity they fall after)', set: { kind: 'push', when: 'once', strength: 600, reach: 400, fade: 0.5, ...kick } },
  { id: 'shockwave', label: 'Shockwave', hint: 'A kick that spreads out like a ring: near pieces go first, far ones after', set: { kind: 'push', when: 'once', strength: 700, reach: 500, fade: 0.5, swirl: 0, every: 1, spread: 600 } },
  { id: 'heartbeat', label: 'Heartbeat', hint: 'A small kick outwards again and again (try it with a Gather point to bring them back)', set: { kind: 'push', when: 'pulse', strength: 250, reach: 300, fade: 0.5, swirl: 0, every: 0.8, spread: 0 } },
  { id: 'gather', label: 'Gather', hint: 'Pulls everything in, the whole time: the pieces heap up at the point', set: { kind: 'pull', when: 'steady', strength: 1500, reach: 0, fade: 0, ...kick } },
  { id: 'magnet', label: 'Magnet', hint: 'Pulls hard, but only what is near it: those pieces jump to it', set: { kind: 'pull', when: 'steady', strength: 3000, reach: 150, fade: 1, ...kick } },
  { id: 'blackhole', label: 'Black hole', hint: 'Pulls in and round: the pieces spiral into the point (best in Space)', set: { kind: 'pull', when: 'steady', strength: 1200, reach: 0, fade: 0, swirl: 0.6, every: 1, spread: 0 } },
  { id: 'orbit', label: 'Orbit', hint: 'Round and round: the pieces circle the point (best in Space)', set: { kind: 'pull', when: 'steady', strength: 800, reach: 0, fade: 0, swirl: 1, every: 1, spread: 0 } },
  { id: 'blower', label: 'Blower', hint: 'Pushes away the whole time, softer further out', set: { kind: 'push', when: 'steady', strength: 1200, reach: 300, fade: 1, ...kick } },
  { id: 'bulldozer', label: 'Bulldozer', hint: 'Shoves hard, but only right next to it: move it along a path and it parts the pieces as it passes', set: { kind: 'push', when: 'steady', strength: 5000, reach: 80, fade: 1, ...kick } },
];

/** The force preset these settings are exactly, or null (Custom). Settings a kind doesn't use (the pulse gap of a steady force) don't count. */
export function forcePresetOf(f: ForceFields): ForcePreset | null {
  return FORCES.find((p) => p.set.kind === f.kind && p.set.when === f.when
    && near(p.set.strength, f.strength) && near(p.set.reach, f.reach) && near(p.set.fade, f.fade) && near(p.set.swirl, f.swirl ?? 0)
    && (f.when !== 'pulse' || near(p.set.every, f.every ?? 1))
    && (f.when === 'steady' || near(p.set.spread, f.spread ?? 0))) ?? null;
}
