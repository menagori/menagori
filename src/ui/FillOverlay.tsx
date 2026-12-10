// The Fill tool on the canvas (B): a bucket that works like a brush. Hovering shows the area under
// the pointer, tinted in the tool's colour, with a mark where each gap it closes is. Press and
// drag: every area the stroke goes through joins in; let go and they become one filled shape
// (state/fill.ts makeFill, one undo step). A click on a fill the tool made recolours it. ⌥-click
// takes the colour under the pointer into the tool. Esc while dragging drops the stroke.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Vec } from '../core/types';
import { setToolOptions } from '../state/actions';
import { bucketFillAt, fillColorOf, fillSceneNow, fillShapeIfReady, fillShapeOf, makeFill, recolourFill } from '../state/fill';
import { getState, showToast, useEditor } from '../state/store';
import { canvasSampler } from './canvasPick';
import { artboardEl } from './measure';

/** A press that moves less than this (screen px) is a click. */
const CLICK_SLOP = 4;
/** How long the pointer rests on an area before the preview shows the exact shape a click makes (ms). */
const EXACT_AFTER_MS = 60;

interface Stroke { picked: number[]; pts: Vec[]; startClient: Vec; moved: boolean }

/** Client coordinates → artboard units. */
function toArt(cx: number, cy: number): Vec | null {
  const ctm = artboardEl()?.getScreenCTM();
  if (!ctm) return null;
  const q = new DOMPoint(cx, cy).matrixTransform(ctm.inverse());
  return { x: q.x, y: q.y };
}

const ringsD = (rings: Vec[][]) => rings.map((r) => `M${r.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('L')}Z`).join('');

