// Repeat: many copies of the selection in one go (right-click → Repeat…, ⇧⌘D). A small panel
// with a live preview: a grid, round a centre, or along a path; on an animated project each copy
// can start a little later. Apply keeps it (one undo step: a group of ordinary copies); Cancel
// puts everything back.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RepeatOptions } from '../core/repeat';
import { pathCandidates } from '../core/textPath';
import { isStill } from '../core/projectMode';
import { repeatFinish, repeatPreview } from '../state/actions';
import { getState, setUi, useEditor } from '../state/store';
import { useFitOnScreen } from './fitOnScreen';
import { nodeEl, screenBox, union } from './measure';
import type { Box } from './measure';
import { onTabletSlider } from './TabletSlider';

type Kind = RepeatOptions['kind'];

/** The selection's box in its parent's coordinates (measured on screen, once). */
function selectionBox(): { x: number; y: number; w: number; h: number } | null {
  const ids = getState().selectedIds;
  const els = ids.map(nodeEl).filter((e): e is SVGGraphicsElement => !!e);
  const all = union(els.map((e) => screenBox(e)).filter(Boolean) as Box[]);
  const parent = els[0]?.parentNode as SVGGraphicsElement | null;
  const m = parent?.getScreenCTM?.();
  if (!all || !m) return null;
  const inv = m.inverse();
  const pts = [[all.left, all.top], [all.right, all.top], [all.right, all.bottom], [all.left, all.bottom]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(inv));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function RepeatPanel() {
  const { repeatOpen } = useEditor();
  if (!repeatOpen) return null;
  return <RepeatBody x={repeatOpen.x} y={repeatOpen.y} />;
}

function Num({ id, label, value, min, max, step = 1, unit, onChange, title }: { id: string; label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; title?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="grow-row" htmlFor={id} title={title}>
      <span>{label}</span>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={text}
        onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v))); }} />
      {unit ? <span className="grow-unit">{unit}</span> : <span className="grow-unit" />}
    </label>
  );
}

function RepeatBody({ x, y }: { x: number; y: number }) {
  const { project, selectedIds } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  useFitOnScreen(ref, true);
  const box = useMemo(selectionBox, []); // eslint-disable-line react-hooks/exhaustive-deps
  const big = box ? Math.max(box.w, box.h) : 50;
  const [kind, setKind] = useState<Kind>('grid');
  const [grid, setGrid] = useState({ cols: 3, rows: 1, gapX: Math.round(big * 0.25), gapY: Math.round(big * 0.25) });
  const [round, setRound] = useState({ count: 6, radius: Math.round(big * 1.5), sweep: 360, turn: true });
  const [path, setPath] = useState<{ count: number; turn: boolean; id: string | null }>({ count: 5, turn: true, id: null });
  const [delay, setDelay] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const still = isStill(project);
  const paths = useMemo(() => pathCandidates(project.nodes, '').filter((n) => !selectedIds.includes(n.id)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const opts: RepeatOptions = kind === 'grid' ? { kind, ...grid } : kind === 'round' ? { kind, ...round } : { kind, count: path.count, turn: path.turn };
  const key = JSON.stringify([opts, delay, path.id]);
  useEffect(() => {
    if (!box) { setMsg('Select what to repeat first.'); return; }
    setMsg(repeatPreview(opts, still ? 0 : delay, box, path.id));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc cancels, Enter applies, ⌘Z cancels, a click outside keeps it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); repeatFinish(false); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopImmediatePropagation(); repeatFinish(false); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) { e.preventDefault(); e.stopImmediatePropagation(); repeatFinish(true); }
    };
    const onDown = (e: PointerEvent) => { if (onTabletSlider(e)) return; if (!ref.current?.contains(e.target as Node)) repeatFinish(true); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onDown, true); };
  }, []);

  return (
    <div ref={ref} className="grow-panel repeat-panel" role="dialog" aria-label="Repeat" style={{ left: x, top: y }}>
      <div className="grow-title">Repeat</div>
      <div className="seg" role="group" aria-label="How to repeat">
        {([['grid', 'Grid'], ['round', 'Round'], ['path', 'Along a path']] as const).map(([k, label]) => (
          <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>
      {kind === 'grid' && (
        <>
          <Num id="rep-cols" label="Columns" value={grid.cols} min={1} max={50} onChange={(v) => setGrid({ ...grid, cols: Math.round(v) })} />
          <Num id="rep-rows" label="Rows" value={grid.rows} min={1} max={50} onChange={(v) => setGrid({ ...grid, rows: Math.round(v) })} />
          <Num id="rep-gapx" label="Gap across" value={grid.gapX} min={-500} max={2000} unit="px" onChange={(v) => setGrid({ ...grid, gapX: v })} title="Space between columns (below 0: they overlap)" />
          <Num id="rep-gapy" label="Gap down" value={grid.gapY} min={-500} max={2000} unit="px" onChange={(v) => setGrid({ ...grid, gapY: v })} title="Space between rows (below 0: they overlap)" />
        </>
      )}
      {kind === 'round' && (
        <>
          <Num id="rep-count" label="Copies" value={round.count} min={2} max={60} onChange={(v) => setRound({ ...round, count: Math.round(v) })} title="How many in all, the selection included" />
          <Num id="rep-radius" label="Radius" value={round.radius} min={1} max={5000} unit="px" onChange={(v) => setRound({ ...round, radius: v })} title="From the centre (below the selection) to the selection's middle" />
          <Num id="rep-sweep" label="Sweep" value={round.sweep} min={1} max={360} unit="°" onChange={(v) => setRound({ ...round, sweep: v })} title="How far round they go: 360 = all round, 180 = a half circle" />
          <label className="check"><input type="checkbox" checked={round.turn} onChange={(e) => setRound({ ...round, turn: e.target.checked })} /> Turn the copies</label>
        </>
      )}
      {kind === 'path' && (
        <>
          <label className="grow-row" htmlFor="rep-path"><span>Path</span>
            <select id="rep-path" value={path.id ?? ''} onChange={(e) => setPath({ ...path, id: e.target.value || null })}>
              <option value="">Pick a line or shape…</option>
              {paths.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </label>
          <Num id="rep-pcount" label="Copies" value={path.count} min={2} max={200} onChange={(v) => setPath({ ...path, count: Math.round(v) })} title="How many along the path, from its start to its end" />
          <label className="check"><input type="checkbox" checked={path.turn} onChange={(e) => setPath({ ...path, turn: e.target.checked })} /> Turn with the path</label>
        </>
      )}
      {!still && <Num id="rep-delay" label="Delay each" value={delay} min={0} max={10} step={0.05} unit="s" onChange={setDelay} title="Each copy starts this much later than the one before: staggered animations in one step" />}
      {msg && <p className="note warn" role="status">{msg}</p>}
      <div className="grow-actions">
        <button type="button" className="btn" onClick={() => repeatFinish(false)}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => repeatFinish(true)}>Apply</button>
      </div>
    </div>
  );
}

/** Opens the Repeat panel at the canvas's top right, out of the way of the copies it previews. */
export function openRepeat(): void {
  if (!getState().selectedIds.length) return;
  const c = document.querySelector('.canvas')?.getBoundingClientRect();
  setUi({ repeatOpen: c ? { x: c.right - 290, y: c.top + 56 } : { x: 200, y: 120 } });
}
