// Graph editor: the timeline shows the selected layer's animated numbers as curves (value over
// time). Drag keyframes in time and value, drag the round handles to shape the easing between
// two keyframes (it becomes a custom curve), click the background to move the playhead.

import { inputView } from '../core/generators';
import { useRef, useState } from 'react';
import { EASING_BEZIERS } from '../core/easing';
import { ownProps } from '../core/interpolate';
import { moveKeysFrom } from '../core/multiKey';
import type { KeyRef } from '../core/multiKey';
import { findNode, lookupNode } from '../core/tree';
import type { Bezier, Keyframe, PropName } from '../core/types';
import { NUMERIC_PROPS, PROP_LABELS } from '../core/types';
import { beginGesture, edit, getState, setTime, setUi, useEditor } from '../state/store';

export const GRAPH_COLORS: Partial<Record<PropName, string>> = {
  x: '#ef4444', y: '#16a34a', rotation: '#2563eb', scale: '#9333ea', opacity: '#d97706',
  strokeWidth: '#0d9488', draw: '#db2777', fillOpacity: '#64748b', reveal: '#0284c7', dashOffset: '#7c3aed',
};

const PAD_Y = 18;
const SAMPLES = 240;

/** Easing of the segment leaving `k`, as a cubic Bézier (null for hold). */
export function segmentBezier(k: Keyframe): Bezier | null {
  if (k.easing === 'hold') return null;
  if (k.easing === 'custom') return k.bezier ?? [0.25, 0.1, 0.25, 1];
  if (k.easing === 'linear') return [0, 0, 1, 1];
  return EASING_BEZIERS[k.easing];
}