export function FillOverlay() {
  const { tool, project, time, view, viewRotation, toolOptions, insideGroup } = useEditor();
  const [hover, setHover] = useState<{ at: Vec; index: number } | null>(null);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  const [, setTick] = useState(0);
  const [, setExactTick] = useState(0);
  const strokeRef = useRef<Stroke | null>(null);
  const last = useRef<Vec | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  const update = useCallback(() => {
    const p = last.current ? toArt(last.current.x, last.current.y) : null;
    if (!p) { setHover(null); return; }
    setHover({ at: p, index: fillSceneNow().areas.at(p) });
  }, []);

  // The drawing, the view or a setting changed: work the hover out again where the pointer is.
  useEffect(() => { if (tool === 'fill') update(); }, [tool, project, time, view, viewRotation, toolOptions.fillGap, toolOptions.fillSkip, insideGroup, update]);
  // Esc drops a stroke under way.
  useEffect(() => {
    if (tool !== 'fill') return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !strokeRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      strokeRef.current = null;
      setStroke(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [tool]);
  // Resting on an area: make the exact shape a click would make, so the preview shows it.
  const hoverIndex = hover?.index ?? -1;
  useEffect(() => {
    if (tool !== 'fill' || hoverIndex < 0 || stroke || fillShapeIfReady([hoverIndex]) !== undefined) return;
    const timer = window.setTimeout(() => { fillShapeOf([hoverIndex]); setExactTick((t) => t + 1); }, EXACT_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [tool, hoverIndex, stroke, project, time, toolOptions.fillGap, toolOptions.fillSkip, insideGroup]);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  if (tool !== 'fill') return null;

  const onDown = async (e: React.PointerEvent) => {
    if (e.button !== 0 || e.currentTarget.closest('.canvas')?.classList.contains('panning')) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toArt(e.clientX, e.clientY);
    if (!p) return;
    if (e.altKey) {
      // ⌥-click: the colour under the pointer becomes the tool's colour.
      const s = getState();
      const sample = await canvasSampler(s.project, s.time, 1);
      const c = sample(p);
      if (c) { setToolOptions({ fillToolColor: c }); showToast(`Fill colour ${c}`); }
      return;
    }
    const index = fillSceneNow().areas.at(p);
    const st: Stroke = { picked: index >= 0 ? [index] : [], pts: [p], startClient: { x: e.clientX, y: e.clientY }, moved: false };
    strokeRef.current = st;
    setStroke(st);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    last.current = { x: e.clientX, y: e.clientY };
    const st = strokeRef.current;
    if (!st) { if (!e.buttons) update(); return; }
    const p = toArt(e.clientX, e.clientY);
    if (!p) return;
    const moved = st.moved || Math.hypot(e.clientX - st.startClient.x, e.clientY - st.startClient.y) > CLICK_SLOP;
    const prev = st.pts[st.pts.length - 1];
    const add = fillSceneNow().areas.along(prev, p).filter((i) => !st.picked.includes(i));
    const next = { ...st, moved, pts: [...st.pts, p], picked: [...st.picked, ...add] };
    strokeRef.current = next;
    setStroke(next);
    setHover({ at: p, index: fillSceneNow().areas.at(p) });
  };

  const onUp = (e: React.PointerEvent) => {
    const st = strokeRef.current;
    strokeRef.current = null;
    setStroke(null);
    if (!st) return;
    if (!st.moved) {
      // A click on a fill the tool made recolours it.
      const id = bucketFillAt(st.pts[0]);
      if (id) { recolourFill(id); return; }
    }
    if (!st.picked.length) { showToast('Nothing to fill here: click inside the artboard'); return; }
    makeFill(st.picked);
    last.current = { x: e.clientX, y: e.clientY };
  };

  // Artboard units → this overlay's pixels.
  const ctm = artboardEl()?.getScreenCTM();
  const box = layerRef.current?.getBoundingClientRect();
  const m = ctm && box ? `matrix(${ctm.a} ${ctm.b} ${ctm.c} ${ctm.d} ${ctm.e - box.left} ${ctm.f - box.top})` : undefined;
  const scene = fillSceneNow();
  const shown = stroke ? stroke.picked : hover && hover.index >= 0 ? [hover.index] : [];
  // With the bays that go with them (fillShape fills those too).
  const regions = scene.areas.expand(shown).map((i) => scene.areas.regions[i]);
  const color = fillColorOf(getState());
  // The exact shape a click makes, once it is ready (the raw areas until then, and while dragging).
  const exact = !stroke && shown.length === 1 ? fillShapeIfReady(shown) ?? null : null;
  // Gap marks near what is shown.
  const near = (b: { a: Vec; b: Vec }) => regions.some((r) => {
    const x = (b.a.x + b.b.x) / 2, y = (b.a.y + b.b.y) / 2;
    return x >= r.box[0] - 1 && x <= r.box[2] + 1 && y >= r.box[1] - 1 && y <= r.box[3] + 1;
  });
  const bridges = scene.areas.bridges.filter(near);
  const edge = regions.some((r) => r.edge);
  const label = hover && box && ctm ? (() => {
    const q = new DOMPoint(hover.at.x, hover.at.y).matrixTransform(ctm);
    return { x: q.x - box.left + 14, y: q.y - box.top + 12 };
  })() : null;
  const toPx = (v: Vec) => (ctm && box ? (() => { const q = new DOMPoint(v.x, v.y).matrixTransform(ctm); return { x: q.x - box.left, y: q.y - box.top }; })() : v);

  return (
    <div
      ref={layerRef}
      className="fill-layer"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => { strokeRef.current = null; setStroke(null); }}
      onPointerLeave={() => { if (!strokeRef.current) { last.current = null; setHover(null); } }}
    >
      <svg className="fill-svg" aria-hidden="true">
        {m && (
          <g transform={m}>
            {exact ? <path className="fill-area" d={exact.d} fill={color} vectorEffect="non-scaling-stroke" />
              : regions.length > 0 && <path className="fill-area" d={regions.map((r) => ringsD(r.rings)).join('')} fill={color} fillRule="evenodd" vectorEffect="non-scaling-stroke" />}
            {bridges.map((b, i) => <line key={i} className="fill-gap" x1={b.a.x} y1={b.a.y} x2={b.b.x} y2={b.b.y} vectorEffect="non-scaling-stroke" />)}
          </g>
        )}
        {stroke && stroke.moved && (
          <polyline className="fill-stroke" points={stroke.pts.map(toPx).map((q) => `${q.x},${q.y}`).join(' ')} />
        )}
        {bridges.map((b, i) => { const q = toPx({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }); return <circle key={i} className="fill-gap-dot" cx={q.x} cy={q.y} r={3.5} />; })}
      </svg>
      {label && edge && !stroke && (
        <span className="fill-label" style={{ left: label.x, top: label.y }}>Reaches the edge. Too much? Make Close gaps bigger.</span>
      )}
    </div>
  );
}
