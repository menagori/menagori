// The selected layer's motion path on the canvas: the route its pivot travels, a dot for every
// moment X and Y are keyed together, and curve handles. Drag a dot to move that keyframe's
// position, Alt-drag it to pull out curve handles, drag a handle to bend the curve,
// double-click a dot to smooth or straighten it, click a dot to jump to its time.

import { useLayoutEffect, useState } from 'react';
import { positionAt } from '../core/interpolate';
import { autoHandles, pathKeyTimes } from '../core/motion';
import { lookupNode } from '../core/tree';
import type { SceneNode, Vec } from '../core/types';
import { editNode } from '../state/actions';
import { beginGesture, getState, setTime, useEditor } from '../state/store';
import { nodeEl } from './measure';
import { buildSnapper } from './snapping';

const EPS = 1e-6;

interface View {
  /** Screen → canvas offset. */
  left: number;
  top: number;
  /** Parent coordinates → screen. */
  m: DOMMatrix;
  path: string;
  dots: { t: number; p: Vec; joint: boolean; hin?: Vec; hout?: Vec; passive?: boolean }[];
}

const keyAtTime = <K extends { time: number }>(keys: K[] | undefined, t: number) => keys?.find((k) => Math.abs(k.time - t) < EPS);

export function MotionPathOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { project, time, selectedIds, tool, view, playing } = useEditor();
  const [v, setV] = useState<View | null>(null);
  // Also with the Motion pencil, to see the path just drawn (its layer takes the pointer there).
  const id = (tool === 'select' || tool === 'motion') && selectedIds.length === 1 ? selectedIds[0] : null;
  const node = id ? lookupNode(project.nodes, id) : null;
  const animated = !!node && !!(node.tracks.x?.length || node.tracks.y?.length);

  useLayoutEffect(() => {
    const wrap = canvasEl();
    const g = id ? nodeEl(id) : null;
    const parent = (g?.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
    if (!node || !animated || !wrap || !parent) { setV(null); return; }
    const w = wrap.getBoundingClientRect();
    const a = node.anchor;
    const toCanvas = (p: Vec) => { const q = new DOMPoint(p.x + a.x, p.y + a.y).matrixTransform(parent); return { x: q.x - w.left, y: q.y - w.top }; };
    const D = project.duration;
    const steps = Math.min(900, Math.max(60, Math.round(D * 60)));
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const q = toCanvas(positionAt(node, (D * i) / steps));
      d += `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
    }
    const joint = new Set(pathKeyTimes(node).map((t) => t.toFixed(6)));
    const times = [...new Set([...(node.tracks.x ?? []), ...(node.tracks.y ?? [])].map((k) => k.time))].sort((x, y) => x - y);
    const dots = times.map((t) => {
      const pos = positionAt(node, t);
      const xk = keyAtTime(node.tracks.x, t);
      const isJoint = joint.has(t.toFixed(6));
      return {
        t, p: toCanvas(pos), joint: isJoint,
        hin: isJoint && xk?.pathIn ? toCanvas({ x: pos.x + xk.pathIn.x, y: pos.y + xk.pathIn.y }) : undefined,
        hout: isJoint && xk?.pathOut ? toCanvas({ x: pos.x + xk.pathOut.x, y: pos.y + xk.pathOut.y }) : undefined,
      };
    });
    // No route yet (one moment keyed): nothing to show.
    if (times.length < 2) { setV(null); return; }
    // A dot hidden under the layer's pivot at another moment would steal the drag meant for the
    // layer itself: let those clicks through.
    const now = toCanvas(positionAt(node, time));
    for (const dot of dots) (dot as { passive?: boolean }).passive = Math.abs(dot.t - time) > 1e-3 && Math.hypot(dot.p.x - now.x, dot.p.y - now.y) < 8;
    setV({ left: w.left, top: w.top, m: parent, path: d, dots });
  }, [project, time, id, node, animated, view, canvasEl]);

  if (!v || !id || playing) return null;

  /** Screen movement → parent-coordinate movement. */
  const toParentDelta = (dx: number, dy: number): Vec => {
    const inv = v.m.inverse();
    const o = new DOMPoint(0, 0).matrixTransform(inv), q = new DOMPoint(dx, dy).matrixTransform(inv);
    return { x: q.x - o.x, y: q.y - o.y };
  };
  const r2 = (n: number) => Math.round(n * 100) / 100;

  const editKeys = (fn: (n: SceneNode) => void) => editNode(id, fn, false);

  const startDot = (e: React.PointerEvent, t: number, joint: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const n0 = lookupNode(getState().project.nodes, id);
    if (!n0) return;
    const x0 = keyAtTime(n0.tracks.x, t)?.value as number | undefined;
    const y0 = keyAtTime(n0.tracks.y, t)?.value as number | undefined;
    const pull = e.altKey && joint;
    const sx = e.clientX, sy = e.clientY;
    const startScreen = new DOMPoint((x0 ?? 0) + lookupNode(getState().project.nodes, id)!.anchor.x, (y0 ?? 0) + n0.anchor.y).matrixTransform(v.m);
    const snapper = buildSnapper([id]);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      if (!began) { beginGesture(); began = true; }
      let dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (pull) {
        const h = toParentDelta(dx, dy);
        editKeys((n) => {
          const k = keyAtTime(n.tracks.x, t);
          if (k) { k.pathOut = { x: r2(h.x), y: r2(h.y) }; k.pathIn = { x: r2(-h.x), y: r2(-h.y) }; }
        });
        return;
      }
      if (ev.shiftKey) (Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0));
      else if (!ev.metaKey && !ev.ctrlKey) {
        const s = snapper.point(startScreen.x + dx, startScreen.y + dy);
        dx = s.x - startScreen.x; dy = s.y - startScreen.y;
      }
      const d = toParentDelta(dx, dy);
      editKeys((n) => {
        const kx = keyAtTime(n.tracks.x, t), ky = keyAtTime(n.tracks.y, t);
        if (kx && x0 !== undefined) kx.value = r2(x0 + d.x);
        if (ky && y0 !== undefined) ky.value = r2(y0 + d.y);
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!began) setTime(t); // a click jumps to that keyframe
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startHandle = (e: React.PointerEvent, t: number, which: 'pathIn' | 'pathOut') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const n0 = lookupNode(getState().project.nodes, id);
    const k0 = n0 ? keyAtTime(n0.tracks.x, t) : undefined;
    if (!k0?.[which]) return;
    const h0 = k0[which]!;
    const sx = e.clientX, sy = e.clientY;
    beginGesture();
    const move = (ev: PointerEvent) => {
      const d = toParentDelta(ev.clientX - sx, ev.clientY - sy);
      const h = { x: r2(h0.x + d.x), y: r2(h0.y + d.y) };
      editKeys((n) => {
        const k = keyAtTime(n.tracks.x, t);
        if (!k) return;
        k[which] = h;
        if (ev.altKey) return; // Alt: a corner, the other handle stays
        const otherName = which === 'pathIn' ? 'pathOut' : 'pathIn';
        const other = k[otherName];
        const len = other ? Math.hypot(other.x, other.y) : Math.hypot(h.x, h.y);
        const hl = Math.hypot(h.x, h.y) || 1;
        k[otherName] = { x: r2((-h.x / hl) * len), y: r2((-h.y / hl) * len) };
      });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const toggleSmooth = (t: number) => {
    const n0 = lookupNode(getState().project.nodes, id);
    const k = n0 ? keyAtTime(n0.tracks.x, t) : undefined;
    if (!n0 || !k) return;
    const curved = !!(k.pathIn || k.pathOut);
    const times = pathKeyTimes(n0);
    const pts = times.map((u) => ({ t: u, p: positionAt(n0, u) }));
    const i = times.findIndex((u) => Math.abs(u - t) < EPS);
    editNode(id, (n) => {
      const kx = keyAtTime(n.tracks.x, t);
      if (!kx) return;
      delete kx.pathIn; delete kx.pathOut;
      if (!curved && i >= 0) Object.assign(kx, autoHandles(pts, i));
    });
  };

  return (
    <svg className="motion-layer" aria-hidden="true">
      <path className="motion-path" d={v.path} />
      {v.dots.map((dot) => (
        <g key={dot.t}>
          {dot.hin && <line className="motion-handle-line" x1={dot.p.x} y1={dot.p.y} x2={dot.hin.x} y2={dot.hin.y} />}
          {dot.hout && <line className="motion-handle-line" x1={dot.p.x} y1={dot.p.y} x2={dot.hout.x} y2={dot.hout.y} />}
          {dot.hin && <circle className="motion-handle" data-motion-handle="in" cx={dot.hin.x} cy={dot.hin.y} r={4} onPointerDown={(e) => startHandle(e, dot.t, 'pathIn')} />}
          {dot.hout && <circle className="motion-handle" data-motion-handle="out" cx={dot.hout.x} cy={dot.hout.y} r={4} onPointerDown={(e) => startHandle(e, dot.t, 'pathOut')} />}
          <rect
            className={`motion-dot${dot.joint ? '' : ' partial'}${Math.abs(dot.t - time) < 1e-3 ? ' now' : ''}${dot.passive ? ' passive' : ''}`}
            data-motion-dot={dot.t}
            x={dot.p.x - (dot.joint ? 5 : 3)}
            y={dot.p.y - (dot.joint ? 5 : 3)}
            width={dot.joint ? 10 : 6}
            height={dot.joint ? 10 : 6}
            transform={`rotate(45 ${dot.p.x} ${dot.p.y})`}
            onPointerDown={dot.joint ? (e) => startDot(e, dot.t, true) : undefined}
            onDoubleClick={dot.joint ? (e) => { e.stopPropagation(); toggleSmooth(dot.t); } : undefined}
          >
            <title>{`${dot.t.toFixed(2)} s${dot.joint ? ' · drag to move · Alt-drag for a curve · double-click: smooth / straight' : ' · only X or Y is keyed here'}`}</title>
          </rect>
        </g>
      ))}
    </svg>
  );
}
