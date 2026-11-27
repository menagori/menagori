// The gradient's handles on the canvas, while Properties → Fill shows a gradient: drag the ends
// (linear) or the centre and edge (radial), drag the line to move it, drag a stop dot along it.
// Shift keeps the line at 45° steps. Only the handles take the pointer; the rest of the canvas
// works as usual.

import { useLayoutEffect, useRef, useState } from 'react';
import type { Gradient } from '../core/gradient';
import { lookupNode } from '../core/tree';
import type { Vec } from '../core/types';
import { gradientOf, setFillGradient } from '../state/gradient';
import { beginGesture, useEditor } from '../state/store';
import { nodeEl } from './measure';

export function GradientOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { project, time, tool, selectedIds, gradientHandles, view } = useEditor();
  const node = tool === 'select' && gradientHandles && selectedIds.length === 1 && selectedIds[0] === gradientHandles ? lookupNode(project.nodes, gradientHandles) : null;
  const g = node ? gradientOf(node, time) : null;
  const [m, setM] = useState<DOMMatrix | null>(null);
  const layer = useRef<HTMLDivElement>(null);

  // Layer coordinates → this overlay's pixels (through the shape element, so imported transforms count).
  useLayoutEffect(() => {
    const wrap = canvasEl();
    const el = node ? nodeEl(node.id)?.querySelector('path, rect, ellipse') as SVGGraphicsElement | null : null;
    const ctm = el?.getScreenCTM();
    if (!wrap || !ctm) { setM(null); return; }
    const r = wrap.getBoundingClientRect();
    setM(new DOMMatrix().translate(-r.left, -r.top).multiply(ctm));
  }, [project, time, node, view, canvasEl]);

  if (!node || !g || !m) return null;
  const toScreen = (p: Vec) => { const q = new DOMPoint(p.x, p.y).matrixTransform(m); return { x: q.x, y: q.y }; };
  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect();
    const q = new DOMPoint(e.clientX - r.left, e.clientY - r.top).matrixTransform(m.inverse());
    return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 };
  };
  const A = toScreen(g.a), B = toScreen(g.b);
  const id = node.id;

  const drag = (e: React.PointerEvent, change: (p: Vec, start: Vec, shift: boolean) => Gradient) => {
    e.preventDefault();
    e.stopPropagation();
    const start = toLocal(e);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      setFillGradient(id, change(toLocal(ev), start, ev.shiftKey), false);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** Shift: the line from `fixed` to p turns in 45° steps. */
  const snap = (fixed: Vec, p: Vec, shift: boolean): Vec => {
    if (!shift) return p;
    const dx = p.x - fixed.x, dy = p.y - fixed.y, len = Math.hypot(dx, dy);
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return { x: fixed.x + Math.cos(ang) * len, y: fixed.y + Math.sin(ang) * len };
  };
  const along = (p: Vec) => {
    const dx = g.b.x - g.a.x, dy = g.b.y - g.a.y, l2 = dx * dx + dy * dy || 1;
    return Math.max(0, Math.min(1, ((p.x - g.a.x) * dx + (p.y - g.a.y) * dy) / l2));
  };
  const radial = g.kind === 'radial';
  const r = Math.hypot(B.x - A.x, B.y - A.y);

  return (
    <div ref={layer} className="grad-layer" aria-hidden="true">
      <svg className="grad-svg">
        {radial && <circle className="grad-ring" cx={A.x} cy={A.y} r={r} />}
        <line className="grad-line-hit" x1={A.x} y1={A.y} x2={B.x} y2={B.y}
          onPointerDown={(e) => drag(e, (p, s) => ({ ...g, a: { x: g.a.x + p.x - s.x, y: g.a.y + p.y - s.y }, b: { x: g.b.x + p.x - s.x, y: g.b.y + p.y - s.y } }))}>
          <title>Drag to move the gradient</title>
        </line>
        <line className="grad-line" x1={A.x} y1={A.y} x2={B.x} y2={B.y} />
        {g.stops.map((s, i) => {
          const x = A.x + (B.x - A.x) * s.at, y = A.y + (B.y - A.y) * s.at;
          return (
            <circle key={i} className="grad-dot" cx={x} cy={y} r={4.5} style={{ fill: s.color }}
              onPointerDown={(e) => drag(e, (p) => ({ ...g, stops: g.stops.map((q, j) => (j === i ? { ...q, at: Math.round(along(p) * 1000) / 1000 } : q)) }))}>
              <title>{`Colour stop at ${Math.round(s.at * 100)}% · drag along the line`}</title>
            </circle>
          );
        })}
        <rect className="grad-end" x={A.x - 6} y={A.y - 6} width={12} height={12}
          onPointerDown={(e) => drag(e, (p, _s, shift) => (radial ? { ...g, a: p, b: { x: g.b.x + p.x - g.a.x, y: g.b.y + p.y - g.a.y } } : { ...g, a: snap(g.b, p, shift) }))}>
          <title>{radial ? 'Centre: drag to move the gradient' : 'Start of the gradient: drag (Shift: 45° steps)'}</title>
        </rect>
        <rect className="grad-end" x={B.x - 6} y={B.y - 6} width={12} height={12}
          onPointerDown={(e) => drag(e, (p, _s, shift) => ({ ...g, b: snap(g.a, p, shift) }))}>
          <title>{radial ? 'Edge: drag to change the size' : 'End of the gradient: drag (Shift: 45° steps)'}</title>
        </rect>
      </svg>
    </div>
  );
}
