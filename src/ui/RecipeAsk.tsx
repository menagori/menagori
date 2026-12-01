// A motion recipe's ask steps (state/motionRecipes.ts): the panel at the canvas's top right (what it
// asks, settings, Continue / Cancel) and, for a point or a line, a layer over the canvas that takes
// a click or a drag and shows it. Enter continues, Esc cancels (caught before the editor's keys).

import { useEffect, useRef, useState } from 'react';
import type { SettingSpec } from '../core/polish/types';
import type { Vec } from '../core/types';
import { answerRecipeAsk, draftRecipeAsk } from '../state/motionRecipes';
import { getState, useEditor } from '../state/store';
import { SettingInputs } from './SettingInputs';

/** The artboard point under a screen point. */
function toArt(x: number, y: number): Vec | null {
  const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(x, y).matrixTransform(ctm.inverse());
  return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
}

/** What Continue sends, or null while the answer isn't there yet. */
function answerNow() {
  const a = getState().recipeAsk;
  if (!a) return null;
  const { req } = a;
  if (req.ask === 'settings') return { values: req.fields.map((f) => ({ step: f.step, key: f.key, value: a.values[`${f.step}:${f.key}`] ?? f.value })) };
  if (req.ask === 'point') return a.point ? { point: a.point } : null;
  if (req.ask === 'line') return a.lines?.length ? (req.ask === 'line' && 'many' in req && req.many ? { lines: a.lines } : { line: a.lines[0] }) : null;
  const sel = getState().selectedIds;
  return sel.length ? { layers: [...sel] } : null;
}

export function RecipeAskPanel() {
  const { recipeAsk, selectedIds } = useEditor();
  useEffect(() => {
    if (!recipeAsk) return;
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answerRecipeAsk(null); }
      else if (e.key === 'Enter' && !(typing && (e.target as HTMLInputElement).type === 'text')) { const a = answerNow(); if (a) { e.preventDefault(); e.stopPropagation(); answerRecipeAsk(a); } }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [recipeAsk]);
  if (!recipeAsk) return null;
  const { req, values } = recipeAsk;
  const ready = !!answerNow();
  const text = req.ask === 'settings' ? req.text ?? 'Set these, then press Continue.' : req.text;
  const hint = req.ask === 'point' ? (recipeAsk.point ? 'Click again to move it.' : 'Click on the canvas.')
    : req.ask === 'line' ? (!recipeAsk.lines?.length ? 'Drag across the drawing on the canvas.' : 'many' in req && req.many ? `${recipeAsk.lines.length} cut${recipeAsk.lines.length === 1 ? '' : 's'} · drag again for another.` : 'Drag again to draw it again.')
      : req.ask === 'layers' ? `${selectedIds.length} selected · click layers on the canvas (Shift adds).` : '';
  // Each field keyed by its step and key, labelled as the recipe names it.
  const specs: SettingSpec[] = req.ask === 'settings' ? req.fields.map((f) => ({ ...f.spec, key: `${f.step}:${f.key}`, label: f.label })) : [];
  return (
    <div className="recipe-ask-panel" role="dialog" aria-label={`${recipeAsk.recipe}: a question`} onPointerDown={(e) => e.stopPropagation()}>
      <b>{recipeAsk.recipe}</b>
      <p>{text}</p>
      {specs.length > 0 && (
        <div className="recipe-ask-fields">
          <SettingInputs settings={specs} get={(k) => values[k] ?? (req.ask === 'settings' ? req.fields.find((f) => `${f.step}:${f.key}` === k)?.value ?? 0 : 0)} set={(k, v) => draftRecipeAsk({ values: { ...values, [k]: v } })} />
        </div>
      )}
      {hint && <p className="note">{hint}</p>}
      <div className="recipe-ask-btns">
        {req.ask === 'line' && 'many' in req && req.many && !!recipeAsk.lines?.length && <button type="button" className="btn-chip" title="Takes the last cut back" onClick={() => draftRecipeAsk({ lines: recipeAsk.lines!.slice(0, -1) })}>Remove last cut</button>}
        <button type="button" className="btn-chip" title="Stops the recipe and puts everything back (Esc)" onClick={() => answerRecipeAsk(null)}>Cancel</button>
        <button type="button" className="btn-chip on" disabled={!ready} title="Goes on with the next steps (Enter)" onClick={() => { const a = answerNow(); if (a) answerRecipeAsk(a); }}>Continue</button>
      </div>
    </div>
  );
}

/** Over the canvas while a point or line is asked: a click puts the point, a drag draws the line. */
export function RecipeAskLayer() {
  const { recipeAsk, view, project } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<DOMMatrix | null>(null);
  const on = recipeAsk && (recipeAsk.req.ask === 'point' || recipeAsk.req.ask === 'line');
  useEffect(() => {
    if (!on) { setM(null); return; }
    const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
    const box = ref.current?.getBoundingClientRect();
    setM(ctm && box ? new DOMMatrix([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]) : null);
  }, [on, view, project]);
  if (!on || !recipeAsk) return null;
  const scr = (p: Vec) => (m ? new DOMPoint(p.x, p.y).matrixTransform(m) : { x: 0, y: 0 });

  const down = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const a = toArt(e.clientX, e.clientY);
    if (!a) return;
    if (recipeAsk.req.ask === 'point') { draftRecipeAsk({ point: a }); return; }
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    // Several cuts: each drag adds one; one cut: a drag draws it again.
    const req = recipeAsk.req;
    const kept = req.ask === 'line' && 'many' in req && req.many ? recipeAsk.lines ?? [] : [];
    const show = (b: Vec) => draftRecipeAsk({ lines: [...kept, [a, b]] });
    show(a);
    const mv = (ev: PointerEvent) => { const b = toArt(ev.clientX, ev.clientY); if (b) show(b); };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up);
      const b = toArt(ev.clientX, ev.clientY);
      // A click without a drag draws nothing.
      if (!b || Math.hypot(b.x - a.x, b.y - a.y) < 2) draftRecipeAsk({ lines: kept });
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };

  const pt = recipeAsk.point ? scr(recipeAsk.point) : null;
  const lns = (recipeAsk.lines ?? []).map((l) => l.map(scr));
  return (
    <div ref={ref} className="recipe-ask-layer" onPointerDown={down}>
      <svg className="recipe-ask-svg" aria-hidden="true">
        {pt && <g className="recipe-ask-point"><circle cx={pt.x} cy={pt.y} r={9} /><path d={`M${pt.x - 14} ${pt.y}H${pt.x + 14}M${pt.x} ${pt.y - 14}V${pt.y + 14}`} /></g>}
        {lns.map((ln, i) => <path key={i} className="recipe-ask-line" d={`M${ln[0].x} ${ln[0].y}L${ln[1].x} ${ln[1].y}`} />)}
      </svg>
    </div>
  );
}
