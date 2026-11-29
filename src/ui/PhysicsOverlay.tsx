// On the canvas, for a selected physical layer: the path it will take (a dot per frame, so the
// spacing shows the speed), where physics takes over, and the throw arrow: drag its tip to set
// Force (length) and Direction (Shift: 15° steps). ForceOverlay: the force points.

import { useLayoutEffect, useRef, useState } from 'react';
import { lookupNode } from '../core/tree';
import { toParentProps, worldAngle, worldPivot } from '../core/rigSpace';
import { forceDirection, physicsSettings } from '../core/physics/settings';
import { setPosition } from '../state/actions';
import type { Mat2D } from '../core/drawList';
import { bodyOf, physicsOf, setBody, setForce } from '../state/physics';
import { beginGesture, getState, setUi, useEditor } from '../state/store';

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
  // The throw starts where the layer was drawn: played backwards, that is at the end.
  const o = scr(worldPivot(project.nodes, node, physicsSettings(world).backwards ? end : start));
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

/**
 * Force points on the canvas (while not playing): a target at each one, its reach as a dashed
 * ring, and arrows out (push) or in (pull). Click a target to select it, drag it to move it (a
 * key at the playhead when it is animated), drag the ring's handle to change Reach. Faint once
 * the force is over at the playhead (after its kick, or past its end).
 */
export function ForceOverlay() {
  const { project, selectedId, view, playing, time } = useEditor();
  const ref = useRef<SVGSVGElement>(null);
  const [m, setM] = useState<Mat2D | null>(null);
  const world = physicsOf(project);
  const forces = world ? physicsSettings(world).forces : [];
  const on = forces.length > 0 && !playing;
  useLayoutEffect(() => {
    if (!on) { setM(null); return; }
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = art?.getScreenCTM(), box = ref.current?.getBoundingClientRect();
    if (!ctm || !box) { setM(null); return; }
    setM([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]);
  }, [on, project, view, selectedId, time]);
  if (!on || !m) return <svg ref={ref} className="physics-overlay" aria-hidden="true" />;

  const scr = (p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  const k = Math.hypot(m[0], m[1]) || 1;

  /** Drags with the pointer; `move` gets the artboard offset from where it started. One undo step. */
  const dragging = (e: React.PointerEvent, move: (dx: number, dy: number, ev: PointerEvent) => void) => {
    e.stopPropagation(); e.preventDefault();
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY;
    let began = false;
    const mv = (ev: PointerEvent) => {
      if (!began) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return; beginGesture(); began = true; }
      move((ev.clientX - x0) / k, (ev.clientY - y0) / k, ev);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };

  return (
    <svg ref={ref} className="physics-overlay" aria-hidden="true">
      {forces.map((f) => {
        const node = lookupNode(project.nodes, f.id);
        if (!node || node.hidden) return null;
        const at = worldPivot(project.nodes, node, time), c = scr(at);
        const sel = selectedId === f.id;
        const active = f.when === 'once' ? time <= f.at + 0.25 + (f.spread > 0 && f.reach > 0 ? f.reach / f.spread : 0) : time < f.until;
        const r = f.reach * k;
        // Four arrows the way the force pushes there: out for a push, in for a pull, turned by the swirl.
        const arrows = [0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4, mid = { x: c.x + Math.cos(a) * 19, y: c.y + Math.sin(a) * 19 };
          const u = forceDirection(f, Math.cos(a), Math.sin(a), 1);
          const tail = { x: mid.x - u.x * 6, y: mid.y - u.y * 6 }, tip = { x: mid.x + u.x * 6, y: mid.y + u.y * 6 };
          const back = (s: number) => `${tip.x - u.x * 5 - u.y * s} ${tip.y - u.y * 5 + u.x * s}`;
          return `M${tail.x} ${tail.y}L${tip.x} ${tip.y}M${back(4)}L${tip.x} ${tip.y}L${back(-4)}`;
        });
        const startMove = (e: React.PointerEvent) => {
          if (e.button !== 0) return;
          if (!sel) setUi({ selectedId: f.id, selectedIds: [f.id], selectedKeys: [] });
          const angle = worldAngle(project.nodes, node, time);
          dragging(e, (dx, dy, ev) => {
            const nodes = getState().project.nodes, n = lookupNode(nodes, f.id);
            if (!n) return;
            let x = at.x + dx, y = at.y + dy;
            if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) y = at.y; else x = at.x; }
            const q = toParentProps(nodes, n, getState().time, { x, y }, angle);
            setPosition(f.id, Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10, false);
          });
        };
        const startReach = (e: React.PointerEvent) => {
          if (e.button !== 0) return;
          const box = ref.current!.getBoundingClientRect();
          dragging(e, (_dx, _dy, ev) => {
            let v = Math.hypot(ev.clientX - box.left - c.x, ev.clientY - box.top - c.y) / k;
            v = ev.shiftKey ? Math.round(v / 10) * 10 : Math.round(v);
            setForce(f.id, { reach: Math.max(10, v) }, false);
          });
        };
        return (
          <g key={f.id} className={`force-point${sel ? ' on' : ''}${active ? '' : ' idle'}`}>
            {r > 0 && <circle className="force-reach" cx={c.x} cy={c.y} r={r} />}
            <path className="force-arrows" d={arrows.join('')} />
            <g className="force-target" onPointerDown={startMove}>
              <title>{`${node.name}: ${f.kind === 'push' ? 'pushes away' : 'pulls in'}. Drag to move it (Shift: straight).`}</title>
              <circle cx={c.x} cy={c.y} r={9} />
              <path d={`M${c.x - 4} ${c.y}H${c.x + 4}M${c.x} ${c.y - 4}V${c.y + 4}`} />
            </g>
            {sel && r > 0 && (
              <g className="force-reach-handle" onPointerDown={startReach}>
                <title>Reach: drag to change how far it reaches (Shift: steps of 10 px)</title>
                <circle cx={c.x + r} cy={c.y} r={6} />
                <text x={c.x + r + 10} y={c.y - 8}>{`${Math.round(f.reach)} px`}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
