// The Motion pencil (⇧N): draw how the selected layers move. While you draw, the playhead runs
// (× Speed) and the layers follow the pen live (raw keys, one per frame); when you let go the
// stroke is fitted into a motion path with the drawn timing (core/motionSketch.ts). One undo
// step. Drawing past the end makes the animation longer.
// With a pen, its pressure can set Size or Opacity and its lean can turn the layers. *Record*
// set to Turn, Size or Opacity records that value instead of a path: drag up for more.

import { useRef, useState } from 'react';
import { curveTolerance } from '../core/curveFit';
import type { Mat2D } from '../core/drawList';
import { resolveProps } from '../core/interpolate';
import { invert } from '../core/meshGroup';
import { clockStart, keysVary, pressureValue, rawPath, sketchKeys, sketchPath, tiltAngle, tiltTurns, valueCloseness, valueKeys, writeSketch, writeTrack } from '../core/motionSketch';
import type { SketchOptions, SketchPoint, SketchSample, SketchTarget, ValueSample } from '../core/motionSketch';
import { parentMatrix } from '../core/rigSpace';
import { findNode } from '../core/tree';
import type { Keyframe, Project, PropName, Vec } from '../core/types';
import { beginGesture, edit, getState, setUi, showToast, undo, useEditor } from '../state/store';
import type { ToolOptions } from '../state/store';

export type MotionRecord = 'path' | 'rotation' | 'scale' | 'opacity';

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
    record: (o.motionRecord ?? 'path') as MotionRecord,
    pressure: o.motionPressure ?? 'none',
    tilt: !!o.motionTilt,
  };
}

/** Layers the Motion pencil moves: the selection, without locked or hidden ones. */
export function motionTargets(s = getState()): string[] {
  return s.selectedIds.filter((id) => { const n = findNode(s.project.nodes, id); return !!n && !n.locked && !n.hidden; });
}

/** Record a value: how much one screen pixel up changes it. */
const PER_PX: Record<Exclude<MotionRecord, 'path'>, number> = { rotation: 1, scale: 0.005, opacity: 0.005 };
const clampValue = (prop: PropName, v: number) => (prop === 'opacity' ? Math.max(0, Math.min(1, v)) : prop === 'scale' ? Math.max(0.01, v) : v);
/** A recorded value that changes less than this changes nothing (a mouse's pressure, an upright pen). */
const VARY: Partial<Record<PropName, number>> = { rotation: 0.5, scale: 0.005, opacity: 0.005 };

