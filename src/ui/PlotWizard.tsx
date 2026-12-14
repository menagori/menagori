// Export → For a plotter: a question wizard. Each step asks one thing (format, paper, pens, fills,
// overlaps, text, tidy-ups, plot order) and says which polish script it uses; a live preview of
// the paper sits beside it. The scripts run on a copy (core/plot), so the drawing is not changed,
// unless "Also apply to my drawing" is ticked at the end.

import { useEffect, useMemo, useState } from 'react';
import type { Project } from '../core/types';
import { DEFAULT_PLOT, PAPERS, penFileName, planPlot, plotDxf, plotPlacement, plotSvg } from '../core/plot/plot';
import { makeZip } from '../core/zip';
import { HERSHEY_FACES } from '../core/plot/hersheyData';
import type { PlotOptions, PlotResult } from '../core/plot/plot';
import { collectTargets } from '../core/polish/targets';
import { setUi, showToast } from '../state/store';
import { runPolishChain } from '../state/polish';
import { downloadBlob } from './exporter';

const KEY = 'menagori.ui.plot.v1';
function loadOptions(): PlotOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && typeof raw === 'object' && !HERSHEY_FACES.some((f) => f.value === raw.face)) raw.face = DEFAULT_PLOT.face; // Serif was removed
    if (raw && typeof raw === 'object' && ![0, 90, -90].includes(raw.turn)) raw.turn = DEFAULT_PLOT.turn;
    if (raw && typeof raw === 'object') return { ...DEFAULT_PLOT, ...raw, hatch: { ...DEFAULT_PLOT.hatch, ...(raw.hatch ?? {}) }, tidy: { ...DEFAULT_PLOT.tidy, ...(raw.tidy ?? {}) }, bridges: { ...DEFAULT_PLOT.bridges, ...(raw.bridges ?? {}) }, paper: { ...DEFAULT_PLOT.paper, ...(raw.paper ?? {}) } };
  } catch { /* defaults */ }
  return DEFAULT_PLOT;
}

type StepId = 'format' | 'paper' | 'pens' | 'fills' | 'hidden' | 'text' | 'bridges' | 'tidy' | 'order' | 'check';

