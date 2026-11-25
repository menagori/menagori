// A pen side button held as a modifier key (Settings → Pen buttons: Hold as Shift / Alt / ⌘):
// while it is down, every pointer, mouse and wheel event says that key is held, so each tool and
// panel behaves exactly as with the key (Shift-click adds to the selection, Alt-drag duplicates…).
//
// Two things pens do that a keyboard does not:
// - Touching down with a side button already held is a *chord* for the browser: a pointermove
//   whose buttons gain the tip, not a pointerdown (and lifting it again is a pointermove too).
//   Those are turned into a pointerdown / pointerup (and a click) on the element under the pen.
// - Some drivers (Wacom on macOS) let go of the side button just before the tip touches down. So
//   the key stays held for a moment after the button is let go, and for as long as a tip press
//   that began in that moment lasts.

import { useSyncExternalStore } from 'react';
import type { PenModifier } from '../core/penButtons';

/** How long the key stays held after the side button is let go (ms). */
const RELEASE_GRACE_MS = 200;
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

let held: PenModifier | null = null;
let sideBit = 0; // buttons bit of the side button holding it: 4 (upper) or 2 (lower)
let sideDown = false;
let tipDown = false;
let graceTimer = 0;
let synthTarget: Element | null = null;
let synthDownAt = { x: 0, y: 0 };
const lastButtons = new Map<number, number>();
const SYNTH = Symbol('pen-modifier-synthetic');

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
/** The modifier a pen button holds now (for the chip on the canvas). */
export const usePenModifier = (): PenModifier | null =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => held);

const KEY_OF: Record<PenModifier, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'> = {
  shift: 'shiftKey',
  alt: 'altKey',
  mod: IS_MAC ? 'metaKey' : 'ctrlKey',
};

/** Makes the event say the held key is down (React reads it from the native event later). */
function mark(e: Event) {
  if (!held) return;
  try { Object.defineProperty(e, KEY_OF[held], { value: true, configurable: true }); } catch { /* read-only: skip */ }
}

function release() {
  window.clearTimeout(graceTimer);
  held = null;
  sideBit = 0;
  sideDown = false;
  stopListening();
  changed();
}

/** The side button was let go: keep the key a moment (and while a tip press lasts). */
function sideUp() {
  sideDown = false;
  window.clearTimeout(graceTimer);
  if (tipDown) return; // released when the tip lifts
  graceTimer = window.setTimeout(() => { if (!tipDown && !sideDown) release(); }, RELEASE_GRACE_MS);
}

function synth(type: 'pointerdown' | 'pointerup', src: PointerEvent, target: Element) {
  const init: PointerEventInit = {
    bubbles: true, cancelable: true, composed: true,
    clientX: src.clientX, clientY: src.clientY, screenX: src.screenX, screenY: src.screenY,
    pointerId: src.pointerId, pointerType: src.pointerType, isPrimary: src.isPrimary,
    pressure: type === 'pointerdown' ? src.pressure || 0.5 : 0, tiltX: src.tiltX, tiltY: src.tiltY,
    button: 0, buttons: src.buttons,
    shiftKey: src.shiftKey, altKey: src.altKey, metaKey: src.metaKey, ctrlKey: src.ctrlKey,
    [KEY_OF[held!]]: true,
  };
  const ev = new PointerEvent(type, init);
  (ev as unknown as Record<symbol, boolean>)[SYNTH] = true;
  target.dispatchEvent(ev);
}

const onPointer = (e: PointerEvent) => {
  if ((e as unknown as Record<symbol, boolean>)[SYNTH]) return;
  mark(e);
  const prev = lastButtons.get(e.pointerId) ?? 0;
  const now = e.buttons;
  lastButtons.set(e.pointerId, e.type === 'pointerup' || e.type === 'pointercancel' ? 0 : now);

  // The side button let go: as a pointerup of its own, or as a chord change.
  if (sideDown && ((e.type === 'pointerup' && (e.button === 1 || e.button === 2)) || (e.type === 'pointermove' && (prev & sideBit) && !(now & sideBit)))) sideUp();
  // The side button pressed again (a driver that let go of it for a tip press, pressing it again).
  if (!sideDown && e.type === 'pointermove' && !(prev & sideBit) && (now & sideBit)) { sideDown = true; window.clearTimeout(graceTimer); }

  if (e.type === 'pointerdown' && e.button === 0) { tipDown = true; window.clearTimeout(graceTimer); return; }
  if (e.type === 'pointerup' && e.button === 0) { tipDown = false; if (!sideDown) release(); return; }
  if (e.type === 'pointercancel') { tipDown = false; synthTarget = null; if (!sideDown) release(); return; }

  // Chords: the tip touching down or lifting while the side button is held.
  if (e.type !== 'pointermove') return;
  if ((now & 1) && !(prev & 1) && !tipDown) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target) return;
    tipDown = true;
    synthTarget = target;
    synthDownAt = { x: e.clientX, y: e.clientY };
    synth('pointerdown', e, target);
  } else if (!(now & 1) && (prev & 1) && synthTarget) {
    const target = synthTarget;
    synthTarget = null;
    tipDown = false;
    synth('pointerup', e, target);
    // A tap (not a drag) is a click too, as the browser would send.
    const over = document.elementFromPoint(e.clientX, e.clientY);
    if (over && (target === over || target.contains(over)) && Math.hypot(e.clientX - synthDownAt.x, e.clientY - synthDownAt.y) < 6) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, button: 0, [KEY_OF[held!]]: true });
      (click as unknown as Record<symbol, boolean>)[SYNTH] = true;
      target.dispatchEvent(click);
    }
    if (!sideDown) release();
  }
};
const onMouse = (e: Event) => { if (!(e as unknown as Record<symbol, boolean>)[SYNTH]) mark(e); };

const POINTER = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
const MOUSE = ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'wheel'] as const;
let listening = false;
function startListening() {
  if (listening) return;
  listening = true;
  for (const t of POINTER) window.addEventListener(t, onPointer, true);
  for (const t of MOUSE) window.addEventListener(t, onMouse, { capture: true, passive: true });
}
function stopListening() {
  if (!listening) return;
  listening = false;
  for (const t of POINTER) window.removeEventListener(t, onPointer, true);
  for (const t of MOUSE) window.removeEventListener(t, onMouse, true);
  lastButtons.clear();
  tipDown = false;
  synthTarget = null;
}

/** A side button set to a modifier went down (`e` is its pointerdown): hold the key until it is let go. */
export function startModifierHold(e: PointerEvent, mod: PenModifier): void {
  window.clearTimeout(graceTimer);
  if (held !== mod) { held = mod; changed(); }
  sideBit = e.button === 2 ? 2 : 4;
  sideDown = true;
  startListening();
  lastButtons.set(e.pointerId, e.buttons);
}
