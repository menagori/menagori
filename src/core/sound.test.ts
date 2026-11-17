import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, envelopePoints, fileTime, peaks, soundPieces } from './sound';
import type { SoundClip } from './sound';
import { newScene, newShot } from './scene';

const clip = (o: Partial<SoundClip> = {}): SoundClip => ({ id: 'c', name: 'c', media: 'm', start: 1, trim: 0, length: 2, volume: 1, fadeIn: 0, fadeOut: 0, follow: 'scene', ...o });

test('without shots a clip plays once at its start, whatever it follows', () => {
  const s = newScene();
  s.sounds = [clip(), clip({ id: 'd', follow: 'edit', start: 0.5 }), clip({ id: 'm', muted: true })];
  assert.deepEqual(soundPieces(s, true).map((p) => [p.clip.id, p.at, p.from, p.to]), [['c', 1, 0, 2], ['d', 0.5, 0, 2]]);
});

test('in the edit, scene sounds are heard wherever a shot shows their moment; edit sounds just play', () => {
  const s = newScene();
  s.shots = [newShot(s, 0, 2, s.camera), newShot(s, 1, 3, s.camera)]; // the second shot repeats 1–2
  s.sounds = [clip({ start: 1.5, length: 1 }), clip({ id: 'music', follow: 'edit', start: 0, length: 4 })];
  const p = soundPieces(s, true).map((x) => [x.clip.id, x.at, x.from, x.to]);
  assert.deepEqual(p, [['c', 1.5, 0, 0.5], ['c', 2.5, 0, 1], ['music', 0, 0, 4]]);
  // Editing the scene: scene time straight through.
  assert.deepEqual(soundPieces(s, false).map((x) => [x.clip.id, x.at]), [['c', 1.5], ['music', 0]]);
});

test('fades, loudness ramps and looping', () => {
  const c = clip({ length: 4, fadeIn: 1, fadeOut: 2, volume: 0.5 });
  assert.equal(envelope(c, 0), 0);
  assert.equal(envelope(c, 0.5), 0.25);
  assert.equal(envelope(c, 1.5), 0.5);
  assert.equal(envelope(c, 3), 0.25);
  assert.deepEqual(envelopePoints(c, 0.5, 3.5), [0.5, 1, 2, 3.5]);
  assert.equal(fileTime(clip({ trim: 1 }), 0.5, 10), 1.5);
  assert.equal(fileTime(clip({ trim: 1, loop: true }), 3.5, 3), 2.5, 'loops over 1–3: 2 s, then 1.5 s more');
  assert.deepEqual(peaks([Float32Array.from([0, 0.5, -1, 0.25])], 2), [0.5, 1]);
});
