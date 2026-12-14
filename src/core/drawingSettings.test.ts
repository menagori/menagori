import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDrawing, parseProject, serializeProject } from './projectFile';
import { emptyProject } from './sample';
import { LINE_STROKE, makeShape, makeText, SHAPE_FILL } from './shapes';

test('drawing settings: kept with the project file, odd values dropped or brought into range', () => {
  const drawing = { lineWidth: 7, lineColor: '#112233', fillColor: '#abcdef', shapeLook: 'both' as const, cornerRadius: 6, pencilPressure: false, assistant: 'as1', grid: true, gridSize: 16, snapGrid: false, pencilGrid: true };
  assert.deepEqual(parseProject(serializeProject({ ...emptyProject(), drawing })).drawing, drawing);
  assert.deepEqual(cleanDrawing({ lineWidth: 900, gridSize: 0.2, grid: 'yes', assistant: 3, pencilPressure: true }), { lineWidth: 200, gridSize: 2, pencilPressure: true });
  assert.deepEqual(cleanDrawing({ assistant: null }), { assistant: null });
  assert.equal(cleanDrawing({ grid: 1 }), null);
  assert.equal(cleanDrawing('x'), null);
  assert.equal('drawing' in parseProject(serializeProject(emptyProject())), false);
});

test('drawing settings: line widths are on 0.25 steps; older files\' pencil width becomes the line width', () => {
  assert.deepEqual(cleanDrawing({ pencilWidth: 5 }), { lineWidth: 5 });
  assert.deepEqual(cleanDrawing({ lineWidth: 1.3, pencilWidth: 5 }), { lineWidth: 1.25 });
  assert.deepEqual(cleanDrawing({ lineWidth: 0.01 }), { lineWidth: 0.25 });
  assert.deepEqual(cleanDrawing({ lineColor: 'red', fillColor: '#ABC', shapeLook: 'dots', cornerRadius: -3 }), { fillColor: '#abc', cornerRadius: 0 });
});

test('style defaults: new shapes, lines and text follow them', () => {
  const base = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
  const a = { x: 0, y: 0 }, b = { x: 40, y: 30 };
  // menagori's own look when none are given.
  const plain = makeShape('rect', a, b, base, 'r');
  assert.equal(plain.base.fill, SHAPE_FILL);
  assert.equal(plain.base.stroke, 'none');
  assert.equal(makeShape('line', a, b, base, 'l').base.stroke, LINE_STROKE);
  const style = { ...base, lineWidth: 1.25, lineColor: '#111111', fillColor: '#222222' };
  const filled = makeShape('ellipse', a, b, { ...style, shapeLook: 'fill' }, 'e');
  assert.deepEqual([filled.base.fill, filled.base.stroke, filled.base.strokeWidth], ['#222222', 'none', 1.25]);
  const outlined = makeShape('star', a, b, { ...style, shapeLook: 'outline' }, 's');
  assert.deepEqual([outlined.base.fill, outlined.base.stroke, outlined.base.strokeWidth], ['none', '#111111', 1.25]);
  const both = makeShape('polygon', a, b, { ...style, shapeLook: 'both' }, 'p');
  assert.deepEqual([both.base.fill, both.base.stroke], ['#222222', '#111111']);
  const line = makeShape('arrow', a, b, style, 'a');
  assert.deepEqual([line.base.fill, line.base.stroke, line.base.strokeWidth], ['none', '#111111', 1.25]);
  assert.equal(makeText(a, 't', '#111111').base.fill, '#111111');
});
