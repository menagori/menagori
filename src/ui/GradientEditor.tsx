// Properties → Fill: Solid / Linear / Radial, and for a gradient its stops on a bar (click to
// add one, drag to move, drag off to remove) with the chosen stop's colour and opacity. The
// gradient line itself is aimed with the handles on the canvas (GradientOverlay).

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { colorAt } from '../core/gradient';
import type { Gradient } from '../core/gradient';
import type { SceneNode } from '../core/types';
import { gradientOf, setFillGradient, setFillKind } from '../state/gradient';
import { beginGesture, rememberColor, setUi } from '../state/store';

/** CSS for a strip showing the gradient's colours left to right. */
export function gradientCss(g: Gradient): string {
  const rgba = (c: string, o: number) => `rgba(${parseInt(c.slice(1, 3), 16)},${parseInt(c.slice(3, 5), 16)},${parseInt(c.slice(5, 7), 16)},${o})`;
  return `linear-gradient(to right, ${g.stops.map((s) => `${rgba(s.color, s.opacity)} ${Math.round(s.at * 1000) / 10}%`).join(', ')})`;
}

export function GradientEditor({ node, time, keyButton }: { node: SceneNode; time: number; keyButton: ReactNode }) {
  const g = gradientOf(node, time);
  const [sel, setSel] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const stop = g ? g.stops[Math.min(sel, g.stops.length - 1)] : null;
  const kind = g?.kind ?? 'solid';

  // Show the gradient's handles on the canvas while this is open.
  useEffect(() => {
    if (!g) return;
    setUi({ gradientHandles: node.id });
    return () => setUi({ gradientHandles: null });
  }, [node.id, !!g]); // eslint-disable-line react-hooks/exhaustive-deps

  const placeOf = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  };

  /** Drag a stop along the bar; far below the bar (and more than two stops) removes it. */
  const dragStop = (e: React.PointerEvent, i: number) => {
    if (!g) return;
    e.preventDefault();
    e.stopPropagation();
    setSel(i);
    const startY = e.clientY;
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const off = Math.abs(ev.clientY - startY) > 40 && g.stops.length > 2;
      const stops = g.stops.map((s, j) => (j === i ? { ...s, at: Math.round(placeOf(ev.clientX) * 1000) / 1000 } : s)).filter((_, j) => !(off && j === i));
      setFillGradient(node.id, { ...g, stops }, false);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** A click on the bar adds a stop there, with the colour the gradient already has there. */
  const addStop = (e: React.PointerEvent) => {
    if (!g) return;
    const at = Math.round(placeOf(e.clientX) * 1000) / 1000;
    const stops = [...g.stops, { at, ...colorAt(g, at) }].sort((a, b) => a.at - b.at);
    setFillGradient(node.id, { ...g, stops });
    setSel(stops.findIndex((s) => s.at === at));
  };

  const setStop = (patch: Partial<Gradient['stops'][number]>, history = true) => {
    if (!g || !stop) return;
    setFillGradient(node.id, { ...g, stops: g.stops.map((s) => (s === stop ? { ...s, ...patch } : s)) }, history);
  };

  return (
    <div className="grad-editor">
      <div className="field-row wide">
        <span className="field-label grad-kind-label">Paint</span>
        <div className="seg" id="fill-kind" role="group" aria-label="Fill kind">
          {(['solid', 'linear', 'radial'] as const).map((k) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k}
              title={k === 'solid' ? 'One colour' : k === 'linear' ? 'Linear gradient: colours change along a line (drag its ends on the canvas)' : 'Radial gradient: colours change out from a centre (drag the centre and the edge on the canvas)'}
              onClick={() => setFillKind(node.id, k)}>{k === 'solid' ? 'Solid' : k === 'linear' ? 'Linear' : 'Radial'}</button>
          ))}
        </div>
        {g ? keyButton : <span className="key-btn" aria-hidden="true" />}
      </div>
      {g && stop && (
        <>
          <div ref={barRef} className="grad-bar" role="group" aria-label="Gradient stops" title="Click to add a colour stop · drag a stop to move it · drag it down off the bar to remove it" onPointerDown={addStop}>
            <div className="grad-bar-fill" style={{ background: gradientCss(g) }} />
            {g.stops.map((s, i) => (
              <button key={i} type="button" className={`grad-stop${s === stop ? ' on' : ''}`} style={{ left: `${s.at * 100}%`, background: s.color }}
                aria-label={`Colour stop ${i + 1} at ${Math.round(s.at * 100)}%`} onPointerDown={(e) => dragStop(e, i)} onClick={(e) => { e.stopPropagation(); setSel(i); }} />
            ))}
          </div>
          <div className="field-row wide grad-stop-row">
            <label className="field" htmlFor="grad-stop-color" title="The chosen stop's colour (pick a stop on the bar above)">
              <span className="swatch" style={{ background: stop.color }}>
                <input type="color" id="grad-stop-color" aria-label="Stop colour" value={stop.color}
                  onPointerDown={() => beginGesture()} onChange={(e) => setStop({ color: e.target.value.toLowerCase() }, false)} onBlur={(e) => rememberColor(e.target.value)} />
              </span>
              <span className="field-text">{stop.color}</span>
            </label>
            <label className="field grad-opacity" htmlFor="grad-stop-opacity" title="How see-through this stop is (100% = solid)">
              <input id="grad-stop-opacity" inputMode="decimal" aria-label="Stop opacity" data-min={0} data-max={100} key={`${sel}-${stop.opacity}`} defaultValue={Math.round(stop.opacity * 100)}
                onBlur={(e) => { const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v) && Math.round(v) !== Math.round(stop.opacity * 100)) setStop({ opacity: Math.max(0, Math.min(100, v)) / 100 }); }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
              <span className="unit">%</span>
            </label>
            <button type="button" className="mini-btn" aria-label="Remove this stop" title="Remove this stop" disabled={g.stops.length <= 2}
              onClick={() => { setFillGradient(node.id, { ...g, stops: g.stops.filter((s) => s !== stop) }); setSel(0); }}>×</button>
          </div>
        </>
      )}
    </div>
  );
}
