// FoxPack: the scene editor. Scenes are built from Velori projects (assets with named clips),
// previewed with the WebGL renderer, and (next) rendered to video.

import { ColorPicker } from '../ui/ColorPicker';
import '../state/legacyNames';
import { isStill } from '../core/projectMode';
import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { showPlatformKeyNames } from '../ui/platformKeys';
import { GLRenderer } from './gl/renderer';
import { layerMatrix, mulMat } from '../core/drawList';
import type { DrawLayer, Mat2D } from '../core/drawList';
import { PARTICLE_DEFAULTS, PARTICLE_PRESETS } from '../core/particles';
import type { Particles } from '../core/particles';
import { cameraAt, cameraFrame, cameraNow, FOLLOW_DEFAULTS, instanceEnd, onPicture, overviewCamera, depthLabel, depthLabels, instanceLocked, listOrder, instanceShown, moveDepth, moveInList, sceneList, parallaxAt, parallaxNatural, parallaxOverride, setDepthLabel, setParallaxDepth, shiftInstance } from '../core/scene';
import type { Camera, CameraFollow, CamValues, InstanceGroup } from '../core/scene';
import { cameraLayers, instanceBox, sceneDepths, LOOK_DEFAULTS, lightAt, lookAt, propAt, sceneDrawList, sequenceDrawList, sequenceDuration, shotLength, shotStarts } from '../core/scene';
import { CUSTOM_EXAMPLES, EFFECTS, effectDef, effectValue, newEffect, resolveEffects } from './effects';
import type { CameraProp, EffectParamDef, Shot, Instance, InstanceProp, Look, LookProp, Scene, SceneEffect } from '../core/scene';
import type { EasingName, Keyframe } from '../core/types';
import { EASINGS } from '../core/easing';
import { valueAt } from '../core/interpolate';
import type { KeySel } from './store';
import {
  addSound, removeSound, activeCamera, keysAt, setEasingAt, addInstance, openBundleFile, sceneBundleFile, addShot, moveShot, removeShot, setSeq, lookThroughShot, beginGesture, createScene, deleteScene, editScene, endGesture, getFP, hasKeyAt, openScene, redo, refreshAssets,
  copySelectedKeys, cutSelectedKeys, deleteSelectedKeys, moveKeysFrom, pasteKeysAtPlayhead, sameKeySel, selectAllKeys, selectedKeyObjects,
  findGroup, groupPicked, ungroupSelected, removeSelected, setCameraValue, setFP, setInstanceValue, setValue as setV, startFoxPack, toggleKey, undo, useFP,
} from './store';
import { frameCount, renderSceneVideo, videoSize } from './renderVideo';
import { downloadBlob } from '../ui/exporter';
import { LivePlayer, mediaBuffer, mediaPeaks } from './audio';
import { envelope, fileTime } from '../core/sound';
import type { SoundClip } from '../core/sound';
import './foxpack.css';
import { canvasMeasurer, setTextMeasurer } from '../core/textMeasure';

const ap = (m: Mat2D, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

/** Where each instance's asset artboard lands in the picture (scene units), top first. */
function instanceQuads(scene: Scene, t: number, cam: Camera, overview?: CamValues): { id: string; corners: { x: number; y: number }[] }[] {
  const { assets } = getFP();
  const list = sceneDrawList(scene, t, assets, cam, overview);
  return cameraLayers(list).map((cam) => {
    const placed = cam.body[0] as DrawLayer;
    const inst = scene.instances.find((i) => i.id === placed.id);
    const a = assets.get(inst?.asset ?? '');
    const m = mulMat(layerMatrix(cam), layerMatrix(placed));
    const { width: w, height: h } = inst && a ? instanceBox(inst, a) : { width: 0, height: 0 };
    return { id: placed.id, corners: [ap(m, 0, 0), ap(m, w, 0), ap(m, w, h), ap(m, 0, h)] };
  }).reverse();
}

function inQuad(q: { x: number; y: number }[], p: { x: number; y: number }): boolean {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (c !== 0) { if (s && Math.sign(c) !== s) return false; s = Math.sign(c); }
  }
  return true;
}

function Preview() {
  const { scene, time, selected, assetsVersion, shot, seq, view } = useFP();
  const editing = !(seq !== null && scene.shots?.length);
  const over = view === 'overview' && editing;
  const cam = activeCamera(scene, shot);
  const camNow = cameraNow(scene, cam, time);
  // Pulled back: fits the picture and the frame; kept while dragging the frame so it doesn't swim.
  const frozen = useRef<CamValues | null>(null);
  // The overview's look point and zoom (none = through the camera). Layers keep this camera's parallax.
  const overview = over ? frozen.current ?? cameraAt(overviewCamera(scene, camNow), 0) : undefined;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<GLRenderer | null>(null);
  const [box, setBox] = useState({ w: 640, h: 360 });
  const [err, setErr] = useState('');

  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const k = Math.min((r.width - 32) / scene.width, (r.height - 32) / scene.height);
      setBox({ w: Math.max(16, Math.floor(scene.width * k)), h: Math.max(16, Math.floor(scene.height * k)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [scene.width, scene.height]);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      if (!renderer.current) renderer.current = new GLRenderer(canvas.current);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const list = !editing ? sequenceDrawList(scene, seq!, getFP().assets).list : sceneDrawList(scene, time, getFP().assets, cam, overview);
      renderer.current.render(list, { width: box.w * dpr, height: box.h * dpr, effects: resolveEffects(scene, time), depths: sceneDepths(scene), light: lightAt(scene, time), time, frame: Math.round(time * scene.fps) });
      const errs = Object.fromEntries(renderer.current.effectErrors);
      if (JSON.stringify(errs) !== JSON.stringify(getFP().effectErrors)) setFP({ effectErrors: errs });
      setErr('');
    } catch (e) { setErr((e as Error).message); }
  }, [scene, time, box, assetsVersion, shot, seq, view]);

  const k = box.w / scene.width;
  const quads = instanceQuads(scene, time, cam, overview);
  const sel = quads.find((q) => q.id === selected);
  // A selected group: all its members are outlined, and dragging any of them moves them all.
  const group = findGroup(scene, selected);
  const groupQuads = group ? quads.filter((q) => scene.instances.find((i) => i.id === q.id)?.group === group.id) : [];
  // Particle emitters size each particle with Scale, not the area: no handles for them.
  const selInst = sel && scene.instances.find((i) => i.id === sel.id);
  const resizable = selInst && !selInst.particles && !instanceLocked(scene, selInst);

  /** Drag a corner: the instance grows or shrinks around its middle, keeping its shape (one Scale). */
  const onCorner = (e: React.PointerEvent<SVGCircleElement>, corner: number) => {
    if (e.button !== 0 || !sel) return;
    e.stopPropagation();
    const id = sel.id;
    const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const mid = { x: sel.corners.reduce((a, c) => a + c.x, 0) / 4 * k + r.left, y: sel.corners.reduce((a, c) => a + c.y, 0) / 4 * k + r.top };
    const c0 = sel.corners[corner];
    const d0 = Math.hypot(c0.x * k + r.left - mid.x, c0.y * k + r.top - mid.y) || 1;
    const inst = getFP().scene.instances.find((i) => i.id === id)!;
    const s0 = propAt(inst, 'scale', time);
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began) { beginGesture(); began = true; }
      const f = Math.hypot(ev.clientX - mid.x, ev.clientY - mid.y) / d0;
      const v = Math.max(0.01, Number((s0 * f).toFixed(3)));
      editScene((s) => { const i = s.instances.find((x) => x.id === id); if (i) setV(i, 'scale', v, getFP().time); }, false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (began) endGesture(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const p = { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
    // Locked instances (or in a locked group) can't be picked: clicks go through to what's behind.
    const hit = quads.find((q) => inQuad(q.corners, p) && !instanceLocked(scene, scene.instances.find((i) => i.id === q.id)!));
    const s0 = getFP().scene;
    const hitInst = hit && s0.instances.find((i) => i.id === hit.id);
    const keepGroup = !!(group && hitInst?.group === group.id);
    if (!keepGroup) setFP({ selected: hit?.id ?? null, picked: hit ? [hit.id] : [], playing: false });
    else setFP({ playing: false });
    if (!hit) return;
    // What moves: the instance, or every unlocked member of the selected group.
    const movers = (keepGroup ? s0.instances.filter((i) => i.group === group!.id && !i.locked) : [hitInst!]).map((inst) => {
      // A move on screen → a move in the instance's own plane (undo the camera's zoom and turn there).
      const cam = cameraLayers(sceneDrawList(s0, time, getFP().assets, activeCamera(s0), overview)).find((c) => (c.body[0] as DrawLayer).id === inst.id);
      const m = cam ? layerMatrix(cam) : ([1, 0, 0, 1, 0, 0] as Mat2D);
      return { id: inst.id, x0: propAt(inst, 'x', time), y0: propAt(inst, 'y', time), m, det: m[0] * m[3] - m[1] * m[2] || 1 };
    });
    const sx = e.clientX, sy = e.clientY;
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      if (!began) { beginGesture(); began = true; }
      const dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      editScene((s) => {
        const t = getFP().time;
        for (const { id, x0, y0, m, det } of movers) {
          const i = s.instances.find((x) => x.id === id);
          if (!i) continue;
          const lx = (m[3] * dx - m[2] * dy) / det, ly = (-m[1] * dx + m[0] * dy) / det;
          setV(i, 'x', Math.round(x0 + lx), t); setV(i, 'y', Math.round(y0 + ly), t);
        }
      }, false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (began) endGesture(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  return (
    <div className="fp-stage" ref={wrap}>
      <div className="fp-frame" style={{ width: box.w, height: box.h }} onPointerDown={onDown}>
        <canvas ref={canvas} style={{ width: box.w, height: box.h }} />
        {groupQuads.length > 0 && (
          <svg className="fp-overlay" width={box.w} height={box.h}>
            {groupQuads.map((q) => <polygon key={q.id} points={q.corners.map((c) => `${c.x * k},${c.y * k}`).join(' ')} />)}
          </svg>
        )}
        {sel && (
          <svg className="fp-overlay" width={box.w} height={box.h}>
            <polygon points={sel.corners.map((c) => `${c.x * k},${c.y * k}`).join(' ')} />
            {resizable && sel.corners.map((c, i) => (
              <circle key={i} className="fp-handle" cx={c.x * k} cy={c.y * k} r={5} style={{ cursor: i % 2 ? 'nesw-resize' : 'nwse-resize' }}
                onPointerDown={(e) => onCorner(e, i)}><title>Drag to resize (keeps its shape)</title></circle>
            ))}
          </svg>
        )}
        {over && overview && <CameraFrame k={k} w={box.w} h={box.h} view={overview} onDrag={(on) => { frozen.current = on ? overview : null; }} />}
        {!over && editing && selected === 'camera' && cam.follow && <FollowZone f={cam.follow} w={box.w} h={box.h} />}
        {editing && (
          <div className="fp-viewseg" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" className={!over ? 'on' : ''} onClick={() => setFP({ view: 'camera' })} title="See the picture through the camera">Camera</button>
            <button type="button" className={over ? 'on' : ''} onClick={() => setFP({ view: 'overview' })} title="Pull back to see the camera's frame: drag its edge to move the camera, a corner to zoom">Overview</button>
          </div>
        )}
        {!scene.instances.length && <div className="fp-empty">Add an asset from the left to start the scene.</div>}
      </div>
      {err && <p className="fp-error">{err}</p>}
    </div>
  );
}

/**
 * The camera's frame in the overview: outside it is dimmed. Drag its edge to move the camera,
 * a corner to zoom (keys at the playhead, as when typing the values).
 */
function CameraFrame({ k, w, h, view, onDrag }: { k: number; w: number; h: number; view: { x: number; y: number; zoom: number; rotation: number }; onDrag: (on: boolean) => void }) {
  const { scene, shot, time } = useFP();
  const camera = activeCamera(scene, shot);
  const c = cameraNow(scene, camera, time);
  const f = camera.follow && scene.instances.some((i) => i.id === camera.follow!.target) ? camera.follow : undefined;
  const pts = cameraFrame(scene, c).map((p) => onPicture(scene, view, p)).map((p) => ({ x: p.x * k, y: p.y * k }));
  const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const centre = onPicture(scene, view, c);
  const start = (e: React.PointerEvent, kind: 'move' | 'zoom') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    setFP({ selected: 'camera', playing: false });
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY;
    const box = (el.closest('.fp-frame') as HTMLElement).getBoundingClientRect();
    const cx = box.left + centre.x * k, cy = box.top + centre.y * k;
    const d0 = Math.hypot(sx - cx, sy - cy) || 1;
    let began = false;
    const mv = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      if (!began) { beginGesture(); onDrag(true); began = true; }
      if (kind === 'move') {
        // Screen → main plane: undo the overview's zoom.
        const dx = (ev.clientX - sx) / k / view.zoom, dy = (ev.clientY - sy) / k / view.zoom;
        // Axes that follow an instance are not the camera's to move.
        if (!f?.x) setCameraValue('x', Math.round(c.x + dx), false);
        if (!f?.y) setCameraValue('y', Math.round(c.y + dy), false);
      } else {
        const d = Math.hypot(ev.clientX - cx, ev.clientY - cy) || 1;
        setCameraValue('zoom', Math.max(0.05, Number(((c.zoom * d0) / d).toFixed(3))), false);
      }
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); if (began) { endGesture(); onDrag(false); setFP({}); } };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  return (
    <svg className="fp-camframe" width={w} height={h}>
      <path className="fp-cf-dim" fillRule="evenodd" d={`M0 0H${w}V${h}H0Z M${pts.map((p) => `${p.x} ${p.y}`).join('L')}Z`} />
      <polygon className="fp-cf-frame" points={poly} />
      {f && (() => {
        // The free zone: the followed instance moves inside it without moving the camera.
        const m = { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 };
        const u = { x: (pts[1].x - pts[0].x) / 2, y: (pts[1].y - pts[0].y) / 2 }, v = { x: (pts[3].x - pts[0].x) / 2, y: (pts[3].y - pts[0].y) / 2 };
        const zw = f.x ? f.zoneW / 100 : 1, zh = f.y ? f.zoneH / 100 : 1;
        const z = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => `${m.x + u.x * a * zw + v.x * b * zh},${m.y + u.y * a * zw + v.y * b * zh}`).join(' ');
        return <polygon className="fp-cf-zone" points={z} />;
      })()}
      <polygon className="fp-cf-grip" points={poly} onPointerDown={(e) => start(e, 'move')}><title>The camera: drag its edge to move it</title></polygon>
      {pts.map((p, i) => <rect key={i} className="fp-cf-corner" x={p.x - 5} y={p.y - 5} width={10} height={10} onPointerDown={(e) => start(e, 'zoom')}><title>Drag to zoom</title></rect>)}
      <text className="fp-cf-label" x={pts[0].x + 6} y={pts[0].y + 16}>{c.zoom !== 1 ? `zoom ${c.zoom.toFixed(2)}` : 'camera'}</text>
    </svg>
  );
}

/** Through the camera: the free zone of the instance it follows (while the camera is selected). */
function FollowZone({ f, w, h }: { f: CameraFollow; w: number; h: number }) {
  const zw = f.x ? (f.zoneW / 100) * w : w, zh = f.y ? (f.zoneH / 100) * h : h;
  return (
    <svg className="fp-camframe" width={w} height={h}>
      <rect className="fp-cf-zone" x={(w - zw) / 2} y={(h - zh) / 2} width={zw} height={zh} />
    </svg>
  );
}

/** The preview's sound. */
const player = new LivePlayer();

function Playback() {
  const { scene, time, playing, shot, seq } = useFP();
  const shots = scene.shots ?? [];
  const edit = seq !== null && shots.length > 0;
  const active = shots.find((x) => x.id === shot);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), raf = 0;
    // Sound plays along from where the playhead is, and starts again when playback wraps.
    const sound = () => { const s = getFP(); const ed = s.seq !== null && !!s.scene.shots?.length; void player.start(s.scene, ed, ed ? s.seq! : s.time); };
    sound();
    const tick = (now: number) => {
      const s = getFP();
      const dt = (now - last) / 1000;
      last = now;
      if (s.seq !== null && s.scene.shots?.length) {
        const T = s.seq + dt;
        if (T > sequenceDuration(s.scene)) { setSeq(0); sound(); } else setSeq(T);
      } else {
        // Looking through a shot: play its stretch of time over and over.
        const sh = s.scene.shots?.find((x) => x.id === s.shot);
        const from = sh ? sh.from : 0, to = sh ? sh.to : s.scene.duration;
        const t = s.time + dt;
        if (t > to || t < from) { setFP({ time: from }); sound(); } else setFP({ time: t });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); player.stop(); };
  }, [playing]);
  const frame = 1 / scene.fps;
  const len = edit ? sequenceDuration(scene) : scene.duration;
  const now = edit ? seq! : time;
  const go = (v: number) => { const c = Math.max(0, Math.min(len, v)); if (edit) setSeq(c); else setFP({ time: c }); setFP({ playing: false }); };
  const starts = shotStarts(scene);
  return (
    <div className="fp-play-wrap">
      <div className="fp-play">
        <button type="button" className="fp-btn" onClick={() => setFP({ playing: !playing })} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
        <button type="button" className="fp-btn" onClick={() => go(now - frame)} aria-label="Previous frame">‹</button>
        <button type="button" className="fp-btn" onClick={() => go(now + frame)} aria-label="Next frame">›</button>
        {shots.length > 0 && (
          <div className="fp-seg" role="group" aria-label="Timeline">
            <button type="button" className={!edit ? 'on' : ''} onClick={() => { if (edit) setFP({ seq: null, playing: false }); }} title="Scene time: place and animate things">Scene</button>
            <button type="button" className={edit ? 'on' : ''} onClick={() => { if (!edit) { const i = Math.max(0, shots.findIndex((x) => x.id === shot)); setSeq(starts[i] + (active && time >= active.from && time <= active.to ? time - active.from : 0)); setFP({ playing: false }); } }} title="The edit: the shots one after another, as the video will be">Edit</button>
          </div>
        )}
        <KeyEasing />
        <KeyTools />
        <span className="fp-time">{edit ? `edit ${now.toFixed(2)} / ${len.toFixed(2)} s · scene ${time.toFixed(2)}` : `${time.toFixed(2)} / ${len.toFixed(2)} s · frame ${Math.round(time * scene.fps)}`}</span>
      </div>
      <div className="fp-scrub-row">
        <span className="fp-tk-name fp-muted">{edit ? 'Edit' : 'Time'}</span>
        <div className="fp-scrub">
          {edit
            ? shots.map((sh, i) => <span key={sh.id} className={`fp-shotband${sh.id === shot ? ' on' : ''}`} style={{ left: `${(starts[i] / len) * 100}%`, width: `${(shotLength(sh) / len) * 100}%` }}>{sh.name}</span>)
            : active && <span className="fp-shotband on" style={{ left: `${(active.from / len) * 100}%`, width: `${((active.to - active.from) / len) * 100}%` }}>{active.name}</span>}
          <input type="range" min={0} max={len} step={frame / 4} value={now} onChange={(e) => go(Number(e.target.value))} aria-label="Playhead" />
        </div>
      </div>
    </div>
  );
}

