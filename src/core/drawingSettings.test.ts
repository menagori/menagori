import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDrawing, parseProject, serializeProject } from './projectFile';
import { emptyProject } from './sample';

test('drawing settings: kept with the project file, odd values dropped or brought into range', () => {
  const drawing = { pencilWidth: 7, pencilPressure: false, assistant: 'as1', grid: true, gridSize: 16, snapGrid: false, pencilGrid: true };
  assert.deepEqual(parseProject(serializeProject({ ...emptyProject(), drawing })).drawing, drawing);
  assert.deepEqual(cleanDrawing({ pencilWidth: 900, gridSize: 0.2, grid: 'yes', assistant: 3, pencilPressure: true }), { pencilWidth: 200, gridSize: 2, pencilPressure: true });
  assert.deepEqual(cleanDrawing({ assistant: null }), { assistant: null });
  assert.equal(cleanDrawing({ grid: 1 }), null);
  assert.equal(cleanDrawing('x'), null);
  assert.equal('drawing' in parseProject(serializeProject(emptyProject())), false);
});
