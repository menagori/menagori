// Point select → Circles: the arcs and rounded corners of the selected path as circles over the
// canvas. Drag a circle (its dashed line or the dot in its middle) to move it, drag its knob to
// resize it; the outline follows (core/circleEdit.ts). Shift: whole-pixel radius / straight
// moves. Each drag is one undo step and edits the playhead like other point edits. Only the
// circles take the pointer; everything else works as in Point select.

import { useLayoutEffect, useRef, useState } from 'react';
import { circlesOf, knobOf, moveCircle, resizeCircle } from '../core/circleEdit';
import type { CircleItem } from '../core/circleEdit';
import { shapeAt } from '../core/keyframes';
import { lookupNode } from '../core/tree';
import type { ShapeValue, Vec } from '../core/types';
import { editShape } from '../state/actions';
import { beginGesture, useEditor } from '../state/store';
import { nodeEl } from './measure';

export function CircleEditOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { project, time, tool, selectedId, toolOptions, view } = useEditor();
  const node = tool === 'direct' && toolOptions.showCircles && selectedId ? lookupNode(project.nodes, selectedId) : null;
  const shape = node && node.type === 'path' ? shapeAt(node, time) : null;
  const [m, setM] = useState<DOMMatrix | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [label, setLabel] = useState<{ at: Vec; text: string } | null>(null);
  const layer = useRef<HTMLDivElement>(null);

  // The path's own coordinates → this overlay's pixels.
  useLayoutEffect(() => {
    const wrap = canvasEl();
    const el = node ? nodeEl(node.id)?.querySelector('path') as SVGGraphicsElement | null : null;
    const ctm = el?.getScreenCTM();
    if (!wrap || !ctm) { setM(null); return; }
    const r = wrap.getBoundingClientRect();
    setM(new DOMMatrix().translate(-r.left, -r.top).multiply(ctm));
  }, [project, time, node, view, canvasEl]);

  if (!node || !shape || !m) return null;
  const items = circlesOf(shape);
  if (!items.length) return null;
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const toScreen = (p: Vec) => { const q = new DOMPoint(p.x, p.y).matrixTransform(m); return { x: q.x, y: q.y }; };
  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect();
    const q = new DOMPoint(e.clientX - r.left, e.clientY - r.top).matrixTransform(m.inverse());
    return { x: q.x, y: q.y };
  };
  const id = node.id;

  const drag = (e: React.PointerEvent, item: CircleItem, how: 'move' | 'resize') => {
    e.preventDefault();
    e.stopPropagation();
    const orig: ShapeValue = structuredClone(shape);
    const start = toLocal(e);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const p = toLocal(ev);
      let next: ShapeValue;
      if (how === 'resize') {
        let r = Math.hypot(p.x - item.center.x, p.y - item.center.y);
        if (ev.shiftKey) r = Math.round(r);
        next = resizeCircle(orig, item, r);
        const shown = item.kind === 'corner' ? Math.min(item.max, r) : r;
        setLabel({ at: { x: ev.clientX, y: ev.clientY }, text: `r ${Math.round(shown * 10) / 10}${item.kind === 'corner' && r > item.max ? ' (the most that fits)' : ''}` });
      } else {
        let d = { x: p.x - start.x, y: p.y - start.y };
        if (ev.shiftKey) {
          // Straight across, down, or at 45°.
          const a = Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(d.x, d.y);
          d = { x: Math.cos(a) * l, y: Math.sin(a) * l };
        }
        next = moveCircle(orig, item, d);
      }
      editShape(id, (sh) => { sh.points = next.points; }, false);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setLabel(null); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={layer} className="circle-layer" aria-hidden="true">
      <svg className="circle-svg">
        {items.map((it, i) => {
          const c = toScreen(it.center), r = it.r * k, kn = toScreen(knobOf(it, shape));
          const on = hover === i;
          return (
            <g key={i} className={`circle-item${on ? ' on' : ''}`} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
              <circle className="circle-ring" cx={c.x} cy={c.y} r={r} />
              <circle className="circle-hit" cx={c.x} cy={c.y} r={r} onPointerDown={(e) => drag(e, it, 'move')}><title>Drag to move this {it.kind === 'corner' ? 'rounded corner' : 'arc'}</title></circle>
              <circle className="circle-centre" cx={c.x} cy={c.y} r={4} onPointerDown={(e) => drag(e, it, 'move')}><title>Drag to move it</title></circle>
              <line className="circle-spoke" x1={c.x} y1={c.y} x2={kn.x} y2={kn.y} />
              <circle className="circle-knob" cx={kn.x} cy={kn.y} r={5.5} onPointerDown={(e) => drag(e, it, 'resize')}><title>{`Drag to resize (radius ${Math.round(it.r * 10) / 10}; Shift: whole pixels)`}</title></circle>
              {on && <text className="circle-label" x={c.x + 8} y={c.y - 8}>{`r ${Math.round(it.r * 10) / 10}`}</text>}
            </g>
          );
        })}
      </svg>
      {label && <div className="drag-label circle-drag-label" style={{ left: label.at.x + 14, top: label.at.y - 26, position: 'fixed' }}>{label.text}</div>}
    </div>
  );
}
