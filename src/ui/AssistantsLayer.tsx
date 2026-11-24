// Drawing assistants on the canvas: infinite rulers, circles, parallel rulers, concentric
// circles and vanishing points (horizon plus a fan of rays), each with its number (keys 1–9 pick the active one). Drawn in their own SVG on top of
// the artboard (same position, size and rotation) so rulers run past the artboard's edges.
// Editor-only: never part of the scene or of exports.

import type { CSSProperties } from 'react';
import { isStraight, radiusOf } from '../core/assistants';
import type { Assistant, Mirror } from '../core/types';

const COLOR = '#7c3aed';
const ACTIVE = '#db2777';

interface Props {
  assistants: Assistant[];
  /** Mirror drawing (shown while it is on). */
  mirror: Mirror | null;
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

export function AssistantsLayer({ assistants, mirror, draft, px, reach, editing, selectedId, activeId, following, preview, style, width, height, viewBox }: Props) {
  if (!assistants.length && !draft && !mirror) return null;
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
      {mirror && <MirrorMark m={mirror} px={px} reach={reach} editing={editing} />}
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

const MIRROR = '#0d9488';

/**
 * The mirror: across a line, a long dashed line with ◁▷ marks; round a centre, a spoked star
 * (one spoke per copy). Its two points can be dragged in the Assistant tool.
 */
function MirrorMark({ m, px, reach, editing }: { m: Mirror; px: number; reach: number; editing: boolean }) {
  const dx = m.b.x - m.a.x, dy = m.b.y - m.a.y, l = Math.hypot(dx, dy) || 1;
  const ux = dx / l, uy = dy / l;
  const hit = editing ? { 'data-mirror': '', style: { pointerEvents: 'stroke' as const, cursor: 'move' } } : {};
  let body;
  if (m.copies >= 2) {
    const len = Math.max(l, 40 * px);
    const spokes = Array.from({ length: m.copies }, (_, k) => {
      const t = Math.atan2(uy, ux) + (k * 2 * Math.PI) / m.copies;
      return { x: m.a.x + Math.cos(t) * len, y: m.a.y + Math.sin(t) * len };
    });
    body = (
      <g fill="none" stroke={MIRROR}>
        {spokes.map((q, k) => <line key={k} x1={m.a.x} y1={m.a.y} x2={q.x} y2={q.y} strokeWidth={1.2 * px} strokeOpacity={k === 0 ? 0.9 : 0.5} strokeDasharray={`${6 * px} ${4 * px}`} />)}
        {editing && spokes.map((q, k) => <line key={`h${k}`} x1={m.a.x} y1={m.a.y} x2={q.x} y2={q.y} strokeWidth={12 * px} strokeOpacity={0} {...hit} />)}
      </g>
    );
  } else {
    const c = { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2 };
    const nx = -uy, ny = ux, s = 7 * px;
    // Two small triangles facing each other across the line.
    const tri = (k: 1 | -1) => `M${c.x + nx * k * 4 * px} ${c.y + ny * k * 4 * px}l${nx * k * s + ux * s * 0.7} ${ny * k * s + uy * s * 0.7}l${-ux * s * 1.4} ${-uy * s * 1.4}z`;
    body = (
      <g>
        <line x1={m.a.x - ux * reach} y1={m.a.y - uy * reach} x2={m.a.x + ux * reach} y2={m.a.y + uy * reach} stroke={MIRROR} strokeWidth={1.4 * px} strokeOpacity={0.85} strokeDasharray={`${10 * px} ${5 * px}`} />
        {editing && <line x1={m.a.x - ux * reach} y1={m.a.y - uy * reach} x2={m.a.x + ux * reach} y2={m.a.y + uy * reach} stroke="#000" strokeWidth={12 * px} strokeOpacity={0} {...hit} />}
        <path d={tri(1) + tri(-1)} fill={MIRROR} fillOpacity={0.8} />
      </g>
    );
  }
  return (
    <g className="mirror-mark">
      {body}
      {editing && (['a', 'b'] as const).map((w) => (
        <circle key={w} data-mirror-handle={w} cx={m[w].x} cy={m[w].y} r={5.5 * px} fill={w === 'a' && m.copies >= 2 ? MIRROR : '#fff'} stroke={MIRROR} strokeWidth={1.5 * px} style={{ pointerEvents: 'all', cursor: 'grab' }} />
      ))}
    </g>
  );
}