/** Nice round numbers for value grid lines. */
function gridValues(min: number, max: number, count = 4): number[] {
  const raw = (max - min) / count;
  if (!(raw > 0)) return [];
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9 && out.length < 20; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

interface Props {
  laneW: number;
  height: number;
  /** Seconds → x inside the lane, and back. */
  xOf: (t: number) => number;
  pps: number;
  nameW: number;
}

type Range = { min: number; max: number };

export function GraphRow({ laneW, height, xOf, pps, nameW }: Props) {
  const { project: shownProject, selectedId, selectedKeys, motionPreview } = useEditor();
  const project = inputView(shownProject); // driven tracks: the user's own keys
  const [hidden, setHidden] = useState<Set<PropName>>(new Set());
  const [normalize, setNormalize] = useState(true);
  const frozen = useRef<Record<string, Range> | null>(null);
  const node = selectedId ? lookupNode(project.nodes, selectedId) : null;
  // A motion script being previewed (hovered in the Motion menu): its result for this layer.
  const preview = node && motionPreview?.nodes.length ? lookupNode(motionPreview.nodes, node.id) : null;
  const props = node && node.type !== 'group' ? NUMERIC_PROPS.filter((p) => (node.tracks[p]?.length ?? 0) > 0 || (preview?.tracks[p]?.length ?? 0) > 0) : [];
  const shown = props.filter((p) => !hidden.has(p));
  const H = Math.max(120, height);

  // Sampled curves (what you see on the canvas, motion paths included) and value ranges.
  const samples: Partial<Record<PropName, number[]>> = {};
  if (node) {
    const D = project.duration;
    for (let i = 0; i <= SAMPLES; i++) {
      const v = ownProps(node, (D * i) / SAMPLES) as unknown as Record<PropName, number>;
      for (const p of props) (samples[p] ??= []).push(v[p]);
    }
  }
  const after: Partial<Record<PropName, number[]>> = {};
  if (preview) {
    const D = project.duration;
    for (let i = 0; i <= SAMPLES; i++) {
      const v = ownProps(preview, (D * i) / SAMPLES) as unknown as Record<PropName, number>;
      for (const p of props) (after[p] ??= []).push(v[p]);
    }
  }
  const rangeOf = (vals: number[]): Range => {
    let min = Math.min(...vals), max = Math.max(...vals);
    if (max - min < 1e-6) { const d = Math.max(1, Math.abs(min) * 0.1); min -= d; max += d; }
    const pad = (max - min) * 0.08;
    return { min: min - pad, max: max + pad };
  };
  let ranges: Record<string, Range> = {};
  if (frozen.current) ranges = frozen.current;
  else if (shown.length) {
    const all = (p: PropName) => [...samples[p]!, ...(after[p] ?? []), ...(node!.tracks[p] ?? []).map((k) => k.value as number)];
    if (normalize) for (const p of shown) ranges[p] = rangeOf(all(p));
    else { const r = rangeOf(shown.flatMap(all)); for (const p of shown) ranges[p] = r; }
  }
  const yOf = (p: PropName, v: number) => { const r = ranges[p]; return PAD_Y + (1 - (v - r.min) / (r.max - r.min)) * (H - 2 * PAD_Y); };
  const vOf = (p: PropName, y: number) => { const r = ranges[p]; return r.min + (1 - (y - PAD_Y) / (H - 2 * PAD_Y)) * (r.max - r.min); };

  const selected = new Set(selectedKeys.map((r) => r.keyId));
  const svgRef = useRef<SVGSVGElement>(null);
  const toLane = (cx: number, cy: number) => { const r = svgRef.current!.getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top }; };
  const fps = project.fps;
  const snapT = (t: number) => Math.round(t * fps) / fps;
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

  const startKey = (e: React.PointerEvent, prop: PropName, k: Keyframe) => {
    if (e.button !== 0 || !node) return;
    e.stopPropagation();
    e.preventDefault();
    const ref: KeyRef = { nodeId: node.id, prop, keyId: k.id };
    const s = getState();
    let refs = s.selectedKeys;
    if (e.shiftKey) {
      refs = selected.has(k.id) ? refs.filter((r) => r.keyId !== k.id) : [...refs, ref];
      setUi({ selectedKeys: refs });
      return;
    }
    if (!selected.has(k.id)) { refs = [ref]; setUi({ selectedKeys: refs }); }
    const mine = refs.filter((r) => r.nodeId === node.id);
    // X and Y keys at the same moment move in time together (they are one motion path point).
    for (const r of [...mine]) {
      if (r.prop !== 'x' && r.prop !== 'y') continue;
      const other = r.prop === 'x' ? 'y' : 'x';
      const t0 = node.tracks[r.prop]?.find((x) => x.id === r.keyId)?.time;
      const partner = t0 === undefined ? undefined : node.tracks[other]?.find((x) => Math.abs(x.time - t0) < 1e-6);
      if (partner && !mine.some((m) => m.keyId === partner.id)) mine.push({ nodeId: node.id, prop: other, keyId: partner.id });
    }
    const original = structuredClone(s.project.nodes);
    const times = mine.map((r) => findNode(original, node.id)?.tracks[r.prop]?.find((x) => x.id === r.keyId)?.time ?? 0);
    const minT = Math.min(...times), maxT = Math.max(...times);
    const v0 = k.value as number;
    const start = toLane(e.clientX, e.clientY);
    frozen.current = ranges;
    let began = false;
    const move = (ev: PointerEvent) => {
      const p = toLane(ev.clientX, ev.clientY);
      let dx = p.x - start.x, dy = p.y - start.y;
      if (!began && Math.hypot(dx, dy) < 3) return;
      if (!began) { beginGesture(); began = true; }
      if (ev.shiftKey) (Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0));
      let dt = snapT(k.time + dx / pps) - k.time;
      dt = Math.max(-minT, Math.min(project.duration - maxT, dt));
      const nv = r4(vOf(prop, yOf(prop, v0) + dy));
      edit((pr) => {
        if (Math.abs(dt) > 1e-9) moveKeysFrom(pr.nodes, original, mine, dt);
        const kk = findNode(pr.nodes, node.id)?.tracks[prop]?.find((x) => x.id === k.id);
        if (kk && dy !== 0) kk.value = nv;
      }, { history: false });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      frozen.current = null;
      setUi({}); // redraw with fresh ranges
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Drag an easing handle (0 = leaving `a`, 1 = arriving at `b`). */
  const startHandle = (e: React.PointerEvent, prop: PropName, a: Keyframe, b: Keyframe, which: 0 | 1) => {
    if (e.button !== 0 || !node) return;
    e.stopPropagation();
    e.preventDefault();
    const bz0 = segmentBezier(a) ?? [0.25, 0.1, 0.25, 1];
    const span = b.time - a.time;
    const va = a.value as number, vb = b.value as number;
    const dv = vb - va;
    frozen.current = ranges;
    beginGesture();
    const move = (ev: PointerEvent) => {
      const p = toLane(ev.clientX, ev.clientY);
      const fx = Math.min(1, Math.max(0, ((p.x / pps) - a.time) / span));
      const fy = Math.abs(dv) < 1e-9 ? bz0[which * 2 + 1] : Math.min(2, Math.max(-1, (vOf(prop, p.y) - va) / dv));
      const bz = [...bz0] as Bezier;
      bz[which * 2] = Math.round(fx * 1000) / 1000;
      bz[which * 2 + 1] = Math.round(fy * 1000) / 1000;
      edit((pr) => {
        const kk = findNode(pr.nodes, node.id)?.tracks[prop]?.find((x) => x.id === a.id);
        if (kk) { kk.easing = 'custom'; kk.bezier = bz; }
      }, { history: false });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); frozen.current = null; setUi({}); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const scrub = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const p = toLane(e.clientX, e.clientY);
    setUi({ playing: false, selectedKeys: e.shiftKey ? getState().selectedKeys : [] });
    setTime(Math.max(0, Math.min(project.duration, p.x / pps)));
  };

  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

  return (
    <div className="tl-row graph-row" style={{ height: H }}>
      <div className="tl-name graph-names" style={{ width: nameW }}>
        {!node && <p className="graph-empty">Select a layer to see its curves.</p>}
        {node && !props.length && <p className="graph-empty">{node.type === 'group' ? 'Groups have no curves; select a layer inside.' : `${node.name} has no animated numbers yet.`}</p>}
        {props.length > 0 && (
          <>
            <div className="graph-head">
              <span className="graph-layer" title={node!.name}>{node!.name}</span>
              <label className="graph-norm" title="Stretch every curve to the full height so their shapes can be compared">
                <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} /> Fit each
              </label>
            </div>
            <ul className="graph-props">
              {props.map((p) => {
                const r = ranges[p];
                const vals = samples[p]!;
                return (
                  <li key={p}>
                    <label>
                      <input type="checkbox" checked={!hidden.has(p)} onChange={() => { const h = new Set(hidden); if (h.has(p)) h.delete(p); else h.add(p); setHidden(h); }} />
                      <span className="graph-swatch" style={{ background: GRAPH_COLORS[p] }} />
                      {PROP_LABELS[p]}
                    </label>
                    <span className="graph-range">{r ? `${fmt(Math.min(...vals))} – ${fmt(Math.max(...vals))}` : ''}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      <div className="tl-lane-wrap">
        <svg ref={svgRef} className="graph" width={laneW} height={H} onPointerDown={scrub} aria-label="Curves">
          {/* Value grid (shared scale only: with Fit each, every curve has its own scale) */}
          {!normalize && shown.length > 0 && gridValues(ranges[shown[0]].min, ranges[shown[0]].max).map((v) => (
            <g key={v}>
              <line className="graph-grid" x1={0} x2={laneW} y1={yOf(shown[0], v)} y2={yOf(shown[0], v)} />
              <text className="graph-grid-label" x={4} y={yOf(shown[0], v) - 3}>{fmt(v)}</text>
            </g>
          ))}
          {normalize && shown.length > 0 && [0, 0.5, 1].map((f) => <line key={f} className="graph-grid" x1={0} x2={laneW} y1={PAD_Y + f * (H - 2 * PAD_Y)} y2={PAD_Y + f * (H - 2 * PAD_Y)} />)}
          {shown.map((p) => {
            const vals = samples[p]!;
            const d = vals.map((v, i) => `${i ? 'L' : 'M'}${xOf((project.duration * i) / SAMPLES).toFixed(1)} ${yOf(p, v).toFixed(1)}`).join('');
            return <path key={p} className={`graph-curve${preview ? ' old' : ''}`} d={d} stroke={GRAPH_COLORS[p]} />;
          })}
          {preview && shown.map((p) => {
            // What the hovered script would make, over the curve as it is now (dashed).
            const vals = after[p]!;
            const d = vals.map((v, i) => `${i ? 'L' : 'M'}${xOf((project.duration * i) / SAMPLES).toFixed(1)} ${yOf(p, v).toFixed(1)}`).join('');
            return <path key={`after-${p}`} className="graph-curve after" d={d} stroke={GRAPH_COLORS[p]} />;
          })}
          {shown.map((p) => {
            const keys = node!.tracks[p] ?? [];
            return (
              <g key={`k${p}`}>
                {keys.map((k, i) => {
                  const next = keys[i + 1];
                  const prev = keys[i - 1];
                  const handles: React.ReactNode[] = [];
                  // Handles of the segments next to a selected keyframe.
                  const seg = (a: Keyframe, b: Keyframe, which: 0 | 1) => {
                    const bz = segmentBezier(a);
                    if (!bz) return;
                    const va = a.value as number, vb = b.value as number;
                    const hx = xOf(a.time + bz[which * 2] * (b.time - a.time));
                    const hy = yOf(p, va + bz[which * 2 + 1] * (vb - va));
                    const kx = xOf(which ? b.time : a.time), ky = yOf(p, which ? vb : va);
                    handles.push(
                      <g key={`h${a.id}${which}`}>
                        <line className="graph-handle-line" x1={kx} y1={ky} x2={hx} y2={hy} />
                        <circle className="graph-handle" data-handle={`${p}-${which}`} cx={hx} cy={hy} r={4} fill={GRAPH_COLORS[p]} onPointerDown={(e) => startHandle(e, p, a, b, which)}>
                          <title>Drag to shape the easing (becomes a custom curve)</title>
                        </circle>
                      </g>,
                    );
                  };
                  if (selected.has(k.id)) { if (next) seg(k, next, 0); if (prev) seg(prev, k, 1); }
                  return (
                    <g key={k.id}>
                      {handles}
                      <rect
                        className={`graph-key${selected.has(k.id) ? ' selected' : ''}`}
                        data-key={`${p}-${i}`}
                        x={xOf(k.time) - 5}
                        y={yOf(p, k.value as number) - 5}
                        width={10}
                        height={10}
                        transform={`rotate(45 ${xOf(k.time)} ${yOf(p, k.value as number)})`}
                        style={{ stroke: GRAPH_COLORS[p] }}
                        onPointerDown={(e) => startKey(e, p, k)}
                      >
                        <title>{`${PROP_LABELS[p]} ${fmt(k.value as number)} at ${k.time.toFixed(2)} s · drag: time and value (Shift: one direction)`}</title>
                      </rect>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
