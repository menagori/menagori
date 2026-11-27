// The Width tool on the canvas. Over the selected line: a bar across the stroke shows the width
// under the pointer. Drag away from the line to make it wider there (a width point is made or
// changed), drag a ◆ to slide its point along the line, double-click a ◆ to remove it.
// Clicking elsewhere selects the layer under the pointer.

import { useLayoutEffect, useRef, useState } from 'react';
import { lookupNode } from '../core/tree';
import type { SceneNode, Vec, WidthPoint } from '../core/types';
import { outlineShape, samplePath, widthAt } from '../core/widthStroke';
import { editNode, selectNode } from '../state/actions';
import { beginGesture, useEditor } from '../state/store';
import { resolveProps } from '../core/interpolate';
import { nodeEl } from './measure';

interface Geo {
  /** Samples along the line in canvas coordinates, with fraction of length. */
  pts: { x: number; y: number; f: number }[];
  /** Screen pixels per layer unit. */
  k: number;
  halfWidth: number;
  profile: WidthPoint[];
}

const drawable = (n: SceneNode | null): n is SceneNode => !!n && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse');

/** Nearest point on the sampled line: position, fraction of length, distance and the line's normal there. */
function nearest(geo: Geo, x: number, y: number) {
  let best = { d: Infinity, f: 0, p: { x: 0, y: 0 }, n: { x: 0, y: 1 } };
  const pts = geo.pts;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
    const px = a.x + dx * u, py = a.y + dy * u;
    const d = Math.hypot(x - px, y - py);
    if (d < best.d) {
      const l = Math.sqrt(l2);
      best = { d, f: a.f + (b.f - a.f) * u, p: { x: px, y: py }, n: { x: -dy / l, y: dx / l } };
    }
  }
  return best;
}

/** Position and normal at fraction f of the line. */
function at(geo: Geo, f: number) {
  const pts = geo.pts;
  let i = 1;
  while (i < pts.length - 1 && pts[i].f < f) i++;
  const a = pts[i - 1], b = pts[i];
  const u = b.f - a.f < 1e-9 ? 0 : (f - a.f) / (b.f - a.f);
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return { p: { x: a.x + dx * u, y: a.y + dy * u }, n: { x: -dy / l, y: dx / l } };
}

