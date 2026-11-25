// A small pad to draw an icon (a polish tool's own): freehand strokes on the toolbar icons'
// 24 × 24 grid, shown big with a faint grid and at toolbar size beside it. The strokes become
// straight-line path data (core/iconDraw.ts).

import { useRef, useState } from 'react';
import type { Vec } from '../core/types';
import { ICON_SIZE, iconPathToStrokes, strokesToIconPath } from '../core/iconDraw';
import { Icon } from './Icon';

const PAD = 192; // screen px for the 24-unit grid

const GRID = Array.from({ length: ICON_SIZE / 4 - 1 }, (_, i) => (i + 1) * 4);

export function IconPad({ initial, onDone, onCancel }: { initial?: string; onDone(d: string): void; onCancel(): void }) {
  const [strokes, setStrokes] = useState<Vec[][]>(() => (initial ? iconPathToStrokes(initial) : []));
  const [draft, setDraft] = useState<Vec[] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const d = strokesToIconPath(draft ? [...strokes, draft] : strokes);

  const at = (e: { clientX: number; clientY: number }): Vec => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ICON_SIZE, y: ((e.clientY - r.top) / r.height) * ICON_SIZE };
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft([at(e)]);
  };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draft) return;
    const p = at(e);
    const last = draft[draft.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= 0.25) setDraft([...draft, p]);
  };
  const onUp = () => { if (draft) setStrokes([...strokes, draft]); setDraft(null); };

  return (
    <div className="icon-pad">
      <svg ref={svgRef} className="icon-pad-canvas" width={PAD} height={PAD} viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}
        role="img" aria-label="Draw the icon here" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        {GRID.map((v) => <path key={v} className="icon-pad-grid" d={`M${v} 0V${ICON_SIZE}M0 ${v}H${ICON_SIZE}`} />)}
        {d && <path d={d} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <div className="icon-pad-side">
        <span className="icon-pad-preview" title="How it looks in the toolbar">{d ? <Icon d={d} size={18} /> : <span className="polish-foot-note">Draw with the mouse or pen</span>}</span>
        <button type="button" className="btn-chip small" disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))}>Undo stroke</button>
        <button type="button" className="btn-chip small" disabled={!strokes.length} onClick={() => setStrokes([])}>Clear</button>
        <span className="spacer" />
        <button type="button" className="btn-chip small" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn-chip small on" disabled={!strokes.length} onClick={() => onDone(strokesToIconPath(strokes))}>Use it</button>
      </div>
    </div>
  );
}
