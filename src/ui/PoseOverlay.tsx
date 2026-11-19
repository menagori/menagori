// The skeleton of every rig (nested groups with pivots), and posing it with the Pose tool (J):
// - drag a hand or foot (the round handle at a bone's end): the limb turns to reach (IK);
//   Shift: only that bone turns;
// - drag a bone: it turns round its pivot (Shift: 15° steps);
// - drag a joint: the bone above it is pulled there (dragging the elbow moves the upper arm);
//   the rig's root moves the whole figure; a click selects the bone (Properties → Joint);
// - the selected bone shows how far it may turn (a wedge): drag its ends to change the limits.
// With the View menu's "Skeleton" the bones show (without handles) while using other tools.

import { useLayoutEffect, useRef, useState } from 'react';
import type { Mat2D } from '../core/drawList';
import { bonesOf, isHub, rigPose } from '../core/rig';
import type { Bone, BonePose } from '../core/rig';
import type { Vec } from '../core/types';
import { aimBone, moveRig, pullBone, rigPosition, setJoint } from '../state/pose';
import { beginGesture, getState, setUi, useEditor } from '../state/store';

const HANDLE = 6;

export function PoseOverlay() {
  const { project, time, tool, view, canvasPrefs, selectedId, playing } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<Mat2D | null>(null);
  const active = tool === 'pose';
  const shown = active || !!canvasPrefs.skeleton;
  useLayoutEffect(() => {
    if (!shown) { setM(null); return; }
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = art?.getScreenCTM(), box = ref.current?.getBoundingClientRect();
    if (!ctm || !box) { setM(null); return; }
    setM([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - box.left, ctm.f - box.top]);
  }, [shown, project, view, time]);
  if (!shown) return null;

  const bones = bonesOf(project.nodes);
  const pose = m ? rigPose(project, bones, time) : new Map<string, BonePose>();
  const scr = (p: Vec) => ({ x: m![0] * p.x + m![2] * p.y + m![4], y: m![1] * p.x + m![3] * p.y + m![5] });
  /** Screen point → artboard. */
  const art = (x: number, y: number): Vec => {
    const [a, b, c, d, e, f] = m!, det = a * d - b * c || 1e-12;
    return { x: (d * (x - e) - c * (y - f)) / det, y: (-b * (x - e) + a * (y - f)) / det };
  };
  const local = (ev: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(); return art(ev.clientX - r.left, ev.clientY - r.top); };

  /** One drag: began on the first move (one undo step), `click` when it never moved. */
  const drag = (e: React.PointerEvent, onMove: (p: Vec, ev: PointerEvent) => void, click?: () => void) => {
    if (!active || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY;
    let began = false;
    const mv = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      if (!began) { beginGesture(); began = true; setUi({ playing: false }); }
      onMove(local(ev), ev);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); if (!began) click?.(); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  const select = (id: string) => setUi({ selectedId: id, selectedIds: [id] });

  const onJoint = (e: React.PointerEvent, b: Bone) => {
    const parent = b.parent ? bones.get(b.parent)! : null;
    if (!parent) {
      // The rig's root: moves the whole figure.
      const from = rigPosition(b.id), start = local(e);
      if (!from) return;
      drag(e, (p) => moveRig(b.id, from, p.x - start.x, p.y - start.y, false), () => select(b.id));
    } else if (isHub(parent)) drag(e, (p, ev) => aimBone(parent.id, p, ev.shiftKey, false), () => select(b.id));
    else drag(e, (p) => pullBone(parent.id, p, false), () => select(b.id));
  };
  const onTip = (e: React.PointerEvent, b: Bone) => drag(e, (p, ev) => (ev.shiftKey ? aimBone(b.id, p, false, false) : pullBone(b.id, p, false)), () => select(b.id));
  const onBone = (e: React.PointerEvent, b: Bone) => drag(e, (p, ev) => aimBone(b.id, p, ev.shiftKey, false), () => select(b.id));

  const items: React.ReactNode[] = [];
  const handles: React.ReactNode[] = [];
  let wedge: React.ReactNode = null;
  if (m && !(playing && !active)) {
    for (const b of bones.values()) {
      const q = pose.get(b.id);
      if (!q) continue;
      const P = scr(q.pivot), sel = b.id === selectedId;
      if (q.tip) {
        const T = scr(q.tip), len = Math.hypot(T.x - P.x, T.y - P.y);
        if (len > 2) {
          const ux = (T.x - P.x) / len, uy = (T.y - P.y) / len, w = Math.min(9, Math.max(3, len * 0.12));
          const mid = { x: P.x + ux * Math.min(len * 0.2, 18), y: P.y + uy * Math.min(len * 0.2, 18) };
          const d = `M${P.x} ${P.y}L${mid.x - uy * w} ${mid.y + ux * w}L${T.x} ${T.y}L${mid.x + uy * w} ${mid.y - ux * w}Z`;
          items.push(<path key={`b${b.id}`} className={`pose-bone${sel ? ' selected' : ''}`} d={d} onPointerDown={(e) => onBone(e, b)}><title>{`${b.node.name}: drag to turn it (Shift: 15° steps)`}</title></path>);
        }
        if (!b.children.length) handles.push(
          <circle key={`t${b.id}`} className="pose-tip" cx={T.x} cy={T.y} r={HANDLE} onPointerDown={(e) => onTip(e, b)}><title>{`End of ${b.node.name}: drag it and the limb follows (Shift: only this bone turns)`}</title></circle>,
        );
      }
      handles.push(
        <circle key={`j${b.id}`} className={`pose-joint${isHub(b) ? ' hub' : ''}${!b.parent ? ' root' : ''}${sel ? ' selected' : ''}`} cx={P.x} cy={P.y} r={isHub(b) || !b.parent ? HANDLE + 2 : HANDLE - 1} onPointerDown={(e) => onJoint(e, b)}>
          <title>{!b.parent ? `${b.node.name}: drag to move the whole figure · click: select` : `${b.node.name}: click to select (Properties → Joint) · drag to pull the bone above`}</title>
        </circle>,
      );
      if (sel && active && q.tip) wedge = limitWedge(b, q, P, scr);
    }
  }
  return (
    <div ref={ref} className={`pose-layer${active ? ' active' : ''}`} onPointerDown={(e) => { if (active && e.button === 0 && e.target === e.currentTarget) setUi({ selectedId: null, selectedIds: [] }); }}>
      <svg className="pose-svg" aria-hidden="true">
        {items}
        {wedge}
        {handles}
      </svg>
    </div>
  );

  /** How far the selected bone may turn: an arc from its smallest to its largest Rotation, ends draggable. */
  function limitWedge(b: Bone, q: BonePose, P: Vec, toScreen: (p: Vec) => Vec): React.ReactNode {
    const j = b.node.joint;
    if (j?.min === undefined && j?.max === undefined) return null;
    const T = toScreen(q.tip!);
    const now = Math.atan2(T.y - P.y, T.x - P.x);
    // Screen angle of the bone at a Rotation value (screen and artboard turn the same way here).
    const at = (r: number) => now + ((r - q.rotation) * Math.PI) / 180;
    const R = 34, pt = (a: number) => ({ x: P.x + R * Math.cos(a), y: P.y + R * Math.sin(a) });
    const lo = j.min ?? q.rotation, hi = j.max ?? q.rotation;
    const a0 = at(lo), a1 = at(hi), s = pt(a0), e = pt(a1);
    const large = hi - lo > 180 ? 1 : 0;
    const end = (which: 'min' | 'max', a: number) => {
      const h = pt(a);
      return (
        <circle key={which} className="pose-limit-end" cx={h.x} cy={h.y} r={5}
          onPointerDown={(ev) => drag(ev, (p) => {
            const S = toScreen(p), turn = ((Math.atan2(S.y - P.y, S.x - P.x) - now) * 180) / Math.PI;
            const r = Math.round(q.rotation + (((turn + 540) % 360) - 180));
            setJoint(b.id, { [which]: r }, false);
          })}>
          <title>{which === 'min' ? `Turns at least to ${Math.round(lo)}°: drag` : `Turns at most to ${Math.round(hi)}°: drag`}</title>
        </circle>
      );
    };
    return (
      <g className="pose-limits">
        <path className="pose-wedge" d={`M${P.x} ${P.y}L${s.x} ${s.y}A${R} ${R} 0 ${large} 1 ${e.x} ${e.y}Z`} />
        {j.min !== undefined && end('min', a0)}
        {j.max !== undefined && end('max', a1)}
      </g>
    );
  }
}

/** Only for the hint in the tool bar: is there a rig at all? */
export const hasRig = () => bonesOf(getState().project.nodes).size > 0;
