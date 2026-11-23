// Drawing assistants on the canvas: infinite rulers, circles, parallel rulers, concentric
// circles and vanishing points (horizon plus a fan of rays), each with its number (keys 1–9 pick the active one). Drawn in their own SVG on top of
// the artboard (same position, size and rotation) so rulers run past the artboard's edges.
// Editor-only: never part of the scene or of exports.

import type { CSSProperties } from 'react';
import { isStraight, radiusOf } from '../core/assistants';
import type { Assistant } from '../core/types';

const COLOR = '#7c3aed';
const ACTIVE = '#db2777';

interface Props {
  assistants: Assistant[];
  draft: Assistant | null;
  /** One screen pixel in artboard units. */
  px: number;
  /** How far rulers reach each way, in artboard units. */
  reach: number;
  editing: boolean;
  selectedId: string | null;
  /** The assistant strokes snap to (keys 1–9). */
  activeId: string | null;
  /** The exact line or circle the stroke being drawn follows right now. */
  following: Assistant | null;
  /** Parallel / concentric: the line or circle the next stroke (or pen point) would follow. */
  preview: Assistant | null;
  style: CSSProperties;
  width: number;
  height: number;
  viewBox: string;
}

export function AssistantsLayer({ assistants, draft, px, reach, editing, selectedId, activeId, following, preview, style, width, height, viewBox }: Props) {
  if (!assistants.length && !draft) return null;
  const shape = (as: Assistant, extra: { stroke: string; width: number; opacity: number; dash?: string; hit?: boolean }) => {
    const common = {
      fill: 'none',
      stroke: extra.stroke,
      strokeWidth: extra.width * px,
      strokeOpacity: extra.opacity,
      strokeDasharray: extra.dash,
      ...(extra.hit ? { 'data-assist-id': as.id, style: { pointerEvents: 'stroke' as const, cursor: 'move' } } : {}),
    };
    if (!isStraight(as)) return <circle cx={as.a.x} cy={as.a.y} r={radiusOf(as)} {...common} />;
    const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y;
    const l = Math.hypot(dx, dy) || 1;
    const ux = (dx / l) * reach, uy = (dy / l) * reach;
    return <line x1={as.a.x - ux} y1={as.a.y - uy} x2={as.a.x + ux} y2={as.a.y + uy} {...common} />;
  };
  /**
   * What tells the kinds apart at a glance: ∥ marks on a parallel ruler, rings round a concentric
   * centre, a fan of rays from a vanishing point (whose own line is its horizon).
   */
  const kindMark = (as: Assistant, stroke: string, opacity: number) => {
    if (as.kind === 'vanishing') {
      const base = Math.atan2(as.b.y - as.a.y, as.b.x - as.a.x);
      const rays = Array.from({ length: 24 }, (_, k) => base + (k * Math.PI) / 12).filter((_, k) => k % 12 !== 0); // the horizon is drawn already
      const v = as.a;
      return (
        <g fill="none" stroke={stroke} strokeWidth={px}>
          <g strokeOpacity={opacity * 0.35} strokeDasharray={`${2 * px} ${5 * px}`}>
            {rays.map((t, k) => <line key={k} x1={v.x + Math.cos(t) * 10 * px} y1={v.y + Math.sin(t) * 10 * px} x2={v.x + Math.cos(t) * reach} y2={v.y + Math.sin(t) * reach} />)}
          </g>
          <path strokeOpacity={opacity} d={`M${v.x - 5 * px} ${v.y - 5 * px}l${10 * px} ${10 * px}M${v.x + 5 * px} ${v.y - 5 * px}l${-10 * px} ${10 * px}`} />
        </g>
      );
    }
    if (as.kind === 'parallel') {
      const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y, l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
      const m = { x: (as.a.x + as.b.x) / 2, y: (as.a.y + as.b.y) / 2 };
      const off = 9 * px;
      return (
        <g stroke={stroke} strokeOpacity={opacity} strokeWidth={px}>
          {[-1, 1].map((k) => (
            <line key={k} x1={m.x + nx * off * k - ux * 14 * px} y1={m.y + ny * off * k - uy * 14 * px} x2={m.x + nx * off * k + ux * 14 * px} y2={m.y + ny * off * k + uy * 14 * px} />
          ))}
        </g>
      );
    }
    if (as.kind === 'concentric' || as.kind === 'circle') {
      const r = radiusOf(as);
      return (
        <g fill="none" stroke={stroke} strokeOpacity={opacity * 0.6} strokeWidth={px}>
          <path d={`M${as.a.x - 4 * px} ${as.a.y}h${8 * px}M${as.a.x} ${as.a.y - 4 * px}v${8 * px}`} />
          {as.kind === 'concentric' && r > 0 && [0.5, 1.5].map((k) => <circle key={k} cx={as.a.x} cy={as.a.y} r={r * k} strokeDasharray={`${2 * px} ${4 * px}`} />)}
        </g>
      );
    }
    return null;
  };
  /** The assistant's number, beside its first point; filled when it is the active one. */
  const badge = (as: Assistant, n: number, act: boolean) => {
    const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y, l = Math.hypot(dx, dy) || 1;
    // Off to the side of the first point, away from the line or the centre mark.
    const nx = isStraight(as) ? -dy / l : -0.7071, ny = isStraight(as) ? dx / l : -0.7071;
    const x = as.a.x + nx * 16 * px, y = as.a.y + ny * 16 * px;
    return (
      <g className="assist-badge" aria-hidden="true">
        <circle cx={x} cy={y} r={8 * px} fill={act ? ACTIVE : '#fff'} stroke={act ? ACTIVE : COLOR} strokeOpacity={act ? 1 : 0.7} strokeWidth={px} />
        <text x={x} y={y} dy={3.6 * px} textAnchor="middle" fontSize={10 * px} fontWeight={600} fill={act ? '#fff' : COLOR} style={{ fontFamily: 'Inter, sans-serif' }}>{n}</text>
      </g>
    );
  };

  return (
    <svg className="assist-layer" style={style} width={width} height={height} viewBox={viewBox} aria-hidden="true">
      {assistants.map((as, i) => {
        const sel = as.id === selectedId && editing;
        const act = as.id === activeId;
        const stroke = act ? ACTIVE : COLOR;
        return (
          <g key={as.id}>
            {shape(as, { stroke, width: act || sel ? 1.6 : 1, opacity: act ? 0.9 : sel ? 0.9 : 0.4, dash: act || sel ? undefined : `${6 * px} ${4 * px}` })}
            {editing && shape(as, { stroke: '#000', width: 12, opacity: 0, hit: true })}
            {kindMark(as, stroke, act ? 0.9 : 0.5)}
            {/* The two points that define it, while editing. */}
            {editing && (['a', 'b'] as const).map((w) => (
              <circle
                key={w}
                data-assist-handle={as.id}
                data-which={w}
                cx={as[w].x}
                cy={as[w].y}
                r={(sel ? 6 : 5) * px}
                fill={w === 'a' && (!isStraight(as) || as.kind === 'vanishing') ? COLOR : '#fff'}
                stroke={COLOR}
                strokeWidth={1.5 * px}
                style={{ pointerEvents: 'all', cursor: 'grab' }}
              />
            ))}
            {i < 9 && badge(as, i + 1, act)}
          </g>
        );
      })}
      {preview && shape(preview, { stroke: ACTIVE, width: 1, opacity: 0.55, dash: `${3 * px} ${3 * px}` })}
      {following && shape(following, { stroke: ACTIVE, width: 1.8, opacity: 0.95 })}
      {draft && (
        <g>
          {shape(draft, { stroke: COLOR, width: 1.6, opacity: 0.9 })}
          {kindMark(draft, COLOR, 0.9)}
          {!isStraight(draft) && <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} stroke={COLOR} strokeOpacity={0.6} strokeWidth={px} strokeDasharray={`${4 * px} ${3 * px}`} />}
          <circle cx={draft.a.x} cy={draft.a.y} r={4 * px} fill={COLOR} />
          <circle cx={draft.b.x} cy={draft.b.y} r={4 * px} fill="#fff" stroke={COLOR} strokeWidth={1.5 * px} />
        </g>
      )}
    </svg>
  );
}
