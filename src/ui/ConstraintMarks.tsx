// Marks for constraints on the canvas (docs/rigging.md → Constraints):
// - a pin: a small pushpin where the hand or foot stays, while the playhead is inside its range
//   (shown with the Pose tool, the Skeleton view, or when the pinned bone is selected);
// - Look at a spot: a target mark at the spot, drag it to move the spot (shown with the Pose
//   tool or when the layer that looks is selected). One drag is one undo step.

import { useLayoutEffect, useRef, useState } from 'react';
import type { Mat2D } from '../core/drawList';
import { lookAtSettings, pinSettings } from '../core/constraints';
import { bonesOf, rigPose } from '../core/rig';
import type { Vec } from '../core/types';
import { setConstraint } from '../state/constraints';
import { beginGesture, setUi, useEditor } from '../state/store';

export function ConstraintMarks() {
  const { project, time, tool, view, canvasPrefs, selectedIds, playing } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<Mat2D | null>(null);
  const gens = (project.generators ?? []).filter((g) => !g.off && (g.kind === 'pin' || (g.kind === 'lookAt' && !!lookAtSettings(g).point)));
  const posing = tool === 'pose' || !!canvasPrefs.skeleton;
  const shownFor = gens.filter((g) => posing || selectedIds.includes(g.kind === 'pin' ? pinSettings(g).bone : lookAtSettings(g).layer));
  const shown = shownFor.length > 0 && !playing;
  useLayoutEffect(() => {
    if (!shown) { setM(null); return; }
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = art?.getScreenCTM(), box = ref.current?.getBoundingClientRect();
    if (!ctm || !box) { setM(null); return; }
    setM([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]);
  }, [shown, project, view, time]);
  if (!shown) return null;

  const scr = (p: Vec) => ({ x: m![0] * p.x + m![2] * p.y + m![4], y: m![1] * p.x + m![3] * p.y + m![5] });
  const toArt = (cx: number, cy: number): Vec => {
    const r = ref.current!.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    const [a, b, c, d, e, f] = m!, det = a * d - b * c || 1e-12;
    return { x: (d * (x - e) - c * (y - f)) / det, y: (-b * (x - e) + a * (y - f)) / det };
  };

  const marks: React.ReactNode[] = [];
  if (m) {
    const bones = bonesOf(project.nodes);
    for (const g of shownFor) {
      if (g.kind === 'pin') {
        if (time < g.from - 1e-6 || time > g.to + 1e-6) continue;
        const spot = rigPose(project, bones, g.from).get(pinSettings(g).bone)?.tip;
        if (!spot) continue;
        const S = scr(spot);
        marks.push(
          <g key={g.id} className="pin-mark" transform={`translate(${S.x} ${S.y})`}>
            <title>{`Stays on the spot from ${g.from.toFixed(2)} to ${g.to.toFixed(2)} s (Properties → Constraints, or drag its bar in the timeline)`}</title>
            <path d="M0 0L-3 -9" />
            <circle cx={-4} cy={-12} r={4.5} />
          </g>,
        );
      } else {
        const s = lookAtSettings(g), S = scr(s.point!);
        const onDown = (e: React.PointerEvent) => {
          if (e.button !== 0) return;
          e.stopPropagation(); e.preventDefault();
          const el = e.currentTarget as SVGElement;
          el.setPointerCapture(e.pointerId);
          let began = false;
          const mv = (ev: PointerEvent) => {
            if (!began) { beginGesture('Moved the spot it faces'); began = true; setUi({ playing: false }); }
            const p = toArt(ev.clientX, ev.clientY);
            setConstraint(g.id, { settings: { point: { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 } } }, false);
          };
          const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
          el.addEventListener('pointermove', mv);
          el.addEventListener('pointerup', up);
        };
        marks.push(
          <g key={g.id} className="look-mark" transform={`translate(${S.x} ${S.y})`} onPointerDown={onDown}>
            <title>The spot it keeps facing: drag to move it</title>
            <circle r={9} className="look-hit" />
            <circle r={6} />
            <path d="M-11 0H-4M4 0H11M0 -11V-4M0 4V11" />
          </g>,
        );
      }
    }
  }
  return (
    <div ref={ref} className="constraint-marks" aria-hidden="true">
      <svg className="pose-svg">{marks}</svg>
    </div>
  );
}
