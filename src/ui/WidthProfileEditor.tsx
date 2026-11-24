// The width profile as a graph: the line's width from its start (left) to its end (right), drawn
// as the stroke would look straightened out. Drag a ◆ along or up and down, click the graph to add
// a point there, double-click a ◆ to remove it (Shift: neat steps). Shown in the Width tool's bar
// and in Properties → Stroke; edits the selected layer's profile, one undo step per drag.

import { useRef, useState } from 'react';
import { widthAt } from '../core/widthStroke';
import type { WidthPoint } from '../core/types';
import { setWidthProfile } from '../state/actions';
import { beginGesture, holdHistory } from '../state/store';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** `ids`: every layer the graph changes (several selected lines all get the same profile). */
export function WidthProfileEditor({ ids, profile, width = 220, height = 64, compact = false }: { ids: string[]; profile: WidthPoint[] | undefined; width?: number; height?: number; compact?: boolean }) {
  const pts = profile?.length ? [...profile].sort((a, b) => a.at - b.at) : null;
  const shown = pts ?? [{ at: 0, w: 1 }, { at: 1, w: 1 }];
  const top = Math.max(2, ...shown.map((p) => p.w)) * 1.1;
  const pad = 7, mid = height / 2, half = mid - 3;
  const X = (at: number) => pad + at * (width - 2 * pad);
  const Y = (w: number) => (Math.max(0, w) / top) * half; // half-thickness in px
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  // The stroke straightened out: top edge, then the bottom edge back.
  const N = 60;
  const upper = Array.from({ length: N + 1 }, (_, k) => { const f = k / N; return `${X(f).toFixed(1)} ${(mid - Y(widthAt(shown, f))).toFixed(1)}`; });
  const lower = Array.from({ length: N + 1 }, (_, k) => { const f = 1 - k / N; return `${X(f).toFixed(1)} ${(mid + Y(widthAt(shown, f))).toFixed(1)}`; });
  const body = `M${upper.join('L')}L${lower.join('L')}Z`;

  const fromEvent = (e: { clientX: number; clientY: number }, shift: boolean) => {
    const r = svg.current!.getBoundingClientRect();
    const sx = r.width / width, sy = r.height / height;
    let at = Math.max(0, Math.min(1, ((e.clientX - r.left) / sx - pad) / (width - 2 * pad)));
    // The points sit on the top edge: dragging down thins the line, down to nothing at the middle.
    let w = Math.max(0, Math.min(20, ((mid - (e.clientY - r.top) / sy) / half) * top));
    if (shift) { at = Math.round(at * 20) / 20; w = Math.round(w * 4) / 4; }
    return { at: r3(at), w: Math.round(w * 100) / 100 };
  };

  /** Drag point i of `list` (the profile being edited), writing the whole profile live. */
  const drag = (e: React.PointerEvent, list: WidthPoint[], i: number) => {
    e.preventDefault();
    e.stopPropagation();
    const work = list.map((p) => ({ ...p }));
    const me = work[i];
    let began = false;
    const write = () => {
      if (!began) { beginGesture(); began = true; }
      holdHistory(true);
      try { setWidthProfile([...work].sort((a, b) => a.at - b.at), ids); } finally { holdHistory(false); }
    };
    const move = (ev: PointerEvent) => { Object.assign(me, fromEvent(ev, ev.shiftKey)); write(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** A press on the graph (not on a ◆): a new point there, already being dragged. */
  const addAt = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = fromEvent(e, e.shiftKey);
    const list = [...shown.map((q) => ({ ...q })), { at: p.at, w: r3(widthAt(shown, p.at)) }];
    beginGesture();
    holdHistory(true);
    try { setWidthProfile([...list].sort((a, b) => a.at - b.at), ids); } finally { holdHistory(false); }
    drag(e, list, list.length - 1);
  };

  const remove = (i: number) => {
    const list = shown.filter((_, j) => j !== i);
    setWidthProfile(list.length >= 1 && list.some((q) => Math.abs(q.w - 1) > 1e-6) ? list : null, ids);
  };

  return (
    <svg ref={svg} className={`wp-graph${compact ? ' compact' : ''}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
      role="group" aria-label="Width along the line" onPointerDown={addAt}>
      <title>Width along the line, from its start (left) to its end (right): drag a ◆, click to add one, double-click one to remove it (Shift: neat steps)</title>
      <line className="wp-axis" x1={X(0)} y1={mid} x2={X(1)} y2={mid} />
      <line className="wp-one" x1={X(0)} y1={mid - Y(1)} x2={X(1)} y2={mid - Y(1)} />
      <path className="wp-body" d={body} />
      {shown.map((p, i) => {
        const x = X(p.at), y = mid - Y(p.w), s = i === hover ? 6 : 5;
        return (
          <g key={i}>
            <rect className="wp-point" x={x - s} y={y - s} width={s * 2} height={s * 2} transform={`rotate(45 ${x} ${y})`}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
              onPointerDown={(e) => drag(e, shown, i)} onDoubleClick={(e) => { e.stopPropagation(); remove(i); }}>
              <title>{`×${p.w} at ${Math.round(p.at * 100)}% · drag · double-click to remove`}</title>
            </rect>
            {!compact && i === hover && <text className="wp-label" x={Math.min(width - 34, Math.max(2, x + 8))} y={Math.max(10, y - 6)}>{`×${p.w} · ${Math.round(p.at * 100)}%`}</text>}
          </g>
        );
      })}
    </svg>
  );
}
