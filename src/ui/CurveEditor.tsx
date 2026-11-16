import { EASING_BEZIERS } from '../core/easing';
import type { Bezier, EasingName } from '../core/types';
import { setSelectedKeysBezier } from '../state/actions';
import { beginGesture } from '../state/store';

const W = 236;
const H = 210;
const PAD_X = 18;
// Progress 0 sits at y = Y0, 1 at y = Y1. Room above and below for overshoot.
const Y0 = 165;
const Y1 = 85;

const toX = (x: number) => PAD_X + x * (W - PAD_X * 2);
const toY = (y: number) => Y0 + y * (Y1 - Y0);
const fromX = (px: number) => (px - PAD_X) / (W - PAD_X * 2);
const fromY = (py: number) => (py - Y0) / (Y1 - Y0);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The curve shown for an easing: its own bezier, or the closest bezier of a named easing. */
export function curveFor(easing: EasingName, bezier?: Bezier): Bezier | null {
  if (easing === 'custom') return bezier ?? [0.25, 0.1, 0.25, 1];
  if (easing === 'hold') return null;
  return EASING_BEZIERS[easing];
}

/**
 * Drag the two handles to shape the motion between this keyframe and the next.
 * Left to right is time; bottom to top is progress. Going above the top line overshoots.
 */
export function CurveEditor({ easing, bezier }: { easing: EasingName; bezier?: Bezier }) {
  const curve = curveFor(easing, bezier);

  const startDrag = (e: React.PointerEvent<SVGCircleElement>, which: 1 | 2) => {
    e.preventDefault();
    e.stopPropagation();
    const svg = (e.currentTarget.ownerSVGElement as SVGSVGElement);
    const base: Bezier = curve ? [...curve] as Bezier : [0.25, 0.1, 0.25, 1];
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const py = ((ev.clientY - r.top) / r.height) * H;
      const x = r2(Math.min(1, Math.max(0, fromX(px))));
      const y = r2(Math.min(2, Math.max(-1, fromY(py))));
      const next: Bezier = which === 1 ? [x, y, base[2], base[3]] : [base[0], base[1], x, y];
      base.splice(0, 4, ...next);
      setSelectedKeysBezier(next, false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  return (
    <div className="curve-editor">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={curve ? `Easing curve cubic-bezier(${curve.join(', ')})` : 'Hold: the value jumps at the next keyframe'}>
        <rect x={toX(0)} y={toY(1)} width={toX(1) - toX(0)} height={toY(0) - toY(1)} className="ce-area" />
        <line x1={toX(0)} y1={toY(0)} x2={toX(1)} y2={toY(0)} className="ce-grid" />
        <line x1={toX(0)} y1={toY(1)} x2={toX(1)} y2={toY(1)} className="ce-grid" />
        {curve ? (
          <>
            <line x1={toX(0)} y1={toY(0)} x2={toX(curve[0])} y2={toY(curve[1])} className="ce-arm" />
            <line x1={toX(1)} y1={toY(1)} x2={toX(curve[2])} y2={toY(curve[3])} className="ce-arm" />
            <path d={`M${toX(0)} ${toY(0)} C${toX(curve[0])} ${toY(curve[1])} ${toX(curve[2])} ${toY(curve[3])} ${toX(1)} ${toY(1)}`} className="ce-curve" />
            <circle cx={toX(curve[0])} cy={toY(curve[1])} r={7} className="ce-handle" onPointerDown={(e) => startDrag(e, 1)} />
            <circle cx={toX(curve[2])} cy={toY(curve[3])} r={7} className="ce-handle" onPointerDown={(e) => startDrag(e, 2)} />
          </>
        ) : (
          <path d={`M${toX(0)} ${toY(0)} H${toX(1)} V${toY(1)}`} className="ce-curve" />
        )}
        <circle cx={toX(0)} cy={toY(0)} r={3} className="ce-end" />
        <circle cx={toX(1)} cy={toY(1)} r={3} className="ce-end" />
      </svg>
      <div className="ce-caption">{curve ? `cubic-bezier(${curve.join(', ')})` : 'Hold: jumps at the next keyframe'}</div>
    </div>
  );
}
