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
  /** Change per − / + tap. */
  step?: number;
  min?: number;
  max?: number;
  format?(v: number): string;
}

const targets = new WeakMap<HTMLInputElement, SliderTarget>();

/** Number fields call this (as a ref) to tell the slider how to read and set their value. */
export function sliderRef(t: SliderTarget) {
  return (el: HTMLInputElement | null) => { if (el) targets.set(el, t); };
}

/** For fields that did not register: read and write the input itself. */
function generic(el: HTMLInputElement): SliderTarget {
  const num = () => parseFloat(el.value);
  return {
    get: () => (Number.isFinite(num()) ? num() : 0),
    set: (v, history) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(el, String(Math.round(v * 100) / 100));
      // Typed into (the field's draft updates now), then applied as if the field were left, so the
      // value takes effect while dragging. A drag is one undo step (beginGesture at its start).
      flushSync(() => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      if (!history) holdHistory(true);
      try { flushSync(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); }); } finally { holdHistory(false); }
    },
    step: parseFloat(el.step) || 1,
    perPx: (parseFloat(el.step) || 1) * 0.5,
    min: el.min !== '' ? parseFloat(el.min) : undefined,
    max: el.max !== '' ? parseFloat(el.max) : undefined,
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
  const clampV = (v: number) => Math.min(t.max ?? Infinity, Math.max(t.min ?? -Infinity, v));
  const r = input.getBoundingClientRect();
  const W = 260;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left + r.width / 2 - W / 2));
  const top = r.bottom + 6 + 64 > window.innerHeight ? r.top - 6 - 58 : r.bottom + 6;

  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); // keep the field focused
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = t.get(), sx = e.clientX;
    let began = false;
    dragging.current = true;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      if (!began && Math.abs(dx) < 3) return;
      if (!began) { beginGesture(); began = true; }
      // Slow near the start, faster further out, so both fine and big changes are easy.
      const px = Math.sign(dx) * (Math.abs(dx) + (Math.abs(dx) > 60 ? (Math.abs(dx) - 60) ** 1.6 / 6 : 0));
      t.set(clampV(start + px * (t.perPx ?? 1)), false);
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
  const stepBy = (k: number) => { t.set(clampV(t.get() + k * (t.step ?? 1)), true); redraw((n) => n + 1); };
  const v = t.get();

  return (
    <div className="tablet-slider" style={{ left, top, width: W }} onPointerDown={(e) => e.preventDefault()} role="group" aria-label="Change the value with the pen">
      <button type="button" aria-label="Less" onClick={() => stepBy(-1)}>−</button>
      <div className="ts-track" onPointerDown={onTrackDown} title="Drag sideways: the further, the faster">
        <span className="ts-value">{t.format ? t.format(v) : Math.round(v * 100) / 100}</span>
        <span className="ts-hint">◀ drag ▶</span>
      </div>
      <button type="button" aria-label="More" onClick={() => stepBy(1)}>+</button>
    </div>
  );
}
