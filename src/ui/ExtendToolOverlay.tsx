// The Extend tool on the canvas (A again from Point select). Point at an end of any open line: Extend shows how far it
// would grow (to the next layer, the line itself, a ruler or circle assistant, or the artboard's
// edge); Shorten shows in red the part that would go (back to the nearest crossing). Click to do
// it (one undo step). Alt held flips between the two; so does the pen's upper button in tablet mode.
// Elsewhere a click selects the layer under the pointer.
//
// A drawing edit only: the path's points change at the playhead like any point edit.

import { useCallback, useEffect, useRef, useState } from 'react';
import { drawList } from '../core/drawList';
import type { Mat2D } from '../core/drawList';
import { extendEnd, sceneLines, shortenEnd } from '../core/extendTrim';
import type { Obstacles } from '../core/extendTrim';
import { shapeAt } from '../core/keyframes';
import { sizeDetached } from '../core/size';
import { walk, lookupNode } from '../core/tree';
import type { PathPoint, Project, Vec } from '../core/types';
import { applyMat, layerMatrices } from '../core/worldPoints';
import { isFixed } from '../core/assistants';
import { editShape, selectNode } from '../state/actions';
import { getState, showToast, useEditor } from '../state/store';
import { artboardEl } from './measure';

/** How close (screen px) the pointer must be to an end. */
const REACH = 14;

interface Pick { id: string; atStart: boolean; m: Mat2D; points: PathPoint[]; end: Vec }

type Preview =
  | { kind: 'extend'; from: Vec; to: Vec; points: PathPoint[] }
  | { kind: 'shorten'; at: Vec; removed: Vec[]; points: PathPoint[] }
  | { kind: 'none' };

/** Extend unless the option says Shorten; Alt held flips it. */
export const extendModeNow = (alt: boolean): 'extend' | 'shorten' => {
  const m = getState().toolOptions.extendMode ?? 'extend';
  return alt ? (m === 'extend' ? 'shorten' : 'extend') : m;
};

// Layer matrices and other layers' lines are worked out once per change of the scene.
let matCache: { project: Project; time: number; layers: ReturnType<typeof layerMatrices> } | null = null;
let lineCache: { project: Project; time: number; id: string; lines: Vec[][] } | null = null;
function layersNow() {
  const s = getState();
  if (!matCache || matCache.project !== s.project || matCache.time !== s.time) {
    matCache = { project: s.project, time: s.time, layers: layerMatrices(drawList(s.project, s.time).items) };
  }
  return matCache.layers;
}
function obstaclesFor(id: string): Obstacles {
  const s = getState();
  if (!lineCache || lineCache.project !== s.project || lineCache.time !== s.time || lineCache.id !== id) {
    lineCache = { project: s.project, time: s.time, id, lines: sceneLines(s.project, s.time, id) };
  }
  const assistants = s.canvasPrefs.showAssistants !== false ? (s.project.assistants ?? []).filter(isFixed) : [];
  // About 1.5 screen pixels counts as touching (a line that stops a hair short of another still meets it).
  const ctm = artboardEl()?.getScreenCTM();
  const pxPerUnit = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
  return { lines: lineCache.lines, assistants, bounds: { width: s.project.width, height: s.project.height }, touch: 1.5 / (pxPerUnit || 1) };
}

/** The end of an open line nearest the pointer (client coordinates), within reach. */
function pickEnd(cx: number, cy: number): Pick | null {
  const s = getState();
  const ctm = artboardEl()?.getScreenCTM();
  if (!ctm) return null;
  const layers = layersNow();
  let best: Pick | null = null;
  let bestD = REACH;
  walk(s.project.nodes, (n) => {
    if (n.type !== 'path' || n.hidden || n.locked || sizeDetached(n)) return;
    const l = layers.get(n.id);
    const sh = shapeAt(n, s.time);
    if (!l || !sh || sh.closed || sh.points.length < 2) return;
    for (const atStart of [true, false]) {
      const p = sh.points[atStart ? 0 : sh.points.length - 1];
      const w = applyMat(l.world, p);
      const q = new DOMPoint(w.x, w.y).matrixTransform(ctm);
      const d = Math.hypot(q.x - cx, q.y - cy);
      if (d < bestD) { bestD = d; best = { id: n.id, atStart, m: l.world, points: sh.points, end: w }; }
    }
  });
  return best;
}

function previewFor(pick: Pick, mode: 'extend' | 'shorten'): Preview {
  const obs = obstaclesFor(pick.id);
  if (mode === 'extend') {
    const r = extendEnd(pick.points, pick.atStart, pick.m, obs);
    return r ? { kind: 'extend', from: r.from, to: r.to, points: r.points } : { kind: 'none' };
  }
  const r = shortenEnd(pick.points, pick.atStart, pick.m, obs);
  return r ? { kind: 'shorten', at: r.at, removed: r.removed, points: r.points } : { kind: 'none' };
}

