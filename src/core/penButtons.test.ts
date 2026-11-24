import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PEN_BUTTONS, penAction, readPenButtons, withPenAction } from './penButtons';

test('pen buttons: the defaults are the built-in behaviour', () => {
  const m = DEFAULT_PEN_BUTTONS;
  assert.equal(penAction(m, 'select', 'upperClick'), 'undo');
  assert.equal(penAction(m, 'extend', 'upperClick'), 'toolSwitch');
  assert.equal(penAction(m, 'select', 'upperDrag'), 'pan');
  assert.equal(penAction(m, 'shape', 'lowerClick'), 'quickMenu');
  assert.equal(penAction(m, 'pencil', 'eraser'), 'erase');
  assert.equal(penAction(m, 'pen', 'eraser'), 'erase');
  assert.equal(penAction(m, 'erase', 'eraser'), 'erase');
  assert.equal(penAction(m, 'select', 'eraser'), 'nothing');
});

test('pen buttons: a tool row overrides All tools, and can go back to it', () => {
  let m = withPenAction(DEFAULT_PEN_BUTTONS, null, 'lowerClick', 'redo');
  assert.equal(penAction(m, 'shape', 'lowerClick'), 'redo');
  m = withPenAction(m, 'pencil', 'lowerClick', 'toolSwitch');
  assert.equal(penAction(m, 'pencil', 'lowerClick'), 'toolSwitch');
  assert.equal(penAction(m, 'pen', 'lowerClick'), 'redo');
  m = withPenAction(m, 'pencil', 'lowerClick', null);
  assert.equal(penAction(m, 'pencil', 'lowerClick'), 'redo');
  assert.equal(penAction(m, 'pencil', 'eraser'), 'erase', 'its other slots stay');
  m = withPenAction(m, 'extend', 'upperClick', null);
  assert.equal(m.tools.extend, undefined, 'an empty row is removed');
  assert.equal(DEFAULT_PEN_BUTTONS.all.lowerClick, 'quickMenu', 'the defaults are not changed');
});

test('pen buttons: reading stored settings keeps what is valid', () => {
  assert.deepEqual(readPenButtons(null), DEFAULT_PEN_BUTTONS);
  const m = readPenButtons({ all: { upperClick: 'redo', upperDrag: 'undo', bogus: 'pan' }, tools: { pen: { eraser: 'nothing', lowerClick: 'fly' }, select: 'x' } });
  assert.equal(m.all.upperClick, 'redo');
  assert.equal(m.all.upperDrag, 'pan', 'a click action is not a drag action: default kept');
  assert.equal(penAction(m, 'pen', 'eraser'), 'nothing');
  assert.equal(penAction(m, 'pen', 'lowerClick'), 'quickMenu');
  assert.equal(penAction(m, 'pencil', 'eraser'), 'nothing', 'stored tool rows replace the default rows');
});