export function WidthToolOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { project, time, tool, selectedId, view } = useEditor();
  const [geo, setGeo] = useState<Geo | null>(null);
  const [hover, setHover] = useState<{ p: Vec; n: Vec; hw: number; mult: number } | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const node = tool === 'width' && selectedId ? lookupNode(project.nodes, selectedId) : null;
  const target = drawable(node) ? node : null;

  useLayoutEffect(() => {
    const wrap = canvasEl();
    const el = target ? nodeEl(target.id) : null;
    const draw = el?.querySelector('path, rect, ellipse') as SVGGraphicsElement | null;
    const m = draw?.getScreenCTM();
    const shape = target ? outlineShape(target, time) : null;
    if (!target || !wrap || !m || !shape) { setGeo(null); return; }
    const w = wrap.getBoundingClientRect();
    const sp = samplePath(shape, 3);
    if (sp.pts.length < 2 || sp.length <= 0) { setGeo(null); return; }
    const pts = sp.pts.map((p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(m); return { x: q.x - w.left, y: q.y - w.top, f: p.s / sp.length }; });
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    const halfWidth = (resolveProps(target, time).strokeWidth / 2) * k;
    setGeo({ pts, k, halfWidth, profile: target.widthProfile ?? [] });
  }, [project, time, target, view, canvasEl]);

  if (tool !== 'width') return null;

  const local = (e: { clientX: number; clientY: number }) => {
    const r = layerRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const reach = (g: Geo, mult: number) => Math.max(14, g.halfWidth * mult + 10);

  const onMove = (e: React.PointerEvent) => {
    if (!geo || e.buttons) return;
    const p = local(e);
    const nb = nearest(geo, p.x, p.y);
    const mult = widthAt(geo.profile, nb.f);
    setHover(nb.d <= reach(geo, mult) ? { p: nb.p, n: nb.n, hw: geo.halfWidth * mult, mult } : null);
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.currentTarget.closest('.canvas')?.classList.contains('panning'))) return;
    e.stopPropagation();
    e.preventDefault();
    const p = local(e);
    if (!geo || !target) { pickLayer(e); return; }
    const nb = nearest(geo, p.x, p.y);
    const mult0 = widthAt(geo.profile, nb.f);
    // Grabbing a ◆: slide it along the line.
    const markerIdx = geo.profile.findIndex((q) => { const a = at(geo, q.at); return Math.hypot(a.p.x - p.x, a.p.y - p.y) < 9; });
    if (markerIdx < 0 && nb.d > reach(geo, mult0)) { pickLayer(e); return; }
    const id = target.id;
    const orig = geo.profile.length ? geo.profile.map((q) => ({ ...q })) : [{ at: 0, w: 1 }, { at: 1, w: 1 }];
    let idx = markerIdx;
    let pts = orig.map((q) => ({ ...q }));
    if (idx < 0) {
      // Edit a point close by, or add one here.
      idx = pts.findIndex((q) => Math.abs(q.at - nb.f) < 0.015);
      if (idx < 0) { pts.push({ at: Math.round(nb.f * 1000) / 1000, w: Math.round(mult0 * 100) / 100 }); idx = pts.length - 1; }
    }
    const slide = markerIdx >= 0;
    const f0 = pts[idx].at;
    let began = false;
    const write = (next: WidthPoint[]) => editNode(id, (n) => { n.widthProfile = next.map((q) => ({ ...q })).sort((a, b) => a.at - b.at); }, false);
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      if (!began && Math.hypot(q.x - p.x, q.y - p.y) < 2) return;
      if (!began) { beginGesture(); began = true; }
      const next = pts.map((x) => ({ ...x }));
      if (slide) {
        next[idx].at = Math.round(Math.max(0, Math.min(1, nearest(geo, q.x, q.y).f)) * 1000) / 1000;
      } else {
        const a = at(geo, f0);
        const dist = Math.abs((q.x - a.p.x) * a.n.x + (q.y - a.p.y) * a.n.y);
        next[idx].w = Math.round(Math.max(0, Math.min(20, dist / (geo.halfWidth || 1))) * 100) / 100;
        setHover({ p: a.p, n: a.n, hw: dist, mult: next[idx].w });
      }
      write(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      pts = [];
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Not on the line: select whatever layer is under the pointer (or nothing). */
  const pickLayer = (e: React.PointerEvent) => {
    const layer = layerRef.current!;
    layer.style.pointerEvents = 'none';
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('svg.artboard [data-node-id]');
    layer.style.pointerEvents = '';
    selectNode(hit?.getAttribute('data-node-id') ?? null);
  };

  const removePoint = (i: number) => {
    if (!target) return;
    const next = (target.widthProfile ?? []).filter((_, j) => j !== i);
    editNode(target.id, (n) => { if (next.length) n.widthProfile = next; else delete n.widthProfile; });
  };

  return (
    <div ref={layerRef} className="width-layer" onPointerDown={onDown} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg className="width-svg" aria-hidden="true">
        {geo && geo.profile.map((q, i) => {
          const a = at(geo, q.at);
          const hw = geo.halfWidth * q.w;
          return (
            <g key={i}>
              <line className="width-bar" x1={a.p.x + a.n.x * hw} y1={a.p.y + a.n.y * hw} x2={a.p.x - a.n.x * hw} y2={a.p.y - a.n.y * hw} />
              <rect
                className="width-point"
                data-width-point={i}
                x={a.p.x - 5}
                y={a.p.y - 5}
                width={10}
                height={10}
                transform={`rotate(45 ${a.p.x} ${a.p.y})`}
                onDoubleClick={(e) => { e.stopPropagation(); removePoint(i); }}
              >
                <title>{`×${q.w} at ${Math.round(q.at * 100)}% · drag to slide · double-click to remove`}</title>
              </rect>
            </g>
          );
        })}
        {hover && (
          <g className="width-hover">
            <line x1={hover.p.x + hover.n.x * hover.hw} y1={hover.p.y + hover.n.y * hover.hw} x2={hover.p.x - hover.n.x * hover.hw} y2={hover.p.y - hover.n.y * hover.hw} />
            <circle cx={hover.p.x + hover.n.x * hover.hw} cy={hover.p.y + hover.n.y * hover.hw} r={3.5} />
            <circle cx={hover.p.x - hover.n.x * hover.hw} cy={hover.p.y - hover.n.y * hover.hw} r={3.5} />
            <text x={hover.p.x + hover.n.x * (hover.hw + 14)} y={hover.p.y + hover.n.y * (hover.hw + 14)}>×{Math.round(hover.mult * 100) / 100}</text>
          </g>
        )}
      </svg>
    </div>
  );
}
