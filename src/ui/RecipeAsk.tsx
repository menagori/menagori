// Questions asked in the middle of a run (state/asking.ts): a motion recipe's ask steps and polish
// scripts' named asks. The panel at the canvas's top right (what is asked, "2 of 3", settings,
// Skip for an optional ask, Continue / Cancel) and, for points, lines and layers, a layer over the
// canvas: a click puts a point (each click adds one when several are asked), a drag draws a line
// (each drag adds one), a click on a layer picks it (again: drops it). Earlier answers stay on the
// canvas with their labels. Enter continues, Esc cancels (caught before the editor's keys).

import { useEffect, useRef, useState } from 'react';
import type { SettingSpec } from '../core/polish/types';
import type { Vec } from '../core/types';
import { layerBoxes } from '../core/contentBox';
import { answerRecipeAsk, draftRecipeAsk } from '../state/asking';
import { getState, useEditor } from '../state/store';
import { SettingInputs } from './SettingInputs';

/** The artboard point under a screen point. */
function toArt(x: number, y: number): Vec | null {
  const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(x, y).matrixTransform(ctm.inverse());
  return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
}

/** The innermost layer drawn under a screen point (the layer over the canvas is looked through). */
function layerAt(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const hit = el.closest?.('svg.artboard [data-node-id]');
    if (hit) return hit.getAttribute('data-node-id');
  }
  return null;
}

/** What Continue sends, or null while the answer isn't there yet. */
function answerNow() {
  const a = getState().recipeAsk;
  if (!a) return null;
  const { req } = a;
  if (req.ask === 'settings') return { values: req.fields.map((f) => ({ step: f.step, key: f.key, value: a.values[`${f.step}:${f.key}`] ?? f.value })) };
  if (req.ask === 'point') return req.many ? (a.points?.length ? { points: a.points } : null) : a.point ? { point: a.point } : null;
  if (req.ask === 'line') return a.lines?.length ? (req.many ? { lines: a.lines } : { line: a.lines[0] }) : null;
  return a.layers?.length ? { layers: [...a.layers] } : null;
}

export function RecipeAskPanel() {
  const { recipeAsk } = useEditor();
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
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const hint = req.ask === 'point'
    ? (req.many ? (recipeAsk.points?.length ? `${n(recipeAsk.points.length, 'point', 'points')} · click for another.` : 'Click on the canvas; each click adds a point.') : recipeAsk.point ? 'Click again to move it.' : 'Click on the canvas.')
    : req.ask === 'line' ? (!recipeAsk.lines?.length ? 'Drag across the drawing on the canvas.' : req.many ? `${n(recipeAsk.lines.length, 'line', 'lines')} · drag again for another.` : 'Drag again to draw it again.')
      : req.ask === 'layers' ? `${n(recipeAsk.layers?.length ?? 0, 'layer', 'layers')} chosen · click a layer on the canvas to add it, again to drop it.` : '';
  // Each field keyed by its step and key, labelled as the recipe names it.
  const specs: SettingSpec[] = req.ask === 'settings' ? req.fields.map((f) => ({ ...f.spec, key: `${f.step}:${f.key}`, label: f.label })) : [];
  const many = req.ask !== 'settings' && req.ask !== 'layers' && req.many;
  const listed = req.ask === 'point' ? recipeAsk.points : req.ask === 'line' ? recipeAsk.lines : undefined;
  return (
    <div className="recipe-ask-panel" role="dialog" aria-label={`${recipeAsk.recipe}: a question`} onPointerDown={(e) => e.stopPropagation()}>
      <b>{recipeAsk.recipe}{req.ask !== 'settings' && req.progress ? <span className="recipe-ask-progress"> · {req.progress[0]} of {req.progress[1]}</span> : null}</b>
      {req.ask !== 'settings' && req.label && <span className="recipe-ask-label">{req.label}</span>}
      <p>{text}</p>
      {specs.length > 0 && (
        <div className="recipe-ask-fields">
          <SettingInputs settings={specs} get={(k) => values[k] ?? (req.ask === 'settings' ? req.fields.find((f) => `${f.step}:${f.key}` === k)?.value ?? 0 : 0)} set={(k, v) => draftRecipeAsk({ values: { ...values, [k]: v } })} />
        </div>
      )}
      {hint && <p className="note">{hint}</p>}
      <div className="recipe-ask-btns">
        {many && !!listed?.length && <button type="button" className="btn-chip" title="Takes the last one back" onClick={() => draftRecipeAsk(req.ask === 'point' ? { points: recipeAsk.points!.slice(0, -1) } : { lines: recipeAsk.lines!.slice(0, -1) })}>Remove last</button>}
        {req.ask !== 'settings' && req.optional && <button type="button" className="btn-chip" title="Leave this one out: the script does without it" onClick={() => answerRecipeAsk({ skip: true })}>Skip</button>}
        <button type="button" className="btn-chip" title="Stops and puts everything back (Esc)" onClick={() => answerRecipeAsk(null)}>Cancel</button>
        <button type="button" className="btn-chip on" disabled={!ready} title="Goes on (Enter)" onClick={() => { const a = answerNow(); if (a) answerRecipeAsk(a); }}>Continue</button>
      </div>
    </div>
  );
}

