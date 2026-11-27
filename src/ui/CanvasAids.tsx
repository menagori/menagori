// Rulers, ruler guides, the View menu and reference images on the canvas.

import { dragThreshold } from './dragGuard';
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Guide, RefImage } from '../core/types';
import { addGuide, clearGuides, editReference, moveGuide, removeGuide, setToolOptions } from '../state/actions';
import { setGuidePhysics } from '../state/physics';
import { beginGesture, getState, setCanvasPrefs, showToast, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { aboveButton, portalEvents, useFitOnScreen } from './fitOnScreen';
import { createPortal } from 'react-dom';
import { onTabletSlider } from './TabletSlider';

export const RULER = 20;

/** A "nice" tick step (1, 2, 5 × 10ⁿ artboard units) at least `minPx` apart on screen. */
function tickStep(scale: number, minPx: number): number {
  const raw = minPx / scale;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function RulerTicks({ axis, length, origin, scale }: { axis: 'x' | 'y'; length: number; origin: number; scale: number }) {
  const step = tickStep(scale, 60);
  const minor = step / 5;
  const first = Math.floor(-origin / scale / minor) * minor;
  const last = (length - origin) / scale;
  const ticks: ReactElement[] = [];
  for (let u = first, i = 0; u <= last && i < 2000; u += minor, i++) {
    const v = Math.round(u * 1000) / 1000;
    const at = origin + v * scale;
    const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    const len = major ? RULER : RULER * 0.3;
    if (axis === 'x') {
      ticks.push(<line key={i} x1={at} x2={at} y1={RULER - len} y2={RULER} className={major ? 'major' : ''} />);
      if (major) ticks.push(<text key={`t${i}`} x={at + 3} y={9}>{Math.round(v)}</text>);
    } else {
      ticks.push(<line key={i} y1={at} y2={at} x1={RULER - len} x2={RULER} className={major ? 'major' : ''} />);
      if (major) ticks.push(<text key={`t${i}`} x={9} y={at - 3} transform={`rotate(-90 9 ${at - 3})`}>{Math.round(v)}</text>);
    }
  }
  return <>{ticks}</>;
}

interface AidsProps {
  /** Artboard top-left inside the canvas, and pixels per artboard unit. */
  ox: number;
  oy: number;
  scale: number;
  width: number;
  height: number;
  /** Guides can be grabbed (Select and Point select tools). */
  interactive: boolean;
  canvasEl: () => HTMLElement | null;
}

type DragGuide = { id: string | null; axis: 'x' | 'y'; pos: number; remove: boolean } | null;

/** Rulers along the top and left, and the guides dragged out of them. */
export function RulersAndGuides({ ox, oy, scale, width, height, interactive, canvasEl }: AidsProps) {
  const { project, canvasPrefs } = useEditor();
  const [drag, setDrag] = useState<DragGuide>(null);
  // Solid guides are floors and walls for physics: shown even with the rulers off.
  const rulers = canvasPrefs.rulers;
  const guides = (project.guides ?? []).filter((g) => rulers || g.solid);
  if (!guides.length && !rulers) return null;
  /** Right-click: a floor / wall for physics, or a plain guide again. */
  const toggleSolid = (e: React.MouseEvent, g: Guide) => {
    e.preventDefault(); e.stopPropagation();
    setGuidePhysics(g.id, { solid: !g.solid });
    showToast(g.solid ? 'A plain guide again.' : `Solid: physical layers ${g.axis === 'y' ? 'land on this floor' : 'bounce off this wall'}. Right-click again to undo.`);
  };
  const tip = (g: Guide) => `${g.solid ? (g.axis === 'y' ? 'Floor' : 'Wall') + ' for physics · ' : ''}Drag to move · double-click to remove · right-click: ${g.solid ? 'plain guide' : 'solid for physics'}`;

  const startDrag = (e: React.PointerEvent<Element>, axis: 'x' | 'y', guide: Guide | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = canvasEl();
    if (!el) return;
    // Listen on the window: the grabbed guide line is re-rendered while it moves.
    const posOf = (ev: { clientX: number; clientY: number; shiftKey: boolean }) => {
      const r = el.getBoundingClientRect();
      let pos = axis === 'x' ? (ev.clientX - r.left - ox) / scale : (ev.clientY - r.top - oy) / scale;
      const g = getState().toolOptions.gridSize;
      if (ev.shiftKey && g > 0) pos = Math.round(pos / g) * g;
      // Out of the canvas, or back onto its ruler: the guide goes away.
      const inX = ev.clientX - r.left, inY = ev.clientY - r.top;
      const remove = inX < 0 || inY < 0 || inX > r.width || inY > r.height || (axis === 'x' ? inX < RULER : inY < RULER);
      return { pos: Math.round(pos), remove };
    };
    setDrag({ id: guide?.id ?? null, axis, ...posOf(e) });
    const move = (ev: PointerEvent) => setDrag({ id: guide?.id ?? null, axis, ...posOf(ev) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const r = posOf(ev);
      setDrag(null);
      if (guide) { if (r.remove) removeGuide(guide.id); else if (r.pos !== guide.pos) moveGuide(guide.id, r.pos); }
      else if (!r.remove) addGuide(axis, r.pos);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const at = (g: { axis: 'x' | 'y'; pos: number }) => (g.axis === 'x' ? ox + g.pos * scale : oy + g.pos * scale);
  const shown = guides.filter((g) => g.id !== drag?.id);

  return (
    <>
      <svg className="guides-layer" aria-hidden="true">
        {shown.map((g) => (
          <g key={g.id}>
            {g.axis === 'x'
              ? <line className={`ruler-guide${g.solid ? ' solid' : ''}`} x1={at(g)} x2={at(g)} y1={0} y2="100%" />
              : <line className={`ruler-guide${g.solid ? ' solid' : ''}`} y1={at(g)} y2={at(g)} x1={0} x2="100%" />}
            {interactive && (g.axis === 'x'
              ? <line className="guide-hit x" data-guide={g.id} x1={at(g)} x2={at(g)} y1={rulers ? RULER : 0} y2="100%" onPointerDown={(e) => startDrag(e, 'x', g)} onDoubleClick={() => removeGuide(g.id)} onContextMenu={(e) => toggleSolid(e, g)}><title>{tip(g)}</title></line>
              : <line className="guide-hit y" data-guide={g.id} y1={at(g)} y2={at(g)} x1={rulers ? RULER : 0} x2="100%" onPointerDown={(e) => startDrag(e, 'y', g)} onDoubleClick={() => removeGuide(g.id)} onContextMenu={(e) => toggleSolid(e, g)}><title>{tip(g)}</title></line>)}
          </g>
        ))}
        {drag && (drag.axis === 'x'
          ? <line className={`ruler-guide dragging${drag.remove ? ' remove' : ''}`} x1={at(drag)} x2={at(drag)} y1={0} y2="100%" />
          : <line className={`ruler-guide dragging${drag.remove ? ' remove' : ''}`} y1={at(drag)} y2={at(drag)} x1={0} x2="100%" />)}
      </svg>
      {drag && !drag.remove && (
        <span className="drag-label" style={drag.axis === 'x' ? { left: at(drag) + 6, top: RULER + 6 } : { left: RULER + 6, top: at(drag) + 6 }}>
          {drag.axis === 'x' ? 'x' : 'y'} {drag.pos}
        </span>
      )}
      {rulers && <>
      <div className="ruler top" title="Drag down to make a guide" onPointerDown={(e) => startDrag(e, 'y', null)}>
        <svg width="100%" height={RULER}><RulerTicks axis="x" length={width} origin={ox} scale={scale} /></svg>
      </div>
      <div className="ruler left" title="Drag right to make a guide" onPointerDown={(e) => startDrag(e, 'x', null)}>
        <svg width={RULER} height="100%"><RulerTicks axis="y" length={height} origin={oy} scale={scale} /></svg>
      </div>
      <div className="ruler corner" aria-hidden="true" />
      </>}
    </>
  );
}

/** Reference images inside the artboard (behind or in front of the layers). */
export function RefImages({ front }: { front: boolean }) {
  const { project, canvasPrefs } = useEditor();
  if (!canvasPrefs.showRefs) return null;
  const refs = (project.references ?? []).filter((r) => r.visible && !!r.front === front && !r.src.startsWith('idb:'));
  if (!refs.length) return null;
  return (
    <g className="ref-images">
      {refs.map((r) => (
        <image
          key={r.id}
          data-ref-id={r.id}
          href={r.src}
          x={r.x}
          y={r.y}
          width={r.width}
          height={r.height}
          opacity={r.opacity}
          preserveAspectRatio="none"
          style={{ pointerEvents: r.locked ? 'none' : 'auto', cursor: r.locked ? undefined : 'move' }}
        />
      ))}
    </g>
  );
}

/** Drags an unlocked reference image (one undo step). */
export function startRefDrag(e: PointerEvent, ref: RefImage, scale: number): void {
  const target = e.target as HTMLElement;
  target.setPointerCapture?.(e.pointerId);
  const sx = e.clientX, sy = e.clientY;
  let began = false;
  const move = (ev: PointerEvent) => {
    // Undo the canvas rotation so the image follows the pointer.
    const a = (-(getState().viewRotation || 0) * Math.PI) / 180;
    const mx = ev.clientX - sx, my = ev.clientY - sy;
    const dx = (mx * Math.cos(a) - my * Math.sin(a)) / scale, dy = (mx * Math.sin(a) + my * Math.cos(a)) / scale;
    if (!began && Math.hypot(ev.clientX - sx, ev.clientY - sy) < dragThreshold(e)) return;
    if (!began) { beginGesture(); began = true; }
    editReference(ref.id, { x: Math.round(ref.x + dx), y: Math.round(ref.y + dy) }, false);
  };
  const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
}

/** Button and menu for rulers, grid, snapping and reference images (bottom right of the canvas). */
export function ViewMenu() {
  const { canvasPrefs: p, toolOptions, project } = useEditor();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useFitOnScreen(menuRef, open);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (onTabletSlider(e)) return; if (!ref.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc); };
  }, [open]);
  const check = (label: string, on: boolean, set: (v: boolean) => void, hint?: string, sub = false, disabled = false) => (
    <label className={`vm-row${sub ? ' sub' : ''}${disabled ? ' disabled' : ''}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      <span>{label}</span>
      {hint && <kbd>{hint}</kbd>}
    </label>
  );
  const refs = project.references?.length ?? 0;
  const assists = project.assistants?.length ?? 0;
  return (
    <div className="view-menu-wrap" ref={ref}>
      <button type="button" className={`view-btn${open ? ' on' : ''}`} aria-label="View options" aria-expanded={open} title="Rulers, grid and snapping" onClick={() => setOpen(!open)}>
        <Icon d={ICONS.grid} size={16} />
        {p.snap && <span className="view-snap-dot" aria-hidden="true" />}
      </button>
      {open && createPortal(
        <div ref={menuRef} {...portalEvents} className="view-menu" role="menu" aria-label="View" style={aboveButton(ref.current?.querySelector('.view-btn') ?? null)}>
          {check('Rulers and guides', p.rulers, (v) => setCanvasPrefs({ rulers: v }), '⇧R')}
          {check('Grid', p.grid, (v) => setCanvasPrefs({ grid: v }), "⌘'")}
          <label className="vm-row sub">
            <span>Grid size</span>
            <input
              type="number"
              min={2}
              max={500}
              value={toolOptions.gridSize}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 2 && v <= 500) setToolOptions({ gridSize: v }); }}
              aria-label="Grid size"
            />
          </label>
          <div className="vm-sep" />
          {check('Snapping', p.snap, (v) => setCanvasPrefs({ snap: v }), undefined)}
          {check('to the grid', p.snapGrid, (v) => setCanvasPrefs({ snapGrid: v }), undefined, true, !p.snap || !p.grid)}
          {check('to guides', p.snapGuides, (v) => setCanvasPrefs({ snapGuides: v }), undefined, true, !p.snap || !p.rulers)}
          {check('to layers and points', p.snapLayers, (v) => setCanvasPrefs({ snapLayers: v }), undefined, true, !p.snap)}
          <p className="vm-note">Hold ⌘/Ctrl while dragging to snap nothing.</p>
          <div className="vm-sep" />
          {check(`Reference images${refs ? ` (${refs})` : ''}`, p.showRefs, (v) => setCanvasPrefs({ showRefs: v }))}
          {check(`Drawing assistants${assists ? ` (${assists})` : ''}`, p.showAssistants !== false, (v) => setCanvasPrefs({ showAssistants: v }))}
          {check('Skeleton', !!p.skeleton, (v) => setCanvasPrefs({ skeleton: v }))}
          <label className="vm-row" title="Groups with 50 layers or more are drawn as one picture while you don't work inside them: moving them and drawing over them stays smooth with thousands of paths. Double-click a group to work inside it">
            <input type="checkbox" checked={p.pictures !== false} onChange={(e) => setCanvasPrefs({ pictures: e.target.checked })} />
            <span>Big groups as pictures (faster)</span>
          </label>
          <div className="vm-sep" />
          {check('Onion skin', p.onion, (v) => setCanvasPrefs({ onion: v }), 'O')}
          <div className={`vm-row sub onion-nums${p.onion ? '' : ' disabled'}`}>
            <label title="Copies before the playhead (orange)">Before <input type="number" min={0} max={6} value={p.onionBefore} aria-label="Onion copies before" onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 0 && v <= 6) setCanvasPrefs({ onionBefore: v }); }} /></label>
            <label title="Copies after the playhead (blue)">After <input type="number" min={0} max={6} value={p.onionAfter} aria-label="Onion copies after" onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 0 && v <= 6) setCanvasPrefs({ onionAfter: v }); }} /></label>
          </div>
          <label className={`vm-row sub${p.onion ? '' : ' disabled'}`}>
            <span>Frames apart</span>
            <input type="number" min={1} max={30} value={p.onionStep} aria-label="Onion frames apart" onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 1 && v <= 30) setCanvasPrefs({ onionStep: v }); }} />
          </label>
          <button type="button" className="vm-action" disabled={!project.guides?.length} onClick={() => { clearGuides(); setOpen(false); }}>Remove all guides</button>
        </div>,
        document.body,
      )}
    </div>
  );
}

/**
 * Resizes a reference image from a corner handle (one undo step). The opposite corner stays put
 * and the image keeps its proportions; Shift resizes freely, Alt from the centre.
 * corner: 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left.
 */
export function startRefResize(e: PointerEvent, ref: RefImage, corner: number): void {
  const art = (document.querySelector('svg.artboard') as SVGGraphicsElement | null)?.getScreenCTM();
  if (!art) return;
  const inv = art.inverse();
  const toArt = (cx: number, cy: number) => { const q = new DOMPoint(cx, cy).matrixTransform(inv); return { x: q.x, y: q.y }; };
  const target = e.target as Element;
  (target as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId);
  const { x, y, width: w0, height: h0 } = ref;
  const corners = [{ x, y }, { x: x + w0, y }, { x: x + w0, y: y + h0 }, { x, y: y + h0 }];
  const dragged = corners[corner], opposite = corners[(corner + 2) % 4];
  const centre = { x: x + w0 / 2, y: y + h0 / 2 };
  let began = false;
  const move = (ev: PointerEvent) => {
    if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
    if (!began) { beginGesture(); began = true; }
    const p = toArt(ev.clientX, ev.clientY);
    const O = ev.altKey ? centre : opposite;
    const D = { x: dragged.x - O.x, y: dragged.y - O.y };
    let sx: number, sy: number;
    if (ev.shiftKey) {
      sx = D.x ? (p.x - O.x) / D.x : 1;
      sy = D.y ? (p.y - O.y) / D.y : 1;
    } else {
      // Along the diagonal: the pointer's distance on it, proportions kept.
      const s = ((p.x - O.x) * D.x + (p.y - O.y) * D.y) / (D.x * D.x + D.y * D.y || 1);
      sx = sy = s;
    }
    // Where the dragged corner goes; the fixed point (opposite corner or centre) stays put.
    const q = { x: O.x + D.x * sx, y: O.y + D.y * sy };
    const min = 8;
    let nx: number, ny: number, w: number, h: number;
    if (ev.altKey) {
      w = Math.max(min, 2 * Math.abs(q.x - O.x)); h = Math.max(min, 2 * Math.abs(q.y - O.y));
      nx = O.x - w / 2; ny = O.y - h / 2;
    } else {
      w = Math.max(min, Math.abs(q.x - O.x)); h = Math.max(min, Math.abs(q.y - O.y));
      nx = q.x < O.x ? O.x - w : O.x; ny = q.y < O.y ? O.y - h : O.y;
    }
    editReference(ref.id, { x: Math.round(nx), y: Math.round(ny), width: Math.round(w), height: Math.round(h) }, false);
  };
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
