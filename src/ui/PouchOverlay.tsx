// On the canvas, for a selected Shape Pouch: its Reach (dashed circle round the anchor), where
// letting go starts (dotted), the anchor (a cross), and a handle on the circle to drag Reach.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lookupNode } from '../core/tree';
import { pouchAnchorAt, setPouchQuality } from '../core/drawList';
import { apply, insideMatrix } from '../core/meshGroup';
import type { Mat2D } from '../core/drawList';
import { mulMat } from '../core/drawList';
import { setPouch } from '../state/actions';
import { beginGesture, useEditor } from '../state/store';

export function PouchOverlay() {
  const { project, time, selectedId, view, tool, playing } = useEditor();
  const ref = useRef<SVGSVGElement>(null);
  // Pouch skins: a coarser grid while playing keeps playback smooth.
  useEffect(() => { setPouchQuality(playing ? 0.6 : 1); }, [playing]);
  const [m, setM] = useState<Mat2D | null>(null);
  const g = selectedId ? lookupNode(project.nodes, selectedId) : null;
  const on = !!g?.pouch && (tool === 'select' || tool === 'direct');
  useLayoutEffect(() => {
    if (!on || !g) { setM(null); return; }
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = art?.getScreenCTM(), box = ref.current?.getBoundingClientRect();
    const inside = insideMatrix(project.nodes, g.id, time);
    if (!ctm || !box || !inside) { setM(null); return; }
    setM(mulMat([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top], inside));
  }, [on, project, time, view, selectedId]);
  if (!on || !g?.pouch) return <svg ref={ref} className="pouch-overlay" aria-hidden="true" />;
  const o = g.pouch;
  const a = pouchAnchorAt(g, time, project.fps);
  if (!m || !a) return <svg ref={ref} className="pouch-overlay" aria-hidden="true" />;
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const c = apply(m, a);
  const r = o.reach !== null ? o.reach * k : null;
  const h = r !== null ? { x: c.x + r * Math.SQRT1_2, y: c.y - r * Math.SQRT1_2 } : null;
  const drag = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const box = ref.current!.getBoundingClientRect();
    let began = false;
    const mv = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const d = Math.hypot(ev.clientX - box.left - c.x, ev.clientY - box.top - c.y) / k;
      setPouch(g.id, { reach: Math.max(0, Math.round(d)) }, false);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  return (
    <svg ref={ref} className="pouch-overlay" aria-hidden="true">
      {r !== null && <circle className="pouch-reach" cx={c.x} cy={c.y} r={r} />}
      {r !== null && o.letGo > 0 && o.letGo < o.reach! && <circle className="pouch-letgo" cx={c.x} cy={c.y} r={(o.reach! - o.letGo) * k} />}
      <path className="pouch-anchor" d={`M${c.x - 8} ${c.y}H${c.x + 8}M${c.x} ${c.y - 8}V${c.y + 8}`} />
      {h && (
        <g className="pouch-handle" onPointerDown={drag}>
          <title>Reach: drag to change</title>
          <circle cx={h.x} cy={h.y} r={6} />
          <text x={h.x + 10} y={h.y - 8}>Reach {Math.round(o.reach!)}</text>
        </g>
      )}
    </svg>
  );
}
