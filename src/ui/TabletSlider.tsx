// Tablet mode: a slider under any number field you tap, so values can be changed with the pen
// (drag along it; the further, the more), with − and + for single steps.

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { beginGesture, holdHistory, useEditor } from '../state/store';

export interface SliderTarget {
  get(): number;
  /** history false while dragging (after beginGesture). */
  set(v: number, history: boolean): void;
  /** Change per pixel dragged (Shift-free, so for a pen). */
  perPx?: number;
  /** Change per − / + tap, and the grid every value snaps to while dragging (1 = whole numbers). */
  step?: number;
  min?: number;
  max?: number;
  format?(v: number): string;
}

/** Decimals needed to show multiples of `q` exactly (1 → 0, 0.25 → 2, 0.1 → 1). */
function decimals(q: number): number {
  for (let d = 0; d < 4; d++) if (Math.abs(Math.round(q * 10 ** d) - q * 10 ** d) < 1e-9) return d;
  return 4;
}
/** `v` on the grid of `q`, without floating-point dust (0.30000000000000004 → 0.3). */
export function snapTo(v: number, q: number): number {
  if (!(q > 0)) return v;
  return Number((Math.round(v / q) * q).toFixed(decimals(q)));
}
/** A value as the slider shows it: as many decimals as its step needs. */
export function formatStep(v: number, q: number): string {
  return snapTo(v, q).toFixed(q > 0 ? decimals(q) : 2);
}

const targets = new WeakMap<HTMLInputElement, SliderTarget>();

/**
 * True for a press on the slider. Popups that close on a press outside must ignore these: the
 * slider changes a field inside them, so it counts as inside.
 */
export const onTabletSlider = (e: Event): boolean => !!(e.target as Element | null)?.closest?.('.tablet-slider');

/** Number fields call this (as a ref) to tell the slider how to read and set their value. */
export function sliderRef(t: SliderTarget) {
  return (el: HTMLInputElement | null) => { if (el) targets.set(el, t); };
}

/** A number from an attribute (`min`, or `data-min` on text fields), if set. */
function attrNum(el: HTMLInputElement, name: 'min' | 'max' | 'step'): number | undefined {
  const raw = el.getAttribute(name) ?? el.dataset[name];
  const n = raw != null && raw !== '' && raw !== 'any' ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/**
 * For fields that did not register: read and write the input itself. Limits and step come from
 * `min` / `max` / `step` (or `data-min` …); a number field without a step counts in whole numbers,
 * a decimal text field without one in tenths.
 */
function generic(el: HTMLInputElement): SliderTarget {
  const num = () => parseFloat(el.value);
  const step = attrNum(el, 'step') ?? (el.type === 'number' ? 1 : 0.1);
  return {
    get: () => (Number.isFinite(num()) ? num() : 0),
    set: (v, history) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(el, String(snapTo(v, step)));
      // Typed into (the field's draft updates now), then applied as if the field were left, so the
      // value takes effect while dragging. A drag is one undo step (beginGesture at its start).
      flushSync(() => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      if (!history) holdHistory(true);
      try { flushSync(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); }); } finally { holdHistory(false); }
    },
    step,
    perPx: step >= 1 ? step * 0.5 : step * 0.25,
    min: attrNum(el, 'min'),
    max: attrNum(el, 'max'),
  };
}

const isNumberInput = (el: Element | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === 'number' || el.inputMode === 'decimal') && !el.disabled && !el.readOnly;

export function TabletSlider() {
  const { tabletMode, project, time } = useEditor();
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const [, redraw] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    if (!tabletMode) { setInput(null); return; }
    const onFocus = (e: FocusEvent) => { const el = e.target as Element; if (isNumberInput(el)) setInput(el); };
    const onBlur = () => { setTimeout(() => { if (!dragging.current && !isNumberInput(document.activeElement)) setInput(null); }, 0); };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => { document.removeEventListener('focusin', onFocus); document.removeEventListener('focusout', onBlur); };
  }, [tabletMode]);
  // Follow the field if the panel scrolls or the value changes.
  useEffect(() => { if (input) redraw((n) => n + 1); }, [project, time, input]);
  useEffect(() => {
    if (!input) return;
    const r = () => redraw((n) => n + 1);
    window.addEventListener('scroll', r, true);
    window.addEventListener('resize', r);
    return () => { window.removeEventListener('scroll', r, true); window.removeEventListener('resize', r); };
  }, [input]);

  if (!tabletMode || !input || !input.isConnected) return null;
  const t = targets.get(input) ?? generic(input);
  const q = t.step ?? 1;
  // Every value the slider produces is on the step's grid and inside the limits, while dragging too.
  const clampV = (v: number) => {
    const lo = t.min ?? -Infinity, hi = t.max ?? Infinity;
    let s = snapTo(v, q);
    if (s < lo) s = lo; // a limit that is off the grid (0.05) is still reachable
    if (s > hi) s = hi;
    return s;
  };
  const r = input.getBoundingClientRect();
  const W = 260;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left + r.width / 2 - W / 2));
  const top = r.bottom + 6 + 64 > window.innerHeight ? r.top - 6 - 58 : r.bottom + 6;

  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); // keep the field focused
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = t.get(), sx = e.clientX;
    let began = false, last = start;
    dragging.current = true;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      if (!began && Math.abs(dx) < 3) return;
      if (!began) { beginGesture(); began = true; }
      // Slow near the start, faster further out, so both fine and big changes are easy.
      const px = Math.sign(dx) * (Math.abs(dx) + (Math.abs(dx) > 60 ? (Math.abs(dx) - 60) ** 1.6 / 6 : 0));
      const next = clampV(start + px * (t.perPx ?? q * 0.5));
      if (next !== last) { last = next; t.set(next, false); }
      redraw((n) => n + 1);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      dragging.current = false;
      input.focus();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const stepBy = (k: number) => {
    const cur = t.get(), on = snapTo(cur, q);
    // Off the grid (typed 12.37): the first tap lands on the grid in that direction.
    const next = Math.abs(on - cur) > 1e-9 && Math.sign(on - cur) === k ? on : on + k * q;
    t.set(clampV(next), true);
    redraw((n) => n + 1);
  };
  const v = t.get();

  return (
    <div className="tablet-slider" style={{ left, top, width: W }} onPointerDown={(e) => e.preventDefault()} role="group" aria-label="Change the value with the pen">
      <button type="button" aria-label="Less" onClick={() => stepBy(-1)}>−</button>
      <div className="ts-track" onPointerDown={onTrackDown} title="Drag sideways: the further, the faster">
        <span className="ts-value">{t.format ? t.format(v) : formatStep(v, q)}</span>
        <span className="ts-hint">◀ drag ▶</span>
      </div>
      <button type="button" aria-label="More" onClick={() => stepBy(1)}>+</button>
    </div>
  );
}
