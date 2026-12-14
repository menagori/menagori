// menagori's own colour picker (the same in every browser): a swatch button that opens a small
// panel with a saturation / brightness square, a hue strip, the hex code, an eyedropper (where the
// browser has one, or the app's own: setScreenPicker), recent colours and a palette. It knows nothing about the editor's state:
// menagori wraps it in ColorInput (undo, recent colours); FoxPack in its own wrapper.
//
// onChange(hex, live): live is true while dragging in the square or the strip (between
// onDragStart and onDragEnd, so the caller can make the drag one undo step), false for a single
// pick (a swatch, the hex code, the eyedropper, arrow keys).

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hexToHsv, hsvToHex, parseHex } from '../core/color';
import { portalEvents, useFitOnScreen } from './fitOnScreen';
import './colorPicker.css';
import { onTabletSlider } from './TabletSlider';

export const PALETTE = [
  '#000000', '#44403c', '#a8a29e', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16',
  '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#f43f5e',
];

export interface ColorPickerProps {
  value: string;
  /** What the colour is for (button label and the panel's name). */
  label: string;
  onChange: (hex: string, live: boolean) => void;
  onDragStart?: () => void;
  onDragEnd?: (hex: string) => void;
  /** Recently used colours, newest first. */
  recent?: string[];
  /** Class of the button that opens the panel ('swatch-hit' fills a .swatch; 'swatch-btn' is a swatch of its own). */
  className?: string;
  id?: string;
  disabled?: boolean;
  children?: ReactNode;
}

// Picking a colour from what is on screen: the app can give its own picker (menagori picks from the
// canvas, reference images included, in every browser: ui/canvasPick.ts); without one, the
// browser's EyeDropper where there is one (Chrome, Edge).
let screenPicker: (() => Promise<string | null>) | null = null;
let picking = false;
/** Sets the app's own "pick a colour on screen" (it resolves with a colour, or null when cancelled). */
export function setScreenPicker(fn: (() => Promise<string | null>) | null): void { screenPicker = fn; }

async function pickOnScreen(): Promise<string | null> {
  if (screenPicker) {
    picking = true;
    try { return await screenPicker(); } finally { picking = false; }
  }
  const Drop = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  if (!Drop) return null;
  try { return (await new Drop().open()).sRGBHex; } catch { return null; }
}

/** #rgb → #rrggbb, lower case; null when it is not a colour. */
export function fullHex(v: string): string | null {
  const s = v.trim().toLowerCase().replace(/^([0-9a-f]{3}|[0-9a-f]{6})$/, '#$1');
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  return m[1].length === 3 ? `#${m[1].split('').map((c) => c + c).join('')}` : s;
}

export function ColorPicker(props: ColorPickerProps) {
  const { value, label, className = 'swatch-btn', id, disabled, children } = props;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const shown = parseHex(value) ? value : undefined;
  return (
    <>
      <button ref={btn} id={id} type="button" className={`cp-trigger ${className}${value === 'none' ? ' is-none' : ''}`} style={className === 'swatch-btn' && shown ? { background: shown } : undefined}
        aria-label={`${label}: choose a colour`} title={`${label}: ${value}`} aria-haspopup="dialog" aria-expanded={!!at} disabled={disabled}
        onClick={() => { if (at) { setAt(null); return; } const r = btn.current!.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 6 }); }}>
        {children}
      </button>
      {at && createPortal(<Panel {...props} at={at} trigger={btn} onClose={() => setAt(null)} />, document.body)}
    </>
  );
}

