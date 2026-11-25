import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PEN_BUTTONS, SLOT_ACTIONS, modifierOf, penAction, readPenButtons, withPenAction, withStrokeAction } from './penButtons';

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

test('pen buttons: Next assistant can be set on the click slots and is kept on reading', () => {
  const m = withPenAction(DEFAULT_PEN_BUTTONS, 'pencil', 'lowerClick', 'nextAssistant');
  const back = readPenButtons(JSON.parse(JSON.stringify(m)));
  assert.equal(penAction(back, 'pencil', 'lowerClick'), 'nextAssistant');
  assert.equal(penAction(readPenButtons({ all: { upperDrag: 'nextAssistant' } }), 'select', 'upperDrag'), 'pan', 'not a drag action');
});

test('pen buttons: the mid-stroke row defaults to corner / take back, is settable and survives reading', () => {
  assert.deepEqual(DEFAULT_PEN_BUTTONS.stroke, { upper: 'takeBack', lower: 'corner' });
  const m = withStrokeAction(DEFAULT_PEN_BUTTONS, 'upper', 'nextAssistant');
  assert.equal(DEFAULT_PEN_BUTTONS.stroke.upper, 'takeBack', 'the defaults are not changed');
  const back = readPenButtons(JSON.parse(JSON.stringify(m)));
  assert.deepEqual(back.stroke, { upper: 'nextAssistant', lower: 'corner' });
  assert.deepEqual(readPenButtons({ stroke: { upper: 'undo', side: 'corner' } }).stroke, DEFAULT_PEN_BUTTONS.stroke, 'unknown ones are dropped');
  assert.deepEqual(readPenButtons({ all: {} }).stroke, DEFAULT_PEN_BUTTONS.stroke, 'an older saved map gets the defaults');
});

test('pen buttons: Previous assistant is a click and a mid-stroke choice', () => {
  const m = withStrokeAction(withPenAction(DEFAULT_PEN_BUTTONS, null, 'upperClick', 'previousAssistant'), 'lower', 'previousAssistant');
  const back = readPenButtons(JSON.parse(JSON.stringify(m)));
  assert.equal(penAction(back, 'select', 'upperClick'), 'previousAssistant');
  assert.equal(back.stroke.lower, 'previousAssistant');
});

test('pen buttons: side buttons can be held as Shift, Alt or ⌘; the eraser end cannot', () => {
  assert.equal(modifierOf('holdShift'), 'shift');
  assert.equal(modifierOf('holdAlt'), 'alt');
  assert.equal(modifierOf('holdMod'), 'mod');
  assert.equal(modifierOf('undo'), null);
  for (const slot of ['upperClick', 'lowerClick'] as const) {
    assert.ok(SLOT_ACTIONS[slot].includes('holdShift'), slot);
    assert.equal(SLOT_ACTIONS[slot].at(-1), 'nothing', 'Nothing stays last');
  }
  assert.ok(!SLOT_ACTIONS.eraser.includes('holdShift'));
  assert.ok(!SLOT_ACTIONS.upperDrag.includes('holdShift'));
  const m = readPenButtons({ all: { upperClick: 'holdShift', eraser: 'holdShift' } });
  assert.equal(m.all.upperClick, 'holdShift');
  assert.equal(m.all.eraser, 'nothing', 'not a choice for the eraser end');
});
