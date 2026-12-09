import { dragThreshold } from './dragGuard';
import { generatorsOn, inputView } from '../core/generators';
import { useLayoutEffect, useRef, useState } from 'react';
import { animatedProps } from '../core/interpolate';
import { assignLanes, clipRange, clipRefs, liveEffects, looseKeyRange } from '../core/effects';
import { clampShift, keyRange } from '../core/shift';
import { flattenForPanel, lookupNode, walk } from '../core/tree';
import type { EffectClip, Generator, PropName, SceneNode } from '../core/types';
import { setConstraint } from '../state/constraints';
import { setLiveRange } from '../state/liveScripts';

/** Generators whose bar can be dragged (they have a stretch of time of their own). */
const RANGED_GENS = new Set<string>(['pin', 'lookAt', 'hold', 'script']);
import { PROP_LABELS } from '../core/types';
import { sameKey, timesOf } from '../core/multiKey';
import type { KeyRef } from '../core/multiKey';
import { playClip, updateClip, moveSelectedKeys, scaleSelectedKeys, selectEffect, selectNode, stretchSelected, toggleTimelineCollapsed, togglePlay, setPlayRangeEdge } from '../state/actions';
import { beginGesture, getState, setCanvasPrefs, setTime, setUi, useEditorPick } from '../state/store';
import { Icon, ICONS } from './Icon';
import { forceOf, kickTimes, physicsOf } from '../core/physics/settings';
import type { ForceSettings } from '../core/physics/settings';
import { forcePresetOf } from '../core/physics/presets';
import { setForce } from '../state/physics';
import { GraphRow } from './GraphEditor';

const NAME_W = 220;
const PAD = 16;
const SNAP_PX = 7;
/** An open property row's height (styles.css .tl-row). */
const SUB_ROW_H = 28;
/** Longer timelines draw only the rows in view (and this much more above and below, in px). */
const TL_WINDOW_FROM = 150;
const TL_MARGIN = 600;

/** A bar on a layer's row: one per effect, one for loose keyframes, one per generator; groups get one for everything inside. */
type Bar = { kind: 'effect' | 'loose' | 'group' | 'gen' | 'force'; range: [number, number]; clip?: EffectClip; label?: string; genKeys?: { time: number; id: string }[]; genPlace?: string; gen?: Generator; force?: ForceSettings; ticks?: number[] };
type RowInfo = { props: PropName[]; isGroup: boolean; bars: Bar[]; lanes: number[]; rowH: number };
/** Each row's bars and height, by the layer's object (at one zoom). */
const rowCache = new WeakMap<SceneNode, { pps: number; shown: SceneNode | undefined; gens: unknown; info: RowInfo }>();

/** Ruler label spacing: round seconds in seconds mode, round frame counts in frames mode. */
function pickStep(pxPerSec: number, fps: number, unit: 'seconds' | 'frames'): number {
  const steps = unit === 'frames'
    ? [1, 2, 5, 10, 15, 30, 60, 150, 300].map((f) => f / fps)
    : [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60];
  return steps.find((s) => s * pxPerSec >= 56) ?? steps[steps.length - 1];
}

