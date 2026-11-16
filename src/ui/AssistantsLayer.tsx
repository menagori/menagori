// Drawing assistants on the canvas: infinite rulers and circles. Drawn in their own SVG on top of
// the artboard (same position, size and rotation) so rulers run past the artboard's edges.
// Editor-only: never part of the scene or of exports.

import type { CSSProperties } from 'react';
import { radiusOf } from '../core/assistants';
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
  activeId: string | null;
  style: CSSProperties;
  width: number;
  height: number;
  viewBox: string;
}

export function AssistantsLayer({ assistants, draft, px, reach, editing, selectedId, activeId, style, width, height, viewBox }: Props) {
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
    if (as.kind === 'circle') return <circle cx={as.a.x} cy={as.a.y} r={radiusOf(as)} {...common} />;
    const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y;
    const l = Math.hypot(dx, dy) || 1;
    const ux = (dx / l) * reach, uy = (dy / l) * reach;
    return <line x1={as.a.x - ux} y1={as.a.y - uy} x2={as.a.x + ux} y2={as.a.y + uy} {...common} />;
  };

  return (
    <svg className="assist-layer" style={style} width={width} height={height} viewBox={viewBox} aria-hidden="true">
      {assistants.map((as) => {
        const sel = as.id === selectedId && editing;
        const act = as.id === activeId;
        return (
          <g key={as.id}>
            {shape(as, { stroke: act ? ACTIVE : COLOR, width: act || sel ? 1.6 : 1, opacity: act ? 0.95 : sel ? 0.9 : 0.5, dash: act || sel ? undefined : `${6 * px} ${4 * px}` })}
            {editing && shape(as, { stroke: '#000', width: 12, opacity: 0, hit: true })}
            {/* The two points that define it: dots while editing, faint marks otherwise. */}
            {editing
              ? (['a', 'b'] as const).map((w) => (
                <circle
                  key={w}
                  data-assist-handle={as.id}
                  data-which={w}
                  cx={as[w].x}
                  cy={as[w].y}
                  r={(sel ? 6 : 5) * px}
                  fill={w === 'a' && as.kind === 'circle' ? COLOR : '#fff'}
                  stroke={COLOR}
                  strokeWidth={1.5 * px}
                  style={{ pointerEvents: 'all', cursor: 'grab' }}
                />
              ))
              : as.kind === 'circle' && <path d={`M${as.a.x - 4 * px} ${as.a.y}h${8 * px}M${as.a.x} ${as.a.y - 4 * px}v${8 * px}`} stroke={COLOR} strokeOpacity={0.5} strokeWidth={px} />}
          </g>
        );
      })}
      {draft && (
        <g>
          {shape(draft, { stroke: COLOR, width: 1.6, opacity: 0.9 })}
          {draft.kind === 'circle' && <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} stroke={COLOR} strokeOpacity={0.6} strokeWidth={px} strokeDasharray={`${4 * px} ${3 * px}`} />}
          <circle cx={draft.a.x} cy={draft.a.y} r={4 * px} fill={COLOR} />
          <circle cx={draft.b.x} cy={draft.b.y} r={4 * px} fill="#fff" stroke={COLOR} strokeWidth={1.5 * px} />
        </g>
      )}
    </svg>
  );
}
