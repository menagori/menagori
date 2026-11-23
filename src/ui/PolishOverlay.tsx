// Polish tool (Q): drag a lasso around what to tidy, then run a script on it (core/polish).
// Shift-drag adds to the lasso, Alt-drag takes away, a click clears it. With "Ask" a menu of
// scripts opens by the lasso; hovering a script previews what it would do (removed in red, new in
// green), when that is quick enough.

import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Vec } from '../core/types';
import { pointsToD } from '../core/pathPoints';
import { POLISH_SCRIPTS, polishScript } from '../core/polish';
import type { Lasso, PolishScript } from '../core/polish';
import { getState, setUi, useEditor } from '../state/store';
import { setToolOptions } from '../state/actions';
import { polishPreview, polishSetting, polishTargets, runPolish } from '../state/polish';
import { artboardEl } from './measure';
import { Icon, ICONS } from './Icon';

/** How long a preview may take before it is skipped (ms). */
const PREVIEW_BUDGET = 8;

/** A script's settings as small inputs (the Polish bar and menu). */
export function PolishSettings({ script }: { script: PolishScript }) {
  useEditor(); // re-render when the values change
  const set = (key: string, v: number | boolean) => {
    const all = getState().toolOptions.polishValues ?? {};
    setToolOptions({ polishValues: { ...all, [script.id]: { ...(all[script.id] ?? {}), [key]: v } } });
  };
  return (
    <>
      {script.settings.map((st) => st.kind === 'number' ? (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          {st.label}
          <input
            type="number"
            min={st.min}
            max={st.max}
            step={st.step ?? 1}
            value={polishSetting(script.id, st.key) as number}
            onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(st.key, Math.min(st.max, Math.max(st.min, v))); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }}
          />
          {st.unit && <span className="opt-unit">{st.unit}</span>}
        </label>
      ) : (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          <input type="checkbox" checked={polishSetting(script.id, st.key) as boolean} onChange={(e) => set(st.key, e.target.checked)} /> {st.label}
        </label>
      ))}
    </>
  );
}

