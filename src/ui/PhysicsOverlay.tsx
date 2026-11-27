// On the canvas, for a selected physical layer: the path it will take (a dot per frame, so the
// spacing shows the speed), where physics takes over, and the throw arrow: drag its tip to set
// Force (length) and Direction (Shift: 15° steps).

import { useLayoutEffect, useRef, useState } from 'react';
import { lookupNode } from '../core/tree';
import { worldPivot } from '../core/rigSpace';
import type { Mat2D } from '../core/drawList';
import { bodyOf, physicsOf, setBody } from '../state/physics';
import { beginGesture, useEditor } from '../state/store';

/** Arrow length on the artboard per px/s of force (a 1000 px/s throw is a 200 px arrow). */
const ARROW = 0.2;

export function PhysicsOverlay() {
  const { project, selectedId, view, playing, time } = useEditor();
  const ref = useRef<SVGSVGElement>(null);
  const [m, setM] = useState<Mat2D | null>(null);
  const world = physicsOf(project);
  const b = selectedId ? bodyOf(world, selectedId) : undefined;
  const node = b ? lookupNode(project.nodes, b.id) : null;
  const on = !!b && !!node && !playing;
  useLayoutEffect(() => {
    if (!on) { setM(null); return; }
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = art?.getScreenCTM(), box = ref.current?.getBoundingClientRect();
    if (!ctm || !box) { setM(null); return; }
    setM([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]);
  }, [on, project, view, selectedId, time]);
  if (!on || !m || !b || !node || !world) return <svg ref={ref} className="physics-overlay" aria-hidden="true" />;

  const scr = (p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  const k = Math.hypot(m[0], m[1]) || 1;
  const start = b.start === 'time' ? b.at : 0;
  const end = Math.min(world.to, project.duration);
  const dots: { x: number; y: number }[] = [];
  for (let f = Math.ceil(start * project.fps); f / project.fps <= end + 1e-9; f++) dots.push(scr(worldPivot(project.nodes, node, f / project.fps)));
  const o = scr(worldPivot(project.nodes, node, start));
  const rad = (b.direction * Math.PI) / 180;
  const len = b.force * ARROW * k;
  const tip = { x: o.x + Math.cos(rad) * len, y: o.y + Math.sin(rad) * len };
  const head = (a: number) => `${tip.x + Math.cos(rad + a) * 10} ${tip.y + Math.sin(rad + a) * 10}`;

  const drag = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const box = ref.current!.getBoundingClientRect();
    let began = false;
    const mv = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const dx = (ev.clientX - box.left - o.x) / k, dy = (ev.clientY - box.top - o.y) / k;
      let dir = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ev.shiftKey) dir = Math.round(dir / 15) * 15;
      setBody(b.id, { force: Math.round(Math.hypot(dx, dy) / ARROW / 10) * 10, direction: Math.round(dir) }, false);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };

  return (
    <svg ref={ref} className="physics-overlay" aria-hidden="true">
      {dots.map((d, i) => <circle key={i} className="physics-dot" cx={d.x} cy={d.y} r={1.6} />)}
      <circle className="physics-start" cx={o.x} cy={o.y} r={5} />
      {b.start === 'time' && (
        <g className="physics-throw" onPointerDown={drag}>
          <title>Throw: drag the tip (longer = harder; Shift: 15° steps)</title>
          {len > 1 && <path className="physics-arrow" d={`M${o.x} ${o.y}L${tip.x} ${tip.y}M${head(Math.PI * 0.82)}L${tip.x} ${tip.y}L${head(-Math.PI * 0.82)}`} />}
          <circle className="physics-tip" cx={len > 1 ? tip.x : o.x + 18} cy={len > 1 ? tip.y : o.y - 18} r={6} />
          <text x={(len > 1 ? tip.x : o.x + 18) + 10} y={(len > 1 ? tip.y : o.y - 18) - 8}>{b.force ? `${b.force} px/s` : 'Throw'}</text>
        </g>
      )}
    </svg>
  );
}