/** The easing of the selection's keys at the playhead: how they move on to the next keys. */
function KeyEasing() {
  const { scene, selected, shot, time, selectedKeys } = useFP();
  const picked = selectedKeys.length > 0;
  const keys = picked ? selectedKeyObjects(scene, selectedKeys) : keysAt(scene, selected, shot, time);
  if (!keys.length) return null;
  const e = keys.every((k) => k.easing === keys[0].easing) ? keys[0].easing : '';
  return (
    <label className="fp-ease" title={picked ? 'How the selected keys move on to the next ones' : 'How the keys here move on to the next ones'}>
      <span>◆ {picked ? `${selectedKeys.length} selected` : keys.length > 1 ? `${keys.length} keys` : 'key'}</span>
      <select value={e} onChange={(ev) => setEasingAt(ev.target.value as EasingName)}>
        {!e && <option value="">mixed</option>}
        {EASINGS.filter((x) => x.id !== 'custom' || e === 'custom').map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
      </select>
    </label>
  );
}

/** Copy, paste and delete for the timeline's keys (also ⌘C, ⌘X, ⌘V, ⌫). */
function KeyTools() {
  const { selectedKeys, copiedKeys } = useFP();
  if (!selectedKeys.length && !copiedKeys) return null;
  return (
    <span className="fp-keytools" role="group" aria-label="Keyframes">
      {selectedKeys.length > 0 && (
        <>
          <button type="button" className="fp-btn small" onClick={() => copySelectedKeys()} title="Copy the selected keys (⌘C)">Copy</button>
          <button type="button" className="fp-btn small" onClick={() => deleteSelectedKeys()} title="Delete the selected keys (⌫)">Delete</button>
        </>
      )}
      {copiedKeys > 0 && <button type="button" className="fp-btn small" onClick={() => pasteKeysAtPlayhead()} title="Paste the copied keys at the playhead (⌘V). Keys from one row go onto the selected instance or camera; keys from several rows go back to their own rows.">Paste</button>}
    </span>
  );
}

const CAMERA_LABELS: Record<string, string> = { x: 'Look X', y: 'Look Y', zoom: 'Zoom', rotation: 'Turn' };
const INSTANCE_LABELS: Record<string, string> = { x: 'X', y: 'Y', scale: 'Scale', rotation: 'Turn', opacity: 'Opacity' };
const LOOK_LABELS: Record<string, string> = { fog: 'Fog', fogNear: 'Fog from', fogFar: 'Fog to', blur: 'Blur', focus: 'Focus', focusRange: 'Focus range', light: 'Light', lightAngle: 'Light from', lightHeight: 'Light height' };
const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(Math.abs(v) >= 100 ? 0 : 2))) : '');

/**
 * The timeline under the playback bar: a row for the camera in use and one per instance, with
 * a bar for when it plays and its keys. Drag a bar to move the instance in time (keys too),
 * click a key to select it (Shift-click for more) and move the playhead there, drag to move the
 * selected keys, click an empty spot to move the playhead (and drop the key selection).
 */