export function PolishOverlay() {
  const editor = useEditor();
  const { tool, polishLasso, polishMenu, toolOptions } = editor;
  const layerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Vec[] | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const slow = useRef(new Set<string>());

  // Preview of the hovered script (only when it is quick; slow ones are remembered for this lasso).
  const preview = useMemo(() => {
    if (!hover || !polishLasso || slow.current.has(hover)) return null;
    const p = polishPreview(hover);
    if (!p) return null;
    if (p.ms > PREVIEW_BUDGET) { slow.current.add(hover); return null; }
    return p;
    // The project, time and settings change the preview too.
  }, [hover, polishLasso, editor.project, editor.time, toolOptions.polishValues]);

  if (tool !== 'polish') return null;

  const ab = artboardEl();
  const ctm = ab?.getScreenCTM();
  const box = layerRef.current?.getBoundingClientRect();
  const toArt = (cx: number, cy: number): Vec => {
    if (!ctm) return { x: cx, y: cy };
    const q = new DOMPoint(cx, cy).matrixTransform(ctm.inverse());
    return { x: q.x, y: q.y };
  };
  // Artboard → this layer's pixels, as an SVG transform.
  const M = ctm && box ? `matrix(${ctm.a} ${ctm.b} ${ctm.c} ${ctm.d} ${ctm.e - box.left} ${ctm.f - box.top})` : undefined;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const pts: Vec[] = [toArt(e.clientX, e.clientY)];
    const start = { x: e.clientX, y: e.clientY };
    let last = start;
    let travelled = 0;
    const move = (ev: PointerEvent) => {
      const d = Math.hypot(ev.clientX - last.x, ev.clientY - last.y);
      if (d < 2) return;
      travelled += d;
      last = { x: ev.clientX, y: ev.clientY };
      pts.push(toArt(ev.clientX, ev.clientY));
      setDraft([...pts]);
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setDraft(null);
      // A click: let go of the lasso.
      if (travelled < 6 || pts.length < 3) { setUi({ polishLasso: null, polishMenu: false }); return; }
      const cur = getState().polishLasso;
      const next: Lasso = ev.altKey && cur ? { add: cur.add, sub: [...cur.sub, pts] }
        : ev.shiftKey && cur ? { add: [...cur.add, pts], sub: cur.sub }
        : { add: [pts], sub: [] };
      slow.current.clear();
      const script = getState().toolOptions.polishScript ?? 'ask';
      setUi({ polishLasso: next, polishMenu: script === 'ask' || !polishScript(script) });
      polishTargets(next); // read the paths now, so previews are quick
      if (script !== 'ask' && polishScript(script)) runPolish(script);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const ring = (pts: Vec[]) => `M${pts.map((p) => `${p.x} ${p.y}`).join('L')}Z`;

  // The menu goes beside the lasso.
  let menuAt: { left: number; top: number } | null = null;
  if (polishMenu && polishLasso && ctm) {
    let x1 = -Infinity, y0 = Infinity;
    for (const poly of polishLasso.add) for (const p of poly) { const q = new DOMPoint(p.x, p.y).matrixTransform(ctm); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); }
    menuAt = { left: Math.min(window.innerWidth - 336, Math.max(8, x1 + 16)), top: Math.min(window.innerHeight - 420, Math.max(60, y0)) };
  }

  const found = preview?.found;
  const shapeOf = (id: string) => found?.find((f) => f.target.id === id)?.target.shape;

  return (
    <div ref={layerRef} className="polish-layer" onPointerDown={onDown}>
      <svg className="polish-svg" aria-hidden="true">
        <g transform={M}>
          {polishLasso?.add.map((poly, i) => <path key={`a${i}`} className="polish-lasso" d={ring(poly)} />)}
          {polishLasso?.sub.map((poly, i) => <path key={`s${i}`} className="polish-lasso sub" d={ring(poly)} />)}
          {draft && <path className="polish-lasso drawing" d={`M${draft.map((p) => `${p.x} ${p.y}`).join('L')}`} />}
          {preview && (
            <g className="polish-preview">
              {[...preview.result.removed, ...preview.result.changed.map((c) => c.id)].map((id) => {
                const s = shapeOf(id);
                return s ? <path key={`o${id}`} className="was" d={pointsToD(s.points, s.closed)} /> : null;
              })}
              {[...preview.result.changed, ...preview.result.added].map((c, i) => <path key={`n${i}`} className="now" d={pointsToD(c.shape.points, c.shape.closed)} />)}
            </g>
          )}
        </g>
      </svg>
      {menuAt && createPortal(
        <div className="polish-menu" style={menuAt} role="menu" aria-label="Polish scripts" onPointerDown={(e) => e.stopPropagation()} onMouseLeave={() => setHover(null)}>
          <div className="polish-menu-head">
            <b>Polish what’s inside</b>
            <button type="button" className="icon-btn small" aria-label="Close" onClick={() => setUi({ polishMenu: false })}><Icon d={ICONS.close} size={14} /></button>
          </div>
          {POLISH_SCRIPTS.map((s) => (
            <div key={s.id} className={`polish-row${hover === s.id ? ' on' : ''}`} onMouseEnter={() => setHover(s.id)} role="menuitem">
              <div className="polish-row-head">
                <span className="polish-name" title={s.tip}>{s.name}</span>
                {hover === s.id && slow.current.has(s.id) && <span className="polish-slow">Run to see</span>}
                <button type="button" className="btn-chip small on" onClick={() => runPolish(s.id)}>Run</button>
              </div>
              {hover === s.id && (s.settings.length > 0 || s.tip) && (
                <div className="polish-row-body">
                  <p>{s.tip}</p>
                  {s.settings.length > 0 && <div className="polish-row-settings"><PolishSettings script={s} /></div>}
                </div>
              )}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
