import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTICLE_DEFAULTS, particlesAt, rand } from './particles';

const P = { ...PARTICLE_DEFAULTS, rate: 10, life: 2, width: 0, height: 0, speed: 100, speedVar: 0, direction: 180, spread: 0, sizeVar: 0, spin: 0, sway: 0, prewarm: false };

test('random values repeat and spread over [0, 1)', () => {
  assert.equal(rand(1, 5, 2), rand(1, 5, 2));
  let lo = 1, hi = 0, sum = 0;
  for (let i = 0; i < 2000; i++) { const v = rand(3, i, 0); lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v; }
  assert.ok(lo >= 0 && hi < 1 && lo < 0.01 && hi > 0.99 && Math.abs(sum / 2000 - 0.5) < 0.03);
});

test('a steady flow: rate × life alive once going; none before the start unless pre-warmed', () => {
  assert.equal(particlesAt(P, 1, 0.5).length, 0);
  assert.equal(particlesAt(P, 1, 1.55).length, 6, 'born at 1.0, 1.1 … 1.5');
  assert.equal(particlesAt(P, 1, 5).length, 20);
  assert.equal(particlesAt({ ...P, prewarm: true }, 1, 0.5).length, 20, 'pre-warmed: already full');
});

test('motion: speed along the direction, gravity, the same answer for the same moment', () => {
  const [a] = particlesAt(P, 0, 0.5).filter((q) => q.n === 0);
  assert.ok(Math.abs(a.x) < 1e-9 && Math.abs(a.y - 50) < 1e-9, 'down at 100/s for 0.5 s');
  const [g] = particlesAt({ ...P, speed: 0, gravity: 100 }, 0, 1).filter((q) => q.n === 0);
  assert.ok(Math.abs(g.y - 50) < 1e-9);
  const right = particlesAt({ ...P, direction: 90 }, 0, 0.5).find((q) => q.n === 0)!;
  assert.ok(Math.abs(right.x - 50) < 1e-9 && Math.abs(right.y) < 1e-9);
  assert.deepEqual(particlesAt({ ...P, spread: 40, width: 300 }, 0, 1.3), particlesAt({ ...P, spread: 40, width: 300 }, 0, 1.3));
});

test('fade in and out; a burst lives once', () => {
  const ps = particlesAt({ ...P, fade: 0.25 }, 0, 1.0);
  const born = (n: number) => ps.find((q) => q.n === n)!;
  assert.ok(Math.abs(born(0).opacity - 1) < 1e-9, 'mid-life');
  assert.ok(Math.abs(born(18).opacity - 0.2) < 1e-6, 'age 0.1 of 2: fading in');
  const B = { ...P, rate: 0, burst: 50 };
  assert.equal(particlesAt(B, 1, 0.9).length, 0);
  assert.equal(particlesAt(B, 1, 1.5).length, 50);
  assert.equal(particlesAt(B, 1, 3.1).length, 0);
});