/** Over the canvas while a point, a line or layers are asked. */
export function RecipeAskLayer() {
  const { recipeAsk, view, project, time } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<DOMMatrix | null>(null);
  const req = recipeAsk?.req;
  const on = !!req && req.ask !== 'settings';
  useEffect(() => {
    if (!on) { setM(null); return; }
    const ctm = document.querySelector<SVGSVGElement>('svg.artboard')?.getScreenCTM();
    const box = ref.current?.getBoundingClientRect();
    setM(ctm && box ? new DOMMatrix([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]) : null);
  }, [on, view, project]);
  if (!on || !recipeAsk || !req) return null;
  const scr = (p: Vec) => (m ? new DOMPoint(p.x, p.y).matrixTransform(m) : { x: 0, y: 0 });

  const down = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    if (req.ask === 'layers') {
      const id = layerAt(e.clientX, e.clientY);
      if (!id) return;
      const chosen = recipeAsk.layers ?? [];
      draftRecipeAsk({ layers: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] });
      return;
    }
    const a = toArt(e.clientX, e.clientY);
    if (!a) return;
    if (req.ask === 'point') { draftRecipeAsk(req.many ? { points: [...(recipeAsk.points ?? []), a] } : { point: a }); return; }
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    // Several lines: each drag adds one; one line: a drag draws it again.
    const kept = req.many ? recipeAsk.lines ?? [] : [];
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

  // What to draw: this answer so far, and earlier answers (dimmer, with their labels).
  const boxes = (ids: string[]) => { if (!ids.length) return []; const all = layerBoxes(project, time); return ids.map((id) => all.get(id)).filter((b): b is NonNullable<typeof b> => !!b); };
  const rect = (b: { x0: number; y0: number; x1: number; y1: number }, k: string, cls: string) => {
    const [p, q] = [scr({ x: b.x0, y: b.y0 }), scr({ x: b.x1, y: b.y1 })];
    return <rect key={k} className={cls} x={Math.min(p.x, q.x) - 3} y={Math.min(p.y, q.y) - 3} width={Math.abs(q.x - p.x) + 6} height={Math.abs(q.y - p.y) + 6} />;
  };
  const pointMark = (p: Vec, k: string, cls: string, label?: string) => {
    const s = scr(p);
    return <g key={k} className={cls}><circle cx={s.x} cy={s.y} r={9} /><path d={`M${s.x - 14} ${s.y}H${s.x + 14}M${s.x} ${s.y - 14}V${s.y + 14}`} />{label && <text x={s.x + 12} y={s.y - 12}>{label}</text>}</g>;
  };
  const lineMark = (l: [Vec, Vec], k: string, cls: string, label?: string) => {
    const [a, b] = l.map(scr);
    return <g key={k} className={cls}><path d={`M${a.x} ${a.y}L${b.x} ${b.y}`} />{label && <text x={b.x + 6} y={b.y - 6}>{label}</text>}</g>;
  };
  const points = req.ask === 'point' ? (req.many ? recipeAsk.points ?? [] : recipeAsk.point ? [recipeAsk.point] : []) : [];
  return (
    <div ref={ref} className={`recipe-ask-layer${req.ask === 'layers' ? ' picking' : ''}`} onPointerDown={down}>
      <svg className="recipe-ask-svg" aria-hidden="true">
        {(req.marks ?? []).map((mk, i) => (
          <g key={`m${i}`} className="recipe-ask-earlier">
            {(mk.points ?? []).map((p, k) => pointMark(p, `p${k}`, 'recipe-ask-point', k === 0 ? mk.label : undefined))}
            {(mk.lines ?? []).map((l, k) => lineMark(l, `l${k}`, 'recipe-ask-line', k === 0 ? mk.label : undefined))}
            {boxes(mk.layers ?? []).map((b, k) => rect(b, `b${k}`, 'recipe-ask-box'))}
          </g>
        ))}
        {points.map((p, i) => pointMark(p, `now-p${i}`, 'recipe-ask-point', req.many ? String(i + 1) : undefined))}
        {(recipeAsk.lines ?? []).map((l, i) => lineMark(l, `now-l${i}`, 'recipe-ask-line'))}
        {req.ask === 'layers' && boxes(recipeAsk.layers ?? []).map((b, i) => rect(b, `now-b${i}`, 'recipe-ask-box on'))}
      </svg>
    </div>
  );
}