function Panel({ value, label, onChange, onDragStart, onDragEnd, recent, at, trigger, onClose }: ColorPickerProps & { at: { x: number; y: number }; trigger: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFitOnScreen(ref, true);
  const [hsv, setHsv] = useState(() => hexToHsv(value) ?? { h: 0, s: 0, v: 0 });
  const [text, setText] = useState(fullHex(value) ?? '');
  const dragging = useRef(false);
  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);

  // Follow the value from outside (undo, another field) unless it is our own colour; keep the hue of greys.
  useEffect(() => {
    const v = fullHex(value);
    if (!v || dragging.current || v === hex) return;
    const n = hexToHsv(v)!;
    setHsv((o) => (n.s < 1e-6 || n.v < 1e-6 ? { ...n, h: o.h } : n));
    setText(v);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes (and does nothing else); a press outside (not on the button) closes.
  useEffect(() => {
    // While picking a colour on screen, Esc and the click belong to the picker.
    const key = (e: KeyboardEvent) => { if (picking) return; if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    const down = (e: PointerEvent) => { if (picking || onTabletSlider(e)) return; const t = e.target as Node; if (!ref.current?.contains(t) && !trigger.current?.contains(t)) onClose(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true); };
  }, [onClose, trigger]);

  const set = (next: { h: number; s: number; v: number }, live: boolean) => {
    setHsv(next);
    const c = hsvToHex(next.h, next.s, next.v);
    setText(c);
    onChange(c, live);
  };

  /** Drag in the square (saturation across, brightness up) or the strip (hue). */
  const drag = (e: React.PointerEvent<HTMLDivElement>, kind: 'sv' | 'hue') => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.focus();
    const r = el.getBoundingClientRect();
    let cur = hsv;
    const at = (ev: { clientX: number; clientY: number }) => {
      const fx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), fy = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      cur = kind === 'sv' ? { ...cur, s: fx, v: 1 - fy } : { ...cur, h: Math.min(359.99, fx * 360) };
      set(cur, true);
    };
    dragging.current = true;
    onDragStart?.();
    at(e);
    const move = (ev: PointerEvent) => at(ev);
    const up = () => {
      dragging.current = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      onDragEnd?.(hsvToHex(cur.h, cur.s, cur.v));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const keys = (e: React.KeyboardEvent, kind: 'sv' | 'hue') => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (kind === 'hue') set({ ...hsv, h: Math.max(0, Math.min(359.99, hsv.h + (d[0] || d[1]) * (e.shiftKey ? 10 : 1))) }, false);
    else set({ ...hsv, s: Math.max(0, Math.min(1, hsv.s + d[0] * step)), v: Math.max(0, Math.min(1, hsv.v + d[1] * step)) }, false);
  };

  const pick = (c: string) => {
    const v = fullHex(c);
    if (!v) return;
    const n = hexToHsv(v)!;
    setHsv((o) => (n.s < 1e-6 || n.v < 1e-6 ? { ...n, h: o.h } : n));
    setText(v);
    onChange(v, false);
  };
  const commitText = () => { const v = fullHex(text); if (v && v !== hex) pick(v); else setText(hex); };
  const canDrop = !!screenPicker || (typeof window !== 'undefined' && 'EyeDropper' in window);
  const recents = (recent ?? []).filter((c) => fullHex(c)).slice(0, 9);

  return (
    <div ref={ref} {...portalEvents} className="cp-panel" role="dialog" aria-label={`${label} colour`} style={{ left: at.x, top: at.y }}>
      <div className="cp-sv" tabIndex={0} role="slider" aria-label="Saturation and brightness" aria-valuetext={hex}
        style={{ background: hsvToHex(hsv.h, 1, 1) }} onPointerDown={(e) => drag(e, 'sv')} onKeyDown={(e) => keys(e, 'sv')}>
        <div className="cp-sv-white" /><div className="cp-sv-black" />
        <span className="cp-sv-dot" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="cp-hue" tabIndex={0} role="slider" aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)}
        onPointerDown={(e) => drag(e, 'hue')} onKeyDown={(e) => keys(e, 'hue')}>
        <span className="cp-hue-dot" style={{ left: `${(hsv.h / 360) * 100}%`, background: hsvToHex(hsv.h, 1, 1) }} />
      </div>
      <div className="cp-row">
        <span className="cp-now" style={{ background: hex }} aria-hidden="true" />
        <input className="cp-hex" aria-label="Hex code" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={commitText}
          onKeyDown={(e) => { if (e.key === 'Enter') { commitText(); (e.target as HTMLInputElement).select(); } }} />
        {canDrop && (
          <button type="button" className="cp-drop" title={screenPicker ? 'Pick a colour from the canvas: your drawing or a reference image (Esc cancels)' : 'Pick a colour from anywhere on the screen'} aria-label={screenPicker ? 'Pick a colour from the canvas' : 'Pick a colour from the screen'}
            onClick={() => { void pickOnScreen().then((c) => { if (c) pick(c); }); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 6l4 4M12 8l4 4-7.5 7.5H5v-3.5zM15 5l1.5-1.5a2.1 2.1 0 0 1 3 3L18 8" /></svg>
          </button>
        )}
      </div>
      {recents.length > 0 && (
        <div className="cp-swatches" role="group" aria-label="Recent colours">
          {recents.map((c) => <button key={c} type="button" className="cp-sw" style={{ background: c }} title={c} aria-label={`Recent: ${c}`} onClick={() => pick(c)} />)}
        </div>
      )}
      <div className="cp-swatches" role="group" aria-label="Palette">
        {PALETTE.map((c) => <button key={c} type="button" className="cp-sw" style={{ background: c }} title={c} aria-label={c} onClick={() => pick(c)} />)}
      </div>
    </div>
  );
}
