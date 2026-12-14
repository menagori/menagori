import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashText, slimReferences, versionsForFile, versionsFromFile, versionsToPrune } from './versions';
import type { VersionMeta } from './versions';
import { parseProject } from './projectFile';
import type { Project } from './types';

const H = 60 * 60 * 1000;
const D = 24 * H;
const NOW = new Date(2026, 5, 15, 12, 0).getTime();
const v = (id: string, ago: number, extra: Partial<VersionMeta> = {}): VersionMeta => ({ id, projectId: 'p', at: NOW - ago, auto: true, size: 10, hash: id, thumb: '', ...extra });

test('versions: all from the last day, then one per day for 30 days; named ones always', () => {
  const list = [
    v('now', 0), v('2h', 2 * H), v('20h', 20 * H),
    v('d2-late', 2 * D), v('d2-early', 2 * D + 3 * H),
    v('d5', 5 * D),
    v('d40', 40 * D),
    v('named-old', 60 * D, { auto: false, name: 'First draft' }),
  ];
  assert.deepEqual(versionsToPrune(list, NOW).sort(), ['d2-early', 'd40']);
});

test('versions: the size cap drops the oldest automatic ones first, never the newest or named', () => {
  const list = [v('a', 0, { size: 50 }), v('b', H, { size: 50 }), v('c', 2 * H, { size: 50 }), v('n', 3 * H, { auto: false, size: 500 })];
  assert.deepEqual(versionsToPrune(list, NOW, 100), ['c']);
  assert.deepEqual(versionsToPrune(list, NOW, 10).sort(), ['b', 'c']);
});

test('versions: hash tells changed text apart', () => {
  assert.equal(hashText('abc'), hashText('abc'));
  assert.notEqual(hashText('abc'), hashText('abd'));
});

const project = (refs: { id: string; src: string }[]): Project => ({
  format: 'menagori', version: 1, name: 'P', width: 100, height: 100, fps: 30, duration: 1, background: '#fff', nodes: [], mode: 'still',
  references: refs.map((r) => ({ ...r, x: 0, y: 0, width: 10, height: 10 })),
} as unknown as Project);

test('versions in a project file: round trip, images written once, damaged versions left out', () => {
  const now = project([{ id: 'i1', src: 'data:image/png;base64,AAA' }]);
  const old = project([{ id: 'i1', src: 'data:image/png;base64,AAA' }, { id: 'i2', src: 'idb:i2' }]);
  const out = versionsForFile(now, [{ at: 5, name: 'Sketch', auto: false, project: old }], { i1: 'data:image/png;base64,AAA', i2: 'data:image/png;base64,BBB' });
  assert.deepEqual(out.versionImages, { i2: 'data:image/png;base64,BBB' }, 'only images the project itself lacks');
  assert.equal(out.versions[0].project.references![0].src, 'idb:i1');
  const file = JSON.parse(JSON.stringify({ ...now, ...out, versions: [...out.versions, { at: 6, project: { format: 'nope' } }, null] }));
  const back = versionsFromFile(file, parseProject);
  assert.equal(back.versions.length, 1);
  assert.equal(back.versions[0].name, 'Sketch');
  assert.equal(back.versions[0].auto, false);
  assert.deepEqual(back.images, { i2: 'data:image/png;base64,BBB' });
  // A file without versions, and the project read from a file with them, are as before.
  assert.deepEqual(versionsFromFile(JSON.parse(JSON.stringify(now)), parseProject).versions, []);
  assert.equal(parseProject(JSON.stringify(file)).name, 'P');
  assert.equal(slimReferences(now).references![0].src, 'idb:i1');
});
