// The Motion pencil (⇧N): draw how the selected layers move. While you draw, the playhead runs
// (× Speed) and the layers follow the pen live (raw keys, one per frame); when you let go the
// stroke is fitted into a motion path with the drawn timing (core/motionSketch.ts). One undo
// step. Drawing past the end makes the animation longer.

import { useRef, useState } from 'react';
import { curveTolerance } from '../core/curveFit';
import type { Mat2D } from '../core/drawList';
import { resolveProps } from '../core/interpolate';
import { invert } from '../core/meshGroup';
import { rawPath, sketchKeys, sketchPath, writeSketch } from '../core/motionSketch';
import type { SketchOptions, SketchPoint, SketchSample, SketchTarget } from '../core/motionSketch';
import { parentMatrix } from '../core/rigSpace';
import { findNode } from '../core/tree';
import type { Keyframe, Project, Vec } from '../core/types';
import { beginGesture, edit, getState, setUi, showToast, undo, useEditor } from '../state/store';
import type { ToolOptions } from '../state/store';

/** The bar's settings with their defaults. */
export function motionOptions(o: ToolOptions) {
  return {
    smoothing: o.motionSmoothing ?? 50,
    timing: o.motionTiming ?? 'drawn',
    speed: o.motionSpeed ?? 1,
    startOnMove: o.motionStartOnMove ?? true,
    turn: !!o.motionTurn,
    loop: !!o.motionLoop,
    gap: o.motionGap ?? 0,
  };
}

/** Layers the Motion pencil moves: the selection, without locked or hidden ones. */
export function motionTargets(s = getState()): string[] {
  return s.selectedIds.filter((id) => { const n = findNode(s.project.nodes, id); return !!n && !n.locked && !n.hidden; });
}

interface Target extends SketchTarget { id: string; delay: number; orig: { x?: Keyframe[]; y?: Keyframe[] } }

/** A longer animation is rounded up to a tenth of a second (4.4 s, not 4.3667 s). */
const ceilTenth = (t: number) => Math.ceil(t * 10 - 1e-6) / 10;

export function MotionSketchOverlay() {
  const { tool } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const [trail, setTrail] = useState<Vec[] | null>(null);
  if (tool !== 'motion') return null;

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const st = getState();
    const ids = motionTargets(st);
    if (!ids.length) { showToast('Select what should move, then draw its path'); return; }
    const artEl = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const ctm = artEl?.getScreenCTM();
    if (!ctm) return;
    const m: Mat2D = [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f];
    const inv = invert(m);
    const toArt = (x: number, y: number): Vec => ({ x: inv[0] * x + inv[2] * y + inv[4], y: inv[1] * x + inv[3] * y + inv[5] });
    const unit = 1 / Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c) || 1);
    const box = ref.current!.getBoundingClientRect();
    const o = motionOptions(st.toolOptions);
    const opts: SketchOptions = { tol: curveTolerance(o.smoothing) * unit, unit, speed: o.speed, timing: o.timing, startOnMove: o.startOnMove, loop: o.loop };
    const t0 = st.time;
    const before: Project = st.project;
    const targets: Target[] = ids.map((id, i) => {
      const n = findNode(before.nodes, id)!;
      const p = resolveProps(n, t0);
      const pm = invert(parentMatrix(before.nodes, id, t0));
      return { id, start: { x: p.x, y: p.y }, toParent: [pm[0], pm[1], pm[2], pm[3]], delay: i * o.gap, orig: { x: n.tracks.x, y: n.tracks.y } };
    });
    const origin = toArt(e.clientX, e.clientY);
    const pressAt = e.timeStamp;
    const samples: SketchSample[] = [{ ...origin, t: 0 }];
    const screen: Vec[] = [{ x: e.clientX - box.left, y: e.clientY - box.top }];
    let began = false, clockAt: number | null = o.startOnMove ? null : pressAt, raf = 0, last = origin, stillAt = pressAt;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    setTrail(screen.slice());

    /** Writes `path` (artboard, from 0) on every target, the duration grown to fit. */
    const write = (path: SketchPoint[]) => {
      const end = path.length ? path[path.length - 1].t : 0;
      edit((p) => {
        for (const tg of targets) {
          const n = findNode(p.nodes, tg.id);
          if (!n) continue;
          for (const prop of ['x', 'y'] as const) { const k = tg.orig[prop]; if (k) n.tracks[prop] = structuredClone(k); else delete n.tracks[prop]; }
          if (path.length < 2) continue;
          const keys = sketchKeys(path, origin, tg, t0 + tg.delay);
          // One after another: wait on the start until it's this layer's turn.
          if (tg.delay > 0) {
            const hold = sketchKeys([{ ...path[0], t: -tg.delay, easing: 'linear' }], origin, tg, t0 + tg.delay);
            keys.x.unshift(hold.x[0]); keys.y.unshift(hold.y[0]);
          }
          writeSketch(n, keys, t0, t0 + tg.delay + end);
          if (o.turn) n.autoOrient = true;
        }
        const need = t0 + end + (targets.length ? targets[targets.length - 1].delay : 0);
        if (need > before.duration + 1e-6) p.duration = ceilTenth(need);
      }, { history: false, only: ids });
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (clockAt === null) return;
      const now = performance.now();
      const t = t0 + ((now - clockAt) / 1000) * o.speed;
      write(rawPath([...samples, { ...last, t: (now - pressAt) / 1000 }], opts));
      setUi({ time: t });
    };

    const move = (ev: PointerEvent) => {
      const evs = ev.getCoalescedEvents?.() ?? [];
      for (const q of evs.length ? evs : [ev]) {
        const a = toArt(q.clientX, q.clientY);
        const t = (q.timeStamp - pressAt) / 1000;
        if (t < samples[samples.length - 1].t) continue;
        samples.push({ ...a, t });
        screen.push({ x: q.clientX - box.left, y: q.clientY - box.top });
        last = a;
        if (clockAt === null) {
          const d = Math.hypot(a.x - origin.x, a.y - origin.y) / unit;
          // Still on the first spot: the clock starts from here once the pen moves.
          if (d < 0.25) stillAt = q.timeStamp;
          else if (d > 2) clockAt = stillAt;
        }
      }
      if (!began && clockAt !== null) {
        began = true;
        beginGesture('Motion pencil');
        setUi({ playing: false });
        raf = requestAnimationFrame(tick);
      }
      setTrail(screen.slice());
    };

    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf);
      setTrail(null);
      if (!began) return;
      samples.push({ ...last, t: Math.max(samples[samples.length - 1].t, (ev.timeStamp - pressAt) / 1000) });
      const path = sketchPath(samples, opts);
      if (path.length < 2) { undo(); setUi({ time: t0 }); return; }
      write(path);
      setUi({ time: t0 });
      const grown = getState().project.duration - before.duration;
      if (grown > 1e-6) showToast(`Made the animation ${Math.round(grown * 10) / 10} s longer`);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  return (
    <div ref={ref} className="motion-sketch-layer" onPointerDown={onDown}>
      {trail && trail.length > 1 && (
        <svg className="motion-sketch-svg" aria-hidden="true">
          <polyline className="motion-sketch-trail" points={trail.map((p) => `${p.x},${p.y}`).join(' ')} />
        </svg>
      )}
    </div>
  );
}
