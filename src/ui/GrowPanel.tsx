// Grow / shrink outline: a small panel with a live preview (opened from Properties → Shape or the
// right-click menu). Apply keeps the result as one undo step; Cancel puts everything back.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { growFinish, growPreview } from '../state/actions';
import type { GrowOptions } from '../state/actions';
import { setUi, useEditor } from '../state/store';

export function GrowPanel() {
  const { growOpen } = useEditor();
  if (!growOpen) return null;
  return <GrowBody x={growOpen.x} y={growOpen.y} />;
}

function GrowBody({ x, y }: { x: number; y: number }) {
  const [opts, setOpts] = useState<GrowOptions>({ distance: 5, corners: 'round', asNew: true });
  const [text, setText] = useState('5');
  const [result, setResult] = useState({ changed: 0, vanished: 0 });
  const ref = useRef<HTMLDivElement>(null);

  // Preview every change (from the layers as they were when the panel opened).
  useEffect(() => { setResult(growPreview(opts)); }, [opts]);

  // Esc cancels, Enter applies, a click outside keeps the result.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); growFinish(false); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopImmediatePropagation(); growFinish(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); growFinish(true); }
    };
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) growFinish(true); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onDown, true); };
  }, []);

  // Keep it on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
  }, [x, y]);

  const setDistance = (v: number) => {
    const d = Math.max(-500, Math.min(500, Math.round(v * 10) / 10));
    setText(String(d));
    setOpts((o) => ({ ...o, distance: d }));
  };

  return (
    <div ref={ref} className="grow-panel" role="dialog" aria-label="Grow or shrink" style={{ left: x, top: y }}>
      <div className="grow-title">Grow / shrink outline</div>
      <label className="grow-row" htmlFor="grow-distance" title="How far the outline moves: above 0 it grows, below 0 it shrinks (parts thinner than that disappear)">
        <span>Distance</span>
        <input id="grow-distance" type="number" inputMode="decimal" step={1} min={-500} max={500} value={text}
          onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) setDistance(v); }} />
        <span className="grow-unit">px</span>
      </label>
      <input type="range" className="grow-slider" aria-label="Distance" min={-50} max={50} step={1} value={Math.max(-50, Math.min(50, opts.distance))} onChange={(e) => setDistance(Number(e.target.value))} />
      <div className="grow-row">
        <span>Corners</span>
        <div className="seg" role="group" aria-label="Corners">
          <button type="button" className={opts.corners === 'round' ? 'on' : ''} aria-pressed={opts.corners === 'round'} title="Round: grown corners become arcs" onClick={() => setOpts((o) => ({ ...o, corners: 'round' }))}>Round</button>
          <button type="button" className={opts.corners === 'sharp' ? 'on' : ''} aria-pressed={opts.corners === 'sharp'} title="Sharp: grown corners stay pointed (very sharp ones are cut off)" onClick={() => setOpts((o) => ({ ...o, corners: 'sharp' }))}>Sharp</button>
        </div>
      </div>
      <label className="check" title="On: the original stays and the result is a new layer (grown: behind it, like a sticker outline; shrunk: in front). Off: the outline itself changes.">
        <input type="checkbox" checked={opts.asNew} onChange={(e) => setOpts((o) => ({ ...o, asNew: e.target.checked }))} /> As a new layer
      </label>
      {result.vanished > 0 && <p className="note warn" role="status">{result.vanished === 1 ? 'One layer' : `${result.vanished} layers`} shrank away completely.</p>}
      {result.changed === 0 && opts.distance !== 0 && <p className="note" role="status">Select a shape or a line (not text) to grow or shrink.</p>}
      <div className="grow-actions">
        <button type="button" className="btn" onClick={() => growFinish(false)}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => growFinish(true)}>Apply</button>
      </div>
    </div>
  );
}

/** Opens the panel next to an element (the Properties chip) or at a screen point (right-click menu). */
export function openGrow(at: Element | { x: number; y: number }): void {
  if (at instanceof Element) { const r = at.getBoundingClientRect(); setUi({ growOpen: { x: r.left, y: r.bottom + 6 } }); }
  else setUi({ growOpen: at });
}