export function Timeline() {
  const { project: shownProject, time, playing, loop, unit, expanded, collapsed, selectedId, selectedKeys, selectedEffect, timelineSnap, timelineZoom, timelineCollapsed, canvasPrefs, timelineMode, playRange, playSpeed, motionLasso } = useEditorPick(['project', 'time', 'playing', 'loop', 'unit', 'expanded', 'collapsed', 'selectedId', 'selectedKeys', 'selectedEffect', 'timelineSnap', 'timelineZoom', 'timelineCollapsed', 'canvasPrefs', 'timelineMode', 'playRange', 'playSpeed', 'motionLasso'] as const);
  // Driven tracks show the user's own keys (what dragging and editing change).
  const project = inputView(shownProject);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const selectedSet = new Set(selectedKeys.map((r) => r.keyId));
  const scrollRef = useRef<HTMLDivElement>(null);
  // Long timelines: which part of the layer rows is in view (px from the first row).
  const rowsTopRef = useRef<HTMLDivElement>(null);
  const [tlView, setTlView] = useState({ top: 0, height: 600 });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const read = () => {
      const rt = rowsTopRef.current;
      const top = rt ? el.getBoundingClientRect().top - rt.getBoundingClientRect().top : 0;
      setTlView((v) => (Math.abs(v.top - top) < 14 && v.height === el.clientHeight ? v : { top, height: el.clientHeight }));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', read); ro.disconnect(); };
  }, []);
  const [viewW, setViewW] = useState(900);
  const [viewH, setViewH] = useState(250);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { setViewW(el.clientWidth); setViewH(el.clientHeight); });
    ro.observe(el);
    setViewW(el.clientWidth);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const laneW = Math.max(200, (viewW - NAME_W - PAD * 2) * timelineZoom);
  const pps = laneW / project.duration;
  const xOf = (t: number) => t * pps;
  const fmtTime = (t: number) => (unit === 'frames' ? `${Math.round(t * project.fps)}` : `${t.toFixed(2)} s`);
  const totalText = unit === 'frames' ? `${Math.round(time * project.fps)} / ${Math.round(project.duration * project.fps)} f` : `${time.toFixed(2)} s / ${project.duration.toFixed(2)} s`;

  /** Time under the pointer, from any element inside a lane. */
  const timeFromEvent = (clientX: number, lane: HTMLElement) => {
    const r = lane.getBoundingClientRect();
    return Math.min(project.duration, Math.max(0, (clientX - r.left) / pps));
  };

  /** Ruler: click or drag to move the playhead. */
  const startScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = e.currentTarget;
    setUi({ playing: false });
    setTime(timeFromEvent(e.clientX, lane));
    lane.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setTime(timeFromEvent(ev.clientX, lane));
    const up = () => { lane.removeEventListener('pointermove', move); lane.removeEventListener('pointerup', up); };
    lane.addEventListener('pointermove', move);
    lane.addEventListener('pointerup', up);
  };

  /** Empty track space: a click moves the playhead, a drag draws a selection box. */
  const startLaneDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = e.currentTarget;
    const content = contentRef.current;
    if (!content) return;
    if (getState().tool === 'motiontool') { startTimeLasso(e, lane, content); return; }
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const initial = additive ? getState().selectedKeys : [];
    const sx = e.clientX;
    const sy = e.clientY;
    let boxing = false;
    lane.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!boxing && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      boxing = true;
      const x1 = Math.min(sx, ev.clientX), x2 = Math.max(sx, ev.clientX);
      const y1 = Math.min(sy, ev.clientY), y2 = Math.max(sy, ev.clientY);
      const c = content.getBoundingClientRect();
      setMarquee({ left: x1 - c.left, top: y1 - c.top, width: x2 - x1, height: y2 - y1 });
      const hits: KeyRef[] = [];
      content.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right >= x1 && r.left <= x2 && r.bottom >= y1 && r.top <= y2) {
          hits.push({ nodeId: el.dataset.node!, prop: el.dataset.prop as PropName, keyId: el.dataset.key! });
        }
      });
      const merged = [...initial];
      for (const h of hits) if (!merged.some((m) => sameKey(m, h))) merged.push(h);
      setUi({ selectedKeys: merged, playing: false });
    };
    const up = (ev: PointerEvent) => {
      lane.removeEventListener('pointermove', move);
      lane.removeEventListener('pointerup', up);
      setMarquee(null);
      if (!boxing) {
        setUi({ playing: false, ...(additive ? {} : { selectedKeys: [] }) });
        setTime(timeFromEvent(ev.clientX, lane));
      }
    };
    lane.addEventListener('pointermove', move);
    lane.addEventListener('pointerup', up);
  };

  /**
   * Motion tool: drag across layer rows and a stretch of time (the time lasso). Shift adds rows,
   * Alt takes rows away; a click lets go of it and moves the playhead. On release the Motion menu
   * opens beside it.
   */
  const startTimeLasso = (e: React.PointerEvent<HTMLDivElement>, lane: HTMLDivElement, content: HTMLDivElement) => {
    const s0 = getState();
    const mode = e.altKey ? 'sub' : e.shiftKey ? 'add' : 'new';
    const had = mode !== 'new' && s0.motionLasso ? s0.motionLasso : null;
    const sx = e.clientX, sy = e.clientY;
    const t0 = Number((Math.round(timeFromEvent(sx, lane) * s0.project.fps) / s0.project.fps).toFixed(6));
    let boxing = false;
    lane.setPointerCapture(e.pointerId);
    const rowsIn = (y1: number, y2: number) => {
      const ids: string[] = [];
      content.querySelectorAll<HTMLElement>('[data-row-node]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom > y1 && r.top < y2 && !ids.includes(el.dataset.rowNode!)) ids.push(el.dataset.rowNode!);
      });
      return ids;
    };
    // The lasso's ends are on frames (like the playhead).
    const fps = s0.project.fps;
    const onFrame = (t: number) => Number((Math.round(t * fps) / fps).toFixed(6));
    const lassoAt = (ev: PointerEvent) => {
      const t1 = onFrame(timeFromEvent(ev.clientX, lane));
      const ids = rowsIn(Math.min(sy, ev.clientY), Math.max(sy, ev.clientY));
      const from = had ? Math.min(had.from, t0, t1) : Math.min(t0, t1), to = had ? Math.max(had.to, t0, t1) : Math.max(t0, t1);
      const all = mode === 'sub' ? (had?.ids ?? []).filter((id) => !ids.includes(id)) : [...new Set([...(had?.ids ?? []), ...ids])];
      return { ids: all, from: mode === 'sub' && had ? had.from : from, to: mode === 'sub' && had ? had.to : to };
    };
    const move = (ev: PointerEvent) => {
      if (!boxing && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      boxing = true;
      setUi({ motionLasso: lassoAt(ev), motionMenu: null, motionPreview: null, playing: false });
    };
    const up = (ev: PointerEvent) => {
      lane.removeEventListener('pointermove', move);
      lane.removeEventListener('pointerup', up);
      if (!boxing) { setUi({ motionLasso: null, motionMenu: null, motionPreview: null, playing: false }); setTime(timeFromEvent(ev.clientX, lane)); return; }
      const l = lassoAt(ev);
      if (!l.ids.length || l.to - l.from < 1e-3) { setUi({ motionLasso: null, motionMenu: null }); return; }
      // The menu above the lasso's right end, kept on screen.
      const left = Math.min(window.innerWidth - 336, Math.max(8, Math.max(sx, ev.clientX) + 12));
      const top = Math.max(60, Math.min(sy, ev.clientY) - 440);
      setUi({ motionLasso: l, motionMenu: { left, top } });
    };
    lane.addEventListener('pointermove', move);
    lane.addEventListener('pointerup', up);
  };

  /** Times a drag can snap to: the playhead, start, end and every keyframe not being moved. */
  const snapTargets = (exclude: Set<string>): number[] => {
    const s = getState();
    const out = [s.time, 0, s.project.duration];
    walk(s.project.nodes, (n) => {
      for (const keys of Object.values(n.tracks)) for (const k of keys ?? []) if (!exclude.has(k.id)) out.push(k.time);
    });
    return out;
  };

  /** Nudges a time offset so one of the moving edges lands on a snap target. */
  /** A force point's bar: move when it acts, or one of its ends (snapped to frames). One undo step. */
  const startForceDrag = (e: React.PointerEvent, f: ForceSettings, what: 'move' | 'at' | 'until') => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    let began = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      const snap = (t: number) => Math.round(Math.max(0, Math.min(duration, t)) * fps) / fps;
      const dt = (ev.clientX - startX) / pps;
      if (what === 'move') {
        const span = Math.max(0, f.until - f.at), at = snap(Math.min(f.at + dt, f.when === 'once' ? duration : duration - span));
        setForce(f.id, { at, until: at + span }, false);
      } else if (what === 'at') setForce(f.id, { at: Math.min(snap(f.at + dt), f.until - 1 / fps) }, false);
      else setForce(f.id, { until: Math.max(snap(f.until + dt), f.at + 1 / fps) }, false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  /** Drags a constraint's or live script's stretch of time (one undo step), as force bars. */
  const startGenDrag = (e: React.PointerEvent, g: Generator, what: 'move' | 'from' | 'to') => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    let began = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const set = (patch: { from?: number; to?: number }) => (g.kind === 'script' ? setLiveRange(g.id, patch, false) : setConstraint(g.id, patch, false));
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      const snap = (t: number) => Math.round(Math.max(0, Math.min(duration, t)) * fps) / fps;
      const dt = (ev.clientX - startX) / pps;
      if (what === 'move') {
        const span = g.to - g.from, from = snap(Math.min(Math.max(0, g.from + dt), duration - span));
        set({ from, to: from + span });
      } else if (what === 'from') set({ from: Math.min(snap(g.from + dt), g.to - 1 / fps) });
      else set({ to: Math.max(snap(g.to + dt), g.from + 1 / fps) });
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const snapOffset = (dt: number, edges: number[], targets: number[], off: boolean): number => {
    setSnapLine(null);
    if (!getState().timelineSnap || off) return dt;
    const tol = SNAP_PX / pps;
    let best: { d: number; at: number } | null = null;
    for (const e of edges) for (const t of targets) {
      const d = t - (e + dt);
      if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
    }
    if (!best) return dt;
    setSnapLine(best.at);
    return dt + best.d;
  };

  /**
   * Drags a set of keyframes in time (one keyframe, a selection, an effect bar, a layer or group bar).
   * Snaps to the playhead and other keyframes; hold Alt to drag freely.
   */
  const startRefsDrag = (e: React.PointerEvent<HTMLElement>, refs: KeyRef[], onClick?: () => void) => {
    if (e.button !== 0 || !refs.length) return;
    e.stopPropagation();
    setUi({ playing: false });
    const snapshot = structuredClone(inputView(getState().project).nodes);
    const times = timesOf(snapshot, refs);
    if (!times.length) return;
    const range: [number, number] = [Math.min(...times), Math.max(...times)];
    const targets = snapTargets(new Set(refs.map((r) => r.keyId)));
    const startX = e.clientX;
    let began = false;
    let lastDt = 0;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      const raw = (ev.clientX - startX) / pps;
      const dt = clampShift(snapOffset(raw, range, targets, ev.altKey), range, duration, fps);
      if (dt === lastDt) return;
      lastDt = dt;
      moveSelectedKeys(snapshot, refs, dt);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setSnapLine(null);
      if (!began) onClick?.();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  /** The keyframe a Shift-click selects a range from (the last one clicked without Shift). */
  const anchorKey = useRef<KeyRef | null>(null);

  /**
   * Every keyframe shown between two keyframes: from the earlier to the later time, on every
   * visible row from the upper to the lower one (both included). Read from the rendered keys,
   * like the selection box, so it covers open property rows and closed layer rows alike.
   */
  const keysBetween = (a: KeyRef, b: KeyRef): KeyRef[] | null => {
    const content = contentRef.current;
    if (!content) return null;
    const find = (r: KeyRef) => content.querySelector<HTMLElement>(`[data-node="${CSS.escape(r.nodeId)}"][data-prop="${CSS.escape(r.prop)}"][data-key="${CSS.escape(r.keyId)}"]`);
    const ea = find(a), eb = find(b);
    if (!ea || !eb) return null;
    const ra = ea.getBoundingClientRect(), rb = eb.getBoundingClientRect();
    const cx = (r: DOMRect) => (r.left + r.right) / 2, cy = (r: DOMRect) => (r.top + r.bottom) / 2;
    const slack = 1; // keys exactly on the same time or row count as inside
    const x1 = Math.min(cx(ra), cx(rb)) - slack, x2 = Math.max(cx(ra), cx(rb)) + slack;
    const y1 = Math.min(cy(ra), cy(rb)) - slack, y2 = Math.max(cy(ra), cy(rb)) + slack;
    const out: KeyRef[] = [];
    content.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (cx(r) >= x1 && cx(r) <= x2 && cy(r) >= y1 && cy(r) <= y2) {
        out.push({ nodeId: el.dataset.node!, prop: el.dataset.prop as PropName, keyId: el.dataset.key! });
      }
    });
    return out;
  };

  /** Keyframes: click selects (Shift-click: everything between, ⌘-click adds/removes one), drag moves every selected keyframe together. */
  const startKeyDrag = (e: React.PointerEvent<HTMLButtonElement>, node: SceneNode, prop: PropName, keyId: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const ref: KeyRef = { nodeId: node.id, prop, keyId };
    const current = getState().selectedKeys;
    const already = current.some((r) => sameKey(r, ref));
    if (e.shiftKey && !e.metaKey && !e.ctrlKey) {
      const range = anchorKey.current ? keysBetween(anchorKey.current, ref) : null;
      if (range) { setUi({ selectedId: node.id, selectedKeys: range, playing: false }); return; }
      // No anchor on screen (none clicked yet, or its row is closed): start one here.
      anchorKey.current = ref;
      setUi({ selectedId: node.id, selectedKeys: already ? current : [...current, ref], playing: false });
      return;
    }
    anchorKey.current = ref;
    if (e.metaKey || e.ctrlKey) {
      setUi({ selectedKeys: already ? current.filter((r) => !sameKey(r, ref)) : [...current, ref], playing: false });
      return;
    }
    const refs = already ? current : [ref];
    setUi({ selectedId: node.id, selectedKeys: refs, playing: false });
    startRefsDrag(e, refs, () => {
      // A plain click selects just this key and jumps the playhead to it.
      setUi({ selectedKeys: [ref] });
      const k = node.tracks[prop]?.find((x) => x.id === keyId);
      if (k) setTime(k.time);
    });
  };

  /** All keyframe refs of a layer (and, for groups, everything inside), optionally one property only. */
  const refsOf = (node: SceneNode, deep: boolean, prop?: PropName, onlyLoose = false): KeyRef[] => {
    const owned = onlyLoose ? new Set(liveEffects(node).flatMap((c) => c.keys.map((k) => k.keyId))) : null;
    const out: KeyRef[] = [];
    const visit = (n: SceneNode) => {
      for (const [p, keys] of Object.entries(n.tracks) as [PropName, { id: string }[]][]) {
        if (prop && p !== prop) continue;
        for (const k of keys ?? []) if (!owned?.has(k.id)) out.push({ nodeId: n.id, prop: p, keyId: k.id });
      }
      if (deep && !prop) n.children?.forEach(visit);
    };
    visit(node);
    return out;
  };

  /** Effect bar edges: drag to make the effect faster or slower (keyframes scale in time). */
  const startStretch = (e: React.PointerEvent<HTMLElement>, node: SceneNode, clip: EffectClip, side: 'left' | 'right') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const range = clipRange(node, clip);
    if (!range || range[1] - range[0] < 1e-6) return;
    selectEffect(node.id, clip.id);
    const snapshot = structuredClone(node);
    const refs = clipRefs(node, clip);
    const [lo, hi] = range;
    const anchor = side === 'left' ? hi : lo;
    const edge0 = side === 'left' ? lo : hi;
    const targets = snapTargets(new Set(refs.map((r) => r.keyId)));
    const startX = e.clientX;
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      const raw = (ev.clientX - startX) / pps;
      let edge = edge0 + snapOffset(raw, [edge0], targets, ev.altKey);
      edge = Math.round(edge * fps) / fps;
      const minLen = 1 / fps;
      edge = side === 'left' ? Math.min(hi - minLen, Math.max(0, edge)) : Math.max(lo + minLen, Math.min(duration, edge));
      const factor = side === 'left' ? (hi - edge) / (hi - lo) : (edge - lo) / (hi - lo);
      stretchSelected(node.id, snapshot, refs, anchor, factor);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setSnapLine(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  /** Drags an edge of a layer's or group's keyframe bar: all its keys stretch or squeeze in proportion. */
  const startRefsStretch = (e: React.PointerEvent<HTMLElement>, nodeId: string, refs: KeyRef[], side: 'left' | 'right') => {
    if (e.button !== 0 || !refs.length) return;
    e.stopPropagation();
    setUi({ selectedId: nodeId, selectedKeys: refs, playing: false });
    const snapshot = structuredClone(inputView(getState().project).nodes);
    const times = timesOf(snapshot, refs);
    if (!times.length) return;
    const lo = Math.min(...times), hi = Math.max(...times);
    if (hi - lo < 1e-6) return;
    const anchor = side === 'left' ? hi : lo;
    const edge0 = side === 'left' ? lo : hi;
    const targets = snapTargets(new Set(refs.map((r) => r.keyId)));
    const startX = e.clientX;
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      let edge = edge0 + snapOffset((ev.clientX - startX) / pps, [edge0], targets, ev.altKey);
      edge = Math.round(edge * fps) / fps;
      const minLen = 1 / fps;
      edge = side === 'left' ? Math.min(hi - minLen, Math.max(0, edge)) : Math.max(lo + minLen, Math.min(duration, edge));
      const factor = side === 'left' ? (hi - edge) / (hi - lo) : (edge - lo) / (hi - lo);
      scaleSelectedKeys(snapshot, refs, anchor, factor);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setSnapLine(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  /** Drags the start or end of a clip (snaps to frames and keyframes; Alt: free). */
  const startClipEdge = (e: React.PointerEvent<HTMLElement>, id: string, which: 'from' | 'to') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const c = getState().project.clips?.find((x) => x.id === id);
    if (!c) return;
    const t0 = c[which];
    const targets = snapTargets(new Set());
    const startX = e.clientX;
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.abs(ev.clientX - startX) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      const { duration, fps } = getState().project;
      let t = t0 + snapOffset((ev.clientX - startX) / pps, [t0], targets, ev.altKey);
      t = Math.max(0, Math.min(duration, Math.round(t * fps) / fps));
      const other = which === 'from' ? c.to : c.from;
      if (Math.abs(t - other) < 1 / fps) return;
      updateClip(id, { [which]: t }, false);
      setUi({ playRange: null });
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); setSnapLine(null); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const rows = flattenForPanel(project, collapsed);
  const step = pickStep(pps, project.fps, unit);
  const ticks: { t: number; major: boolean }[] = [];
  const minor = step / 5;
  if (minor * pps >= 8) {
    for (let i = 0; i * minor <= project.duration + 1e-9; i++) ticks.push({ t: i * minor, major: i % 5 === 0 });
  } else {
    for (let i = 0; i * step <= project.duration + 1e-9; i++) ticks.push({ t: i * step, major: true });
  }
  const tickLabel = (t: number) => (unit === 'frames' ? String(Math.round(t * project.fps)) : `${Number(t.toFixed(2))}s`);

  // Every row's bars and height (cheap); long lists then draw only the rows in view.
  const laid = timelineMode === 'curves' ? [] : rows.map(({ node, depth }) => {
    const shownNode = lookupNode(shownProject.nodes, node.id) ?? undefined;
    // Bars and lanes depend only on the layer (and the zoom): cached by its object, which edits keep when they don't touch it.
    const c = rowCache.get(node);
    const info = c && c.pps === pps && c.shown === shownNode && c.gens === shownProject.generators ? c.info : layoutRow(node, shownNode);
    if (info !== c?.info) rowCache.set(node, { pps, shown: shownNode, gens: shownProject.generators, info });
    const { props, isGroup, bars, lanes, rowH } = info;
    const open = expanded[node.id] && props.length > 0;
    const sel = node.id === selectedId;
    return { node, depth, props, isGroup, open, sel, bars, lanes, rowH, h: rowH + (open ? props.length * SUB_ROW_H : 0) };
  });
  function layoutRow(node: SceneNode, shownNode: SceneNode | undefined) {
      const props = animatedProps(node);
      const isGroup = node.type === 'group';

      // Bars on this row: one per effect, one for loose keyframes; groups get one bar for everything inside.
      const bars: Bar[] = [];
      // Generators (physics…): one bar over what they write, read from the result.
      for (const { g, props: gp } of generatorsOn(shownProject, node.id)) {
        const ks = gp.flatMap((pp) => (shownNode?.tracks[pp] ?? []).filter((k) => k.id.startsWith(`gen-${g.id}`)));
        // Constraints and live scripts have a stretch of time you drag; the rest cover what they wrote.
        const ranged = RANGED_GENS.has(g.kind);
        if (!ks.length && !ranged) continue;
        const times = ks.map((k) => k.time);
        bars.push({ kind: 'gen', ...(ranged ? { gen: g } : {}), range: ranged ? [g.from, g.to] : [Math.min(...times), Math.max(...times)], label: g.off ? `${g.label} (off)` : g.label, genKeys: ks, genPlace: g.kind === 'physics' ? 'Physics' : g.kind === 'spring' ? 'Joint' : g.kind === 'skin' ? 'Bends with bones' : g.kind === 'script' ? 'Live scripts' : 'Constraints' });
      }
      // A force point: when it acts (a tick per kick).
      const force = forceOf(physicsOf(shownProject), node.id);
      if (force) {
        const end = shownProject.duration;
        bars.push({ kind: 'force', range: force.when === 'once' ? [force.at, force.at] : [force.at, Math.min(end, force.until)], label: forcePresetOf(force)?.label ?? (force.kind === 'push' ? 'Push' : 'Pull'), force, ticks: kickTimes(force, end) });
      }
      if (isGroup) {
        const r = keyRange(node, true);
        if (r) bars.push({ kind: 'group', range: r });
      } else {
        for (const clip of liveEffects(node)) {
          const r = clipRange(node, clip);
          if (r) bars.push({ kind: 'effect', range: r, clip });
        }
        const loose = looseKeyRange(node);
        if (loose) bars.push({ kind: 'loose', range: loose });
      }
      const lanes = assignLanes(bars.map((b) => [xOf(b.range[0]) - 6, xOf(b.range[1]) + 6]), 2);
      const laneCount = Math.max(1, ...lanes.map((l) => l + 1));
      const rowH = 8 + laneCount * 22;
      return { props, isGroup, bars, lanes, rowH };
  }
  const tops: number[] = [];
  { let y = 0; for (const r of laid) { tops.push(y); y += r.h; } tops.push(y); }
  const windowed = laid.length > TL_WINDOW_FROM;
  let first = 0, last = laid.length;
  if (windowed) {
    const from = tlView.top - TL_MARGIN, to = tlView.top + tlView.height + TL_MARGIN;
    while (first < laid.length && tops[first + 1] < from) first++;
    last = first;
    while (last < laid.length && tops[last] < to) last++;
  }

  return (
    <section className={`timeline${timelineCollapsed ? ' collapsed' : ''}`} aria-label="Timeline">
      <div className="tl-toolbar">
        <button type="button" className="icon-btn" aria-label="Go to start" title="Go to start (Home)" onClick={() => { setUi({ playing: false }); setTime(0); }}><Icon d={ICONS.toStart} /></button>
        <button type="button" className="play-btn" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" onClick={togglePlay}>
          <Icon d={playing ? ICONS.pause : ICONS.play} size={14} fill="#fff" stroke="none" />
        </button>
        <button type="button" className={`icon-btn${loop ? ' active' : ''}`} aria-label="Loop playback" aria-pressed={loop} title="Loop" onClick={() => setUi({ loop: !loop })}><Icon d={ICONS.loop} /></button>
        <div className="seg play-range" role="group" aria-label="Play range">
          <button type="button" title="Start the play range at the playhead ([)" aria-label="Set play range start" onClick={() => setPlayRangeEdge('from')}>[</button>
          <button type="button" title="End the play range at the playhead (])" aria-label="Set play range end" onClick={() => setPlayRangeEdge('to')}>]</button>
          {playRange && <button type="button" className="on" title="Play the whole timeline again" aria-label="Clear play range" onClick={() => setUi({ playRange: null })}>×</button>}
        </div>
        <select className="speed" aria-label="Playback speed" title="Playback speed in the editor (exports are always real time)" value={String(playSpeed)} onChange={(e) => setUi({ playSpeed: parseFloat(e.target.value) })}>
          <option value="0.25">¼×</option>
          <option value="0.5">½×</option>
          <option value="1">1×</option>
          <option value="2">2×</option>
        </select>
        <div className="time-readout" aria-live="off">{totalText}</div>
        <div className="seg" role="group" aria-label="Time units">
          <button type="button" className={unit === 'seconds' ? 'on' : ''} aria-pressed={unit === 'seconds'} onClick={() => setUi({ unit: 'seconds' })}>Seconds</button>
          <button type="button" className={unit === 'frames' ? 'on' : ''} aria-pressed={unit === 'frames'} onClick={() => setUi({ unit: 'frames' })}>Frames</button>
        </div>
        <div className="seg" role="group" aria-label="Timeline view">
          <button type="button" className={timelineMode === 'bars' ? 'on' : ''} aria-pressed={timelineMode === 'bars'} title="Keyframes and effect bars" onClick={() => setUi({ timelineMode: 'bars' })}>Bars</button>
          <button type="button" className={timelineMode === 'curves' ? 'on' : ''} aria-pressed={timelineMode === 'curves'} title="Graph editor: the selected layer's values as curves (G)" onClick={() => setUi({ timelineMode: 'curves' })}>Curves</button>
        </div>
        <div className="spacer" />
        <button type="button" className={`btn-chip${timelineSnap ? ' on' : ''}`} aria-pressed={timelineSnap} title="Snap to playhead and keyframes (hold Alt while dragging to ignore)" onClick={() => setUi({ timelineSnap: !timelineSnap })}>
          <Icon d={ICONS.magnet} size={15} /> Snap
        </button>
        <button type="button" className={`btn-chip${canvasPrefs.onion ? ' on' : ''}`} aria-pressed={canvasPrefs.onion} title="Onion skin: faint frames before (orange) and after (blue) the playhead (O)" onClick={() => setCanvasPrefs({ onion: !canvasPrefs.onion })}>
          <Icon d={ICONS.onion} size={15} /> Onion
        </button>
        <label className="zoom">
          Zoom
          <input type="range" min={1} max={8} step={0.25} value={timelineZoom} onChange={(e) => setUi({ timelineZoom: parseFloat(e.target.value) })} />
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label={timelineCollapsed ? 'Expand timeline' : 'Collapse timeline'}
          aria-expanded={!timelineCollapsed}
          title={timelineCollapsed ? 'Expand timeline (\\)' : 'Collapse timeline (\\)'}
          onClick={toggleTimelineCollapsed}
        >
          <Icon d={timelineCollapsed ? ICONS.chevronUp : ICONS.chevronDown} />
        </button>
      </div>

      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-content" ref={contentRef} style={{ width: NAME_W + laneW + PAD * 2 }}>
          {/* Ruler */}
          <div className="tl-row ruler">
            <div className="tl-name ruler-name">{rows.length} layers</div>
            <div className="tl-lane-wrap">
              <div className="tl-lane" style={{ width: laneW }} onPointerDown={startScrub}>
                {playRange && <span className="play-range-bar" title="Play range" style={{ left: xOf(playRange.from), width: Math.max(2, xOf(playRange.to) - xOf(playRange.from)) }} />}
                {ticks.map(({ t, major }) => (
                  <span key={t} className={`tick${major ? ' major' : ''}`} style={{ left: xOf(t) }} />
                ))}
                {ticks.filter((x) => x.major).map(({ t }) => (
                  <span key={`l${t}`} className="tick-label" style={{ left: xOf(t) }}>{tickLabel(t)}</span>
                ))}
              </div>
            </div>
          </div>

          {project.clips?.length ? (
            <div className="tl-row clips-row">
              <div className="tl-name ruler-name">Clips</div>
              <div className="tl-lane-wrap">
                <div className="tl-lane" style={{ width: laneW }}>
                  {project.clips.map((c, i) => {
                    const on = !!playRange && Math.abs(playRange.from - c.from) < 1e-6 && Math.abs(playRange.to - c.to) < 1e-6;
                    return (
                      <div key={c.id} className={`clip-bar c${i % 6}${on ? ' on' : ''}`} style={{ left: xOf(c.from), width: Math.max(10, xOf(c.to - c.from)) }}
                        title={`${c.name} · ${fmtTime(c.from)}–${fmtTime(c.to)} · click to play it on its own, drag the edges to change it`}
                        onPointerDown={(e) => { if (e.button !== 0) return; playClip(c.id); }}>
                        <span className="edge left" onPointerDown={(e) => startClipEdge(e, c.id, 'from')} />
                        <span className="clip-name">{c.name}{c.loop === false ? ' →' : ' ↻'}</span>
                        <span className="edge right" onPointerDown={(e) => startClipEdge(e, c.id, 'to')} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {timelineMode === 'curves' ? (
            <GraphRow laneW={laneW} height={viewH - 30} xOf={xOf} pps={pps} nameW={NAME_W} />
          ) : <>
            <div ref={rowsTopRef} aria-hidden="true" />
            {first > 0 && <div className="tl-spacer" aria-hidden="true" style={{ height: tops[first] }} />}
            {laid.slice(first, last).map(({ node, depth, props, open, sel, bars, lanes, rowH }) => {
            return (
              <div key={node.id} className="tl-group">
                <div className={`tl-row${sel ? ' selected' : ''}`} style={{ height: rowH }} data-row-node={node.id}>
                  <div className="tl-name" style={{ paddingLeft: 8 + depth * 14 }}>
                    {props.length > 0 ? (
                      <button type="button" className="mini-btn" aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`} aria-expanded={!!open} onClick={() => setUi({ expanded: { ...expanded, [node.id]: !open } })}>
                        <Icon d={open ? ICONS.chevronDown : ICONS.chevronRight} size={12} width={2.2} />
                      </button>
                    ) : <span className="mini-spacer" />}
                    <button type="button" className="tl-name-btn" onClick={(e) => selectNode(node.id, e.shiftKey || e.metaKey || e.ctrlKey)}>{node.name}</button>
                  </div>
                  <div className="tl-lane-wrap">
                    <div className="tl-lane" style={{ width: laneW }} onPointerDown={startLaneDown}>
                      {motionLasso?.ids.includes(node.id) && <span className="tl-motion-lasso" style={{ left: xOf(motionLasso.from), width: Math.max(2, xOf(motionLasso.to - motionLasso.from)) }} aria-hidden="true" />}
                      {bars.map((b, i) => {
                        const left = xOf(b.range[0]) - 6;
                        const width = Math.max(12, xOf(b.range[1] - b.range[0]) + 12);
                        const top = 4 + lanes[i] * 22;
                        if (b.kind === 'gen') {
                          const g = b.gen;
                          return (
                            <div key={`gen-${i}`} className={`span-bar gen${sel ? ' selected' : ''}`} style={{ left, width, top }} data-gen-bar={g?.id}
                              title={`${b.label} · ${fmtTime(b.range[0])}–${fmtTime(b.range[1])} · ${g ? 'drag to move it in time, drag the edges to change when it starts and stops; ' : ''}made from its settings: change them in Properties → ${b.genPlace ?? b.label}`}
                              onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); selectNode(node.id, false); if (g) startGenDrag(e, g, 'move'); }}>
                              {g && <span className="edge left" onPointerDown={(e) => { e.stopPropagation(); startGenDrag(e, g, 'from'); }} />}
                              <span className="span-label">{b.label}</span>
                              {b.genKeys!.filter((k) => k.time >= b.range[0] - 1e-6 && k.time <= b.range[1] + 1e-6).map((k) => <span key={k.id} className="gen-dot" style={{ left: xOf(k.time) - left - 2 }} />)}
                              {g && <span className="edge right" onPointerDown={(e) => { e.stopPropagation(); startGenDrag(e, g, 'to'); }} />}
                            </div>
                          );
                        }
                        if (b.kind === 'force' && b.force) {
                          const f = b.force, range = f.when !== 'once';
                          return (
                            <div key="force" className={`span-bar force${sel ? ' selected' : ''}`} style={{ left, width, top }}
                              title={`Force point · ${f.when === 'once' ? `a kick at ${fmtTime(f.at)}` : `${f.when === 'pulse' ? 'kicks' : 'acts'} ${fmtTime(f.at)}–${fmtTime(f.until)}`} · drag to move it in time${range ? ', drag the edges to change when it starts and stops' : ''}`}
                              onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); selectNode(node.id, false); startForceDrag(e, f, 'move'); }}>
                              {range && <span className="edge left" onPointerDown={(e) => { e.stopPropagation(); startForceDrag(e, f, 'at'); }} />}
                              <span className="span-label">{b.label}</span>
                              {b.ticks!.map((t) => <span key={t} className="force-tick" style={{ left: xOf(t) - left - 1 }} />)}
                              {range && <span className="edge right" onPointerDown={(e) => { e.stopPropagation(); startForceDrag(e, f, 'until'); }} />}
                            </div>
                          );
                        }
                        if (b.kind === 'effect' && b.clip) {
                          const clip = b.clip;
                          const fxSel = selectedEffect?.effectId === clip.id;
                          const canStretch = b.range[1] - b.range[0] > 1e-6;
                          return (
                            <div
                              key={clip.id}
                              className={`span-bar effect${sel ? ' selected' : ''}${fxSel ? ' fx-selected' : ''}`}
                              style={{ left, width, top }}
                              title={`${clip.label} · ${fmtTime(b.range[0])}–${fmtTime(b.range[1])} · drag to move, drag the edges to change speed`}
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                selectEffect(node.id, clip.id);
                                startRefsDrag(e, clipRefs(node, clip));
                              }}
                            >
                              {canStretch && <span className="edge left" onPointerDown={(e) => startStretch(e, node, clip, 'left')} />}
                              <span className="span-label">{clip.label}</span>
                              {canStretch && <span className="edge right" onPointerDown={(e) => startStretch(e, node, clip, 'right')} />}
                            </div>
                          );
                        }
                        const refs = b.kind === 'group' ? refsOf(node, true) : refsOf(node, false, undefined, true);
                        const label = b.kind === 'group' ? 'Group animation' : liveEffects(node).length ? 'Keyframes' : props.map((pp) => PROP_LABELS[pp]).join(', ');
                        return (
                          <div
                            key={b.kind}
                            className={`span-bar${sel ? ' selected' : ''}${b.kind === 'group' ? ' group' : ''}`}
                            style={{ left, width, top }}
                            title={b.kind === 'group' ? 'Drag to move the whole group’s animation, drag the edges to make it faster or slower' : 'Drag to move these keyframes, drag the edges to make them faster or slower'}
                            onPointerDown={(e) => { if (e.button !== 0) return; setUi({ selectedId: node.id, selectedKeys: refs }); startRefsDrag(e, refs); }}
                          >
                            {b.range[1] - b.range[0] > 1e-6 && <span className="edge left" onPointerDown={(e) => startRefsStretch(e, node.id, refs, 'left')} />}
                            <span className="span-label">{label}</span>
                            {b.range[1] - b.range[0] > 1e-6 && <span className="edge right" onPointerDown={(e) => startRefsStretch(e, node.id, refs, 'right')} />}
                          </div>
                        );
                      })}
                      {!open && props.flatMap((prop) => (node.tracks[prop] ?? []).map((k) => (
                        <span key={`${prop}-${k.id}`} className={`dot${selectedSet.has(k.id) ? ' selected' : ''}`} style={{ left: xOf(k.time), top: rowH - 6 }} data-node={node.id} data-prop={prop} data-key={k.id} />
                      )))}
                    </div>
                  </div>
                </div>
                {open && props.map((prop) => (
                  <div key={prop} className={`tl-row sub${sel ? ' selected' : ''}`} data-row-node={node.id}>
                    <div className="tl-name sub-name" style={{ paddingLeft: 34 + depth * 14 }}>{PROP_LABELS[prop]}</div>
                    <div className="tl-lane-wrap">
                      <div className="tl-lane" style={{ width: laneW }} onPointerDown={startLaneDown}>
                        {(() => {
                          const r = keyRange(node, false, prop);
                          return r && r[1] > r[0] ? (
                            <span
                              className="prop-range"
                              style={{ left: xOf(r[0]), width: xOf(r[1] - r[0]) }}
                              title={`Drag to move all ${PROP_LABELS[prop]} keyframes`}
                              onPointerDown={(e) => { if (e.button !== 0) return; const refs = refsOf(node, false, prop); setUi({ selectedId: node.id, selectedKeys: refs }); startRefsDrag(e, refs); }}
                            />
                          ) : null;
                        })()}
                        {(node.tracks[prop] ?? []).map((k, i, arr) => (
                          <span key={`seg-${k.id}`}>
                            {i < arr.length - 1 && <span className="seg-line" style={{ left: xOf(k.time), width: xOf(arr[i + 1].time - k.time) }} />}
                          </span>
                        ))}
                        {(node.tracks[prop] ?? []).map((k) => {
                          const isSel = selectedSet.has(k.id);
                          return (
                            <button
                              key={k.id}
                              type="button"
                              className={`key${isSel ? ' selected' : ''}`}
                              data-node={node.id}
                              data-prop={prop}
                              data-key={k.id}
                              style={{ left: xOf(k.time) }}
                              aria-label={`${PROP_LABELS[prop]} keyframe at ${fmtTime(k.time)}`}
                              title={`${PROP_LABELS[prop]} · ${fmtTime(k.time)} · drag to move, Shift-click another key to select everything between, ⌘-click to add or remove one`}
                              onPointerDown={(e) => startKeyDrag(e, node, prop, k.id)}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
            {last < laid.length && <div className="tl-spacer" aria-hidden="true" style={{ height: tops[laid.length] - tops[last] }} />}
          </>}

          {marquee && <div className="marquee" style={marquee} aria-hidden="true" />}
          {snapLine != null && <div className="snap-line" style={{ left: NAME_W + PAD + xOf(snapLine) }} aria-hidden="true" />}
          <div className="playhead" style={{ left: NAME_W + PAD + xOf(time) }} aria-hidden="true">
            <span className="playhead-cap" />
          </div>
        </div>
      </div>
    </section>
  );
}