function Tracks() {
  const { scene, time, selected, shot, seq, assets, selectedKeys } = useFP();
  const lane = useRef<HTMLDivElement>(null);
  // Rows opened to list their keyed values (kept while the timeline is shown).
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  if (seq !== null && scene.shots?.length) return null;
  const D = scene.duration;
  const pct = (t: number) => `${(Math.max(0, Math.min(D, t)) / D) * 100}%`;
  const snap = (t: number) => Math.max(0, Math.min(D, Math.round(t * scene.fps) / scene.fps));
  const cam = activeCamera(scene, shot);
  const camName = scene.shots?.find((x) => x.id === shot)?.name;

  /** A drag along the lane: calls `move` with the total change so far in seconds (whole frames); a click without moving calls `click`. */
  const drag = (e: React.PointerEvent, move: (dt: number) => void, click: () => void) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const w = lane.current?.getBoundingClientRect().width ?? 1;
    const x0 = e.clientX;
    let began = false, last = 0;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => {
      const dt = Math.round((((ev.clientX - x0) / w) * D) * scene.fps) / scene.fps;
      if (!began && Math.abs(ev.clientX - x0) < 3) return;
      if (!began) { beginGesture(); began = true; }
      if (dt !== last) { move(dt); last = dt; }
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); if (began) endGesture(); else click(); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  /** Whether a key is selected: by itself, or with its whole row at that time. */
  const covered = (k: KeySel) => selectedKeys.some((x) => x.owner === k.owner && same(x.time, k.time) && (!x.prop || x.prop === k.prop));
  /** A dot: the keys it stands for at time t (one row's, a value's, or several effects'). */
  const keyDot = (t: number, n: number, sels: KeySel[], panel: string, what: string) => {
    const on = sels.length > 0 && sels.every(covered);
    return (
      <span key={n} className={`fp-tk-key${on ? ' on' : ''}`} onClick={(e) => e.stopPropagation()} style={{ left: pct(t) }}
        title={`${what}: key at ${t.toFixed(2)} s. Click to select it (Shift-click to add more), drag to move the selected keys. ⌘C copy, ⌘V paste at the playhead, ⌫ delete.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const cur = getFP().selectedKeys;
          if (e.shiftKey) { e.stopPropagation(); setFP({ selected: panel, playing: false, selectedKeys: on ? cur.filter((k) => !sels.some((x) => sameKeySel(k, x))) : [...cur, ...sels] }); return; }
          const sel = on ? cur : sels;
          setFP({ selected: panel, selectedKeys: sel });
          // Moves from where the keys were when the drag began (no drift from many small steps).
          const before = structuredClone(getFP().scene);
          drag(e, (dt) => { const d = moveKeysFrom(before, sel, dt); setFP({ time: snap(t + d) }); }, () => setFP({ time: t, playing: false, selectedKeys: sels }));
        }} />
    );
  };
  const laneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setFP({ time: snap(((e.clientX - r.left) / r.width) * D), playing: false, ...(e.shiftKey ? {} : { selectedKeys: [] }) });
  };

  /** A value with keys: its own row under its owner's, listed when the owner is opened. */
  interface ValueRow { owner: string; prop: string; label: string; keys: Keyframe[] }
  const valueRows = (owner: string, o: { tracks: Partial<Record<string, Keyframe[]>> } | undefined, label: (p: string) => string): ValueRow[] =>
    Object.entries(o?.tracks ?? {}).filter(([, ks]) => ks?.length).map(([prop, ks]) => ({ owner, prop, label: label(prop), keys: ks! }));
  const timesOf = (vs: ValueRow[]) => [...new Set(vs.flatMap((v) => v.keys.map((k) => k.time)))].sort((a, b) => a - b);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const opener = (id: string, n: number) => n > 0
    ? <button type="button" className="fp-tk-open" onClick={(e) => { e.stopPropagation(); toggle(id); }} aria-expanded={open.has(id)} title={open.has(id) ? 'Hide the keyed values' : `List the ${n} keyed value${n > 1 ? 's' : ''} on their own rows`}>{open.has(id) ? '▾' : '▸'}</button>
    : <span className="fp-tk-open" />;
  const subRows = (id: string, vs: ValueRow[], panel: string) => open.has(id) && vs.map((v) => (
    <div key={`${v.owner}/${v.prop}`} className="fp-tk-row fp-tk-sub">
      <div className="fp-tk-name" onClick={() => setFP({ selected: panel })} title={v.label}>
        <span>{v.label}</span><span className="fp-tk-val">{fmt(valueAt(v.keys, time, v.keys[0].value) as number)}</span>
      </div>
      <div className="fp-tk-lane" onClick={laneClick}>
        {v.keys.map((k, n) => keyDot(k.time, n, [{ owner: v.owner, time: k.time, prop: v.prop }], panel, v.label))}
        <span className="fp-tk-head" style={{ left: pct(time) }} />
      </div>
    </div>
  ));

  const camVals = valueRows('camera', cam, (p) => CAMERA_LABELS[p] ?? p);
  const lookVals = valueRows('look', scene.look, (p) => LOOK_LABELS[p] ?? p);
  const fxVals = (scene.effects ?? []).flatMap((e) => {
    const def = effectDef(e);
    const name = e.name || def?.name || e.type;
    return valueRows(`fx:${e.id}`, e.params, (p) => `${name} · ${def?.params.find((x) => x.id === p)?.label ?? p}`);
  });
  /** Dots of a row that stands for several owners (Effects): each dot picks every owner with a key then. */
  const groupSels = (vs: ValueRow[], t: number): KeySel[] => [...new Set(vs.filter((v) => v.keys.some((k) => same(k.time, t))).map((v) => v.owner))].map((owner) => ({ owner, time: t }));
  const rows = [...scene.instances].sort((a, b) => a.depth - b.depth);
  return (
    <div className="fp-tracks">
      <div className={`fp-tk-row${selected === 'camera' ? ' on' : ''}`}>
        <div className="fp-tk-name" onClick={() => setFP({ selected: 'camera' })}>{opener('camera', camVals.length)}🎥 {camName ? `Camera · ${camName}` : 'Camera'}</div>
        <div className="fp-tk-lane" ref={lane} onClick={laneClick}>
          {shot && (() => { const sh = scene.shots!.find((x) => x.id === shot)!; return <span className="fp-tk-shot" style={{ left: pct(sh.from), width: `${((sh.to - sh.from) / D) * 100}%` }} />; })()}
          {timesOf(camVals).map((t, n) => keyDot(t, n, [{ owner: 'camera', time: t }], 'camera', 'Camera'))}
          <span className="fp-tk-head" style={{ left: pct(time) }} />
        </div>
      </div>
      {subRows('camera', camVals, 'camera')}
      {lookVals.length > 0 && (
        <>
          <div className={`fp-tk-row${selected === 'look' ? ' on' : ''}`}>
            <div className="fp-tk-name" onClick={() => setFP({ selected: 'look' })}>{opener('look', lookVals.length)}🎨 Look</div>
            <div className="fp-tk-lane" onClick={laneClick}>
              {timesOf(lookVals).map((t, n) => keyDot(t, n, [{ owner: 'look', time: t }], 'look', 'Look'))}
              <span className="fp-tk-head" style={{ left: pct(time) }} />
            </div>
          </div>
          {subRows('look', lookVals, 'look')}
        </>
      )}
      {fxVals.length > 0 && (
        <>
          <div className={`fp-tk-row${selected === 'effects' ? ' on' : ''}`}>
            <div className="fp-tk-name" onClick={() => setFP({ selected: 'effects' })}>{opener('effects', fxVals.length)}✨ Effects</div>
            <div className="fp-tk-lane" onClick={laneClick}>
              {timesOf(fxVals).map((t, n) => keyDot(t, n, groupSels(fxVals, t), 'effects', 'Effects'))}
              <span className="fp-tk-head" style={{ left: pct(time) }} />
            </div>
          </div>
          {subRows('effects', fxVals, 'effects')}
        </>
      )}
      {rows.map((inst) => {
        const end = instanceEnd(inst, assets.get(inst.asset), D);
        const on = selected === inst.id;
        const edit = (fn: (i: Instance) => void) => editScene((s) => { const i = s.instances.find((x) => x.id === inst.id); if (i) fn(i); }, false);
        const vals = valueRows(inst.id, inst, (p) => INSTANCE_LABELS[p] ?? p);
        return (
          <div key={inst.id} className="fp-tk-group">
          <div className={`fp-tk-row${on ? ' on' : ''}${instanceShown(scene, inst) ? '' : ' off'}`}>
            <div className="fp-tk-name" onClick={() => setFP({ selected: inst.id })} title={`depth ${inst.depth}${depthLabel(scene, inst.depth) ? ` · ${depthLabel(scene, inst.depth)}` : ''}`}>{opener(inst.id, vals.length)}{inst.particles ? '❄ ' : ''}{inst.name}</div>
            <div className="fp-tk-lane" onClick={laneClick}>
              <span className={`fp-tk-bar${inst.loop ? ' loop' : ''}`} onClick={(e) => e.stopPropagation()} style={{ left: pct(inst.start), width: `${((end - inst.start) / D) * 100}%` }}
                title={`Plays from ${inst.start.toFixed(2)} s${inst.loop ? ', looping' : ` to ${end.toFixed(2)} s, then holds`}. Drag to move it (and its keys) in time.`}
                onPointerDown={(e) => {
                  setFP({ selected: inst.id });
                  // From where it was when the drag began (no drift from many small steps).
                  const before = structuredClone(getFP().scene.instances.find((x) => x.id === inst.id)!);
                  drag(e, (dt) => edit((i) => { const d = Math.max(dt, -before.start); i.start = before.start; i.tracks = structuredClone(before.tracks); shiftInstance(i, d); }), () => {});
                }} />
              {timesOf(vals).map((t, n) => keyDot(t, n, [{ owner: inst.id, time: t }], inst.id, inst.name))}
              <span className="fp-tk-head" style={{ left: pct(time) }} />
            </div>
          </div>
          {subRows(inst.id, vals, inst.id)}
          </div>
        );
      })}
      {(scene.sounds ?? []).map((c) => {
        const edit = (fn: (x: SoundClip) => void) => editScene((s) => { const x = s.sounds?.find((y) => y.id === c.id); if (x) fn(x); }, false);
        return (
          <div key={c.id} className={`fp-tk-row${selected === 'sounds' ? ' on' : ''}${c.muted ? ' off' : ''}`}>
            <div className="fp-tk-name" onClick={() => setFP({ selected: 'sounds' })} title={c.follow === 'scene' && scene.shots?.length ? 'Follows the action (heard wherever a shot shows it)' : 'Follows the edit'}>🔊 {c.name}</div>
            <div className="fp-tk-lane" onClick={laneClick}>
              <span className="fp-tk-bar fp-tk-sound" onClick={(e) => e.stopPropagation()} style={{ left: pct(c.start), width: `${(Math.max(0, Math.min(c.length, D - c.start)) / D) * 100}%` }}
                title={`${c.name}: from ${c.start.toFixed(2)} s for ${c.length.toFixed(2)} s. Drag to move it.`}
                onPointerDown={(e) => { setFP({ selected: 'sounds' }); const s0 = c.start; drag(e, (dt) => edit((x) => { x.start = Math.max(0, Number((s0 + dt).toFixed(4))); }), () => {}); }}>
                <Wave clip={c} visible={Math.max(0, Math.min(c.length, D - c.start))} />
              </span>
              <span className="fp-tk-head" style={{ left: pct(time) }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A clip's waveform (its trimmed, looped, faded part), drawn when the file is decoded. */
function Wave({ clip, visible }: { clip: SoundClip; visible: number }) {
  const [buf, setBuf] = useState<AudioBuffer | null>(null);
  useEffect(() => { let on = true; void mediaBuffer(clip.media).then((b) => { if (on) setBuf(b); }); return () => { on = false; }; }, [clip.media]);
  if (!buf) return null;
  const pk = mediaPeaks(clip.media, buf);
  const N = 240, top: string[] = [], bot: string[] = [];
  for (let j = 0; j <= N; j++) {
    const u = (visible * j) / N;
    const ft = fileTime(clip, u, buf.duration);
    const v = ft < buf.duration ? pk[Math.min(pk.length - 1, Math.floor((ft / buf.duration) * pk.length))] * envelope(clip, u) : 0;
    const x = (j / N) * 100, y = Math.min(1, v) * 0.95;
    top.push(`${x},${-y}`); bot.unshift(`${x},${y}`);
  }
  return <svg className="fp-wave" viewBox="0 -1 100 2" preserveAspectRatio="none"><polygon points={[...top, ...bot].join(' ')} /></svg>;
}


function NumField({ label, value, onChange, step = 1, keyed, onKey, title, readOnly }: { label: string; value: number; onChange: (v: number) => void; step?: number; keyed?: boolean | null; onKey?: () => void; title?: string; readOnly?: boolean }) {
  const [v, setV2] = useState(String(value));
  useEffect(() => setV2(String(Number(value.toFixed(3)))), [value]);
  const commit = () => { const n = parseFloat(v); if (Number.isFinite(n) && Math.abs(n - value) > 1e-9) onChange(n); else setV2(String(Number(value.toFixed(3)))); };
  return (
    <label className="fp-field" title={title}>
      <span>{label}</span>
      <input inputMode="decimal" value={v} step={step} readOnly={readOnly} onChange={(e) => setV2(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {onKey && <button type="button" className={`fp-key${keyed ? ' on' : ''}`} onClick={onKey} title={keyed ? 'Remove the keyframe here' : 'Add a keyframe here'} aria-label={`${label} keyframe`}>{keyed ? '◆' : '◇'}</button>}
    </label>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="fp-sec"><h3>{title}</h3>{children}</section>;

function InstancePanel({ inst }: { inst: Instance }) {
  const { time, assets } = useFP();
  const a = assets.get(inst.asset);
  const set = (fn: (i: Instance) => void) => editScene((s) => { const i = s.instances.find((x) => x.id === inst.id); if (i) fn(i); });
  const keyed = (p: InstanceProp) => (inst.tracks[p]?.length ? hasKeyAt(inst, p, time) : false);
  const field = (p: InstanceProp, label: string, step = 1) => (
    <NumField label={label} value={propAt(inst, p, time)} step={step} keyed={keyed(p)} onChange={(v) => setInstanceValue(inst.id, p, v)}
      onKey={() => editScene((s) => { const i = s.instances.find((x) => x.id === inst.id); if (i) toggleKey(i, p, getFP().time); })} />
  );
  return (
    <>
      <Section title="Instance">
        <label className="fp-field wide"><span>Name</span><input value={inst.name} onChange={(e) => set((i) => { i.name = e.target.value; })} /></label>
        <p className="fp-muted">Asset: {a ? a.name : 'missing from the library'}</p>
        <label className="fp-field wide"><span>Plays</span>
          <select value={inst.clip ?? ''} onChange={(e) => set((i) => { if (e.target.value) i.clip = e.target.value; else delete i.clip; })}>
            <option value="">the whole animation{a ? ` (${a.duration} s)` : ''}</option>
            {a?.clips?.map((c) => <option key={c.id} value={c.id}>clip “{c.name}” ({(c.to - c.from).toFixed(2)} s)</option>)}
          </select>
        </label>
        <div className="fp-grid">
          <NumField label="Start" value={inst.start} step={0.1} onChange={(v) => set((i) => { i.start = Math.max(0, v); })} title="Scene time when it starts playing (before that it shows its first frame)" />
          <NumField label="Speed" value={inst.speed} step={0.1} onChange={(v) => set((i) => { i.speed = Math.max(0, v); })} />
          <NumField label="Depth" value={inst.depth} step={0.1} onChange={(v) => set((i) => { i.depth = v; })} title="1 = the main plane; 2 = twice as far (moves half as much with the camera); 0 or negative = in front of it (0 moves twice as much, -1 three times)" />
          <NumField label="Steps/s" value={inst.step ?? 0} step={1} onChange={(v) => set((i) => { if (v > 0) i.step = Math.round(v); else delete i.step; })} title="Motion in steps (e.g. 8 for a choppy hand-made look); 0 = as the scene" />
        </div>
        <LayerPick inst={inst} />
        <label className="fp-check"><input type="checkbox" checked={inst.loop} onChange={(e) => set((i) => { i.loop = e.target.checked; })} /> Loop (off: holds its last frame)</label>
        <label className="fp-check"><input type="checkbox" checked={!!inst.hidden} onChange={(e) => set((i) => { if (e.target.checked) i.hidden = true; else delete i.hidden; })} /> Hidden</label>
        <label className="fp-check"><input type="checkbox" checked={!!inst.locked} onChange={(e) => set((i) => { if (e.target.checked) i.locked = true; else delete i.locked; })} /> Locked (can't be picked in the picture)</label>
      </Section>
      <Section title="Placement">
        <div className="fp-grid">{field('x', 'X')}{field('y', 'Y')}{field('scale', 'Scale', 0.05)}{field('rotation', 'Turn')}</div>
        {field('opacity', 'Opacity', 0.05)}
        <p className="fp-muted">Drag it in the picture to move it. ◇ keys a value at the playhead; once a value has keys, changing it keys it.</p>
      </Section>
      <ParticlesSection inst={inst} />
      <button type="button" className="fp-btn danger" onClick={removeSelected}>Remove from scene</button>
    </>
  );
}

/** A group: its name, hiding and locking, its depth (all members shift together), its members. */
function GroupPanel({ g }: { g: InstanceGroup }) {
  const { scene } = useFP();
  const members = listOrder(scene, scene.instances.filter((i) => i.group === g.id));
  const set = (fn: (x: InstanceGroup) => void) => editScene((s) => { const x = s.groups?.find((y) => y.id === g.id); if (x) fn(x); });
  const front = members[0]?.depth ?? 1;
  return (
    <>
      <Section title="Group">
        <label className="fp-field wide"><span>Name</span><TextField label="Group name" value={g.name} onCommit={(v) => set((x) => { x.name = v || x.name; })} /></label>
        <NumField label="Depth" value={front} step={0.1} title="The depth of its nearest instance: changing it moves every instance in the group by the same amount"
          onChange={(v) => editScene((s) => { for (const i of s.instances) if (i.group === g.id) i.depth = Number((i.depth + v - front).toFixed(6)); })} />
        <label className="fp-check"><input type="checkbox" checked={!!g.hidden} onChange={(e) => set((x) => { if (e.target.checked) x.hidden = true; else delete x.hidden; })} /> Hidden</label>
        <label className="fp-check"><input type="checkbox" checked={!!g.locked} onChange={(e) => set((x) => { if (e.target.checked) x.locked = true; else delete x.locked; })} /> Locked (can't be picked in the picture)</label>
        <p className="fp-muted">Drag any of its instances in the picture to move them all. Drawing order still follows each one's depth.</p>
      </Section>
      <Section title={`Instances (${members.length})`}>
        <ul className="fp-list">
          {members.map((m) => <li key={m.id} onClick={() => setFP({ selected: m.id, picked: [m.id] })}>{m.name} <span className="fp-muted">{depthLabel(scene, m.depth) ?? `depth ${m.depth}`}</span></li>)}
        </ul>
      </Section>
      <div className="fp-actions-row">
        <button type="button" className="fp-btn" onClick={() => ungroupSelected()} title="Take it apart: the instances stay (⇧⌘G)">Ungroup</button>
        <button type="button" className="fp-btn danger" onClick={removeSelected} title="Remove the group and its instances from the scene (⌫)">Remove with its instances</button>
      </div>
    </>
  );
}

/** Puts an instance on a named depth (names are given in the Parallax panel). */
function LayerPick({ inst }: { inst: Instance }) {
  const { scene } = useFP();
  const named = depthLabels(scene);
  const cur = named.find((n) => Math.abs(n.depth - inst.depth) < 1e-6);
  return (
    <label className="fp-field wide" title="Put it on a named depth. Name depths in Parallax (left list)."><span>Layer</span>
      <select value={cur ? String(cur.depth) : ''} onChange={(e) => {
        if (e.target.value === 'name') { setFP({ selected: 'parallax' }); return; }
        if (e.target.value === '') return;
        const d = Number(e.target.value);
        editScene((s) => { const i = s.instances.find((x) => x.id === inst.id); if (i) i.depth = d; });
      }}>
        {!cur && <option value="">depth {inst.depth} (no name)</option>}
        {named.map((n) => <option key={n.depth} value={String(n.depth)}>{n.label} (depth {n.depth})</option>)}
        <option value="name">Name depths…</option>
      </select>
    </label>
  );
}

/** Particles: the instance emits copies of its asset. */
function ParticlesSection({ inst }: { inst: Instance }) {
  const p = inst.particles;
  const set = (fn: (q: Particles, i: Instance) => void) => editScene((s) => { const i = s.instances.find((x) => x.id === inst.id); if (i?.particles) fn(i.particles, i); });
  const turnOn = (on: boolean) => editScene((s) => {
    const i = s.instances.find((x) => x.id === inst.id);
    if (!i) return;
    if (!on) { delete i.particles; return; }
    // Snow over the whole picture by default: a line along the top, small flakes.
    i.particles = { ...PARTICLE_DEFAULTS, ...PARTICLE_PRESETS[0].set, width: s.width * 1.2, seed: Math.floor(Math.random() * 9999) + 1 };
    i.base.y = -40; i.base.x = s.width / 2; i.base.scale = Math.min(i.base.scale, 0.15);
  });
  const num = (k: keyof Particles, label: string, step: number, title: string, min = 0) => (
    <NumField label={label} value={(p?.[k] as number | undefined) ?? (PARTICLE_DEFAULTS[k] as number)} step={step} title={title}
      onChange={(v) => set((q) => { (q as unknown as Record<string, number>)[k] = Math.max(min, v); })} />
  );
  return (
    <Section title="Particles">
      <label className="fp-check"><input type="checkbox" checked={!!p} onChange={(e) => turnOn(e.target.checked)} /> Emit particles: many copies of this asset</label>
      {p && (
        <>
          <label className="fp-field wide"><span>Preset</span>
            <select value="" onChange={(e) => { const pr = PARTICLE_PRESETS.find((x) => x.name === e.target.value); if (pr) set((q) => Object.assign(q, pr.set)); }}>
              <option value="">Apply a preset…</option>
              {PARTICLE_PRESETS.map((x) => <option key={x.name}>{x.name}</option>)}
            </select>
          </label>
          <div className="fp-grid">
            {num('rate', 'Per second', 1, 'New particles each second')}
            {num('burst', 'Burst', 10, 'Particles all at once when it starts (at Start)')}
            {num('life', 'Life', 0.5, 'Seconds each particle lives')}
            {num('fade', 'Fade', 0.05, 'Part of the life spent fading in and out (0–0.5)')}
            {num('width', 'Area W', 10, 'Width of the area they start in (scene units)')}
            {num('height', 'Area H', 10, 'Height of the area they start in')}
            {num('speed', 'Speed', 10, 'Units per second')}
            {num('speedVar', '± speed', 0.1, 'How much speeds differ (0–1)')}
            {num('direction', 'Direction', 5, 'Degrees: 0 = up, 90 = right, 180 = down', -360)}
            {num('spread', '± angle', 5, 'How far directions differ, degrees')}
            {num('gravity', 'Gravity', 20, 'Pull downwards, units per second² (negative floats up)', -10000)}
            {num('sway', 'Sway', 5, 'Side-to-side drift, units')}
            {num('swayRate', 'Sways/s', 0.1, 'How often they sway, per second')}
            {num('spin', 'Spin', 10, 'Turning, up to this many degrees per second either way')}
            {num('sizeVar', '± size', 0.1, 'How much sizes differ (0–1); Scale above sets the size')}
            {num('seed', 'Variation', 1, 'Another number: other random particles', 1)}
          </div>
          <label className="fp-check"><input type="checkbox" checked={p.prewarm} onChange={(e) => set((q) => { q.prewarm = e.target.checked; })} /> Already going when the scene starts</label>
          <p className="fp-muted">The position is the middle of the emitter area (outlined in the picture while selected); Scale sizes each particle. Each particle plays the asset{inst.clip ? '’s clip' : ''} from its birth. Put a second emitter at another depth for layers of snow.</p>
        </>
      )}
    </Section>
  );
}

/** One keyable look value. */
function LookField({ p, label, step = 0.05, title }: { p: LookProp; label: string; step?: number; title?: string }) {
  const { scene, time } = useFP();
  const look = scene.look ?? { base: {}, tracks: {} };
  const keyed = look.tracks[p]?.length ? !!look.tracks[p]!.find((k) => Math.abs(k.time - time) < 1e-4) : false;
  const withLook = (fn: (l: Required<Pick<Look, 'base' | 'tracks'>> & Look) => void) => editScene((s) => {
    if (!s.look) s.look = { base: {}, tracks: {} };
    fn(s.look as Required<Pick<Look, 'base' | 'tracks'>> & Look);
  });
  return (
    <NumField label={label} value={lookAt(scene, p, time)} step={step} title={title} keyed={keyed}
      onChange={(v) => withLook((l) => { const full = { base: { ...LOOK_DEFAULTS, ...l.base }, tracks: l.tracks }; setV(full, p, v, getFP().time); l.base[p] = full.base[p]; })}
      onKey={() => withLook((l) => { const full = { base: { ...LOOK_DEFAULTS, ...l.base }, tracks: l.tracks }; toggleKey(full, p, getFP().time); l.base[p] = full.base[p]; })} />
  );
}

function LookPanel() {
  const { scene } = useFP();
  const fogColor = scene.look?.fogColor ?? scene.background;
  return (
    <>
      <Section title="Light">
        <div className="fp-grid">
          <LookField p="light" label="Strength" title="How strongly faces with heights are shaded (0 = off, 1 = full)" />
          <LookField p="lightAngle" label="From" step={5} title="Where the light comes from, in degrees: 0 = top, 90 = right, -90 = left" />
          <LookField p="lightHeight" label="Height" step={5} title="How high the sun stands, in degrees: low = strong contrast, 90 = straight on" />
        </div>
        <p className="fp-muted">Shades each face by how it turns towards the light, for the low-poly look. It needs heights on the points: generate them in Velori (Heights, on a path or group). Flat shapes keep their colour.</p>
      </Section>
      <Section title="Fog">
        <div className="fp-grid">
          <LookField p="fog" label="Amount" title="How much of the fog colour the farthest layers take (0–1)" />
          <label className="fp-field"><span>Colour</span><FpColor label="Fog colour" value={/^#[0-9a-f]{6}$/i.test(fogColor) ? fogColor : '#ffffff'} onChange={(c) => editScene((s) => { s.look = { base: {}, tracks: {}, ...s.look, fogColor: c }; })} /></label>
          <LookField p="fogNear" label="From" step={0.1} title="Depth where fog starts (nearer layers are clear)" />
          <LookField p="fogFar" label="To" step={0.1} title="Depth where it reaches its full amount" />
        </div>
        <p className="fp-muted">Layers further away fade into the fog colour, the classic low-poly distance. Usually the sky's colour.</p>
      </Section>
      <Section title="Focus (depth of field)">
        <div className="fp-grid">
          <LookField p="blur" label="Blur" step={1} title="Blur (in scene pixels) of layers far from the focus; 0 = everything sharp" />
          <LookField p="focus" label="Focus" step={0.1} title="The depth that stays sharp" />
          <LookField p="focusRange" label="Range" step={0.1} title="How far from the focus the blur reaches its full amount" />
        </div>
        <p className="fp-muted">Key Focus to pull focus from one layer to another.</p>
      </Section>
    </>
  );
}

/** One keyable slider of an effect. */
function EffectField({ e, p }: { e: SceneEffect; p: EffectParamDef }) {
  const { time } = useFP();
  const keyed = !!e.params.tracks[p.id]?.find((k) => Math.abs(k.time - time) < 1e-4);
  const edit = (fn: (x: SceneEffect) => void) => editScene((s) => { const x = s.effects?.find((y) => y.id === e.id); if (x) { x.params.base[p.id] ??= p.default; fn(x); } });
  const v = effectValue(e, p, time);
  // A 0 / 1 slider is a switch.
  if (p.min === 0 && p.max === 1 && p.step === 1) {
    return (
      <label className="fp-field fp-switch" title={p.title}>
        <input type="checkbox" checked={v >= 0.5} onChange={(ev) => edit((x) => setV(x.params as never, p.id as never, ev.target.checked ? 1 : 0, getFP().time))} />
        <span>{p.label}</span>
        <button type="button" className={`fp-key${keyed ? ' on' : ''}`} onClick={(ev) => { ev.preventDefault(); edit((x) => toggleKey(x.params as never, p.id as never, getFP().time)); }} title={keyed ? 'Remove the keyframe here' : 'Add a keyframe here'} aria-label={`${p.label} keyframe`}>{keyed ? '◆' : '◇'}</button>
      </label>
    );
  }
  return (
    <NumField label={p.label} value={v} step={p.step ?? 0.05} title={p.title} keyed={keyed}
      onChange={(v) => edit((x) => setV(x.params as never, p.id as never, Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v)), getFP().time))}
      onKey={() => edit((x) => toggleKey(x.params as never, p.id as never, getFP().time))} />
  );
}

/** The GLSL of a custom effect: applied when the field loses focus or with ⌘↵. */
function CodeEditor({ e }: { e: SceneEffect }) {
  const [code, setCode] = useState(e.code ?? '');
  useEffect(() => setCode(e.code ?? ''), [e.code]);
  const apply = () => { if (code !== e.code) editScene((s) => { const x = s.effects?.find((y) => y.id === e.id); if (x) x.code = code; }); };
  return (
    <textarea className="fp-code" spellCheck={false} value={code} rows={Math.min(24, Math.max(8, code.split('\n').length + 1))}
      onChange={(ev) => setCode(ev.target.value)} onBlur={apply}
      onKeyDown={(ev) => {
        if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); apply(); }
        if (ev.key === 'Tab') { ev.preventDefault(); const t = ev.currentTarget, a = t.selectionStart; setCode(code.slice(0, a) + '  ' + code.slice(t.selectionEnd)); requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; }); }
      }}
      aria-label="Effect code (GLSL)" />
  );
}

/** The sliders of a custom effect: names (used in the code as p_<name>), labels, defaults and ranges. */
function SliderEditor({ e }: { e: SceneEffect }) {
  const params = e.customParams ?? [];
  const edit = (fn: (ps: EffectParamDef[]) => void) => editScene((s) => { const x = s.effects?.find((y) => y.id === e.id); if (x) { x.customParams ??= []; fn(x.customParams); } });
  return (
    <div className="fp-sliders">
      {params.map((p, i) => (
        <div key={i} className="fp-slider-row">
          <input aria-label="Slider name (p_name in the code)" title="Name in the code: p_ + this" value={p.id} onChange={(ev) => { const v = ev.target.value.replace(/[^A-Za-z0-9_]/g, ''); edit((ps) => { ps[i].id = v; }); }} />
          <input aria-label="Label" value={p.label} onChange={(ev) => edit((ps) => { ps[i].label = ev.target.value; })} />
          <input aria-label="Default" title="Default" inputMode="decimal" defaultValue={p.default} onBlur={(ev) => { const v = parseFloat(ev.target.value); if (Number.isFinite(v)) edit((ps) => { ps[i].default = v; }); }} />
          <input aria-label="Lowest" title="Lowest" inputMode="decimal" defaultValue={p.min ?? ''} onBlur={(ev) => { const v = parseFloat(ev.target.value); edit((ps) => { ps[i].min = Number.isFinite(v) ? v : undefined; }); }} />
          <input aria-label="Highest" title="Highest" inputMode="decimal" defaultValue={p.max ?? ''} onBlur={(ev) => { const v = parseFloat(ev.target.value); edit((ps) => { ps[i].max = Number.isFinite(v) ? v : undefined; }); }} />
          <button type="button" className="fp-key" title="Remove this slider" onClick={() => edit((ps) => { ps.splice(i, 1); })}>✕</button>
        </div>
      ))}
      <button type="button" className="fp-btn small" onClick={() => edit((ps) => { let n = ps.length + 1; while (ps.some((p) => p.id === `s${n}`)) n++; ps.push({ id: `s${n}`, label: `Slider ${n}`, default: 0.5, min: 0, max: 1, step: 0.05 }); })}>+ Slider</button>
      <p className="fp-muted">Name · label · default · lowest · highest. In the code a slider named <code>mix</code> is <code>p_mix</code>. One named <code>blur</code> sets the soft copy's radius (% of the height).</p>
    </div>
  );
}

/**
 * A custom effect's code and slider setup, in a window over the editor (not blocking: the
 * picture updates as the code is applied). Drag the title bar to move it, its corner to resize.
 */
function CodeWindow({ e, onClose }: { e: SceneEffect; onClose: () => void }) {
  const { effectErrors } = useFP();
  const error = effectErrors[e.id];
  const [pos, setPos] = useState({ x: 16, y: 56 });
  useEffect(() => {
    // Esc closes it (code in the editor is applied first, by its blur).
    const key = (ev: KeyboardEvent) => { if (ev.key !== 'Escape') return; ev.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur?.(); onClose(); };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const drag = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, input')) return;
    const x0 = ev.clientX - pos.x, y0 = ev.clientY - pos.y;
    const el = ev.currentTarget;
    el.setPointerCapture(ev.pointerId);
    const mv = (m: PointerEvent) => setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, m.clientX - x0)), y: Math.max(0, Math.min(window.innerHeight - 40, m.clientY - y0)) });
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  return (
    <div className="fp-codewin" style={{ left: pos.x, top: pos.y }} role="dialog" aria-label={`Code of ${e.name || 'the custom effect'}`}>
      <div className="fp-codewin-head" onPointerDown={drag}>
        <strong>{e.name || 'Custom'}</strong>
        <span className="fp-muted">GLSL · applied when you click outside the code, or with ⌘↵</span>
        <button type="button" className="fp-key" onClick={onClose} title="Close (Esc)" aria-label="Close">✕</button>
      </div>
      <div className="fp-codewin-body">
        <CodeEditor e={e} />
        {error && <pre className="fp-error-box">{error}</pre>}
        <h4>Sliders</h4>
        <SliderEditor e={e} />
      </div>
    </div>
  );
}

function EffectCard({ e, index, count }: { e: SceneEffect; index: number; count: number }) {
  const { effectErrors } = useFP();
  const def = effectDef(e);
  const set = (fn: (x: SceneEffect) => void) => editScene((s) => { const x = s.effects?.find((y) => y.id === e.id); if (x) fn(x); });
  const move = (d: number) => editScene((s) => { const l = s.effects!; const [x] = l.splice(index, 1); l.splice(index + d, 0, x); });
  const error = effectErrors[e.id];
  const [coding, setCoding] = useState(false);
  return (
    <div className={`fp-effect${e.enabled ? '' : ' off'}`}>
      <div className="fp-effect-head">
        <input type="checkbox" checked={e.enabled} onChange={(ev) => set((x) => { x.enabled = ev.target.checked; })} aria-label={`${def?.name ?? e.type} on`} />
        {e.type === 'custom'
          ? <input className="fp-effect-name" value={e.name ?? ''} onChange={(ev) => set((x) => { x.name = ev.target.value; })} aria-label="Effect name" />
          : <strong title={def?.description}>{def?.name ?? e.type}</strong>}
        <span className="fp-effect-tools">
          <button type="button" className="fp-key" disabled={index === 0} onClick={() => move(-1)} title="Earlier (runs before the one above)">↑</button>
          <button type="button" className="fp-key" disabled={index === count - 1} onClick={() => move(1)} title="Later">↓</button>
          <button type="button" className="fp-key" onClick={() => editScene((s) => { s.effects = s.effects!.filter((y) => y.id !== e.id); })} title="Remove">✕</button>
        </span>
      </div>
      {def && def.params.length > 0 && <div className="fp-grid">{def.params.map((p) => <EffectField key={p.id} e={e} p={p} />)}</div>}
      {e.type === 'custom' && (
        <div className="fp-effect-code">
          <button type="button" className="fp-btn small" onClick={() => setCoding(true)} title="Open the code and the slider setup in a window (the picture stays in view)">✎ Edit code and sliders</button>
          {error && <button type="button" className="fp-error-tag" onClick={() => setCoding(true)} title={error}>⚠ The code has an error</button>}
        </div>
      )}
      {e.type !== 'custom' && error && <pre className="fp-error-box">{error}</pre>}
      {coding && <CodeWindow e={e} onClose={() => setCoding(false)} />}
    </div>
  );
}

function EffectsPanel() {
  const { scene } = useFP();
  const list = scene.effects ?? [];
  return (
    <Section title="Effects">
      <p className="fp-muted">Run over the finished picture, top to bottom, in the preview and the video. Every slider can be keyed.</p>
      {list.map((e, i) => <EffectCard key={e.id} e={e} index={i} count={list.length} />)}
      <label className="fp-field wide"><span>Add</span>
        <select value="" onChange={(ev) => { const t = ev.target.value; if (t) editScene((s) => { (s.effects ??= []).push(newEffect(t)); }); }}>
          <option value="">choose an effect…</option>
          {EFFECTS.map((d) => <option key={d.id} value={d.id}>{d.name}: {d.description}</option>)}
          <option value="custom">Custom GLSL: write your own</option>
          {CUSTOM_EXAMPLES.map((x) => <option key={x.id} value={`custom:${x.id}`}>Custom example: {x.name} ({x.description})</option>)}
        </select>
      </label>
    </Section>
  );
}

function CameraPanel() {
  const { scene, time, shot } = useFP();
  const c = activeCamera(scene, shot);
  const f = c.follow;
  const target = f ? scene.instances.find((i) => i.id === f.target) : undefined;
  const now = cameraNow(scene, c, time);
  const followed = (p: CameraProp) => !!target && ((p === 'x' && f!.x) || (p === 'y' && f!.y));
  const field = (p: CameraProp, label: string, step = 1) => followed(p)
    ? <NumField key={p} label={label} value={Math.round(now[p])} onChange={() => {}} readOnly title={`Follows ${target!.name} (see Follow below)`} />
    : (
      <NumField key={p} label={label} value={propAt(c, p, time)} step={step} keyed={c.tracks[p]?.length ? hasKeyAt(c, p, time) : false} onChange={(v) => setCameraValue(p, v)}
        onKey={() => editScene((s) => toggleKey(activeCamera(s), p, getFP().time))} />
    );
  const setFollow = (fn: (f: CameraFollow) => void) => editScene((s) => { const cam = activeCamera(s); if (cam.follow) fn(cam.follow); });
  const sh = scene.shots?.find((x) => x.id === shot);
  return (
    <>
    <Section title={sh ? `Camera · ${sh.name}` : 'Camera'}>
      {!!scene.shots?.length && (
        <label className="fp-field wide"><span>Camera of</span>
          <select value={shot ?? ''} onChange={(e) => lookThroughShot(e.target.value || null)}>
            <option value="">the scene (no shot)</option>
            {scene.shots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      )}
      <div className="fp-grid">{field('x', 'Look X')}{field('y', 'Look Y')}{field('zoom', 'Zoom', 0.05)}{field('rotation', 'Turn')}</div>
      <p className="fp-muted">The point it looks at sits in the middle of the picture. Key a move: things further away (larger depth) move and zoom less (set how much in Parallax).</p>
    </Section>
    <Section title="Follow">
      <label className="fp-field wide" title="The camera keeps this instance in the picture"><span>Follow</span>
        <select value={f?.target ?? ''} onChange={(e) => editScene((s) => {
          const cam = activeCamera(s);
          if (!e.target.value) delete cam.follow;
          else cam.follow = { ...FOLLOW_DEFAULTS, ...cam.follow, target: e.target.value };
        })}>
          <option value="">nothing (the camera's own keys)</option>
          {scene.instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
      </label>
      {f && !target && <p className="fp-error">The instance it followed is gone: pick another.</p>}
      {f && target && (
        <>
          <label className="fp-check"><input type="checkbox" checked={f.x} onChange={(e) => setFollow((q) => { q.x = e.target.checked; })} /> Left and right</label>
          <label className="fp-check"><input type="checkbox" checked={f.y} onChange={(e) => setFollow((q) => { q.y = e.target.checked; })} /> Up and down</label>
          <div className="fp-grid">
            <NumField label="Free W %" value={f.zoneW} step={5} onChange={(v) => setFollow((q) => { q.zoneW = Math.max(0, Math.min(100, v)); })} title="How wide the free zone is, in % of the picture: inside it the instance moves without moving the camera. 0 = always in the middle, 80 = only near the edges" />
            <NumField label="Free H %" value={f.zoneH} step={5} onChange={(v) => setFollow((q) => { q.zoneH = Math.max(0, Math.min(100, v)); })} title="How tall the free zone is, in % of the picture" />
            <NumField label="Catch up" value={f.lag} step={0.1} onChange={(v) => setFollow((q) => { q.lag = Math.max(0, v); })} title="Seconds the camera takes to catch up once the instance leaves the free zone. 0 = at once (stiff), 1 = slow and floaty" />
          </div>
          <p className="fp-muted">Starts with {target.name} in the middle. The dashed box in the picture is the free zone. Zoom and Turn keep their keys; axes that aren't followed use Look X / Y.</p>
        </>
      )}
    </Section>
    </>
  );
}

/** A text field that commits on Enter or leaving it (one undo step per change, not per letter). */
function TextField({ value, onCommit, placeholder, title, label }: { value: string; onCommit: (v: string) => void; placeholder?: string; title?: string; label: string }) {
  const [v, setV2] = useState(value);
  useEffect(() => setV2(value), [value]);
  return (
    <input className="fp-text" value={v} placeholder={placeholder} title={title} aria-label={label}
      onChange={(e) => setV2(e.target.value)}
      onBlur={() => { if (v.trim() !== value) onCommit(v.trim()); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV2(value); (e.target as HTMLInputElement).blur(); } }} />
  );
}

/** How much each depth follows the camera (one strength for the scene, an amount per depth) and the depths' names. */
function ParallaxPanel() {
  const { scene } = useFP();
  const strength = scene.parallax?.strength ?? 1;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const all = [...scene.instances.map((i) => i.depth), ...(scene.parallax?.depths ?? []).map((d) => d.depth)];
  const depths = all.filter((d, n) => all.findIndex((x) => same(x, d)) === n).sort((a, b) => a - b);
  const pct = (v: number) => Math.round(v * 1000) / 10;
  const addDepth = () => editScene((s) => {
    const ds = [...s.instances.map((i) => i.depth), ...(s.parallax?.depths ?? []).map((d) => d.depth)];
    const d = ds.length ? Math.floor(Math.max(...ds)) + 1 : 2;
    setDepthLabel(s, d, `Depth ${d}`);
  });
  const row = (d: number) => {
    const own = parallaxOverride(scene, d);
    const names = scene.instances.filter((i) => same(i.depth, d)).map((i) => i.name);
    const amount = parallaxAt(scene, d);
    return (
      <div key={d} className="fp-depth-row">
        <div className="fp-depth-head">
          <NumField label="Depth" value={d} step={0.1} title="Change this depth: its instances, name and amount move with it"
            onChange={(v) => editScene((s) => moveDepth(s, d, v))} />
          <TextField label={`Name of depth ${d}`} value={depthLabel(scene, d) ?? ''} placeholder="Name it (e.g. Sky)"
            title="A name for this depth (Sky, Hills, Foreground…): shown in the list of things in the scene, and to pick in an instance's Layer"
            onCommit={(v) => editScene((s) => setDepthLabel(s, d, v))} />
          {!names.length && <button type="button" className="fp-btn small" onClick={() => editScene((s) => { setDepthLabel(s, d, undefined); setParallaxDepth(s, d, undefined); })} title="Remove this depth (no instances use it)">✕</button>}
        </div>
        <div className="fp-muted fp-depth-names" title={names.join(', ')}>{names.length ? names.join(', ') : 'no instances yet: pick it as an instance\'s Layer'}</div>
        <div className="fp-depth-amount">
          <input type="range" min={0} max={400} step={1} value={Math.min(400, pct(amount))} aria-label={`How much depth ${d} moves`}
            onPointerDown={() => beginGesture()} onPointerUp={() => endGesture()}
            onChange={(e) => editScene((s) => setParallaxDepth(s, d, Number(e.target.value) / 100))} />
          <NumField label="Moves %" value={pct(amount)} step={5} onChange={(v) => editScene((s) => setParallaxDepth(s, d, Math.max(0, v) / 100))}
            title="How much it moves and zooms with the camera: 100 = fully (like the main plane), 50 = half, 0 = stays put (the sky), over 100 = faster (things close to the lens)" />
          {own !== undefined
            ? <button type="button" className="fp-btn small" onClick={() => editScene((s) => setParallaxDepth(s, d, undefined))} title={`Back to ${pct(parallaxNatural(scene, d))} %, from its depth and Strength`}>Reset</button>
            : <span className="fp-muted fp-depth-auto" title="From its depth and Strength">auto</span>}
        </div>
      </div>
    );
  };
  return (
    <Section title="Parallax">
      <div className="fp-grid">
        <NumField label="Strength" value={strength} step={0.1} title="How much depth matters for the whole scene: 0 = everything moves together (flat), 1 = natural, 2 = twice as deep"
          onChange={(v) => editScene((s) => { s.parallax = { ...s.parallax, strength: Math.max(0, v) }; if (Math.abs(v - 1) < 1e-9) delete s.parallax.strength; if (!Object.keys(s.parallax).length) delete s.parallax; })} />
      </div>
      <p className="fp-muted">Each depth in the scene, nearest first. Name them to keep track of your layers. “Moves” is how much it follows the camera's moves and zoom; auto comes from its depth (behind: 1 / depth; in front: 0 moves 200 %, -1 300 %) and Strength. Set one to tune it.</p>
      {depths.map(row)}
      <button type="button" className="fp-btn small" onClick={addDepth} title="Add a named depth behind the others, to put instances on later">+ Add a depth</button>
    </Section>
  );
}

function ShotCard({ sh, i, n }: { sh: Shot; i: number; n: number }) {
  const { shot } = useFP();
  const set = (fn: (x: Shot) => void) => editScene((s) => { const x = s.shots?.find((y) => y.id === sh.id); if (x) fn(x); });
  const on = shot === sh.id;
  return (
    <div className={`fp-shot${on ? ' on' : ''}`}>
      <div className="fp-shot-head">
        <input value={sh.name} onChange={(e) => set((x) => { x.name = e.target.value; })} aria-label="Shot name" />
        <button type="button" className="fp-btn small" disabled={i === 0} onClick={() => moveShot(sh.id, -1)} aria-label="Earlier in the edit">↑</button>
        <button type="button" className="fp-btn small" disabled={i === n - 1} onClick={() => moveShot(sh.id, 1)} aria-label="Later in the edit">↓</button>
        <button type="button" className="fp-btn small" onClick={() => removeShot(sh.id)} aria-label="Delete shot">✕</button>
      </div>
      <div className="fp-grid">
        <NumField label="From" value={sh.from} step={0.1} onChange={(v) => set((x) => { x.from = Math.max(0, Math.min(v, x.to - 0.05)); })} title="Scene time where the shot starts" />
        <NumField label="To" value={sh.to} step={0.1} onChange={(v) => set((x) => { x.to = Math.max(x.from + 0.05, v); })} title="Scene time where it ends (it can overlap other shots: another angle on the same action)" />
        <label className="fp-field"><span>Into it</span>
          <select value={sh.transition ?? 'cut'} title="How the edit gets into this shot" onChange={(e) => set((x) => { if (e.target.value === 'dip') x.transition = 'dip'; else delete x.transition; })}>
            <option value="cut">Cut</option>
            <option value="dip">Dip</option>
          </select>
        </label>
        {sh.transition === 'dip' && <NumField label="Dip" value={sh.dip ?? 0.5} step={0.1} onChange={(v) => set((x) => { x.dip = Math.max(0.05, v); })} title="How long the picture takes to dip into the background colour and back (seconds)" />}
      </div>
      <button type="button" className={`fp-btn small${on ? ' primary' : ''}`} onClick={() => { lookThroughShot(on ? null : sh.id); }}>{on ? 'Looking through it' : 'Look through its camera'}</button>
    </div>
  );
}

function ShotsPanel() {
  const { scene } = useFP();
  const shots = scene.shots ?? [];
  return (
    <Section title="Shots">
      {shots.map((sh, i) => <ShotCard key={sh.id} sh={sh} i={i} n={shots.length} />)}
      <button type="button" className="fp-btn small" onClick={addShot}>+ Add shot at the playhead</button>
      <p className="fp-muted">{shots.length
        ? `The edit plays these in order: ${sequenceDuration(scene).toFixed(2)} s. Each shot has its own camera: look through it, then move and key the camera (Camera on the left). Shots may overlap, to show the same action from another angle. Switch the timeline to Edit to watch the cut; the video exports the edit.`
        : 'A shot is a stretch of scene time seen through its own camera. Add a few and the video becomes an edit: wide, close-up, another angle on the same moment, with cuts or dips between them.'}</p>
    </Section>
  );
}

function SoundCard({ c }: { c: SoundClip }) {
  const { scene } = useFP();
  const set = (fn: (x: SoundClip) => void) => editScene((s) => { const x = s.sounds?.find((y) => y.id === c.id); if (x) fn(x); });
  const [dur, setDur] = useState<number | null>(null);
  useEffect(() => { let on = true; void mediaBuffer(c.media).then((b) => { if (on) setDur(b ? b.duration : -1); }); return () => { on = false; }; }, [c.media]);
  return (
    <div className="fp-shot">
      <div className="fp-shot-head">
        <input value={c.name} onChange={(e) => set((x) => { x.name = e.target.value; })} aria-label="Sound name" />
        <button type="button" className="fp-btn small" onClick={() => set((x) => { if (x.muted) delete x.muted; else x.muted = true; })} title={c.muted ? 'Unmute' : 'Mute'}>{c.muted ? '🔇' : '🔊'}</button>
        <button type="button" className="fp-btn small" onClick={() => removeSound(c.id)} aria-label="Delete sound">✕</button>
      </div>
      {dur === -1 && <p className="fp-error-text">The sound file is missing from this browser.</p>}
      <div className="fp-grid">
        <NumField label="Start" value={c.start} step={0.1} onChange={(v) => set((x) => { x.start = Math.max(0, v); })} title={c.follow === 'scene' && scene.shots?.length ? 'Scene time where it starts' : 'Time in the video where it starts'} />
        <NumField label="Length" value={c.length} step={0.1} onChange={(v) => set((x) => { x.length = Math.max(0.05, x.loop || dur === null || dur < 0 ? v : Math.min(v, dur - x.trim)); })} title="How long it plays" />
        <NumField label="Skip" value={c.trim} step={0.1} onChange={(v) => set((x) => { x.trim = Math.max(0, dur && dur > 0 ? Math.min(v, dur - 0.05) : v); })} title="Seconds skipped at the start of the file" />
        <NumField label="Volume" value={c.volume} step={0.1} onChange={(v) => set((x) => { x.volume = Math.max(0, Math.min(4, v)); })} title="1 = as recorded" />
        <NumField label="Fade in" value={c.fadeIn} step={0.1} onChange={(v) => set((x) => { x.fadeIn = Math.max(0, v); })} />
        <NumField label="Fade out" value={c.fadeOut} step={0.1} onChange={(v) => set((x) => { x.fadeOut = Math.max(0, v); })} />
      </div>
      <label className="fp-check"><input type="checkbox" checked={!!c.loop} onChange={(e) => set((x) => { if (e.target.checked) x.loop = true; else delete x.loop; })} /> Loop the file to fill the length</label>
      {!!scene.shots?.length && (
        <label className="fp-field wide"><span>Follows</span>
          <select value={c.follow} onChange={(e) => set((x) => { x.follow = e.target.value as SoundClip['follow']; })}>
            <option value="edit">the edit (music: plays straight through the cuts)</option>
            <option value="scene">the action (heard wherever a shot shows that moment)</option>
          </select>
        </label>
      )}
      {dur !== null && dur > 0 && <p className="fp-muted">File: {dur.toFixed(2)} s</p>}
    </div>
  );
}

function SoundsPanel() {
  const { scene } = useFP();
  const [err, setErr] = useState('');
  const sounds = scene.sounds ?? [];
  return (
    <Section title="Sounds">
      {sounds.map((c) => <SoundCard key={c.id} c={c} />)}
      <label className="fp-btn small">+ Add a sound file at the playhead<input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; setErr(''); if (f) addSound(f).catch((x: Error) => setErr(x.message)); }} /></label>
      {err && <p className="fp-error-text">{err}</p>}
      <p className="fp-muted">{sounds.length ? 'Sounds play with the preview and go into the video. Drag a sound in the timeline to move it.' : 'Music and sound effects: MP3, WAV, OGG, M4A … They are kept in this browser with your scenes, and travel inside .foxpack files.'}</p>
    </Section>
  );
}

const SIZES: [string, number, number][] = [['1080p 16:9', 1920, 1080], ['720p 16:9', 1280, 720], ['Square 1080', 1080, 1080], ['Vertical 1080×1920', 1080, 1920]];

function ScenePanel() {
  const { scene } = useFP();
  const set = (fn: (s: Scene) => void) => editScene(fn);
  const size = SIZES.find(([, w, h]) => w === scene.width && h === scene.height)?.[0] ?? 'custom';
  return (
    <Section title="Scene">
      <label className="fp-field wide"><span>Name</span><input value={scene.name} onChange={(e) => set((s) => { s.name = e.target.value; })} /></label>
      <label className="fp-field wide"><span>Size</span>
        <select value={size} onChange={(e) => { const z = SIZES.find(([n]) => n === e.target.value); if (z) set((s) => { s.width = z[1]; s.height = z[2]; s.camera.base.x = z[1] / 2; s.camera.base.y = z[2] / 2; }); }}>
          {SIZES.map(([n]) => <option key={n}>{n}</option>)}
          {size === 'custom' && <option>custom</option>}
        </select>
      </label>
      <div className="fp-grid">
        <label className="fp-field"><span>Frame rate</span>
          <select value={scene.fps} onChange={(e) => set((s) => { s.fps = Number(e.target.value); })}>{[8, 12, 24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}</select>
        </label>
        <NumField label="Length" value={scene.duration} step={0.5} onChange={(v) => set((s) => { s.duration = Math.max(0.1, v); })} />
        <NumField label="Steps/s" value={scene.step ?? 0} onChange={(v) => set((s) => { if (v > 0) s.step = Math.round(v); else delete s.step; })} title="Motion of everything in steps (e.g. 8); 0 = smooth. A 30 fps video then still looks choppy on purpose." />
        <label className="fp-field"><span>Background</span><FpColor label="Background" value={/^#[0-9a-f]{6}$/i.test(scene.background) ? scene.background : '#ffffff'} onChange={(c) => set((s) => { s.background = c; })} /></label>
      </div>
    </Section>
  );
}

/** A folded / open state that the browser remembers (a convenience: it may be forgotten). */
function useFold(key: string, start = false): [boolean, () => void] {
  const [v, setV2] = useState(() => { try { const x = localStorage.getItem(key); return x === null ? start : x === '1'; } catch { return start; } });
  return [v, () => setV2((o) => { try { localStorage.setItem(key, o ? '0' : '1'); } catch { /* not kept */ } return !o; })];
}

const FoldHead = ({ title, closed, onToggle, children }: { title: string; closed: boolean; onToggle: () => void; children?: ReactNode }) => (
  <h3 className="fp-fold">
    <button type="button" className="fp-fold-btn" onClick={onToggle} aria-expanded={!closed} title={closed ? 'Show' : 'Fold away'}>{closed ? '▸' : '▾'} {title}</button>
    {children}
  </h3>
);

/** The instances and groups of the scene, front first: pick, drag to reorder or into a group, hide, lock. */
function SceneList() {
  const { scene, selected, picked } = useFP();
  const [drop, setDrop] = useState<{ id: string; where: 'above' | 'below' | 'into' } | null>(null);
  const dragging = useRef<string | null>(null);
  const items = sceneList(scene);
  const isPicked = (id: string) => (selected && picked.includes(selected) ? picked.includes(id) : selected === id);
  const click = (e: React.MouseEvent, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      const cur = selected && picked.includes(selected) ? picked : selected ? [selected] : [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      setFP({ picked: next, selected: next.includes(id) ? id : next.at(-1) ?? null });
    } else setFP({ selected: id, picked: [id] });
  };
  const editInst = (id: string, fn: (i: Instance) => void) => editScene((s) => { const i = s.instances.find((x) => x.id === id); if (i) fn(i); });
  const editGroup = (id: string, fn: (g: InstanceGroup) => void) => editScene((s) => { const g = s.groups?.find((x) => x.id === id); if (g) fn(g); });
  const dnd = (id: string, group: boolean) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { dragging.current = id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); },
    onDragEnd: () => { dragging.current = null; setDrop(null); },
    onDragOver: (e: React.DragEvent) => {
      const from = dragging.current;
      if (!from || from === id) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
      // A group's middle drops into it (not for a group dragged onto a group).
      const into = group && !findGroup(scene, from) && y > 0.25 && y < 0.75;
      const where = into ? 'into' : y < 0.5 ? 'above' : 'below';
      if (drop?.id !== id || drop.where !== where) setDrop({ id, where });
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const from = dragging.current;
      if (from && drop) editScene((s) => moveInList(s, from, drop.id, drop.where));
      dragging.current = null; setDrop(null);
    },
  });
  const dropClass = (id: string) => (drop?.id === id ? ` drop-${drop.where}` : '');
  const flags = (o: { hidden?: boolean; locked?: boolean }, set: (fn: (x: { hidden?: boolean; locked?: boolean }) => void) => void, what: string) => (
    <span className="fp-row-flags" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`fp-flag${o.hidden ? ' set' : ''}`} onClick={() => set((x) => { if (x.hidden) delete x.hidden; else x.hidden = true; })} title={o.hidden ? `Show ${what}` : `Hide ${what}`} aria-label={o.hidden ? 'Show' : 'Hide'}>{o.hidden ? '◌' : '◉'}</button>
      <button type="button" className={`fp-flag${o.locked ? ' set' : ''}`} onClick={() => set((x) => { if (x.locked) delete x.locked; else x.locked = true; })} title={o.locked ? `Unlock ${what}` : `Lock ${what}: it can't be picked or dragged in the picture`} aria-label={o.locked ? 'Unlock' : 'Lock'}>{o.locked ? '🔒' : '🔓'}</button>
    </span>
  );
  const instRow = (i: Instance, inGroup: boolean) => (
    <li key={i.id} {...dnd(i.id, false)} className={`fp-inst${inGroup ? ' in-group' : ''}${isPicked(i.id) ? ' on' : ''}${i.hidden ? ' off' : ''}${dropClass(i.id)}`} onClick={(e) => click(e, i.id)}
      title="Drag to reorder (it takes the depth of the row it lands next to) or into a group. ⌘ / Shift-click to pick several.">
      <span className="fp-row-name">{i.particles ? '❄ ' : ''}{i.name}</span>
      <span className="fp-muted fp-row-depth">{depthLabel(scene, i.depth) ?? `depth ${i.depth}`}</span>
      {flags(i, (fn) => editInst(i.id, fn), 'it')}
    </li>
  );
  const pickedCount = new Set((selected && picked.includes(selected) ? picked : []).flatMap((id) => (findGroup(scene, id) ? scene.instances.filter((i) => i.group === id).map((i) => i.id) : [id]))).size;
  const selGroup = findGroup(scene, selected);
  return (
    <>
      <div className="fp-list-tools">
        <button type="button" className="fp-btn small" disabled={pickedCount < 2} onClick={() => groupPicked()} title="Put the picked instances in a group (⌘G). ⌘ / Shift-click rows to pick several.">Group</button>
        <button type="button" className="fp-btn small" disabled={!selGroup} onClick={() => ungroupSelected()} title="Take the selected group apart (⇧⌘G)">Ungroup</button>
        <span className="fp-muted">front first</span>
      </div>
      <ul className="fp-list fp-layers">
        {items.map((it) => it.kind === 'instance' ? instRow(it.inst, false) : (
          <li key={it.group.id} className="fp-group-wrap">
            <div {...dnd(it.group.id, true)} className={`fp-group${isPicked(it.group.id) ? ' on' : ''}${it.group.hidden ? ' off' : ''}${dropClass(it.group.id)}`} onClick={(e) => click(e, it.group.id)}
              title="A group: drag it to move all its instances (their depths shift together); drop instances on its middle to put them in.">
              <button type="button" className="fp-tk-open" onClick={(e) => { e.stopPropagation(); editGroup(it.group.id, (g) => { if (g.closed) delete g.closed; else g.closed = true; }); }} aria-expanded={!it.group.closed}>{it.group.closed ? '▸' : '▾'}</button>
              <span className="fp-row-name">📁 {it.group.name}</span>
              <span className="fp-muted fp-row-depth">{it.members.length}</span>
              {flags(it.group, (fn) => editGroup(it.group.id, fn), 'the group')}
            </div>
            {!it.group.closed && <ul className="fp-list">{it.members.map((m) => instRow(m, true))}</ul>}
          </li>
        ))}
        {!items.length && <li className="fp-muted">No instances yet: add an asset below.</li>}
      </ul>
    </>
  );
}

function Sidebar() {
  const { library, selected } = useFP();
  const [sceneClosed, toggleScene] = useFold('foxpack.fold.scene');
  const [assetsClosed, toggleAssets] = useFold('foxpack.fold.assets');
  const { scene } = useFP();
  return (
    <aside className="fp-left">
      <FoldHead title="In the scene" closed={sceneClosed} onToggle={toggleScene} />
      {!sceneClosed && (
        <>
          <ul className="fp-list">
            <li className={selected === 'camera' ? 'on' : ''} onClick={() => setFP({ selected: 'camera' })}>🎥 Camera</li>
            <li className={selected === 'parallax' ? 'on' : ''} onClick={() => setFP({ selected: 'parallax' })}>🏔 Parallax <span className="fp-muted">by depth</span></li>
            <li className={selected === 'look' ? 'on' : ''} onClick={() => setFP({ selected: 'look' })}>🎨 Look <span className="fp-muted">light, fog, focus</span></li>
            <li className={selected === 'shots' ? 'on' : ''} onClick={() => setFP({ selected: 'shots' })}>🎬 Shots <span className="fp-muted">{scene.shots?.length || ''}</span></li>
            <li className={selected === 'sounds' ? 'on' : ''} onClick={() => setFP({ selected: 'sounds' })}>🔊 Sounds <span className="fp-muted">{scene.sounds?.length || ''}</span></li>
            <li className={selected === 'effects' ? 'on' : ''} onClick={() => setFP({ selected: 'effects' })}>✨ Effects <span className="fp-muted">{(scene.effects ?? []).filter((e) => e.enabled).length || ''}</span></li>
          </ul>
          <SceneList />
        </>
      )}
      <FoldHead title={`Assets${assetsClosed ? ` (${library.length})` : ''}`} closed={assetsClosed} onToggle={toggleAssets}>
        <button type="button" className="fp-link-btn" onClick={() => void refreshAssets()} title="Read the library again (after changes in Velori)">reload</button>
      </FoldHead>
      {!assetsClosed && (
        <ul className="fp-assets">
          {library.map((m) => {
            const p = getFP().assets.get(m.id);
            return (
              <li key={m.id} className="fp-asset">
                <div className="fp-thumb" dangerouslySetInnerHTML={{ __html: m.thumb }} />
                <div className="fp-asset-text">
                  <strong>{m.name}</strong>
                  <span className="fp-muted">{(p ? isStill(p) : m.mode === 'still') ? 'Still picture' : p?.clips?.length ? p.clips.map((c) => c.name).join(' · ') : `${m.duration} s, no clips`}</span>
                </div>
                <button type="button" className="fp-btn small" onClick={() => addInstance(m.id)} title="Place it in the scene">+ Add</button>
              </li>
            );
          })}
          {!library.length && <li className="fp-muted">The library is empty: make something in Velori first.</li>}
        </ul>
      )}
    </aside>
  );
}

const QUALITY: [number, string, string][] = [[1, 'Draft', 'fastest; edges a little rough'], [2, 'Smooth', 'edges like the browser draws them'], [3, 'Finest', 'slowest']];

function ExportDialog({ onClose }: { onClose: () => void }) {
  const { scene, assets } = useFP();
  const [format, setFormat] = useState<'mp4' | 'webm'>('mp4');
  const [height, setHeight] = useState(Math.min(scene.height, 1080));
  const [ss, setSs] = useState(2);
  const [transparent, setTransparent] = useState(false);
  const hasSound = !!scene.sounds?.some((c) => !c.muted);
  const [withSound, setWithSound] = useState(true);
  const [busy, setBusy] = useState<{ done: number; total: number; label: string } | null>(null);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const cancelled = useRef(false);
  const size = videoSize(scene, height);
  const frames = frameCount(scene);
  const heights = [...new Set([2160, 1440, 1080, 720, 480, scene.height])].sort((a, b) => b - a);
  const start = async () => {
    cancelled.current = false;
    setError(''); setDone('');
    const t0 = performance.now();
    setBusy({ done: 0, total: frames, label: 'Starting' });
    try {
      const { blob, filename } = await renderSceneVideo(scene, assets, { format, height, supersample: ss, transparent: format === 'webm' && transparent, sound: withSound },
        (d, t, label) => setBusy({ done: d, total: t, label }), () => { if (cancelled.current) throw new Error('Cancelled.'); });
      downloadBlob(blob, filename);
      setDone(`${filename} · ${(blob.size / 1e6).toFixed(1)} MB · made in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="fp-modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="fp-modal" role="dialog" aria-label="Export video">
        <h2>Export video</h2>
        <div className="fp-grid">
          <label className="fp-field"><span>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as 'mp4' | 'webm')} disabled={!!busy}>
              <option value="mp4">MP4 (H.264)</option>
              <option value="webm">WebM (VP9)</option>
            </select>
          </label>
          <label className="fp-field"><span>Size</span>
            <select value={height} onChange={(e) => setHeight(Number(e.target.value))} disabled={!!busy}>
              {heights.map((hh) => { const z = videoSize(scene, hh); return <option key={hh} value={hh}>{z.width} × {z.height}{hh === scene.height ? ' (scene)' : ''}</option>; })}
            </select>
          </label>
        </div>
        <label className="fp-field wide"><span>Quality</span>
          <select value={ss} onChange={(e) => setSs(Number(e.target.value))} disabled={!!busy}>
            {QUALITY.map(([n, name, note]) => <option key={n} value={n}>{name}: {note}</option>)}
          </select>
        </label>
        {hasSound && <label className="fp-check"><input type="checkbox" checked={withSound} onChange={(e) => setWithSound(e.target.checked)} disabled={!!busy} /> Include the sound</label>}
        {format === 'webm' && <label className="fp-check"><input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} disabled={!!busy} /> Transparent background</label>}
        <p className="fp-muted">{size.width} × {size.height} · {scene.fps} fps · {frames} frames ({sequenceDuration(scene).toFixed(2)} s{scene.shots?.length ? `, an edit of ${scene.shots.length} shots` : ''}){scene.step ? ` · moves in ${scene.step} steps/s` : ''}. Rendered frame by frame, so heavy scenes just take longer.</p>
        {busy && (
          <div className="fp-progress">
            <div className="fp-bar"><div style={{ width: `${(busy.done / Math.max(1, busy.total)) * 100}%` }} /></div>
            <span className="fp-muted">{busy.label} · {busy.done} / {busy.total}</span>
          </div>
        )}
        {done && <p className="fp-ok">Saved {done}</p>}
        {error && <p className="fp-error-text">{error}</p>}
        <div className="fp-actions">
          {busy
            ? <button type="button" className="fp-btn" onClick={() => { cancelled.current = true; }}>Cancel</button>
            : <><button type="button" className="fp-btn" onClick={onClose}>Close</button><button type="button" className="fp-btn primary" onClick={() => void start()} disabled={!scene.instances.length}>Export {format.toUpperCase()}</button></>}
        </div>
      </div>
    </div>
  );
}

function TopBar() {
  const { scene, scenes } = useFP();
  const [exporting, setExporting] = useState(false);
  const [note, setNote] = useState('');
  return (
    <header className="fp-top">
      <span className="fp-logo">FoxPack</span>
      <select value={scene.id} onChange={(e) => void openScene(e.target.value)} aria-label="Scene">
        {!scenes.some((s) => s.id === scene.id) && <option value={scene.id}>{scene.name}</option>}
        {scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button type="button" className="fp-btn small" onClick={createScene}>New scene</button>
      <button type="button" className="fp-btn small" onClick={() => { if (confirm(`Delete “${scene.name}”?`)) void deleteScene(); }}>Delete</button>
      <span className="fp-muted">{scene.width} × {scene.height} · {scene.fps} fps{scene.step ? ` · moves in ${scene.step} steps/s` : ''}</span>
      <button type="button" className="fp-btn small" onClick={() => void sceneBundleFile().then(({ blob, filename }) => downloadBlob(blob, filename))} title="Save this scene with its assets in one file (to open it in another browser or keep it safe)">Save .foxpack</button>
      <label className="fp-btn small" title="Open a scene saved as a .foxpack file; its assets join your library">Open .foxpack<input type="file" accept=".foxpack,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openBundleFile(f).then((m) => setNote(m), (err: Error) => setNote(err.message)); }} /></label>
      {note && <span className="fp-note" onClick={() => setNote('')}>{note}</span>}
      <a className="fp-link" href="../">Open Velori</a>
      <button type="button" className="fp-btn primary" onClick={() => { setFP({ playing: false }); setExporting(true); }}>Export video</button>
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </header>
  );
}

function FoxPack() {
  const { scene, selected } = useFP();
  useEffect(() => {
    void startFoxPack();
    const onFocus = () => void refreshAssets();
    window.addEventListener('focus', onFocus);
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, select, textarea');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (typing) return;
      // Keys on the timeline: copy, cut, paste at the playhead, select all.
      if (e.metaKey || e.ctrlKey) {
        const k = e.key.toLowerCase();
        if (k === 'c' && copySelectedKeys()) e.preventDefault();
        if (k === 'x' && cutSelectedKeys()) e.preventDefault();
        if (k === 'v' && pasteKeysAtPlayhead()) e.preventDefault();
        if (k === 'a') { e.preventDefault(); selectAllKeys(); }
        if (k === 'g') { e.preventDefault(); if (e.shiftKey) ungroupSelected(); else groupPicked(); }
        return;
      }
      if (e.key === ' ') { e.preventDefault(); setFP({ playing: !getFP().playing }); }
      // Selected keys first; with none, the selected instance.
      if (e.key === 'Delete' || e.key === 'Backspace') { if (!deleteSelectedKeys()) removeSelected(); }
      if (e.key === 'Escape') { if (getFP().selectedKeys.length) setFP({ selectedKeys: [] }); else setFP({ selected: null }); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('focus', onFocus); window.removeEventListener('keydown', onKey); };
  }, []);
  const inst = scene.instances.find((i) => i.id === selected);
  const grp = findGroup(scene, selected);
  return (
    <div className="fp-app">
      <TopBar />
      <div className="fp-body">
        <Sidebar />
        <main className="fp-center"><Preview /><Playback /><Tracks /></main>
        <aside className="fp-right">{inst ? <InstancePanel inst={inst} /> : grp ? <GroupPanel g={grp} /> : selected === 'camera' ? <CameraPanel /> : selected === 'look' ? <LookPanel /> : selected === 'parallax' ? <ParallaxPanel /> : selected === 'effects' ? <EffectsPanel /> : selected === 'shots' ? <ShotsPanel /> : selected === 'sounds' ? <SoundsPanel /> : <ScenePanel />}</aside>
      </div>
    </div>
  );
}

// Text laid out letter by letter (along a path) measures its letters with the browser's fonts.
setTextMeasurer(canvasMeasurer());
// Windows and Linux: ⌘ ⌥ ⇧ in the UI text are shown as Ctrl, Alt, Shift.
showPlatformKeyNames();
createRoot(document.getElementById('root')!).render(<StrictMode><FoxPack /></StrictMode>);

/** A colour field: Velori's colour picker; a drag in it is one undo step. */
function FpColor({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return <ColorPicker label={label} value={value} onChange={(c) => onChange(c)} onDragStart={beginGesture} onDragEnd={() => endGesture()} />;
}
