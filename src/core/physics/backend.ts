// What the simulation needs from a physics engine. planckBackend.ts implements it with
// planck.js (Box2D); a WebAssembly Box2D could implement it the same way. All values here are in
// the artboard's units (px, px/s, radians); a backend converts to its own.

import type { Vec } from '../types';
import type { BodyShape } from './bodyShape';

export interface Material { friction: number; bounciness: number; density: number }

export interface BodySpec {
  /** Shape on the artboard at the moment the pose below was taken. */
  shape: BodyShape;
  /** The body's origin (the layer's pivot) and angle (radians) for that shape. */
  origin: Vec;
  angle: number;
  material: Material;
  /** Off: only hits solid guides. */
  hitsOthers: boolean;
  /** Linear and angular damping (air drag). */
  drag: number;
  /** Moves fast: check for passing through others between steps. */
  bullet?: boolean;
}

export interface Pose { x: number; y: number; angle: number }

/** A contact that began during the last step. `normal` points from body a to body b (guides are -1). */
export interface ContactBegin { a: number; b: number; normal: Vec; impulse: number }

export interface PhysicsWorld {
  /** An infinite line (a solid guide). */
  addLine(a: Vec, b: Vec, friction: number, bounciness: number): void;
  /** A body, kinematic (moved by its keys) until made dynamic. Returns its index. */
  addBody(spec: BodySpec): number;
  /** Kinematic: the speed that takes it to its next pose. */
  setVelocity(i: number, v: Vec, w: number): void;
  /** From now on physics moves it, starting with this speed. */
  makeDynamic(i: number, v: Vec, w: number): void;
  isDynamic(i: number): boolean;
  pose(i: number): Pose;
  velocity(i: number): { v: Vec; w: number };
  mass(i: number): number;
  /** Puts a dynamic body to sleep (it rests until something hits it). */
  sleep(i: number): void;
  awake(i: number): boolean;
  /** Its centre of mass on the artboard. */
  centre(i: number): Vec;
  /** Speeds it up by `a` (px/s²) during the next step only, whatever its mass, like gravity. Wakes it. */
  accelerate(i: number, a: Vec): void;
  /** Turns it faster by `alpha` (rad/s²) during the next step only, whatever its size. Wakes it. */
  spinUp(i: number, alpha: number): void;
  /** Changes its speed at once by `dv` (px/s), at its centre of mass (no spin). Wakes it. */
  kick(i: number, dv: Vec): void;
  /** Finds the contacts there are now without moving anything (so they don't wake sleeping bodies later). */
  settle(): void;
  /** One step; returns the contacts that began in it (with their first impulse). */
  step(dt: number): ContactBegin[];
}

/** When bodies may sleep: slower than `linear` (px/s) and turning slower than `angular` (rad/s). */
export interface SleepSpeeds { linear: number; angular: number }

export interface PhysicsBackend {
  createWorld(gravity: Vec, sleep: SleepSpeeds): PhysicsWorld;
}