const time = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const mm = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} m` : `${Math.round(n)} mm`);

/** Uses the script … (also in the Polish tool). */
const Uses = ({ name }: { name: string }) => <p className="plot-uses">This step is the <b>{name}</b> script. You can also run it on your drawing with the Polish tool (Q).</p>;

export function PlotWizard({ project, time: t, name }: { project: Project; time: number; name: string }) {
  const [o, setO] = useState<PlotOptions>(loadOptions);
  const [step, setStep] = useState<StepId>('format');
  const [showTravel, setShowTravel] = useState(false);
  const [apply, setApply] = useState(false);
  const [plan, setPlan] = useState<PlotResult | null>(null);
  const set = (patch: Partial<PlotOptions>) => setO((cur) => { const next = { ...cur, ...patch }; try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ } return next; });

  // What the drawing has, to skip questions that don't apply.
  const has = useMemo(() => {
    const found = collectTargets(project, t, { text: true, compound: true }).map((f) => f.target);
    return { fills: found.filter((x) => x.filled && x.shape.closed).length, text: found.filter((x) => x.kind === 'text').length, layers: found.length };
  }, [project, t]);
  const steps: StepId[] = ['format', 'paper', 'pens', ...(has.fills ? ['fills', 'hidden'] as StepId[] : []), ...(has.text ? ['text'] as StepId[] : []), ...(has.layers ? ['bridges'] as StepId[] : []), 'tidy', 'order', 'check'];
  const at = Math.max(0, steps.indexOf(step));

  // The plot, worked out again (a moment after) whenever an answer changes.
  useEffect(() => {
    const id = window.setTimeout(() => setPlan(planPlot(project, t, o)), 120);
    return () => window.clearTimeout(id);
  }, [project, t, o]);

  // Paper orientation follows the drawing's shape the first time.
  const landscape = o.paper.w >= o.paper.h;
  const setPaper = (w: number, h: number, land = landscape) => set({ paper: land ? { w: Math.max(w, h), h: Math.min(w, h) } : { w: Math.min(w, h), h: Math.max(w, h) } });

  // The drawing on the paper upright and turned, to show which is bigger.
  const upright = plotPlacement(project, { ...o, turn: 0 });
  const turned = plotPlacement(project, { ...o, turn: 90 });
  const split = o.split && o.pens === 'colour' && (plan?.pens.length ?? 0) > 1;

  const exportNow = () => {
    if (!plan) return;
    const base = (name || 'plot').replace(/[^\w.-]+/g, '-');
    const write = (only?: number) => (o.format === 'svg' ? plotSvg(plan, name, only) : plotDxf(plan, only));
    let file = `${base}-plot.${o.format}`;
    if (split) {
      // A file per pen, zipped: the same paper and positions in each, so the colours line up.
      file = `${base}-plot-${o.format}.zip`;
      const enc = new TextEncoder();
      const files = plan.pens.map((_, i) => ({ name: `${base}-plot/${base}-${penFileName(plan, i)}.${o.format}`, data: enc.encode(write(i)) }));
      downloadBlob(new Blob([makeZip(files) as BlobPart], { type: 'application/zip' }), file);
    } else downloadBlob(new Blob([write()], { type: o.format === 'svg' ? 'image/svg+xml' : 'application/dxf' }), file);
    if (apply) {
      // The same scripts on the drawing itself, one undo step (sizes from mm to the drawing's units).
      const perMm = 1 / plotPlacement(project, o).k;
      runPolishChain([
        ...(o.text === 'strokes' && has.text ? [{ id: 'text', values: { face: o.face, width: o.penWidth * perMm } }] : []),
        ...(o.text === 'stencil' && has.text ? [{ id: 'cutout', values: {} }] : []),
        ...(o.bridges.on ? [{ id: 'bridges', values: { width: o.bridges.width * perMm, two: o.bridges.two } }] : []),
        ...(o.fills === 'hatch' && has.fills ? [{ id: 'hatch', values: { ...o.hatch, spacing: o.hatch.spacing * perMm, width: o.penWidth * perMm } }] : []),
        ...(o.hidden && has.fills ? [{ id: 'hidden', values: {} }] : []),
        ...(o.tidy.duplicates ? [{ id: 'dupes', values: {} }] : []),
        ...(o.tidy.join ? [{ id: 'join', values: {} }] : []),
        ...(o.tidy.cleanUp ? [{ id: 'cleanup', values: {} }] : []),
        ...(o.order ? [{ id: 'order', values: {} }] : []),
      ]);
    }
    showToast(`Exported ${file}${split ? ` (${plan.pens.length} files)` : ''}: ${plan.stats.lines} lines, ${plan.pens.length} pen${plan.pens.length > 1 ? 's' : ''}, about ${time(plan.stats.seconds)} to plot.${apply ? ' Your drawing got the same changes (⌘Z takes them back).' : ''}`);
    setUi({ exportOpen: false });
  };

  const radio = <T extends string>(value: T, current: T, label: string, note: string, onPick: () => void) => (
    <label className={`plot-choice${value === current ? ' on' : ''}`}>
      <input type="radio" checked={value === current} onChange={onPick} />
      <span><b>{label}</b>{note}</span>
    </label>
  );

  let body: React.ReactNode = null;
  switch (step) {
    case 'format':
      body = (
        <>
          <h3>What will draw it?</h3>
          {radio('svg', o.format, 'A pen plotter (SVG)', 'AxiDraw, iDraw, NextDraw, Saxi, vpype, Inkscape. Real size in mm, one layer per pen.', () => set({ format: 'svg' }))}
          {radio('dxf', o.format, 'A laser cutter or CAD (DXF)', 'Lines in mm, one layer per pen (PEN1, PEN2…). For stencils, choose stencil letters and bridges on the way.', () => set({ format: 'dxf' }))}
        </>
      );
      break;
    case 'paper':
      body = (
        <>
          <h3>What paper?</h3>
          <div className="plot-row">
            <select value={PAPERS.find((p) => Math.min(p.w, p.h) === Math.min(o.paper.w, o.paper.h) && Math.max(p.w, p.h) === Math.max(o.paper.w, o.paper.h))?.id ?? 'custom'} onChange={(e) => { const p = PAPERS.find((x) => x.id === e.target.value); if (p) setPaper(p.w, p.h); }}>
              {PAPERS.map((p) => <option key={p.id} value={p.id}>{p.label} · {p.w} × {p.h} mm</option>)}
              <option value="custom" disabled>Custom</option>
            </select>
            <div className="seg">
              <button type="button" className={!landscape ? 'on' : ''} onClick={() => setPaper(o.paper.w, o.paper.h, false)}>Portrait</button>
              <button type="button" className={landscape ? 'on' : ''} onClick={() => setPaper(o.paper.w, o.paper.h, true)}>Landscape</button>
            </div>
          </div>
          <div className="plot-row">
            <span className="muted">The drawing</span>
            <div className="seg">
              <button type="button" className={o.turn === 0 ? 'on' : ''} title="Upright, made smaller or bigger to fit the paper" onClick={() => set({ turn: 0 })}>Upright</button>
              <button type="button" className={o.turn === 90 ? 'on' : ''} title="Turned a quarter clockwise on the paper: for a plotter that only takes paper one way round. The file is turned too, so it goes in as it is" onClick={() => set({ turn: 90 })}>Turn ↻</button>
              <button type="button" className={o.turn === -90 ? 'on' : ''} title="Turned a quarter anticlockwise on the paper: for a plotter that only takes paper one way round. The file is turned too, so it goes in as it is" onClick={() => set({ turn: -90 })}>Turn ↺</button>
            </div>
          </div>
          <p className="muted">
            {o.turn === 0 ? 'Upright' : 'Turned'} it comes out {Math.round((o.turn ? turned : upright).w)} × {Math.round((o.turn ? turned : upright).h)} mm.
            {o.scale === 'fit' && o.turn === 0 && turned.k > upright.k * 1.05 && ` Turned it would be ${Math.round(turned.w)} × ${Math.round(turned.h)} mm: handy when your plotter only takes ${landscape ? 'landscape' : 'portrait'} paper.`}
            {o.scale === 'fit' && o.turn !== 0 && upright.k > turned.k * 1.05 && ` Upright it would be bigger (${Math.round(upright.w)} × ${Math.round(upright.h)} mm).`}
          </p>
          <div className="plot-row">
            <label className="opt">Width <input type="number" min={20} max={2000} value={o.paper.w} onChange={(e) => set({ paper: { ...o.paper, w: Math.max(20, +e.target.value || 20) } })} /> mm</label>
            <label className="opt">Height <input type="number" min={20} max={2000} value={o.paper.h} onChange={(e) => set({ paper: { ...o.paper, h: Math.max(20, +e.target.value || 20) } })} /> mm</label>
            <label className="opt">Margin <input type="number" min={0} max={100} value={o.margin} onChange={(e) => set({ margin: Math.max(0, +e.target.value || 0) })} /> mm</label>
          </div>
          {radio('fit', o.scale, 'Fit to the paper', 'As big as fits inside the margins, centred.', () => set({ scale: 'fit' }))}
          {radio('actual', o.scale, 'Actual size', `1 px of the artboard = 0.26 mm (${Math.round(project.width * 25.4 / 96)} × ${Math.round(project.height * 25.4 / 96)} mm), centred.`, () => set({ scale: 'actual' }))}
        </>
      );
      break;
    case 'pens':
      body = (
        <>
          <h3>How many pens?</h3>
          {radio('colour', o.pens, 'A pen per colour', 'Each line colour is its own layer: swap pens between layers.', () => set({ pens: 'colour' }))}
          {radio('one', o.pens, 'One pen for everything', 'Everything in one layer, drawn in black.', () => set({ pens: 'one' }))}
          {plan && o.pens === 'colour' && (
            <ul className="plot-pens">{plan.pens.map((p, i) => <li key={p.colour}><span className="plot-swatch" style={{ background: p.colour }} /> Pen {i + 1} · {p.colour} · {p.lines.length} lines</li>)}</ul>
          )}
          {o.pens === 'colour' && (
            <div className="plot-row">
              <span className="muted">Files</span>
              <div className="seg">
                <button type="button" className={!o.split ? 'on' : ''} title="One file with a layer per pen" onClick={() => set({ split: false })}>One file</button>
                <button type="button" className={o.split ? 'on' : ''} title="Each colour in a file of its own (in a zip), for plotter apps that draw one file at a time. The paper and positions are the same in every file, so the colours line up; lines of different colours on top of each other are each kept, in their own file" onClick={() => set({ split: true })}>A file per colour</button>
              </div>
            </div>
          )}
          <label className="opt">Pen width <input type="number" min={0.05} max={5} step={0.05} value={o.penWidth} onChange={(e) => set({ penWidth: Math.max(0.05, +e.target.value || 0.5) })} /> mm</label>
        </>
      );
      break;
    case 'fills':
      body = (
        <>
          <h3>Filled shapes: a pen can only draw lines.</h3>
          <p className="muted">{has.fills} shape{has.fills > 1 ? 's are' : ' is'} filled.</p>
          {radio('hatch', o.fills, 'Fill with lines (hatching)', 'Parallel lines in the fill colour, inside each shape.', () => set({ fills: 'hatch' }))}
          {o.fills === 'hatch' && (
            <div className="plot-row indent">
              <label className="opt">Spacing <input type="number" min={0.2} max={20} step={0.1} value={o.hatch.spacing} onChange={(e) => set({ hatch: { ...o.hatch, spacing: Math.max(0.2, +e.target.value || 1.5) } })} /> mm</label>
              <label className="opt">Angle <input type="number" min={-90} max={90} value={o.hatch.angle} onChange={(e) => set({ hatch: { ...o.hatch, angle: +e.target.value || 0 } })} />°</label>
              <label className="opt"><input type="checkbox" checked={o.hatch.cross} onChange={(e) => set({ hatch: { ...o.hatch, cross: e.target.checked } })} /> Cross-hatch</label>
              <label className="opt"><input type="checkbox" checked={o.hatch.outline} onChange={(e) => set({ hatch: { ...o.hatch, outline: e.target.checked } })} /> Keep outlines</label>
            </div>
          )}
          {radio('outline', o.fills, 'Outline only', 'Each filled shape is drawn as its outline.', () => set({ fills: 'outline' }))}
          {radio('none', o.fills, 'Leave them out', 'Only lines are drawn; fills without a stroke disappear.', () => set({ fills: 'none' }))}
          <Uses name="Hatch fills" />
        </>
      );
      break;
    case 'hidden':
      body = (
        <>
          <h3>Shapes in front of others: draw what is behind them?</h3>
          {radio('yes', o.hidden ? 'yes' : 'no', 'Leave out what is hidden', 'Lines covered by a filled shape in front are cut away, so the plot looks like the drawing.', () => set({ hidden: true }))}
          {radio('no', o.hidden ? 'yes' : 'no', 'Draw everything', 'Every line is drawn, even under other shapes (like a wireframe).', () => set({ hidden: false }))}
          {plan && o.hidden && <p className="muted">Cut back: {plan.steps.hidden} line{plan.steps.hidden === 1 ? '' : 's'}.</p>}
          <Uses name="Remove hidden lines" />
        </>
      );
      break;
    case 'text':
      body = (
        <>
          <h3>Text: letters with an outline would be traced twice.</h3>
          {radio('strokes', o.text, 'Single-line letters', 'Each letter drawn in one pass, in the text’s colour.', () => set({ text: 'strokes' }))}
          {o.text === 'strokes' && (
            <div className="seg indent">
              {HERSHEY_FACES.map((f) => <button key={f.value} type="button" className={o.face === f.value ? 'on' : ''} onClick={() => set({ face: f.value })}>{f.label}</button>)}
            </div>
          )}
          {radio('stencil', o.text, 'Stencil letters (for cutting)', 'Filled letters whose middles (inside O, A, B…) stay attached by small bridges. Then outlined or hatched like any fill.', () => set({ text: 'stencil' }))}
          {radio('none', o.text, 'Leave text out', 'Text is not plotted.', () => set({ text: 'none' }))}
          <Uses name={o.text === 'stencil' ? 'Cutout text' : 'Single-stroke text'} />
        </>
      );
      break;
    case 'bridges':
      body = (
        <>
          <h3>Holes: keep the middles attached?</h3>
          <p className="muted">When you cut out a shape with a hole (a ring, the letter O), or along lines that close off an area, the middle falls out. Bridges hold it: thin gaps across filled shapes, small uncut gaps in lines.</p>
          {radio('no', o.bridges.on ? 'yes' : 'no', 'No bridges', 'Cut every outline as it is. Right for a pen, or when the middles may fall out.', () => set({ bridges: { ...o.bridges, on: false } }))}
          {radio('yes', o.bridges.on ? 'yes' : 'no', 'Add bridges', 'Every hole stays attached, like a stencil.', () => set({ bridges: { ...o.bridges, on: true } }))}
          {o.bridges.on && (
            <div className="plot-row indent">
              <label className="opt" title="How wide each bridge is: thin looks neat, wide holds better">Width <input type="number" min={0.1} max={50} step={0.1} value={o.bridges.width} onChange={(e) => set({ bridges: { ...o.bridges, width: Math.max(0.1, +e.target.value || 1.5) } })} /> mm</label>
              <label className="opt" title="Hold each middle from both sides. Off: one bridge, at the thinnest place"><input type="checkbox" checked={o.bridges.two} onChange={(e) => set({ bridges: { ...o.bridges, two: e.target.checked } })} /> Two per hole</label>
            </div>
          )}
          {plan && o.bridges.on && <p className="muted">Bridges: {plan.steps.bridges}.</p>}
          <Uses name="Add bridges" />
        </>
      );
      break;
    case 'tidy':
      body = (
        <>
          <h3>Tidy up before plotting?</h3>
          <label className="plot-choice on"><input type="checkbox" checked={o.tidy.duplicates} onChange={(e) => set({ tidy: { ...o.tidy, duplicates: e.target.checked } })} /><span><b>Remove duplicates</b>Lines drawn twice in the same place are drawn once (less ink, no torn paper).{plan ? ` Found: ${plan.steps.duplicates}.` : ''}</span></label>
          <label className="plot-choice on"><input type="checkbox" checked={o.tidy.join} onChange={(e) => set({ tidy: { ...o.tidy, join: e.target.checked } })} /><span><b>Join ends</b>Lines whose ends touch become one, so the pen lifts less.{plan ? ` Joined: ${plan.steps.join}.` : ''}</span></label>
          <label className="plot-choice on"><input type="checkbox" checked={o.tidy.cleanUp} onChange={(e) => set({ tidy: { ...o.tidy, cleanUp: e.target.checked } })} /><span><b>Clean up</b>Specks shorter than two pen widths are left out (the pen would only dab).{plan ? ` Removed: ${plan.steps.cleanUp}.` : ''}</span></label>
          <p className="plot-uses">These are the <b>Remove duplicates</b>, <b>Join ends</b> and <b>Clean up</b> scripts, also in the Polish tool (Q).</p>
        </>
      );
      break;
    case 'order':
      body = (
        <>
          <h3>Plot order</h3>
          {radio('yes', o.order ? 'yes' : 'no', 'Plan the shortest pen-up moves', 'Lines are drawn in the order (and from the end) that keeps the pen travelling least between them.', () => set({ order: true }))}
          {radio('no', o.order ? 'yes' : 'no', 'As drawn', 'In the order of the layers.', () => set({ order: false }))}
          {plan && <p className="muted">Pen-up travel: {mm(plan.stats.travelBefore)} → {mm(o.order ? plan.stats.travelAfter : plan.stats.travelBefore)}.</p>}
          <label className="opt">Plotter speed <input type="number" min={1} max={500} value={o.speed} onChange={(e) => set({ speed: Math.max(1, +e.target.value || 25) })} /> mm/s (for the time estimate)</label>
          <Uses name="Plot order" />
        </>
      );
      break;
    case 'check':
      body = (
        <>
          <h3>Ready to plot</h3>
          {plan && (
            <ul className="plot-summary">
              <li>{plan.stats.lines} lines, {mm(plan.stats.drawn)} of drawing, {plan.pens.length} pen{plan.pens.length > 1 ? 's' : ''}</li>
              <li>Pen-up travel {mm(plan.stats.travelAfter)}</li>
              <li>About {time(plan.stats.seconds)} at {o.speed} mm/s</li>
              <li>{o.format === 'svg' ? 'Plotter SVG' : 'DXF'} · {o.paper.w} × {o.paper.h} mm{o.turn ? ` · drawing turned ${o.turn === 90 ? '↻' : '↺'}` : ''}{split ? ` · ${plan.pens.length} files (zip)` : ''}</li>
            </ul>
          )}
          {plan?.notes.map((n) => <p key={n} className="plot-note">{n}</p>)}
          <label className="opt"><input type="checkbox" checked={showTravel} onChange={(e) => setShowTravel(e.target.checked)} /> Show pen-up moves in the preview</label>
          <label className="opt" title="Runs the same scripts on your drawing (one undo step). Off: only the file gets them"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} /> Also apply these changes to my drawing</label>
        </>
      );
      break;
  }

  return (
    <div className="plot-wizard">
      <div className="plot-steps" aria-label={`Step ${at + 1} of ${steps.length}`}>
        {steps.map((s, i) => <button key={s} type="button" className={i === at ? 'on' : i < at ? 'done' : ''} onClick={() => setStep(s)} title={s}>{i + 1}</button>)}
      </div>
      <div className="plot-main">
        <div className="plot-question">{body}</div>
        <PlotPreview plan={plan} travel={showTravel || step === 'order'} />
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={() => setUi({ exportOpen: false })}>Close</button>
        <span className="spacer" />
        <button type="button" className="btn" disabled={at === 0} onClick={() => setStep(steps[at - 1])}>Back</button>
        {step === 'check'
          ? <button type="button" className="btn primary" disabled={!plan?.stats.lines} onClick={exportNow}>Export {split ? `${plan?.pens.length} .${o.format} files` : `.${o.format}`}</button>
          : <button type="button" className="btn primary" onClick={() => setStep(steps[at + 1])}>Next</button>}
      </div>
    </div>
  );
}

/** The paper with the pen lines (in their colours) and, optionally, the pen-up moves. */
function PlotPreview({ plan, travel }: { plan: PlotResult | null; travel: boolean }) {
  if (!plan) return <div className="plot-preview muted">Working it out…</div>;
  return (
    <div className="plot-preview">
      <svg viewBox={`0 0 ${plan.width} ${plan.height}`} role="img" aria-label="Plot preview">
        <rect x={0} y={0} width={plan.width} height={plan.height} fill="#fff" stroke="#d6d3d1" strokeWidth={0.5} />
        {plan.pens.map((p) => (
          <path key={p.colour} fill="none" stroke={p.colour} strokeWidth={Math.max(p.width, 0.2)} strokeLinecap="round" strokeLinejoin="round"
            d={p.lines.map((l) => `M${l.pts.map((q) => `${q.x} ${q.y}`).join('L')}${l.closed ? 'Z' : ''}`).join('')} />
        ))}
        {travel && <path fill="none" stroke="#2563eb" strokeWidth={0.3} strokeDasharray="1.5 1.5" d={plan.travel.map(([a, b]) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join('')} />}
      </svg>
      <span className="muted">{plan.stats.lines} lines · {plan.pens.length} pen{plan.pens.length > 1 ? 's' : ''} · ~{time(plan.stats.seconds)}</span>
    </div>
  );
}