export function ExtendToolOverlay() {
  const { tool, project, time, view, viewRotation, toolOptions } = useEditor();
  const [hover, setHover] = useState<{ pick: Pick; mode: 'extend' | 'shorten'; preview: Preview } | null>(null);
  const [, setTick] = useState(0);
  const last = useRef<{ x: number; y: number; alt: boolean } | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  const update = useCallback(() => {
    const l = last.current;
    if (!l) { setHover(null); return; }
    const pick = pickEnd(l.x, l.y);
    if (!pick) { setHover(null); return; }
    const mode = extendModeNow(l.alt);
    setHover({ pick, mode, preview: previewFor(pick, mode) });
  }, []);

  // The scene, the view or the mode changed: work the preview out again where the pointer is.
  useEffect(() => { if (tool === 'extend') update(); }, [tool, project, time, view, viewRotation, toolOptions.extendMode, update]);
  // Alt flips the mode while held.
  useEffect(() => {
    if (tool !== 'extend') return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !last.current) return;
      last.current = { ...last.current, alt: e.type === 'keydown' };
      update();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); };
  }, [tool, update]);
  // Redraw on resize (the overlay maps artboard units to the screen).
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  if (tool !== 'extend') return null;

  const onMove = (e: React.PointerEvent) => {
    if (e.buttons) return;
    last.current = { x: e.clientX, y: e.clientY, alt: e.altKey };
    update();
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.currentTarget.closest('.canvas')?.classList.contains('panning')) return;
    e.stopPropagation();
    e.preventDefault();
    const pick = pickEnd(e.clientX, e.clientY);
    if (!pick) {
      // Not at an end: select whatever is under the pointer.
      const layer = layerRef.current!;
      layer.style.pointerEvents = 'none';
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('svg.artboard [data-node-id]');
      layer.style.pointerEvents = '';
      selectNode(hit?.getAttribute('data-node-id') ?? null);
      if (!hit) showToast('Point at the end of an open line');
      return;
    }
    const mode = extendModeNow(e.altKey);
    const p = previewFor(pick, mode);
    if (p.kind === 'none') {
      showToast(mode === 'extend' ? 'Nothing to grow to in that direction' : 'Nothing crosses this line', 'error');
      return;
    }
    // Keep the path's other shape data (closed flag etc.); only its points change.
    if (!lookupNode(getState().project.nodes, pick.id)) return;
    editShape(pick.id, (sh) => { sh.points = p.points.map((q) => ({ ...q })); });
    last.current = { x: e.clientX, y: e.clientY, alt: e.altKey };
  };

  // Artboard units → this overlay's pixels.
  const ab = artboardEl();
  const ctm = ab?.getScreenCTM();
  const box = layerRef.current?.getBoundingClientRect();
  const toPx = (v: Vec) => {
    if (!ctm || !box) return { x: 0, y: 0 };
    const q = new DOMPoint(v.x, v.y).matrixTransform(ctm);
    return { x: q.x - box.left, y: q.y - box.top };
  };
  const pv = hover?.preview;
  const end = hover ? toPx(hover.pick.end) : null;

  return (
    <div
      ref={layerRef}
      className={`extend-layer ${hover?.mode ?? extendModeNow(false)}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerLeave={() => { last.current = null; setHover(null); }}
    >
      <svg className="extend-svg" aria-hidden="true">
        {pv?.kind === 'extend' && (() => {
          const a = toPx(pv.from), b = toPx(pv.to);
          return (
            <g className="extend-grow">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              <path d={`M${b.x - 5} ${b.y - 5}l10 10M${b.x + 5} ${b.y - 5}l-10 10`} />
            </g>
          );
        })()}
        {pv?.kind === 'shorten' && (() => {
          const pts = pv.removed.map(toPx);
          const at = toPx(pv.at);
          return (
            <g className="extend-cut">
              <polyline points={pts.map((q) => `${q.x},${q.y}`).join(' ')} />
              <circle cx={at.x} cy={at.y} r={4} />
            </g>
          );
        })()}
        {end && <circle className={`extend-end${pv?.kind === 'none' ? ' stuck' : ''}`} cx={end.x} cy={end.y} r={6} />}
      </svg>
      {hover && end && (
        <span className="extend-label" style={{ left: end.x + 12, top: end.y + 10 }}>
          {pv?.kind === 'none' ? (hover.mode === 'extend' ? 'Nothing to grow to' : 'Nothing crosses it') : hover.mode === 'extend' ? 'Extend' : 'Shorten'}
        </span>
      )}
    </div>
  );
}