interface Target extends SketchTarget { id: string; delay: number; base: Partial<Record<PropName, number>>; orig: Partial<Record<PropName, Keyframe[] | undefined>> }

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
    const pen = e.pointerType === 'pen';
    // What this stroke writes: the path (with pressure / tilt from a pen), or one value.
    const valueProp: PropName | null = o.record === 'path' ? null : o.record;
    const pressureProp: 'scale' | 'opacity' | null = !valueProp && pen && o.pressure !== 'none' ? o.pressure : null;
    const tiltOn = !valueProp && pen && o.tilt;
    const props: PropName[] = valueProp ? [valueProp] : ['x', 'y', ...(pressureProp ? [pressureProp] : []), ...(tiltOn ? ['rotation' as const] : [])];
    const t0 = st.time, fps = st.project.fps;
    const before: Project = st.project;
    const targets: Target[] = ids.map((id, i) => {
      const n = findNode(before.nodes, id)!;
      const p = resolveProps(n, t0);
      const pm = invert(parentMatrix(before.nodes, id, t0));
      return {
        id, start: { x: p.x, y: p.y }, toParent: [pm[0], pm[1], pm[2], pm[3]], delay: i * o.gap,
        base: { rotation: p.rotation, scale: p.scale, opacity: p.opacity },
        orig: Object.fromEntries(props.map((q) => [q, n.tracks[q]])),
      };
    });
    const origin = toArt(e.clientX, e.clientY);
    const pressAt = e.timeStamp;
    const sampleOf = (q: PointerEvent | React.PointerEvent, a: Vec, t: number): SketchSample => {
      const s: SketchSample = { ...a, t };
      if (pen) { s.p = q.pressure; const tl = tiltAngle(q.tiltX, q.tiltY); if (tl !== null) s.tilt = tl; }
      return s;
    };
    const samples: SketchSample[] = [sampleOf(e, origin, 0)];
    const screen: Vec[] = [{ x: e.clientX - box.left, y: e.clientY - box.top }];
    let began = false, clockAt: number | null = o.startOnMove ? null : pressAt, raf = 0, stillAt = pressAt;
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer knows: the drag still works over the canvas */ }
    setTrail(screen.slice());

    /** One target's value samples for `prop` (Record a value: up is more; pressure; tilt). */
    const valuesFor = (tg: Target, prop: PropName, list: SketchSample[]): ValueSample[] => {
      const base = tg.base[prop] ?? 0;
      if (prop === valueProp) {
        // Screen pixels up from the press, whatever the zoom: art units back to screen.
        const per = PER_PX[valueProp as Exclude<MotionRecord, 'path'>];
        return list.map((s) => ({ t: s.t, v: clampValue(prop, base + ((origin.y - s.y) / unit) * per) }));
      }
      if (prop === 'rotation') return tiltTurns(list, base);
      return list.map((s) => ({ t: s.t, v: pressureValue(prop as 'scale' | 'opacity', s.p ?? 0.5, base) }));
    };

    /** Writes the stroke so far (`final`: fitted) on every target, the duration grown to fit. */
    const write = (list: SketchSample[], final: boolean): boolean => {
      const start = clockStart(list, opts);
      if (start === null) return false;
      const path: SketchPoint[] | null = valueProp ? null : final ? sketchPath(list, opts) : rawPath(list, opts);
      if (path && path.length < 2) return false;
      let end = path ? path[path.length - 1].t : (list[list.length - 1].t - start) * o.speed;
      let wrote = false;
      edit((p) => {
        for (const tg of targets) {
          const n = findNode(p.nodes, tg.id);
          if (!n) continue;
          for (const prop of props) { const k = tg.orig[prop]; if (k) n.tracks[prop] = structuredClone(k); else delete n.tracks[prop]; }
          const from = t0, to = t0 + tg.delay + end;
          if (path) {
            const keys = sketchKeys(path, origin, tg, t0 + tg.delay);
            // One after another: wait on the start until it's this layer's turn.
            if (tg.delay > 0) {
              const hold = sketchKeys([{ ...path[0], t: -tg.delay, easing: 'linear' }], origin, tg, t0 + tg.delay);
              keys.x.unshift(hold.x[0]); keys.y.unshift(hold.y[0]);
            }
            writeSketch(n, keys, from, to);
            if (o.turn) n.autoOrient = true;
          }
          for (const prop of props) {
            if (prop === 'x' || prop === 'y') continue;
            const keys = valueKeys(valuesFor(tg, prop, list), start, o.speed, t0 + tg.delay, prop, fps, final ? { within: valueCloseness(o.smoothing) } : null);
            if (!keys.length) continue;
            // A mouse's pressure or an upright pen changes nothing: leave the track alone.
            if (prop !== valueProp && !keysVary(keys, VARY[prop] ?? 1e-3)) continue;
            const last = keys[keys.length - 1].time;
            writeTrack(n, prop, keys, from, Math.max(to, last));
            end = Math.max(end, last - t0 - tg.delay);
          }
          wrote = true;
        }
        const need = t0 + end + (targets.length ? targets[targets.length - 1].delay : 0);
        if (need > before.duration + 1e-6) p.duration = ceilTenth(need);
      }, { history: false, only: ids });
      return wrote;
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (clockAt === null) return;
      const now = performance.now();
      const t = t0 + ((now - clockAt) / 1000) * o.speed;
      const last = samples[samples.length - 1];
      write([...samples, { ...last, t: (now - pressAt) / 1000 }], false);
      setUi({ time: t });
    };

    const move = (ev: PointerEvent) => {
      const evs = ev.getCoalescedEvents?.() ?? [];
      for (const q of evs.length ? evs : [ev]) {
        const a = toArt(q.clientX, q.clientY);
        const t = (q.timeStamp - pressAt) / 1000;
        if (t < samples[samples.length - 1].t) continue;
        samples.push(sampleOf(q, a, t));
        screen.push({ x: q.clientX - box.left, y: q.clientY - box.top });
        if (clockAt === null) {
          const d = Math.hypot(a.x - origin.x, a.y - origin.y) / unit;
          // Still on the first spot: the clock starts from here once the pen moves.
          if (d < 0.25) stillAt = q.timeStamp;
          else if (d > 2) clockAt = stillAt;
        }
      }
      if (!began && clockAt !== null) {
        began = true;
        beginGesture(valueProp ? 'Motion pencil: recorded a value' : 'Motion pencil');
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
      const last = samples[samples.length - 1];
      samples.push({ ...last, t: Math.max(last.t, (ev.timeStamp - pressAt) / 1000) });
      if (!write(samples, true)) { undo(); setUi({ time: t0 }); return; }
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
