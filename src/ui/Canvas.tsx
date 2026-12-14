import { PolishOverlay } from './PolishOverlay';
import { isStill } from '../core/projectMode';
import { canvasCommands } from './canvasCommands';
import { PenBar } from './PenUi';
import { measureFrame, startResize, startRotate } from './transformHandles';
import { buildSnapper } from './snapping';
import { RefImages, RulersAndGuides, ViewMenu, startRefDrag, startRefResize } from './CanvasAids';
import { MotionPathOverlay } from './MotionPathOverlay';
import { WidthToolOverlay } from './WidthToolOverlay';
import { createPortal } from 'react-dom';
import { GradientOverlay } from './GradientOverlay';
import { TextEditOverlay } from './TextEditOverlay';
import { CircleEditOverlay } from './CircleEditOverlay';
import { aboveButton, portalEvents, useFitOnScreen } from './fitOnScreen';
import { ExtendToolOverlay } from './ExtendToolOverlay';
import { FillOverlay } from './FillOverlay';
import { LowPolyOverlay } from './LowPolyOverlay';
import { PouchOverlay } from './PouchOverlay';
import { ForceOverlay, PhysicsOverlay } from './PhysicsOverlay';
import { PoseOverlay } from './PoseOverlay';
import { ConstraintMarks } from './ConstraintMarks';
import { MotionSketchOverlay } from './MotionSketchOverlay';
import { MotionCheckPanel, MotionMenu, MotionPreviewGhosts } from './MotionOverlay';
import { RecipeAskLayer, RecipeAskPanel } from './RecipeAsk';
import type { Snapper } from './snapping';
import type { DragLabel, Frame } from './transformHandles';
import { apply as applyMat, inv as invMat } from '../core/transformGeom';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChainCtx, OUTSIDE_FADE, PictureCtx, getForced, pictureOf, subscribeForced } from './pictures';
import { flushSync } from 'react-dom';
import { chainTo } from '../core/groups';
import { gridPath, isPoint, pencilToPath, pointsToD, snapToGrid, strokeSegments } from '../core/pathPoints';
import type { StrokeEvent } from '../core/pathPoints';
import { ensureEditablePoints, LOGO_SIZE, makeShape, makeText, pathNode, SHAPE_LABELS } from '../core/shapes';
import { findNode, walk, lookupNode } from '../core/tree';
import type { Assistant, PathPoint, Project, SceneNode, ShapeValue, Vec } from '../core/types';
import { keyShapesTogether, movePoints } from '../core/joints';
import { pressureProfile } from '../core/widthStroke';
import { assistTracker, assistedPath, guideFor, isFixed, snapStrokeEnds } from '../core/assistants';
import { fitLinesAndArcs, linesArcsTolerance } from '../core/lineArcFit';
import type { AssistedPoint } from '../core/assistants';
import { AssistantsLayer } from './AssistantsLayer';
import type { PressurePoint } from '../core/widthStroke';
import { dragThreshold } from './dragGuard';
import { enterGroup, leaveGroup, setPivotLocal, addAssistant, addNode, removeAssistant, updateAssistant, editNode, editShape, nextLayerNumber, selectNode, setTool, togglePlay } from '../state/actions';
import { handleFiles } from './fileDrop';
import { penButton, runPenAction } from './PenUi';
import { getPenButtons } from './penButtonPrefs';
import type { StrokeSlot } from '../core/penButtons';
import { shapeAt, withShapeAt } from '../core/keyframes';
import { continuePath, insertPointAt, nearestOnSegments, replaceSection, replaceToEnd, segmentCubic } from '../core/pathPoints';
import { joinProfiles, shapeLength } from '../core/widthStroke';
import { activeAssistantOf, insideGroupOf, pencilCloseDist, pencilOnGrid, beginGesture, edit, getState, restoreDuringGesture, setUi, showToast, useEditor } from '../state/store';
import { moveByScreen, nodeEl, screenBox, union } from './measure';
import type { Box } from './measure';
import { NodeView, SceneContent } from './SceneSvg';
import { OnionSkins } from './OnionSkins';
import { ToolOptionsBar } from './Tools';
import { applyBuilder, computeBuilder } from './builder';
import { addDrawn, duplicateInPlace, eraseSweep, nextAssistant, previousAssistant, setDrawArea, setMirror, setToolOptions, styleFromLayer } from '../state/actions';
import type { BuilderState } from './builder';
import { keptRegions } from '../core/combine';
import { sizeDetached } from '../core/size';
import { isPolishTool } from '../state/polishTools';
import { arcRun, bendCurve, bendRun, bendSnaps, reshapeArcs, sagitta, segmentArc, sweepThrough } from '../core/arcEdit';

type Draft =
  | { kind: 'shape'; a: Vec; b: Vec }
  | { kind: 'pen'; points: PathPoint[]; hover: Vec | null; cont?: PenCont }
  | { kind: 'pencil'; raw: StrokeEvent[] }
  | { kind: 'assist'; as: Assistant };

/** Pen continuing an existing open path from one of its ends. */
interface PenCont { id: string; atStart: boolean }

/** What the Pen or Pencil would do on an existing path under the pointer. */
type PathHint = { x: number; y: number; kind: 'add' | 'remove' | 'continue' | 'close' | 'redraw' | 'replace' | 'bend'; text?: string } | null;
/** Point select: an arc's centre and a spot on it (wrap coordinates), with its radius, while editing it. */
type ArcGuide = { c: Vec; p: Vec; r: number } | null;

interface Rect { left: number; top: number; width: number; height: number }
interface PointView { x: number; y: number; in?: Vec; out?: Vec; selected: boolean; pin?: string; joined?: number }

/** How long a pen stroke stays open after the tip lifts, waiting for a side button (ms). */
const STROKE_HOLD_MS = 150;

/** Tools that work on the layers inside groups: big groups are drawn live while they are in use. */
const CHILD_TOOLS = new Set<string>(['direct', 'extend', 'erase', 'width', 'builder', 'style', 'lowpoly', 'pose', 'polish', 'text']);

const parentCache = new WeakMap<SceneNode[], Map<string, string>>();
/** Each layer's group, once per layer list (edits make a new list). */
function parentMapOf(nodes: SceneNode[]): Map<string, string> {
  let parents = parentCache.get(nodes);
  if (!parents) {
    const m = new Map<string, string>();
    walk(nodes, (n, _d, parent) => { if (parent) m.set(n.id, parent.id); });
    parentCache.set(nodes, m);
    parents = m;
  }
  return parents;
}
/** The groups around the selected layers (not the layers themselves: a selected group stays a picture). */
function holdersOf(nodes: SceneNode[], ids: string[]): string[] {
  if (!ids.length) return [];
  const parents = parentMapOf(nodes);
  const out = new Set<string>();
  for (const id of ids) for (let p = parents.get(id); p && !out.has(p); p = parents.get(p)) out.add(p);
  return [...out];
}

const maskCache = new WeakMap<SceneNode[], { id: string; mask: string }[]>();
/** Every masked layer and its mask, once per layer list (a walk per render is slow with thousands of layers). */
function maskPairs(nodes: SceneNode[]) {
  let v = maskCache.get(nodes);
  if (!v) {
    const list: { id: string; mask: string }[] = [];
    walk(nodes, (n) => { if (n.mask) list.push({ id: n.id, mask: n.mask.id }); });
    maskCache.set(nodes, list);
    v = list;
  }
  return v;
}

export function Canvas() {
  const editor = useEditor();
  const { project, time, selectedId, selectedIds, selectedPoints, tool, toolOptions, view, viewRotation, canvasPrefs, selectedAssistant, selectedRef, pivotBig } = editor;
  const activeAs = activeAssistantOf(editor);
  // Enter group: the group, the groups around it, and a style that fades everything else.
  const insideId = insideGroupOf(editor);
  const insideChain = insideId ? chainTo(project.nodes, insideId) : [];
  // Big groups are pictures (ui/pictures.ts) except: the groups you are in, groups holding the
  // selection, groups a drag needs live, and while a tool works on the layers inside groups.
  const forcedLive = useSyncExternalStore(subscribeForced, getForced);
  const picturesOn = canvasPrefs.pictures !== false && !CHILD_TOOLS.has(tool) && !isPolishTool(tool);
  const liveIds = picturesOn ? [...insideChain, ...holdersOf(project.nodes, selectedIds), ...forcedLive] : [];
  const liveKey = liveIds.join(',');
  const fadeCss = (() => {
    if (!insideId) return '';
    const out: string[] = [];
    let list = project.nodes;
    for (const gid of insideChain) {
      for (const n of list) if (n.id !== gid) out.push(n.id);
      list = lookupNode(project.nodes, gid)?.children ?? [];
    }
    return out.length ? `${out.map((id) => `svg.artboard [data-node-id="${CSS.escape(id)}"]`).join(',')}{opacity:${OUTSIDE_FADE};pointer-events:none}` : '';
  })();
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [boxes, setBoxes] = useState<Rect[]>([]);
  const [unionBox, setUnionBox] = useState<Rect | null>(null);
  /** Select tool: the resize frame (screen coordinates) and its corners in canvas coordinates. */
  const [frame, setFrame] = useState<{ f: Frame; pts: Vec[] } | null>(null);
  const [dragLabel, setDragLabel] = useState<DragLabel>(null);
  const [pointsView, setPointsView] = useState<PointView[] | null>(null);
  const [arcGuide, setArcGuide] = useState<ArcGuide>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  /** The assistant the current pencil stroke follows (highlighted while drawing). */
  const [following, setFollowing] = useState<Assistant | null>(null);
  /** While a pencil stroke is drawn: applies a change of the active assistant at once. */
  const assistSwitchRef = useRef<(() => void) | null>(null);
  useEffect(() => { assistSwitchRef.current?.(); }, [editor.activeAssistant]);
  /** Pencil and pen with a parallel or concentric assistant: where its guide would go through (artboard units). */
  const [guideAt, setGuideAt] = useState<Vec | null>(null);
  /** The pencil stroke being drawn (pointer moves plus Space/Backspace presses). */
  const strokeRef = useRef<StrokeEvent[] | null>(null);
  /** A Pencil stroke kept open for a moment after a pen lifted (see the pencil's pointerup). */
  /** When the last wheel event came during a Pencil stroke (a side button in "Pan / scroll" mode). */
  const wheelInStroke = useRef(0);
  const strokeHoldRef = useRef<{ resume(e: PointerEvent): boolean; flush(): void } | null>(null);

  // Fit the artboard into the available space.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const fitScale = Math.max(0.05, Math.min((size.w - 96) / project.width, (size.h - 140) / project.height, 4));
  const scale = view.fit ? fitScale : view.zoom;
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pictureCtx = useMemo(() => ({ on: picturesOn, scale: scale * dpr, live: new Set(liveIds) }), [picturesOn, scale, dpr, liveKey]);
  // Inside a group: the layers beside it (at every level) are pictures too.
  const chainKey = picturesOn ? insideChain.join(',') : '';
  const chainCtx = useMemo(() => (chainKey ? new Set(chainKey.split(',')) : null), [chainKey]);
  // Where the artboard's top-left corner sits inside the canvas, in screen pixels.
  const ox = view.fit ? (size.w - project.width * fitScale) / 2 : view.x;
  const oy = view.fit ? (size.h - project.height * fitScale) / 2 + 14 : view.y;
  const rot = viewRotation || 0;
  const viewRef = useRef({ scale, ox, oy, fitScale, size, rot });
  viewRef.current = { scale, ox, oy, fitScale, size, rot };
  /** The canvas turns around its middle: undo that turn for a canvas-pixel point or a screen distance. */
  const unrotate = (x: number, y: number, isVector = false): Vec => {
    const v = viewRef.current;
    if (!v.rot) return { x, y };
    const a = (-v.rot * Math.PI) / 180;
    const cx = isVector ? 0 : v.size.w / 2, cy = isVector ? 0 : v.size.h / 2;
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
  };

  /** Zooms so the artboard point under (cx, cy) — canvas pixels — stays put. */
  /** A finished area ring: added, cut out, or replacing the area (too small: ignored). */
  const finishArea = (d: { pts: Vec[]; op: 'add' | 'sub' | 'replace' }) => {
    setAreaDraft(null);
    setAreaHover(null);
    const pts = d.pts;
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a2 += p.x * q.y - q.x * p.y; }
    if (pts.length < 3 || Math.abs(a2 / 2) * scale * scale < 64) return;
    setDrawArea({ [d.op]: pts });
  };

  // While panning or zooming the artboard is on a GPU layer of its own (the picture slides
  // instead of being drawn again); a moment after it stops it is drawn normally, so it is sharp.
  const [moving, setMoving] = useState(false);
  const movingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const viewMoves = () => {
    if (!moving) setMoving(true);
    clearTimeout(movingTimer.current);
    movingTimer.current = setTimeout(() => setMoving(false), 250);
  };
  const zoomTo = (z: number, cx?: number, cy?: number) => {
    viewMoves();
    const v = viewRef.current;
    const zoom = Math.min(32, Math.max(0.05, z));
    const u = unrotate(cx ?? v.size.w / 2, cy ?? v.size.h / 2);
    const px = u.x;
    const py = u.y;
    const ax = (px - v.ox) / v.scale;
    const ay = (py - v.oy) / v.scale;
    setUi({ view: { fit: false, zoom, x: px - ax * zoom, y: py - ay * zoom } });
  };
  const panBy = (sdx: number, sdy: number) => {
    viewMoves();
    const v = viewRef.current;
    const { x: dx, y: dy } = unrotate(sdx, sdy, true);
    setUi({ view: { fit: false, zoom: v.scale, x: v.ox + dx, y: v.oy + dy } });
  };
  const fitView = () => setUi({ view: { fit: true, zoom: 1, x: 0, y: 0 } });
  const zoomStep = (dir: 1 | -1) => {
    const steps = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
    const cur = viewRef.current.scale;
    const next = dir > 0 ? steps.find((s) => s > cur * 1.01) ?? 32 : [...steps].reverse().find((s) => s < cur * 0.99) ?? 0.05;
    zoomTo(next);
  };
  const [zoomMenu, setZoomMenu] = useState(false);
  // Erase: what the eraser has gone over so far (artboard), and where it is hovering.
  const [eraseTrail, setEraseTrail] = useState<{ pts: Vec[]; r: number } | null>(null);
  const [eraseHover, setEraseHover] = useState<Vec | null>(null);
  // Drawing area tool: the ring being drawn (free hand or polygon corners), what it does, and the pointer.
  const [areaDraft, setAreaDraft] = useState<{ pts: Vec[]; op: 'add' | 'sub' | 'replace'; poly: boolean } | null>(null);
  const areaDraftRef = useRef(areaDraft);
  areaDraftRef.current = areaDraft;
  const [areaHover, setAreaHover] = useState<Vec | null>(null);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  useFitOnScreen(zoomMenuRef, zoomMenu);
  const spaceRef = useRef({ held: false, panned: false });
  const [handCursor, setHandCursor] = useState(false);
  const [builder, setBuilder] = useState<BuilderState | null>(null);
  const builderRef = useRef<BuilderState | null>(null);
  // Shape builder bar: the combine under the pointer, shown on the regions (kept ones lit, the rest faded).
  const combinePreview = editor.combinePreview;
  const combineKept = useMemo(() => (tool === 'builder' && builder && combinePreview ? keptRegions(builder.regions, builder.shapeIds, combinePreview) : null), [tool, builder, combinePreview]);
  builderRef.current = builder;
  const [picked, setPicked] = useState<{ ids: number[]; remove: boolean } | null>(null);

  // Wheel: ⌘/Ctrl + wheel or trackpad pinch zooms at the pointer; plain wheel / two-finger scroll pans.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest?.('.tool-options, .zoom-control, .zoom-menu, .pen-bar, .pen-bar-open, .quick-menu, .ruler, .view-menu-wrap')) return;
      e.preventDefault();
      // Mid Pencil stroke the wheel never moves the view. A pen side button set to "Pan / scroll"
      // in its driver (Wacom) sends wheel events instead of a press: a new burst of them counts
      // as the upper button (Settings → Pen buttons, while drawing).
      if (strokeRef.current) {
        const now = performance.now();
        if (now - wheelInStroke.current > 250) strokeButton('upper');
        wheelInStroke.current = now;
        return;
      }
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch sends small deltas with ctrlKey; mouse wheels send big steps.
        const k = Math.abs(e.deltaY) < 40 ? 0.012 : 0.0025;
        zoomTo(viewRef.current.scale * Math.exp(-e.deltaY * k), e.clientX - r.left, e.clientY - r.top);
      } else {
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        panBy(-dx, -dy);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const wrapRect = () => wrapRef.current!.getBoundingClientRect();
  const toArt = (cx: number, cy: number): Vec => {
    const ctm = svgRef.current!.getScreenCTM()!;
    const p = new DOMPoint(cx, cy).matrixTransform(ctm.inverse());
    return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
  };
  const toWrap = (b: Box): Rect => {
    const w = wrapRect();
    return { left: b.left - w.left, top: b.top - w.top, width: b.right - b.left, height: b.bottom - b.top };
  };

  /**
   * Drawing and point editing: the pointer snapped to guides, grid and other layers (⌘/Ctrl
   * held turns it off). Shows the snap line(s). Built once per change of the scene.
   */
  const snapCache = useRef<{ key: unknown; snapper: Snapper } | null>(null);
  const snapClient = (cx: number, cy: number, ev?: { metaKey: boolean; ctrlKey: boolean }, exclude: string[] = [], anchor?: Vec): { x: number; y: number } => {
    if (ev && (ev.metaKey || ev.ctrlKey)) { setGuides({}); return { x: cx, y: cy }; }
    const s = getState();
    const key = [s.project, s.time, s.view, s.viewRotation, s.canvasPrefs, exclude.join(','), size.w, size.h];
    const hit = snapCache.current;
    if (!hit || (hit.key as unknown[]).some((v, i) => v !== key[i])) snapCache.current = { key, snapper: buildSnapper(exclude) };
    const r = snapCache.current!.snapper.point(cx, cy, anchor);
    const w = wrapRect();
    setGuides({ x: r.lineX !== undefined ? r.lineX - w.left : undefined, y: r.lineY !== undefined ? r.lineY - w.top : undefined });
    return { x: r.x, y: r.y };
  };
  const snapArt = (cx: number, cy: number, ev?: { metaKey: boolean; ctrlKey: boolean }, anchor?: Vec) => { const p = snapClient(cx, cy, ev, [], anchor); return toArt(p.x, p.y); };

  /** The <path> element that draws an editable layer, for mapping its points to the screen. */
  const pathElOf = (id: string): SVGGraphicsElement | null => {
    const el = nodeEl(id);
    if (!el) return null;
    return (el.querySelector(':scope > path, :scope > g > path') as SVGGraphicsElement | null);
  };

  /**
   * Joints: points of other shapes that sit on the same spot as these screen positions (within
   * a couple of pixels). For each: the layer, its point index, which of `at` it touches, and the
   * layer's own screen matrix (to turn a move on screen into a move in its coordinates).
   */
  const jointsAt = (selfId: string, at: Vec[]): { id: string; index: number; of: number; ctm: DOMMatrix; original: ShapeValue }[] => {
    const s = getState();
    const out: { id: string; index: number; of: number; ctm: DOMMatrix; original: ShapeValue }[] = [];
    if (!at.length) return out;
    const TOL = 2;
    walk(s.project.nodes, (n) => {
      if (n.id === selfId || n.type !== 'path' || n.hidden || n.locked) return;
      const sh = shapeAt(n, s.time);
      if (!sh) return;
      const el = pathElOf(n.id);
      const m = el?.getScreenCTM();
      if (!m) return;
      sh.points.forEach((p, index) => {
        const q = new DOMPoint(p.x, p.y).matrixTransform(m);
        const of = at.findIndex((a) => Math.hypot(a.x - q.x, a.y - q.y) <= TOL);
        if (of >= 0) out.push({ id: n.id, index, of, ctm: m, original: sh });
      });
    });
    return out;
  };

  // Selection outlines and point handles follow the layers at the current time.
  useLayoutEffect(() => {
    if (!wrapRef.current) return;
    const bs = selectedIds.map((id) => { const el = nodeEl(id); return el ? screenBox(el) : null; }).filter(Boolean) as Box[];
    setBoxes(bs.map(toWrap));
    const u = union(bs);
    setUnionBox(u ? toWrap(u) : null);
    const fr = tool === 'select' && selectedIds.length ? measureFrame(selectedIds) : null;
    if (fr) {
      const w = wrapRect();
      const { x, y, w: bw, h: bh } = fr.box;
      // 0..3: corners clockwise from top-left; 4: top middle; 5: centre.
      const pts = [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh], [x + bw / 2, y], [x + bw / 2, y + bh / 2]]
        .map(([px, py]) => { const q = applyMat(fr.F, { x: px, y: py }); return { x: q.x - w.left, y: q.y - w.top }; });
      setFrame({ f: fr, pts });
    } else setFrame(null);

    const node = selectedId ? lookupNode(project.nodes, selectedId) : null;
    const pts = node ? shapeAt(node, time)?.points : undefined;
    const pathEl = selectedId ? pathElOf(selectedId) : null;
    if (tool === 'direct' && pts && pathEl && node && !sizeDetached(node)) {
      const ctm = pathEl.getScreenCTM();
      const w = wrapRect();
      if (ctm) {
        const map = (v: Vec): Vec => { const q = new DOMPoint(v.x, v.y).matrixTransform(ctm); return { x: q.x - w.left, y: q.y - w.top }; };
        const scr = pts.map((p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(ctm); return { x: q.x, y: q.y }; });
        const joined = new Map<number, number>();
        for (const j of jointsAt(node.id, scr)) joined.set(j.of, (joined.get(j.of) ?? 0) + 1);
        setPointsView(pts.map((p, i) => ({ ...map(p), in: p.in && map(p.in), out: p.out && map(p.out), selected: selectedPoints.includes(i), pin: p.pin, joined: joined.get(i) })));
        return;
      }
    }
    setPointsView(null);
  }, [project, time, selectedId, selectedIds, selectedPoints, tool, scale, size, ox, oy]);

  // Select tool: the pivot of the one selected layer, on screen (wrap coordinates).
  const [pivot, setPivot] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pivotSnap, setPivotSnap] = useState<Vec | null>(null);
  useLayoutEffect(() => {
    const id = tool === 'select' && selectedIds.length === 1 ? selectedIds[0] : null;
    const n = id ? lookupNode(project.nodes, id) : null;
    const m = id ? nodeEl(id)?.getScreenCTM() : null;
    if (!id || !n || !m || n.locked) { setPivot(null); return; }
    const w = wrapRect();
    const q = new DOMPoint(n.anchor.x, n.anchor.y).matrixTransform(m);
    setPivot({ id, x: q.x - w.left, y: q.y - w.top });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, time, selectedIds, tool, scale, size, ox, oy, viewRotation]);

  /**
   * Drags the pivot: the layer stays where it is. Snaps to the layer's corners, edge middles and
   * centre, its own points, and other layers' pivots (joints line up); Alt drags freely.
   */
  const startPivotDrag = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    e.preventDefault();
    const el = nodeEl(id);
    const m = el?.getScreenCTM();
    if (!el || !m) return;
    const inv = m.inverse();
    const toScreen = (v: Vec) => { const q = new DOMPoint(v.x, v.y).matrixTransform(m); return { x: q.x, y: q.y }; };
    const targets: Vec[] = [];
    try {
      const b = (el as SVGGraphicsElement).getBBox();
      for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) targets.push(toScreen({ x: b.x + b.width * fx, y: b.y + b.height * fy }));
    } catch { /* not measurable */ }
    const ep = editablePath(id);
    if (ep) for (const p of ep.shape.points) targets.push(ep.toScreen(p));
    walk(getState().project.nodes, (n) => {
      if (n.id === id || n.hidden) return;
      const mm = nodeEl(n.id)?.getScreenCTM();
      if (mm) { const q = new DOMPoint(n.anchor.x, n.anchor.y).matrixTransform(mm); targets.push({ x: q.x, y: q.y }); }
    });
    const target = e.currentTarget as Element;
    (target as Element & { setPointerCapture(id: number): void }).setPointerCapture(e.pointerId);
    let began = false;
    const w = wrapRect();
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; }
      let sx = ev.clientX, sy = ev.clientY;
      let snapped: Vec | null = null;
      if (!ev.altKey) {
        let best = 9;
        for (const t of targets) { const d = Math.hypot(t.x - sx, t.y - sy); if (d < best) { best = d; snapped = t; } }
        if (snapped) { sx = snapped.x; sy = snapped.y; }
      }
      setPivotSnap(snapped ? { x: snapped.x - w.left, y: snapped.y - w.top } : null);
      const q = new DOMPoint(sx, sy).matrixTransform(inv);
      setPivotLocal(id, { x: q.x, y: q.y }, false);
    };
    const up = () => {
      target.removeEventListener('pointermove', move as EventListener);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      setPivotSnap(null);
    };
    target.addEventListener('pointermove', move as EventListener);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  // Select tool: corners of the reference image being edited, on screen.
  const [refFrame, setRefFrame] = useState<{ id: string; pts: Vec[] } | null>(null);
  useLayoutEffect(() => {
    const r = selectedRef ? project.references?.find((x) => x.id === selectedRef) : undefined;
    const art = svgRef.current?.getScreenCTM();
    if (tool !== 'select' || !r || r.locked || !r.visible || canvasPrefs.showRefs === false || !art) { setRefFrame(null); return; }
    const w = wrapRect();
    const pts = [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }]
      .map((p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(art); return { x: q.x - w.left, y: q.y - w.top }; });
    setRefFrame({ id: r.id, pts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, selectedRef, tool, scale, size, ox, oy, viewRotation, canvasPrefs.showRefs]);

  // Pen and Pencil: mark the ends of the selected (open) path, where strokes continue it.
  const [editEnds, setEditEnds] = useState<Vec[] | null>(null);
  useLayoutEffect(() => {
    const ep = tool === 'pencil' || tool === 'pen' ? editablePath(selectedId) : null;
    if (!ep || ep.shape.closed) { setEditEnds(null); return; }
    const w = wrapRect();
    setEditEnds([ep.shape.points[0], ep.shape.points[ep.shape.points.length - 1]].map((p) => { const q = ep.toScreen(p); return { x: q.x - w.left, y: q.y - w.top }; }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, time, selectedId, tool, scale, size, ox, oy, viewRotation]);

  useEffect(() => { setPathHint(null); setArcGuide(null); }, [tool]);

  // Point select: make the selected layer's outline editable as points (once).
  useEffect(() => {
    if (tool !== 'direct' || !selectedId) return;
    const node = lookupNode(getState().project.nodes, selectedId);
    if (node && sizeDetached(node)) { showToast('Its Width / Height is animated (or zero), so its points can’t be edited. Remove those keyframes or give it a size first.'); return; }
    if (!node || node.geom.points || node.type === 'group') return;
    if (ensureEditablePoints(structuredClone(node))) editNode(selectedId, (n) => ensureEditablePoints(n));
    else showToast('This layer can’t be edited as points: text can’t, and a path of several parts needs right-click → Separate parts first.');
  }, [tool, selectedId]);

  // Shape builder: cut the selected shapes into regions whenever they change.
  useLayoutEffect(() => {
    if (tool !== 'builder') { if (builderRef.current) setBuilder(null); return; }
    setBuilder(computeBuilder());
  }, [tool, selectedIds, project, time, scale, ox, oy]);

  /** Point select: removes the selected points (a path keeps at least two). */
  const deleteSelectedPoints = (): boolean => {
    const s = getState();
    if (s.tool !== 'direct' || !s.selectedPoints.length || !s.selectedId) return false;
    const node = lookupNode(s.project.nodes, s.selectedId);
    const pts = node ? shapeAt(node, s.time)?.points : undefined;
    if (!pts) return false;
    if (pts.length - s.selectedPoints.length < 2) { showToast('A path needs at least two points.'); return true; }
    editShape(s.selectedId, (sh) => { sh.points = sh.points.filter((_, i) => !s.selectedPoints.includes(i)); });
    setUi({ selectedPoints: [] });
    return true;
  };

  // ---------- Pen ----------
  /** Layer ids from the top level down to the layer. */
  /** The groups from the top down to this layer, and the layer (through a parent map made once per layer list). */
  const chainOf = (leafId: string): string[] => {
    const parents = parentMapOf(getState().project.nodes);
    const out = [leafId];
    for (let p = parents.get(leafId); p; p = parents.get(p)) out.unshift(p);
    return out;
  };
  // The groups around a selected layer, kept while the selection and the layers stay the same
  // (a box selection resolves every layer it may touch).
  const selParentsRef = useRef<{ nodes: SceneNode[]; map: Map<string, string[]> } | null>(null);
  const selectedParents = (sid: string): string[] => {
    const nodes = getState().project.nodes;
    if (selParentsRef.current?.nodes !== nodes) selParentsRef.current = { nodes, map: new Map() };
    const m = selParentsRef.current.map;
    let v = m.get(sid);
    if (!v) { v = chainOf(sid).slice(0, -1); m.set(sid, v); }
    return v;
  };
  /**
   * What a click on a layer selects: its outermost group. When something inside a group is
   * selected already, layers in that same group are picked directly (you are "inside" it).
   */
  const resolveClick = (leafId: string, selected = getState().selectedIds): string => {
    const chain = chainOf(leafId);
    let depth = 0;
    // Inside an entered group, clicks pick its own layers (or its groups, whole).
    const inside = insideGroupOf();
    if (inside) { const i = chain.indexOf(inside); if (i >= 0) depth = i + 1; }
    for (const sid of selected) {
      const parents = selectedParents(sid);
      if (parents.length < chain.length && parents.every((p, i) => chain[i] === p)) depth = Math.max(depth, parents.length);
    }
    return chain[Math.min(depth, chain.length - 1)];
  };
  const [pathHint, setPathHint] = useState<PathHint>(null);
  /** Selection box being dragged on empty canvas (wrap coordinates). */
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  /**
   * Drags a selection box from the pointer. `pick` gets the box in screen coordinates on every move.
   * A click without dragging calls `onClick`.
   */
  const startMarquee = (e: React.PointerEvent, pick: (box: Box) => void, onClick: () => void) => {
    const wrap = wrapRef.current!;
    const w = wrapRect();
    wrap.setPointerCapture(e.pointerId);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      began = true;
      const box = { left: Math.min(e.clientX, ev.clientX), top: Math.min(e.clientY, ev.clientY), right: Math.max(e.clientX, ev.clientX), bottom: Math.max(e.clientY, ev.clientY) };
      setMarquee({ x: box.left - w.left, y: box.top - w.top, w: box.right - box.left, h: box.bottom - box.top });
      pick(box);
    };
    const up = () => {
      wrap.removeEventListener('pointermove', move);
      wrap.removeEventListener('pointerup', up);
      wrap.removeEventListener('pointercancel', up);
      setMarquee(null);
      if (!began) onClick();
    };
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
  };
  /**
   * Drag a box on empty canvas: every layer it touches is selected, as a click would pick it
   * (Shift adds to the selection). `onPick` gets the ids on every move.
   */
  const selectByBox = (e: React.PointerEvent, additive: boolean, onPick?: (ids: string[]) => void) => {
    const had = additive ? getState().selectedIds : [];
    const leaves: { id: string; box: Box }[] = [];
    const masks = new Set<string>();
    walk(getState().project.nodes, (n) => { if (n.mask) masks.add(n.mask.id); });
    const before = getState().selectedIds;
    const insideNow = insideGroupOf();
    // Every layer element once (a lookup per layer is slow with thousands of layers).
    const els = new Map<string, Element>();
    svgRef.current?.querySelectorAll('[data-node-id]').forEach((el) => { const k = el.getAttribute('data-node-id'); if (k && !els.has(k)) els.set(k, el); });
    // `within`: inside the entered group (or no group entered).
    const visit = (list: SceneNode[], within: boolean) => {
      for (const n of list) {
        if (n.hidden || masks.has(n.id)) continue; // mask layers are not drawn, so a box does not pick them
        const el = els.get(n.id);
        if (n.type === 'group') {
          // A group drawn as a picture (ui/pictures.ts) is one thing on the canvas: its box.
          if (el && pictureOf(el)) {
            if (within && !el.closest('[data-locked]')) { const b = screenBox(el); if (b) leaves.push({ id: resolveClick(n.id, before), box: b }); }
            continue;
          }
          if (n.children) visit(n.children, within || n.id === insideNow);
          continue;
        }
        if (!within) continue; // outside the entered group
        if (!el || el.closest('[data-locked]')) continue; // locked layers (or layers in a locked group) are left alone
        const b = screenBox(el);
        // Like a click: whole groups, unless you are inside one.
        if (b) leaves.push({ id: resolveClick(n.id, before), box: b });
      }
    };
    visit(getState().project.nodes, !insideNow);
    startMarquee(e, (box) => {
      const hit = leaves.filter(({ box: b }) => b.left <= box.right && b.right >= box.left && b.top <= box.bottom && b.bottom >= box.top).map((l) => l.id);
      const ids = [...new Set([...had, ...hit])];
      setUi({ selectedIds: ids, selectedId: ids[ids.length - 1] ?? null, selectedPoints: [], selectedKeys: [] });
      onPick?.(ids);
    }, () => { if (!additive) selectNode(null); });
  };
  /** Lines & arcs: the tidied stroke while drawing. */
  const [shapePreview, setShapePreview] = useState<{ points: PathPoint[]; closed: boolean } | null>(null);

  /**
   * The selected layer as an editable path, with maps between its own coordinates, the screen
   * and the artboard. Null for groups, text and layers without points.
   */
  const editablePath = (id: string | null) => {
    if (!id) return null;
    const s = getState();
    const node = lookupNode(s.project.nodes, id);
    if (!node || node.type === 'group' || node.type === 'text' || node.hidden || sizeDetached(node)) return null;
    const shape = shapeAt(node, s.time);
    const ctm = pathElOf(id)?.getScreenCTM();
    const art = svgRef.current?.getScreenCTM();
    if (!shape || shape.points.length < 2 || !ctm || !art) return null;
    const inv = ctm.inverse();
    const toScreen = (v: Vec): Vec => { const q = new DOMPoint(v.x, v.y).matrixTransform(ctm); return { x: q.x, y: q.y }; };
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const artToLocal = (v: Vec): Vec => { const sp = new DOMPoint(v.x, v.y).matrixTransform(art); const q = sp.matrixTransform(inv); return { x: r2(q.x), y: r2(q.y) }; };
    const pointToLocal = (p: PathPoint): PathPoint => ({ ...p, ...artToLocal(p), ...(p.in ? { in: artToLocal(p.in) } : {}), ...(p.out ? { out: artToLocal(p.out) } : {}) });
    return { id, node, shape, toScreen, artToLocal, pointToLocal };
  };
  type EditablePath = NonNullable<ReturnType<typeof editablePath>>;
  /** An end of the open path within reach of the pointer. */
  const endHit = (ep: EditablePath, cx: number, cy: number, reach = 10): { atStart: boolean } | null => {
    if (ep.shape.closed) return null;
    const a = ep.toScreen(ep.shape.points[0]), b = ep.toScreen(ep.shape.points[ep.shape.points.length - 1]);
    const da = Math.hypot(a.x - cx, a.y - cy), db = Math.hypot(b.x - cx, b.y - cy);
    if (Math.min(da, db) > reach) return null;
    return { atStart: da <= db };
  };
  const pointHit = (ep: EditablePath, cx: number, cy: number): number => ep.shape.points.findIndex((p) => { const q = ep.toScreen(p); return Math.hypot(q.x - cx, q.y - cy) <= 7; });
  const segmentHit = (ep: EditablePath, cx: number, cy: number) => nearestOnSegments(ep.shape.points, ep.shape.closed, ep.toScreen, cx, cy, 7);
  /** The far end of the path a pen draft continues, on screen. */
  const otherEnd = (cont: PenCont): Vec | null => {
    const ep = editablePath(cont.id);
    if (!ep) return null;
    return ep.toScreen(cont.atStart ? ep.shape.points[ep.shape.points.length - 1] : ep.shape.points[0]);
  };
  /** Adds a point on the selected path where the pointer is. True when it did. */
  const addPointUnder = (cx: number, cy: number): boolean => {
    const ep = editablePath(getState().selectedId);
    const hit = ep && pointHit(ep, cx, cy) < 0 ? segmentHit(ep, cx, cy) : null;
    if (!ep || !hit) return false;
    editShape(ep.id, (sh) => { sh.points = insertPointAt(sh.points, hit.seg, hit.t); });
    setUi({ selectedPoints: [hit.seg + 1] });
    return true;
  };

  /**
   * Pencil: replaces part of the selected path with a new stroke that started on it at `from`.
   * Ending on the path replaces the stretch in between; ending off an open path replaces the
   * stretch from `from` to the end the stroke heads for. False when neither applies.
   */
  const redrawPart = (ep: EditablePath, from: { seg: number; t: number }, artPts: PathPoint[], raw: StrokeEvent[], startC: Vec, endC: Vec): boolean => {
    const local = artPts.map(ep.pointToLocal);
    const { points, closed } = ep.shape;
    const to = nearestOnSegments(points, closed, ep.toScreen, endC.x, endC.y, 12);
    const art = svgRef.current!.getScreenCTM()!;
    const strokeScreen = (raw.filter(isPoint) as Vec[]).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 60)) === 0).map((v) => new DOMPoint(v.x, v.y).matrixTransform(art));
    if (to && (to.seg !== from.seg || Math.abs(to.t - from.t) > 1e-3)) {
      // How close a stretch of the path runs to the new stroke (for closed paths: which side to replace).
      const score = (stretch: PathPoint[]) => {
        const probes: Vec[] = [];
        for (let i = 0; i < stretch.length; i++) {
          probes.push(stretch[i]);
          if (i + 1 < stretch.length) { const c = segmentCubic(stretch, i); probes.push({ x: (c[0].x + 3 * c[1].x + 3 * c[2].x + c[3].x) / 8, y: (c[0].y + 3 * c[1].y + 3 * c[2].y + c[3].y) / 8 }); }
        }
        let sum = 0;
        for (const p of probes) { const q = ep.toScreen(p); sum += Math.min(...strokeScreen.map((s) => Math.hypot(s.x - q.x, s.y - q.y))); }
        return sum / probes.length;
      };
      editShape(ep.id, (sh) => {
        const r = replaceSection(sh.points, sh.closed, from, to, local, score);
        sh.points = r.points;
        sh.closed = r.closed;
      });
      return true;
    }
    if (closed) return false;
    // Off the path at the end: which way along the path was the stroke heading?
    const c = segmentCubic(points, from.seg);
    const at = (t: number) => { const u = 1 - t; return { x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x, y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y }; };
    const s0 = ep.toScreen(at(Math.max(0, from.t - 0.02))), s1 = ep.toScreen(at(Math.min(1, from.t + 0.02)));
    const ahead = strokeScreen.find((p) => Math.hypot(p.x - startC.x, p.y - startC.y) > 12) ?? endC;
    const towardEnd = (s1.x - s0.x) * (ahead.x - startC.x) + (s1.y - s0.y) * (ahead.y - startC.y) >= 0;
    editShape(ep.id, (sh) => { sh.points = replaceToEnd(sh.points, from, local, towardEnd); });
    return true;
  };

  const finishPen = (closed: boolean) => {
    const d = draftRef.current;
    setDraft(null);
    if (!d || d.kind !== 'pen') return;
    if (d.cont) {
      // Continue the existing path: its end is the draft's first point.
      const ep = editablePath(d.cont.id);
      if (!ep || (d.points.length < 2 && !closed)) return;
      const cont = d.cont;
      const local = d.points.map(ep.pointToLocal);
      editShape(cont.id, (sh) => {
        sh.points = continuePath(sh.points, local, cont.atStart);
        if (closed) sh.closed = true;
      });
      return;
    }
    if (d.points.length < 2) return;
    addDrawn(pathNode(`Path ${nextLayerNumber()}`, d.points, closed, { fill: 'none', stroke: getState().toolOptions.lineColor, strokeWidth: getState().toolOptions.lineWidth }), 8 / scale);
  };

  /**
   * Pencil, mid-stroke: a side button runs what Settings → Pen buttons says (by default lower
   * places a corner, upper takes the last one back). The pen's side buttons can arrive twice (as
   * a button change on the drawing pointer and as a separate click), so a repeat of the same
   * button within a moment is ignored.
   */
  const lastMark = useRef({ slot: '', t: 0 });
  const strokeButton = (slot: StrokeSlot): boolean => {
    const stroke = strokeRef.current;
    if (!stroke) return false;
    const now = performance.now();
    if (lastMark.current.slot === slot && now - lastMark.current.t < 150) return true;
    lastMark.current = { slot, t: now };
    const a = getPenButtons().stroke[slot];
    if (a === 'nextAssistant') { nextAssistant(); return true; }
    if (a === 'previousAssistant') { previousAssistant(); return true; }
    if (a === 'nothing') return true;
    stroke.push(a === 'corner' ? 'corner' : 'undo');
    setDraft({ kind: 'pencil', raw: [...stroke] });
    return true;
  };

  // Pen bar and quick menu reach these.
  Object.assign(canvasCommands, {
    zoomIn: () => zoomStep(1),
    zoomOut: () => zoomStep(-1),
    fit: fitView,
    zoomTo: (z: number) => zoomTo(z),
    zoomLevel: () => viewRef.current.scale,
    zoomAround: (z: number, x: number, y: number) => { const r = wrapRect(); zoomTo(z, x - r.left, y - r.top); },
    panBy,
    strokeButton: (slot: StrokeSlot) => strokeButton(slot),
    penFinish: () => { if (draftRef.current?.kind !== 'pen') return false; finishPen(false); return true; },
    penRemoveLast: () => {
      const d = draftRef.current;
      if (d?.kind !== 'pen') return false;
      if (d.points.length <= 1) setDraft(null); else setDraft({ ...d, points: d.points.slice(0, -1) });
      return true;
    },
    deletePoints: deleteSelectedPoints,
  });

  // Finish a pen path when switching tools.
  useEffect(() => {
    if (tool !== 'pen' && draftRef.current?.kind === 'pen') finishPen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // Keys that belong to the canvas while drawing or editing points.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (getState().exportOpen) return;
      // Pencil, while the button is held: Space places a point, Backspace removes the last one, Esc cancels.
      const stroke = strokeRef.current;
      if (stroke) {
        if (e.key === ' ' || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (e.key === 'Escape') { strokeRef.current = null; setDraft(null); return; }
          if (e.repeat && e.key === ' ') return;
          stroke.push(e.key === ' ' ? 'corner' : 'undo');
          setDraft({ kind: 'pencil', raw: [...stroke] });
        }
        return;
      }
      // Pencil: Enter or Esc finishes the drawing being edited (deselects it), so the next stroke starts a new one.
      if ((e.key === 'Enter' || e.key === 'Escape') && getState().tool === 'pencil' && getState().selectedId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        selectNode(null);
        setPathHint(null);
        return;
      }
      // View: ⌘+ / ⌘− zoom, ⌘0 fit, ⌘1 100%.
      if ((e.metaKey || e.ctrlKey) && ['=', '+', '-', '_', '0', '1'].includes(e.key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === '=' || e.key === '+') zoomStep(1);
        else if (e.key === '-' || e.key === '_') zoomStep(-1);
        else if (e.key === '0') fitView();
        else zoomTo(1);
        return;
      }
      // Space: hold and drag to pan; a quick tap still plays / pauses (on key up).
      if (e.key === ' ' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat && !spaceRef.current.held) { spaceRef.current = { held: true, panned: false }; setHandCursor(true); }
        return;
      }
      const d = draftRef.current;
      if (d?.kind === 'pen') {
        if (e.key === 'Enter' || e.key === 'Escape') { finishPen(false); e.preventDefault(); e.stopImmediatePropagation(); }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          setDraft({ ...d, points: d.points.slice(0, -1) });
          e.preventDefault(); e.stopImmediatePropagation();
        }
        return;
      }
      // Drawing area, polygon: Enter closes, Backspace takes the last corner back, Esc cancels.
      const ad = areaDraftRef.current;
      if (ad?.poly) {
        if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finishArea(ad); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setAreaDraft(null); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); setAreaDraft(ad.pts.length > 1 ? { ...ad, pts: ad.pts.slice(0, -1) } : null); return; }
      }
      {
        const s = getState();
        if (s.tool === 'assistant' && s.selectedAssistant) {
          if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); removeAssistant(s.selectedAssistant); return; }
          if (e.key === 'Escape') { setUi({ selectedAssistant: null }); return; }
        }
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        const s = getState();
        if (s.tool === 'direct' && s.selectedPoints.length && s.selectedId) {
          e.preventDefault();
          e.stopImmediatePropagation();
          deleteSelectedPoints();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !spaceRef.current.held) return;
      const panned = spaceRef.current.panned;
      spaceRef.current = { held: false, panned: false };
      setHandCursor(false);
      if (!panned && !strokeRef.current) togglePlay();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true); };
  }, []);

  // ---------- Pointer handling ----------
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // A Pencil stroke held open after the tip lifted for a side button: the tip coming down again
    // carries on with it; any other press finishes it first.
    const hold = strokeHoldRef.current;
    if (hold && e.button === 0 && hold.resume(e.nativeEvent)) return;
    if ((e.target as Element).closest?.('.tool-options, .zoom-control, .zoom-menu, .pen-bar, .pen-bar-open, .quick-menu, .ruler, .view-menu-wrap')) return;
    // Pen side buttons while a pencil stroke is being drawn (Settings → Pen buttons, mid-stroke).
    if (strokeRef.current && (e.button === 1 || e.button === 2)) {
      e.preventDefault();
      strokeButton(e.button === 2 ? 'lower' : 'upper');
      return;
    }
    // Pan: middle mouse button, or Space held down.
    if (e.button === 1 || (e.button === 0 && spaceRef.current.held && !strokeRef.current)) {
      e.preventDefault();
      const wrapEl = e.currentTarget;
      wrapEl.setPointerCapture(e.pointerId);
      let lx = e.clientX, ly = e.clientY;
      spaceRef.current.panned = true;
      const move = (ev: PointerEvent) => { panBy(ev.clientX - lx, ev.clientY - ly); lx = ev.clientX; ly = ev.clientY; };
      const up = () => { wrapEl.removeEventListener('pointermove', move); wrapEl.removeEventListener('pointerup', up); };
      wrapEl.addEventListener('pointermove', move);
      wrapEl.addEventListener('pointerup', up);
      return;
    }
    // A pen's eraser end (button 5): what it does is set per tool (Settings → Pen buttons; by
    // default it erases with the Pencil, the Pen and Erase). Any other action runs as a click.
    const penEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
    const eraserDoes = penEraser ? penButton('eraser') : null;
    if (eraserDoes && eraserDoes !== 'erase') {
      e.preventDefault();
      runPenAction(eraserDoes, { x: e.clientX, y: e.clientY });
      return;
    }
    const eraserEnd = eraserDoes === 'erase';
    if (e.button !== 0 && !eraserEnd) return;
    setZoomMenu(false);
    // No text selection or native dragging while drawing and moving things.
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const wrap = e.currentTarget;
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;

    // Erase: the Erase tool, or a pen's eraser end where it is set to erase (before the tools'
    // own handling, so it erases whatever tool is picked).
    if (tool === 'erase' || eraserEnd) {
      const size = getState().toolOptions.eraseSize ?? 20;
      const radius = (pressure: number) => ((size / 2) * (e.pointerType === 'pen' && pressure > 0 ? 0.5 + pressure : 1)) / scale;
      const pts: Vec[] = [toArt(e.clientX, e.clientY)];
      let r = radius(e.pressure);
      setEraseTrail({ pts: [...pts], r });
      try { wrap.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      const move = (ev: PointerEvent) => {
        const q = toArt(ev.clientX, ev.clientY), last = pts[pts.length - 1];
        if (Math.hypot(q.x - last.x, q.y - last.y) < 0.5 / scale) return;
        pts.push(q);
        r = Math.max(r, radius(ev.pressure));
        setEraseTrail({ pts: [...pts], r });
      };
      const up = () => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        wrap.removeEventListener('pointercancel', up);
        setEraseTrail(null);
        eraseSweep(pts, r);
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      wrap.addEventListener('pointercancel', up);
      return;
    }

    // The Low-poly tool takes the pointer in its own layer (LowPolyOverlay).
    if (tool === 'lowpoly') return;
    // So does the Pose tool (PoseOverlay), and the Polish tool (PolishOverlay).
    if (tool === 'pose' || tool === 'polish' || tool === 'motion' || tool === 'fill' || isPolishTool(tool)) return;

    if (tool === 'shape') {
      const a = snapArt(e.clientX, e.clientY, e);
      setDraft({ kind: 'shape', a, b: a });
      wrap.setPointerCapture(e.pointerId);
      let last = { a, b: a };
      const move = (ev: PointerEvent) => {
        let b = ev.shiftKey ? toArt(ev.clientX, ev.clientY) : snapArt(ev.clientX, ev.clientY, ev);
        if (ev.shiftKey) setGuides({});
        let start = a;
        const kind = getState().toolOptions.shape;
        if (ev.shiftKey) {
          const dx = b.x - a.x, dy = b.y - a.y;
          if (kind === 'line' || kind === 'arrow') {
            const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const l = Math.hypot(dx, dy);
            b = { x: a.x + Math.cos(ang) * l, y: a.y + Math.sin(ang) * l };
          } else if (kind === 'logo') {
            // Keep the logo's own proportions.
            const k = Math.max(Math.abs(dx) / LOGO_SIZE.w, Math.abs(dy) / LOGO_SIZE.h);
            b = { x: a.x + Math.sign(dx || 1) * k * LOGO_SIZE.w, y: a.y + Math.sign(dy || 1) * k * LOGO_SIZE.h };
          } else {
            const m = Math.max(Math.abs(dx), Math.abs(dy));
            b = { x: a.x + Math.sign(dx || 1) * m, y: a.y + Math.sign(dy || 1) * m };
          }
        }
        if (ev.altKey && kind !== 'line' && kind !== 'arrow') start = { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
        last = { a: start, b };
        setDraft({ kind: 'shape', a: start, b });
      };
      const up = () => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        setDraft(null);
        setGuides({});
        const o = getState().toolOptions;
        let { a: p, b: q } = last;
        if (Math.hypot(q.x - p.x, q.y - p.y) < 3) {
          // A click without dragging makes a default-size shape.
          q = o.shape === 'line' || o.shape === 'arrow' ? { x: p.x + 120, y: p.y } : o.shape === 'logo' ? { x: p.x + LOGO_SIZE.w, y: p.y + LOGO_SIZE.h } : { x: p.x + 100, y: p.y + 100 };
        }
        addDrawn(makeShape(o.shape, p, q, o, `${SHAPE_LABELS[o.shape]} ${nextLayerNumber()}`), 8 / scale);
        setTool('select');
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    if (tool === 'area') {
      const p = toArt(e.clientX, e.clientY);
      const op = e.altKey ? 'sub' : e.shiftKey ? 'add' : 'replace';
      if ((getState().toolOptions.areaMode ?? 'free') === 'polygon') {
        // Polygon: each click a corner; a click on the first corner closes it.
        const d = areaDraftRef.current;
        if (!d) { setAreaDraft({ pts: [p], op, poly: true }); return; }
        const f = d.pts[0];
        if (d.pts.length >= 3 && Math.hypot(p.x - f.x, p.y - f.y) * scale < 9) { finishArea(d); return; }
        setAreaDraft({ ...d, pts: [...d.pts, p] });
        return;
      }
      // Free hand: drag round it; it closes when you let go.
      const pts = [p];
      setAreaDraft({ pts: [...pts], op, poly: false });
      try { wrap.setPointerCapture(e.pointerId); } catch { /* gone */ }
      const move = (ev: PointerEvent) => {
        const q = toArt(ev.clientX, ev.clientY), last = pts[pts.length - 1];
        if (Math.hypot(q.x - last.x, q.y - last.y) * scale < 2) return;
        pts.push(q);
        setAreaDraft({ pts: [...pts], op, poly: false });
      };
      const up = () => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        finishArea({ pts, op });
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    if (tool === 'assistant') {
      const t = e.target as Element;
      // The mirror: drag one of its points, or the whole line.
      const mHandle = t.closest?.('[data-mirror-handle]');
      const mBody = mHandle ? null : t.closest?.('[data-mirror]');
      const m0 = getState().project.mirror;
      if ((mHandle || mBody) && m0) {
        wrap.setPointerCapture(e.pointerId);
        setToolOptions({ assistKind: 'mirror' });
        const which = mHandle?.getAttribute('data-mirror-handle') as 'a' | 'b' | undefined;
        const start = toArt(e.clientX, e.clientY);
        let began = false;
        const move = (ev: PointerEvent) => {
          if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
          if (!began) { beginGesture(); began = true; }
          if (which) { setMirror({ [which]: snapArt(ev.clientX, ev.clientY, ev) }, false); return; }
          const c = toArt(ev.clientX, ev.clientY);
          setMirror({ a: { x: m0.a.x + c.x - start.x, y: m0.a.y + c.y - start.y }, b: { x: m0.b.x + c.x - start.x, y: m0.b.y + c.y - start.y } }, false);
        };
        const up = () => { wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerup', up); setGuides({}); };
        wrap.addEventListener('pointermove', move);
        wrap.addEventListener('pointerup', up);
        return;
      }
      const handle = t.closest?.('[data-assist-handle]');
      const body = handle ? null : t.closest?.('[data-assist-id]');
      wrap.setPointerCapture(e.pointerId);
      if (handle || body) {
        // Drag a defining point, or the whole assistant.
        const id = handle ? handle.getAttribute('data-assist-handle')! : body!.getAttribute('data-assist-id')!;
        const which = handle?.getAttribute('data-which') as 'a' | 'b' | undefined;
        const as0 = getState().project.assistants?.find((x) => x.id === id);
        if (!as0) return;
        // Picking an assistant also makes it the one strokes snap to.
        setUi({ selectedAssistant: id, activeAssistant: id });
        const start = toArt(e.clientX, e.clientY);
        let began = false;
        const move = (ev: PointerEvent) => {
          if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
          if (!began) { beginGesture(); began = true; }
          if (which) { updateAssistant(id, { [which]: snapArt(ev.clientX, ev.clientY, ev) }, false); return; }
          const c = toArt(ev.clientX, ev.clientY);
          const dx = c.x - start.x, dy = c.y - start.y;
          updateAssistant(id, { a: { x: as0.a.x + dx, y: as0.a.y + dy }, b: { x: as0.b.x + dx, y: as0.b.y + dy } }, false);
        };
        const up = () => { wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerup', up); setGuides({}); };
        wrap.addEventListener('pointermove', move);
        wrap.addEventListener('pointerup', up);
        return;
      }
      // Drag on empty canvas: a new ruler through two points, or a circle from its centre (or the mirror line).
      const pick = getState().toolOptions.assistKind ?? 'line';
      const kind = pick === 'mirror' ? 'line' : pick;
      const a = snapArt(e.clientX, e.clientY, e);
      let b = a;
      setDraft({ kind: 'assist', as: { id: 'draft', kind, a, b } });
      const move = (ev: PointerEvent) => {
        b = snapArt(ev.clientX, ev.clientY, ev);
        setDraft({ kind: 'assist', as: { id: 'draft', kind, a, b } });
      };
      const up = (ev: PointerEvent) => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        setDraft(null);
        setGuides({});
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) { setUi({ selectedAssistant: null }); return; }
        if (pick === 'mirror') setMirror({ a, b, off: false });
        else addAssistant(kind, a, b);
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    if (tool === 'builder') {
      const b = builderRef.current;
      const first = (e.target as Element).closest?.('[data-region]');
      if (!b || !first) {
        // Not on a region: select shapes like the Select tool would (Shift adds).
        const hit = (e.target as Element).closest?.('svg.artboard [data-node-id]')?.getAttribute('data-node-id') ?? null;
        if (hit) selectNode(hit, additive); else if (!additive) selectNode(null);
        return;
      }
      const ids = [Number(first.getAttribute('data-region'))];
      let remove = e.altKey;
      setPicked({ ids: [...ids], remove });
      wrap.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        remove = ev.altKey;
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-region]');
        const i = el ? Number(el.getAttribute('data-region')) : -1;
        if (i >= 0 && !ids.includes(i)) ids.push(i);
        setPicked({ ids: [...ids], remove });
      };
      const up = () => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        setPicked(null);
        applyBuilder(b, ids, remove);
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    if (tool === 'text') {
      const hit = (e.target as Element).closest?.('svg.artboard [data-node-id]');
      const hitId = hit?.getAttribute('data-node-id');
      const hitNode = hitId ? lookupNode(getState().project.nodes, hitId) : null;
      // Type right there: on the text clicked, or on a new one (its placeholder selected, so typing replaces it).
      let editId: string, fresh = false;
      if (hitNode?.type === 'text') {
        selectNode(hitNode.id);
        editId = hitNode.id;
      } else {
        const t = makeText(snapArt(e.clientX, e.clientY, e), `Text ${nextLayerNumber()}`, getState().toolOptions.lineColor);
        addNode(t); setGuides({});
        editId = t.id; fresh = true;
      }
      setTool('select');
      if (hitNode?.geom.onPath) requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('menagori:edit-text')));
      else setUi({ textEdit: { id: editId, fresh } });
      return;
    }

    if (tool === 'pencil') {
      // From a pen, each point also keeps its pressure.
      const isPen = e.pointerType === 'pen';
      // Drawing assistants: the stroke follows the active one (keys 1–9). A ruler or circle is picked
      // up when the stroke starts near it and let go when the pen moves away; a parallel or
      // concentric one holds the stroke on the line or circle through its start (see assistTracker).
      // Picking another one (or 0) mid-stroke turns onto it right where the pen is.
      // ⌘/Ctrl held draws freely. With Snap to grid as well, a stroke that follows an assistant
      // snaps only its two ends to the grid (a parallel / concentric one starts on a grid point);
      // a stroke that never touches one is a grid stroke as before.
      const s0 = getState();
      const o0 = s0.toolOptions;
      const activeNow = () => activeAssistantOf(getState());
      setGuideAt(null);
      const a0 = activeNow();
      const start0 = toArt(e.clientX, e.clientY);
      const gridStart = pencilOnGrid(s0) && a0 && !isFixed(a0) ? snapToGrid(start0, o0.gridSize) : null;
      const tracker = assistTracker(a0, gridStart ?? start0, 1 / scale, e.metaKey || e.ctrlKey);
      let usedAssist = false;
      type PenAt = { clientX: number; clientY: number; metaKey: boolean; ctrlKey: boolean; pressure: number };
      let lastAt: PenAt = { clientX: e.clientX, clientY: e.clientY, metaKey: e.metaKey, ctrlKey: e.ctrlKey, pressure: e.pressure };
      const samples = (ev: PenAt): PressurePoint[] => {
        lastAt = { clientX: ev.clientX, clientY: ev.clientY, metaKey: ev.metaKey, ctrlKey: ev.ctrlKey, pressure: ev.pressure };
        const at = toArt(ev.clientX, ev.clientY);
        const pts: AssistedPoint[] = tracker.push(at, ev.metaKey || ev.ctrlKey, activeNow());
        if (tracker.on) usedAssist = true;
        setFollowing(tracker.on ? tracker.guide : null);
        if (isPen) for (const q of pts) q.p = ev.pressure;
        return pts;
      };
      const raw: StrokeEvent[] = [...samples(e)];
      strokeRef.current = raw;
      lastMark.current = { slot: '', t: 0 };
      // Starting at an end of the selected open path continues that path.
      setPathHint(null);
      const contPath = editablePath(getState().selectedId);
      const contEnd = contPath && !e.altKey ? endHit(contPath, e.clientX, e.clientY) : null; // Alt: a separate drawing
      // Starting on the selected path elsewhere redraws part of it: up to where the stroke ends on
      // the path again, or (open paths) on to the end it heads for.
      const redrawFrom = contPath && !contEnd && !e.altKey && getState().toolOptions.pencilRedraw !== false ? nearestOnSegments(contPath.shape.points, contPath.shape.closed, contPath.toScreen, e.clientX, e.clientY, 12) : null;
      const startClient = { x: e.clientX, y: e.clientY };
      let lastClient = startClient;
      let travelled = 0;
      // Where ending the stroke closes the path: the far end when continuing, else the stroke's own start.
      const closeAt: Vec | null = contEnd && contPath ? contPath.toScreen(contEnd.atStart ? contPath.shape.points[contPath.shape.points.length - 1] : contPath.shape.points[0]) : redrawFrom ? null : startClient;
      setDraft({ kind: 'pencil', raw: [...raw] });
      // A key (1–9 / 0) picked another assistant while the pen is down: switch right away, where the pen is.
      assistSwitchRef.current = () => {
        if (strokeRef.current !== raw) return;
        raw.push(...samples(lastAt));
        setDraft({ kind: 'pencil', raw: [...raw] });
      };
      let lastPreview = 0;
      setShapePreview(null);
      wrap.setPointerCapture(e.pointerId);
      let held = e.buttons;
      const move = (ev: PointerEvent) => {
        if (strokeRef.current !== raw) return; // cancelled with Esc
        // Lines & arcs: show the tidied result while drawing (now and then; it takes a moment).
        if (o0.pencilShapes && !pencilOnGrid(s0) && !usedAssist && performance.now() - lastPreview > 90) {
          lastPreview = performance.now();
          setShapePreview(fitLinesAndArcs(strokeSegments(raw), 1 / scale, linesArcsTolerance(o0.smoothing)));
        }
        // Pen side buttons pressed while drawing: by default lower (right) places a point like
        // Space, upper (middle) removes the last one like Backspace (Settings → Pen buttons).
        const pressed = ev.buttons & ~held;
        held = ev.buttons;
        if (pressed & 2) strokeButton('lower');
        if (pressed & 4) strokeButton('upper');
        // No new points while a side button is down (the tip is often lifted then).
        if (ev.buttons & 6) return;
        const evs = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
        for (const ce of evs.length ? evs : [ev]) raw.push(...samples(ce));
        setDraft({ kind: 'pencil', raw: [...raw] });
        travelled += Math.hypot(ev.clientX - lastClient.x, ev.clientY - lastClient.y);
        lastClient = { x: ev.clientX, y: ev.clientY };
        // Say what lifting the pen here will do.
        const w = wrapRect();
        let hint: PathHint = null;
        const cpx = pencilCloseDist(getState().toolOptions);
        if (closeAt && travelled > 40 && cpx > 0 && Math.hypot(ev.clientX - closeAt.x, ev.clientY - closeAt.y) < cpx) hint = { x: closeAt.x - w.left, y: closeAt.y - w.top, kind: 'close' };
        else if (redrawFrom && contPath && travelled > 15 && nearestOnSegments(contPath.shape.points, contPath.shape.closed, contPath.toScreen, ev.clientX, ev.clientY, 12)) hint = { x: ev.clientX - w.left, y: ev.clientY - w.top, kind: 'replace' };
        setPathHint((h) => (h?.kind === hint?.kind && h?.x === hint?.x && h?.y === hint?.y ? h : hint));
      };
      const up = (ev: PointerEvent) => {
        wrap.removeEventListener('pointermove', move);
        wrap.removeEventListener('pointerup', up);
        if (strokeRef.current !== raw) { finish(ev); return; }
        // Any pointer type: Chrome on macOS reports a Wacom pen as a mouse.
        // Many pen drivers lift the tip (this pointerup) and then send a side button as a press of
        // its own: keep the stroke open for a moment so that press counts as mid-stroke (Settings →
        // Pen buttons) instead of panning or undoing. The tip coming down again carries on with
        // this stroke; otherwise it is finished as it was.
        let side = false;
        let timer = 0;
        const stop = () => {
          window.clearTimeout(timer);
          window.removeEventListener('pointerdown', onDown, true);
          window.removeEventListener('pointerup', onUp, true);
          if (strokeHoldRef.current === hold) strokeHoldRef.current = null;
        };
        const done = () => { stop(); finish(ev); };
        const wait = () => { window.clearTimeout(timer); timer = window.setTimeout(done, STROKE_HOLD_MS); };
        // The side button's press reaches strokeButton through the usual handlers (strokeRef is still set).
        const onDown = (d: PointerEvent) => { if (d.button === 1 || d.button === 2) { side = true; window.clearTimeout(timer); } };
        const onUp = (d: PointerEvent) => { if (side && (d.button === 1 || d.button === 2)) wait(); };
        const hold = {
          resume: (d: PointerEvent): boolean => {
            if (!side || strokeRef.current !== raw) { done(); return false; }
            stop();
            wrap.setPointerCapture(d.pointerId);
            held = d.buttons;
            lastAt = { clientX: d.clientX, clientY: d.clientY, metaKey: d.metaKey, ctrlKey: d.ctrlKey, pressure: d.pressure };
            wrap.addEventListener('pointermove', move);
            wrap.addEventListener('pointerup', up);
            return true;
          },
          flush: done,
        };
        strokeHoldRef.current = hold;
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('pointerup', onUp, true);
        wait();
      };
      const finish = (ev: PointerEvent) => {
        const cancelled = strokeRef.current !== raw;
        strokeRef.current = null;
        assistSwitchRef.current = null;
        setDraft(null);
        setFollowing(null);
        setShapePreview(null);
        setPathHint(null);
        if (cancelled) return;
        const o = getState().toolOptions;
        const unit = 1 / scale;
        // Closing: a new drawing that ends within "Close within" of its start is closed (like
        // clicking the first point with the Pen); continuing a path, ending on its other end
        // closes it. Alt pressed while drawing (not held from the start) does the opposite.
        const closePx = pencilCloseDist(o);
        const flip = ev.altKey && !e.altKey;
        const newDrawing = !contPath || (!contEnd && !redrawFrom);
        const nearEnd = !!closeAt && travelled > 40 && closePx > 0 && Math.hypot(lastClient.x - closeAt.x, lastClient.y - closeAt.y) < closePx;
        const wantClose = !redrawFrom && !!closeAt && travelled > 15 && nearEnd !== flip;
        const closeNew = newDrawing && wantClose;
        // Closed by Alt far from the start: Lines & arcs gets a straight line back to it.
        if (closeNew && !nearEnd && o.pencilShapes) {
          const start = raw.find(isPoint);
          if (start) raw.push('corner', { ...start });
        }
        let res: { points: PathPoint[]; closed: boolean };
        if (usedAssist) {
          // Exact lines and arcs where it ran on assistants, a smoothed freehand line elsewhere.
          const g = pencilOnGrid(getState()) ? o.gridSize : 0;
          let segs = strokeSegments(raw) as AssistedPoint[][];
          // Grid and assistant together: only the two ends go to the grid.
          if (g) segs = snapStrokeEnds(segs, tracker.guides, g, gridStart && segs[0]?.[0]?.as ? gridStart : undefined);
          const r = assistedPath(segs, tracker.guides, (pts) =>
            o.pencilShapes ? fitLinesAndArcs([pts], unit, linesArcsTolerance(o.smoothing), false).points : pencilToPath(pts, o.pencilMode, o.smoothing, { unit, close: false }).points);
          if (!r) return;
          res = r;
        } else if (pencilOnGrid(getState())) {
          // Tidy, regular shape: grid points and 0/45/90/135° lines; rounded corners in "points with radius" mode.
          let gp = gridPath(raw, o.gridSize, closePx > 0 ? undefined : false);
          if (flip && newDrawing) gp = gridPath(raw, o.gridSize, !gp.closed);
          const radius = o.pencilMode === 'radius' ? Math.round((o.smoothing / 100) * o.gridSize * 2) : 0;
          res = { points: gp.points.map((p) => ({ ...p, radius: radius > 0 ? radius : undefined })), closed: gp.closed && newDrawing };
        } else {
          res = o.pencilShapes
            ? fitLinesAndArcs(strokeSegments(raw), unit, linesArcsTolerance(o.smoothing), closeNew)
            : pencilToPath(raw, o.pencilMode, o.smoothing, { unit, close: closeNew, closeDist: Math.max(closePx, 12) });
        }
        if (res.points.length < 2) return;
        const prof = isPen && o.pencilPressure !== false ? pressureProfile(strokeSegments(raw).flat() as PressurePoint[]) : null;
        if (contPath && redrawFrom && travelled > 15) {
          const ep = editablePath(contPath.id);
          if (ep && redrawPart(ep, redrawFrom, res.points, raw, startClient, lastClient)) return;
        }
        // Assistant strokes are joined above without closing: close them here.
        if (closeNew && !res.closed && res.points.length > 2) {
          const pts = res.points;
          const f = pts[0], l = pts[pts.length - 1];
          res = { points: Math.hypot(f.x - l.x, f.y - l.y) * scale < Math.max(closePx, 12) ? pts.slice(0, -1) : pts, closed: true };
        }
        if (contPath && contEnd) {
          // Join onto the path: the stroke starts at its end; ending on its other end closes it.
          const ep = editablePath(contPath.id);
          if (!ep) return;
          let local = res.points.map(ep.pointToLocal);
          const far = ep.toScreen(contEnd.atStart ? ep.shape.points[ep.shape.points.length - 1] : ep.shape.points[0]);
          const lastArt = res.points[res.points.length - 1];
          const lastScreen = new DOMPoint(lastArt.x, lastArt.y).matrixTransform(svgRef.current!.getScreenCTM()!);
          const close = local.length > 2 && wantClose;
          if (close && Math.hypot(lastScreen.x - far.x, lastScreen.y - far.y) < Math.max(closePx, 12)) local = local.slice(0, -1);
          const addLen = shapeLength({ points: local, closed: false });
          editNode(ep.id, (n) => {
            const baseLen = shapeLength(shapeAt(n, getState().time) ?? ep.shape);
            withShapeAt(n, getState().time, (sh) => {
              sh.points = continuePath(sh.points, local, contEnd.atStart);
              if (close) sh.closed = true;
            });
            const wp = prof || n.widthProfile?.length ? joinProfiles(n.widthProfile, baseLen, prof, addLen, contEnd.atStart) : undefined;
            if (wp) n.widthProfile = wp;
          });
          return;
        }
        const node = pathNode(`Drawing ${nextLayerNumber()}`, res.points, res.closed, { fill: 'none', stroke: o.lineColor, strokeWidth: o.lineWidth });
        if (prof) node.widthProfile = prof;
        addDrawn(node, pencilCloseDist(o) / scale || 8 / scale);
      };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    if (tool === 'pen') {
      let p = snapArt(e.clientX, e.clientY, e);
      let d = draftRef.current?.kind === 'pen' ? (draftRef.current as Extract<Draft, { kind: 'pen' }>) : null;
      setPathHint(null);
      if (!d) {
        // On the selected path: an end continues it, a point is removed, a segment gets a new point.
        const ep = e.altKey ? null : editablePath(getState().selectedId); // Alt: a new, separate path
        if (ep) {
          const end = endHit(ep, e.clientX, e.clientY);
          if (end) {
            const v = ep.shape.points[end.atStart ? 0 : ep.shape.points.length - 1];
            const sp = ep.toScreen(v);
            p = toArt(sp.x, sp.y);
            d = { kind: 'pen', points: [], hover: null, cont: { id: ep.id, atStart: end.atStart } };
          } else {
            const pi = pointHit(ep, e.clientX, e.clientY);
            if (pi >= 0) {
              if (ep.shape.points.length <= 2) { showToast('A path needs at least two points.'); return; }
              editShape(ep.id, (sh) => { sh.points = sh.points.filter((_, i) => i !== pi); });
              return;
            }
            if (addPointUnder(e.clientX, e.clientY)) return;
          }
        }
      }
      // A parallel or concentric assistant guides the new point from the previous one.
      if (d?.points.length) p = snapArt(e.clientX, e.clientY, e, d.points[d.points.length - 1]);
      if (d?.cont && d.points.length >= 1) {
        // Continuing: a click on the path's other end closes it.
        const o = otherEnd(d.cont);
        if (o && Math.hypot(o.x - e.clientX, o.y - e.clientY) < 10) { finishPen(true); return; }
      } else if (d && d.points.length >= 2) {
        const first = d.points[0];
        const ctm = svgRef.current!.getScreenCTM()!;
        const fs = new DOMPoint(first.x, first.y).matrixTransform(ctm);
        if (Math.hypot(fs.x - e.clientX, fs.y - e.clientY) < 10) { finishPen(true); return; }
      }
      const r = getState().toolOptions.penRadius;
      const cont = d?.cont;
      const pts: PathPoint[] = [...(d?.points ?? []), { x: p.x, y: p.y, radius: r > 0 && !(cont && !d?.points.length) ? r : undefined }];
      setDraft({ kind: 'pen', points: pts, hover: null, cont });
      wrap.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const c = toArt(ev.clientX, ev.clientY);
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        const last: PathPoint = { x: p.x, y: p.y, out: c, in: { x: 2 * p.x - c.x, y: 2 * p.y - c.y } };
        setDraft({ kind: 'pen', points: [...pts.slice(0, -1), last], hover: null, cont });
      };
      const up = () => { wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerup', up); setGuides({}); };
      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerup', up);
      return;
    }

    // Select and Point select: find the layer under the pointer.
    const target = (e.target as Element).closest?.('svg.artboard [data-node-id]');
    let id = target?.getAttribute('data-node-id') ?? null;

    // Motion tool: a click only picks layers (for *Selected layers*); nothing moves.
    if (tool === 'motiontool') {
      if (id) { selectNode(resolveClick(id), additive); return; }
      // Drag a box over the layers to pick them; with a time lasso in the timeline, it then works
      // on these layers over the same stretch of time.
      selectByBox(e, additive, (ids) => {
        const l = getState().motionLasso;
        if (l && ids.length) setUi({ motionLasso: { ...l, ids } });
      });
      return;
    }

    // Style tool, like an eyedropper: a click on a shape gives the selected layers its look (taken
    // from that very shape, not its group). ⌘ / Shift-click selects instead; empty canvas: nothing.
    if (tool === 'style') {
      if (additive) { if (id) selectNode(resolveClick(id), true); }
      else if (id) styleFromLayer(id);
      return;
    }

    if (tool === 'direct') {
      // On a segment of the selected path (not on a point): drag to bend it.
      {
        const ep = editablePath(getState().selectedId);
        const hit = ep && !e.shiftKey && pointHit(ep, e.clientX, e.clientY) < 0 ? segmentHit(ep, e.clientX, e.clientY) : null;
        if (ep && hit) { startBendDrag(e, ep, hit); return; }
      }
      if (!id) {
        // Drag a box over the selected path's points to select them (Shift adds to the selection).
        const ep = editablePath(getState().selectedId);
        const had = additive ? getState().selectedPoints : [];
        startMarquee(e, (box) => {
          if (!ep) return;
          const inBox = ep.shape.points.map((p, i) => ({ q: ep.toScreen(p), i })).filter(({ q }) => q.x >= box.left && q.x <= box.right && q.y >= box.top && q.y <= box.bottom).map(({ i }) => i);
          setUi({ selectedPoints: [...new Set([...had, ...inBox])] });
        }, () => { if (!additive) setUi({ selectedPoints: [] }); });
        return;
      }
      if (id !== getState().selectedId) selectNode(id);
      return;
    }

    // Select tool: a click picks the outermost group (or a layer of the group you are inside).
    if (id) id = resolveClick(id);

    // Select tool: an unlocked reference image under the pointer (and no layer) moves.
    const refId = !id && tool === 'select' ? (e.target as Element).closest?.('[data-ref-id]')?.getAttribute('data-ref-id') : null;
    const refImg = refId ? getState().project.references?.find((r) => r.id === refId) : undefined;
    if (refImg && !refImg.locked) {
      // It shows resize handles from now on (layers are deselected so the two frames don't mix).
      if (getState().selectedIds.length) selectNode(null);
      setUi({ selectedRef: refImg.id });
      startRefDrag(e.nativeEvent, refImg, scale);
      return;
    }
    if (tool === 'select' && getState().selectedRef) setUi({ selectedRef: null });

    // Select tool. Pressing inside the current selection's frame drags the selection, even where
    // nothing visible is under the pointer (mask layers, layers behind others). A click there
    // without dragging still selects what is under the pointer.
    const fr = frame?.f;
    const insideFrame = !additive && !!fr && getState().selectedIds.length > 0 && (() => {
      const q = applyMat(invMat(fr.F), { x: e.clientX, y: e.clientY });
      const pad = 4 / Math.max(1e-6, Math.sqrt(Math.abs(fr.F[0] * fr.F[3] - fr.F[1] * fr.F[2])));
      return q.x >= fr.box.x - pad && q.x <= fr.box.x + fr.box.w + pad && q.y >= fr.box.y - pad && q.y <= fr.box.y + fr.box.h + pad;
    })();
    let clickSelect: string | null = null;
    if (insideFrame) {
      if (id && !getState().selectedIds.includes(id)) clickSelect = id;
    } else {
      if (!id) {
        // Drag a box on empty canvas: every layer it touches is selected (Shift adds to the selection).
        selectByBox(e, additive);
        return;
      }
      if (additive) { selectNode(id, true); return; }
      if (!getState().selectedIds.includes(id)) selectNode(id);
    }
    const ids = getState().selectedIds;

    // Snap candidates: guides, grid, the artboard and every other visible layer.
    const startBoxes = ids.map((x) => { const el = nodeEl(x); return el ? screenBox(el) : null; }).filter(Boolean) as Box[];
    const start = union(startBoxes);
    const snapper = buildSnapper(ids, false);

    const sx = e.clientX;
    const sy = e.clientY;
    let applied = { x: 0, y: 0 };
    let began = false;
    // Alt-drag: the drag moves copies, the originals stay where they were. Alt can go down (or
    // up) at any time during the drag: the drag starts again from its beginning (same undo
    // step), with copies or without, and goes on to where the pointer is. copy id → original.
    let copies: Map<string, string> | null = null;
    let moving = ids;
    let startProject: Project | null = null;
    const setCopying = (on: boolean) => {
      if (on === !!copies) return;
      if (startProject) restoreDuringGesture(startProject); // the originals back where they started, earlier copies gone
      applied = { x: 0, y: 0 };
      if (on) { setUi({ selectedIds: ids, selectedId: ids[ids.length - 1] ?? null }); copies = duplicateInPlace(); moving = [...copies.keys()]; }
      else { copies = null; moving = ids; setUi({ selectedIds: ids, selectedId: ids[ids.length - 1] ?? null, selectedKeys: [] }); }
    };
    type Ptr = Pick<PointerEvent, 'clientX' | 'clientY' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>;
    let last: Ptr | null = null;
    wrap.setPointerCapture(e.pointerId);
    const move = (ev: Ptr) => {
      last = { clientX: ev.clientX, clientY: ev.clientY, altKey: ev.altKey, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey };
      let dx = ev.clientX - sx;
      let dy = ev.clientY - sy;
      if (!began && Math.hypot(dx, dy) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; startProject = getState().project; }
      setCopying(ev.altKey);
      if (ev.shiftKey) (Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0));
      const g: { x?: number; y?: number } = {};
      if (start && !ev.ctrlKey && !ev.metaKey) {
        const r = snapper.box(
          ev.shiftKey && dx === 0 ? [] : [start.left + dx, (start.left + start.right) / 2 + dx, start.right + dx],
          ev.shiftKey && dy === 0 ? [] : [start.top + dy, (start.top + start.bottom) / 2 + dy, start.bottom + dy],
        );
        if (r.lineX !== undefined) { dx += r.dx; g.x = r.lineX - wrapRect().left; }
        if (r.lineY !== undefined) { dy += r.dy; g.y = r.lineY - wrapRect().top; }
      }
      setGuides(g);
      const step = { x: dx - applied.x, y: dy - applied.y };
      if (Math.abs(step.x) < 0.01 && Math.abs(step.y) < 0.01) return;
      applied = { x: dx, y: dy };
      // Copies move with their whole animation; otherwise the Select bar's Whole animation says.
      const c = copies as Map<string, string> | null;
      moveByScreen(moving.map((x) => ({ id: x, dx: step.x, dy: step.y, via: c?.get(x) })), false, !!c || !!getState().toolOptions.moveWhole);
    };
    // Alt pressed or let go while the pointer stands still switches too.
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Alt') return;
      ev.preventDefault(); // Windows: a lone Alt would open the browser's menu bar
      if (began && last) move({ ...last, altKey: ev.type === 'keydown' });
    };
    const up = () => {
      wrap.removeEventListener('pointermove', move);
      wrap.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      setGuides({});
      if (!began && clickSelect) selectNode(clickSelect);
    };
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'area' && areaDraftRef.current?.poly) setAreaHover(toArt(e.clientX, e.clientY));
    // Erase: a circle the size of the eraser follows the pointer.
    if (tool === 'erase' && e.buttons === 0) setEraseHover(toArt(e.clientX, e.clientY));
    else if (eraseHover) setEraseHover(null);
    const d = draftRef.current;
    if ((tool === 'pen' || tool === 'pencil') && e.buttons === 0) {
      // On the selected path: show what a click (pen) or a stroke (pencil) would do there.
      const w = wrapRect();
      let hint: PathHint = null;
      const ep = editablePath(getState().selectedId);
      if (d?.kind === 'pen' && d.cont) {
        const o = otherEnd(d.cont);
        if (o && d.points.length >= 1 && Math.hypot(o.x - e.clientX, o.y - e.clientY) < 10) hint = { x: o.x - w.left, y: o.y - w.top, kind: 'close' };
      } else if (ep && !d) {
        if (endHit(ep, e.clientX, e.clientY)) hint = { x: e.clientX - w.left, y: e.clientY - w.top, kind: 'continue' };
        else if (tool === 'pen' && pointHit(ep, e.clientX, e.clientY) >= 0) hint = { x: e.clientX - w.left, y: e.clientY - w.top, kind: 'remove' };
        else if (tool === 'pen' && segmentHit(ep, e.clientX, e.clientY)) hint = { x: e.clientX - w.left, y: e.clientY - w.top, kind: 'add' };
        else if (tool === 'pencil' && !e.altKey && getState().toolOptions.pencilRedraw !== false && nearestOnSegments(ep.shape.points, ep.shape.closed, ep.toScreen, e.clientX, e.clientY, 12)) hint = { x: e.clientX - w.left, y: e.clientY - w.top, kind: 'redraw' };
      }
      setPathHint((h) => (h?.kind === hint?.kind && h?.x === hint?.x && h?.y === hint?.y ? h : hint));
    }
    if (tool === 'direct' && e.buttons === 0) {
      // On a segment of the selected path: say what it is and that it can be bent.
      const ep = editablePath(getState().selectedId);
      const hit = ep && pointHit(ep, e.clientX, e.clientY) < 0 ? segmentHit(ep, e.clientX, e.clientY) : null;
      let hint: PathHint = null;
      if (ep && hit) {
        const w = wrapRect();
        const a = segmentArc(ep.shape.points, hit.seg);
        const what = !a ? 'Curve' : a.sweep === 0 ? 'Line' : `Arc r ${Math.round(a.r * 10) / 10}`;
        hint = { x: e.clientX - w.left, y: e.clientY - w.top, kind: 'bend', text: `${what} · drag to bend` };
      }
      setPathHint((h) => (h?.text === hint?.text && h?.x === hint?.x && h?.y === hint?.y ? h : hint));
    }
    if (tool === 'pen' && e.buttons === 0) {
      // Show where the next pen point would snap, also before the first click.
      const prev = d?.kind === 'pen' ? d.points[d.points.length - 1] : undefined;
      const h = snapArt(e.clientX, e.clientY, e, prev);
      if (d?.kind === 'pen') setDraft({ ...d, hover: h });
      showGuideAt(prev ?? null, e);
    } else if ((tool === 'shape' || tool === 'text') && e.buttons === 0) snapClient(e.clientX, e.clientY, e);
    if (tool === 'pencil' && e.buttons === 0) showGuideAt(null, e);
  };

  /** Previews the line or circle a parallel or concentric assistant would guide (through `at`, else the pointer). */
  const showGuideAt = (at: Vec | null, e: { clientX: number; clientY: number; metaKey: boolean; ctrlKey: boolean }) => {
    const s = getState();
    const as = activeAssistantOf(s);
    const want = as && !isFixed(as) && !(e.metaKey || e.ctrlKey);
    // With Snap to grid, a pencil stroke starts on the grid point nearest the pointer.
    const p = at ?? toArt(e.clientX, e.clientY);
    setGuideAt(want ? (!at && s.tool === 'pencil' && pencilOnGrid(s) ? snapToGrid(p, s.toolOptions.gridSize) : p) : null);
  };

  // ---------- Point handles (Point select tool) ----------
  const startPointDrag = (e: React.PointerEvent<SVGElement>, index: number, part: 'point' | 'in' | 'out') => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0 || !selectedId) return;
    const id = selectedId;
    const s = getState();
    // Shift / ⌘ with a click (no drag) adds or removes the point; Shift held while dragging locks the axis.
    const toggleOnClick = part === 'point' && (e.shiftKey || e.metaKey || e.ctrlKey);
    const sel = part === 'point' && !s.selectedPoints.includes(index)
      ? (toggleOnClick ? [...s.selectedPoints, index] : [index])
      : s.selectedPoints.includes(index) ? s.selectedPoints : [index];
    if (!toggleOnClick) setUi({ selectedPoints: sel });
    const pathEl = pathElOf(id);
    const ctm = pathEl?.getScreenCTM();
    const node = lookupNode(s.project.nodes, id);
    const startShape = node ? shapeAt(node, s.time) : null;
    if (!ctm || !startShape) return;
    const inv = ctm.inverse();
    const toLocal = (cx: number, cy: number) => { const q = new DOMPoint(cx, cy).matrixTransform(inv); return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }; };
    const original = structuredClone(startShape.points);
    // A smooth point (handles in line) stays smooth while a handle is dragged; a corner stays a corner.
    const wasSmooth = ((q?: PathPoint) => {
      if (!q?.in || !q.out) return true;
      const a = { x: q.in.x - q.x, y: q.in.y - q.y }, b = { x: q.out.x - q.x, y: q.out.y - q.y };
      const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
      if (la < 1e-6 || lb < 1e-6) return true;
      return (a.x * b.x + a.y * b.y) / (la * lb) < -0.985; // within about 10° of a straight line
    })(original[index]);
    const startLocal = toLocal(e.clientX, e.clientY);
    const pullHandles = part === 'point' && e.altKey;
    // Joints: the same spot on other shapes moves along (unless joints are off).
    const selScreen = part === 'point' && !pullHandles && s.toolOptions.joinPoints !== false
      ? sel.filter((i) => original[i]).map((i) => { const q = new DOMPoint(original[i].x, original[i].y).matrixTransform(ctm); return { x: q.x, y: q.y }; })
      : [];
    const joints = selScreen.length ? jointsAt(id, selScreen) : [];
    const jointIds = [...new Set(joints.map((j) => j.id))];
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
      if (!began) {
        beginGesture();
        began = true;
        if (toggleOnClick) setUi({ selectedPoints: sel }); // dragging with Shift: move the selection (and the grabbed point)
        // Joined shapes animate together: if some have outline keys, the rest get one now.
        if (jointIds.length) edit((p) => { keyShapesTogether([id, ...jointIds].map((x) => findNode(p.nodes, x)).filter((n): n is SceneNode => !!n), getState().time); }, { history: false, only: [id, ...jointIds] });
      }
      // Shift: only along the screen's horizontal or vertical, whichever the drag follows most.
      let px = ev.clientX, py = ev.clientY;
      if (ev.shiftKey && part === 'point') {
        if (Math.abs(px - e.clientX) > Math.abs(py - e.clientY)) py = e.clientY; else px = e.clientX;
      }
      let c = toLocal(px, py);
      if (ev.shiftKey && part !== 'point' && !pullHandles) {
        // Handles: Shift keeps them at 45° steps around their point.
        const pt = new DOMPoint(original[index].x, original[index].y).matrixTransform(ctm);
        const a = Math.round(Math.atan2(ev.clientY - pt.y, ev.clientX - pt.x) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(ev.clientX - pt.x, ev.clientY - pt.y);
        c = toLocal(pt.x + Math.cos(a) * len, pt.y + Math.sin(a) * len);
      } else if (part === 'point' && !pullHandles) {
        // Snap where the grabbed point would land, not the pointer (on the free axis only when locked).
        const want = new DOMPoint(original[index].x + c.x - startLocal.x, original[index].y + c.y - startLocal.y).matrixTransform(ctm);
        const sp = snapClient(want.x, want.y, ev, [id, ...jointIds]);
        const lockX = ev.shiftKey && px === e.clientX, lockY = ev.shiftKey && py === e.clientY;
        const l = toLocal(lockX ? want.x : sp.x, lockY ? want.y : sp.y);
        c = { x: startLocal.x + l.x - original[index].x, y: startLocal.y + l.y - original[index].y };
      }
      editShape(id, (sh) => {
        const pts = structuredClone(original);
        if (pullHandles) {
          const p = pts[index];
          p.out = c;
          p.in = { x: 2 * p.x - c.x, y: 2 * p.y - c.y };
          delete p.radius;
        } else if (part === 'point') {
          const dx = c.x - startLocal.x, dy = c.y - startLocal.y;
          for (const i of sel) {
            const p = pts[i];
            if (!p) continue;
            p.x = Math.round((p.x + dx) * 100) / 100; p.y = Math.round((p.y + dy) * 100) / 100;
            if (p.in) p.in = { x: p.in.x + dx, y: p.in.y + dy };
            if (p.out) p.out = { x: p.out.x + dx, y: p.out.y + dy };
          }
          // Arcs touching the moved points stay round (⌘/Ctrl: move freely, as plain curves).
          if (!ev.metaKey && !ev.ctrlKey) {
            const kept = reshapeArcs(original, pts, startShape.closed, sel);
            sh.points = kept;
            showArcAt(kept, index, ctm);
            return;
          }
          setArcGuide(null);
        } else {
          const p = pts[index];
          p[part] = c;
          const other = part === 'in' ? 'out' : 'in';
          const o = p[other];
          if (o && !ev.altKey && wasSmooth) {
            // Keep the point smooth: the opposite handle turns with this one, keeping its length.
            const l = Math.hypot(o.x - p.x, o.y - p.y);
            const vx = p.x - c.x, vy = p.y - c.y;
            const vl = Math.hypot(vx, vy) || 1;
            p[other] = { x: p.x + (vx / vl) * l, y: p.y + (vy / vl) * l };
          }
        }
        sh.points = pts;
      }, false);
      if (joints.length && part === 'point' && !pullHandles) {
        // The grabbed points moved this much on screen; joined points follow them exactly.
        const o0 = original[sel[0]];
        const nowShape = shapeAt(lookupNode(getState().project.nodes, id)!, getState().time);
        const n0 = nowShape?.points[sel[0]];
        if (o0 && n0) {
          const a = new DOMPoint(o0.x, o0.y).matrixTransform(ctm), b = new DOMPoint(n0.x, n0.y).matrixTransform(ctm);
          const d = { x: b.x - a.x, y: b.y - a.y };
          const keepArcs = !ev.metaKey && !ev.ctrlKey;
          edit((p) => {
            for (const jid of jointIds) {
              const n = findNode(p.nodes, jid);
              const list = joints.filter((j) => j.id === jid);
              if (!n || !list.length) continue;
              const inv = list[0].ctm.inverse();
              const moves = list.map((j) => {
                const op = list[0].original.points[j.index];
                const q = new DOMPoint(op.x, op.y).matrixTransform(list[0].ctm);
                const to = new DOMPoint(q.x + d.x, q.y + d.y).matrixTransform(inv);
                return { index: j.index, dx: to.x - op.x, dy: to.y - op.y };
              });
              movePoints(n, getState().time, list[0].original, moves, keepArcs);
            }
          }, { history: false, only: jointIds });
        }
      }
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setGuides({});
      setArcGuide(null);
      if (!began && toggleOnClick) {
        const cur = getState().selectedPoints;
        setUi({ selectedPoints: cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index] });
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  /** Shows the centre and radius of an arc next to point `index` (the first one found), or hides it. */
  const showArcAt = (pts: PathPoint[], index: number, ctm: DOMMatrix, seg?: number) => {
    const w = wrapRect();
    const scr = (v: Vec) => { const q = new DOMPoint(v.x, v.y).matrixTransform(ctm); return { x: q.x - w.left, y: q.y - w.top }; };
    const N = pts.length;
    for (const sIdx of seg != null ? [seg] : [index, (index - 1 + N) % N]) {
      const a = segmentArc(pts, sIdx);
      if (!a?.center) continue;
      const touches = seg != null || sIdx === index || (sIdx + 1) % N === index;
      if (!touches) continue;
      const at = seg != null ? pts[sIdx] : pts[index];
      setArcGuide({ c: scr(a.center), p: scr(at), r: a.r });
      return;
    }
    setArcGuide(null);
  };

  /**
   * Point select: drag a segment of the selected path to bend it. A line or arc (or a run of
   * arcs on one circle) becomes one circular arc through the pointer; it snaps to straight and
   * to tangent with the segments it joins. A free curve bends by its handles. ⌘/Ctrl: no snapping.
   */
  const startBendDrag = (e: React.PointerEvent, ep: EditablePath, hit: { seg: number; t: number }) => {
    const id = ep.id;
    const s = getState();
    const node = lookupNode(s.project.nodes, id);
    const startShape = node ? shapeAt(node, s.time) : null;
    const ctm = pathElOf(id)?.getScreenCTM();
    if (!startShape || !ctm) return;
    const original = structuredClone(startShape.points);
    const closed = startShape.closed;
    const inv = ctm.inverse();
    const toLocal = (cx: number, cy: number) => { const q = new DOMPoint(cx, cy).matrixTransform(inv); return { x: q.x, y: q.y }; };
    const px = Math.hypot(ctm.a, ctm.b) || 1; // screen px per local unit
    const run = arcRun(original, closed, hit.seg);
    const c = segmentCubic(original, hit.seg);
    const u = 1 - hit.t;
    const grabbed = { x: u * u * u * c[0].x + 3 * u * u * hit.t * c[1].x + 3 * u * hit.t * hit.t * c[2].x + hit.t ** 3 * c[3].x, y: u * u * u * c[0].y + 3 * u * u * hit.t * c[1].y + 3 * u * hit.t * hit.t * c[2].y + hit.t ** 3 * c[3].y };
    const startLocal = toLocal(e.clientX, e.clientY);
    const wrap = wrapRef.current!;
    wrap.setPointerCapture(e.pointerId);
    let began = false;
    const move = (ev: PointerEvent) => {
      if (!began && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < dragThreshold(e)) return;
      if (!began) { beginGesture(); began = true; setPathHint(null); }
      const l = toLocal(ev.clientX, ev.clientY);
      const q = { x: grabbed.x + l.x - startLocal.x, y: grabbed.y + l.y - startLocal.y };
      let pts: PathPoint[];
      let label: string;
      if (run) {
        const N = original.length;
        const p0 = original[run.first], p3 = original[(run.first + run.count) % N];
        const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
        let sweep = sweepThrough(p0, q, p3);
        let snapped = '';
        if (!ev.metaKey && !ev.ctrlKey) {
          const signed = (sw: number) => Math.sign(sw) * sagitta(chord, sw);
          let best = 6 / px;
          for (const cand of bendSnaps(original, closed, run)) {
            const dd = Math.abs(signed(cand.sweep) - signed(sweep));
            if (dd < best && Math.abs(cand.sweep) < 1.95 * Math.PI) { best = dd; sweep = cand.sweep; snapped = cand.label; }
          }
        }
        pts = bendRun(original, run, sweep);
        const r = sweep === 0 ? Infinity : chord / (2 * Math.sin(Math.abs(sweep) / 2));
        label = sweep === 0 ? 'Straight' : `r ${Math.round(r * 10) / 10} · ${Math.round(Math.abs(sweep) * 180 / Math.PI)}°${snapped ? ` · ${snapped}` : ''}`;
        const idx = pts.findIndex((p) => p.x === p0.x && p.y === p0.y);
        if (sweep !== 0 && idx >= 0) showArcAt(pts, idx, ctm, idx); else setArcGuide(null);
      } else {
        pts = bendCurve(original, hit.seg, hit.t, { x: q.x - grabbed.x, y: q.y - grabbed.y });
        label = 'Curve';
        setArcGuide(null);
      }
      editShape(id, (sh) => { sh.points = pts; }, false);
      setDragLabel({ x: ev.clientX, y: ev.clientY, text: label });
    };
    const up = () => {
      wrap.removeEventListener('pointermove', move);
      wrap.removeEventListener('pointerup', up);
      setArcGuide(null);
      setDragLabel(null);
      if (began) {
        const now = editablePath(id)?.shape.points.length;
        if (now !== original.length) setUi({ selectedPoints: [] });
      }
    };
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
  };

  /** Double-click a point: corner ⇄ smooth. */
  const togglePointType = (index: number) => {
    if (!selectedId) return;
    editShape(selectedId, (sh) => {
      const pts = sh.points;
      const p = pts[index];
      if (!p) return;
      if (p.in || p.out) { delete p.in; delete p.out; return; }
      const prev = pts[(index - 1 + pts.length) % pts.length];
      const next = pts[(index + 1) % pts.length];
      const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
      p.in = { x: p.x - tx, y: p.y - ty };
      p.out = { x: p.x + tx, y: p.y + ty };
      delete p.radius;
    });
  };


  // ---------- Draft previews (in artboard units) ----------
  const px = 1 / scale; // one screen pixel in artboard units
  // Drawing area: marching ants round it, the rest dimmed while a drawing tool is in use (only then),
  // and a clip path so the drawing preview shows only what will be kept. Editor only.
  const area = project.drawArea;
  const ringsD = (rs: Vec[][]) => rs.filter((r) => r.length >= 2).map((r) => `M${r.map((p) => `${p.x} ${p.y}`).join('L')}Z`).join('');
  const areaD = area ? ringsD([...area.add, ...area.sub]) : '';
  const areaOn = !!area && !area.off && area.add.length > 0;
  const BIG = 'M-100000 -100000H100000V100000H-100000Z';
  const areaClip = areaOn && (tool === 'pencil' || tool === 'pen' || tool === 'shape');
  const areaView = (
    <>
      {areaOn && <defs><clipPath id="kf-area-clip"><path d={area!.outside ? BIG + areaD : areaD} clipRule="evenodd" /></clipPath></defs>}
      {area && (!area.off || tool === 'area') && (
        <g className={`draw-area${area.off ? ' off' : ''}`} aria-hidden="true">
          {areaOn && (areaClip || tool === 'area') && <path className="area-dim" d={area.outside ? areaD : BIG + areaD} fillRule="evenodd" />}
          <path className="area-ants-under" d={areaD} strokeWidth={1.5 / scale} />
          <path className="area-ants" d={areaD} strokeWidth={1.5 / scale} strokeDasharray={`${4 / scale} ${4 / scale}`} />
        </g>
      )}
    </>
  );
  const areaDraftView = areaDraft && (
    <g className={`area-draft ${areaDraft.op}`} aria-hidden="true">
      <path d={`M${areaDraft.pts.map((p) => `${p.x} ${p.y}`).join('L')}${areaDraft.poly && areaHover ? `L${areaHover.x} ${areaHover.y}` : ''}${areaDraft.poly ? '' : 'Z'}`} strokeWidth={1.5 / scale} strokeDasharray={`${4 / scale} ${3 / scale}`} />
      {areaDraft.poly && areaDraft.pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={(i === 0 ? 5 : 3.5) / scale} strokeWidth={1.2 / scale} />)}
    </g>
  );
  let draftView: React.ReactNode = null;
  if (draft?.kind === 'shape') {
    const o = toolOptions;
    const preview = makeShape(o.shape, draft.a, draft.b, o, 'preview');
    draftView = <g opacity={0.85}><NodeView node={preview} time={0} /></g>;
  } else if (draft?.kind === 'pencil' && pencilOnGrid(editor) && !draft.raw.some((q) => isPoint(q) && !!(q as AssistedPoint).as)) {
    // (A stroke on an assistant shows as drawn: only its ends go to the grid, on release.)
    // Live preview of the tidied shape, plus guides through the current point.
    const gp = gridPath(draft.raw, toolOptions.gridSize);
    const from = gp.anchor; // guides start at the last fixed corner
    const L = Math.max(project.width, project.height) * 2;
    const activeAngle = gp.dir ? ((Math.round((Math.atan2(gp.dir.y, gp.dir.x) * 180) / Math.PI) % 180) + 180) % 180 : null;
    draftView = (
      <g>
        <polyline points={draft.raw.filter(isPoint).map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--accent)" strokeOpacity={0.35} strokeWidth={1.5 * px} strokeLinejoin="round" strokeLinecap="round" />
        {[0, 45, 90, 135].map((a) => {
          const r = (a * Math.PI) / 180;
          const on = activeAngle === a;
          return <line key={a} className={`pencil-guide${on ? ' active' : ''}`} x1={from.x - Math.cos(r) * L} y1={from.y - Math.sin(r) * L} x2={from.x + Math.cos(r) * L} y2={from.y + Math.sin(r) * L} strokeWidth={(on ? 1.5 : 1) * px} strokeDasharray={on ? undefined : `${4 * px} ${4 * px}`} />;
        })}
        <circle cx={from.x} cy={from.y} r={5 * px} fill="none" stroke="#db2777" strokeWidth={1.5 * px} />
        <path d={pointsToD(gp.points, gp.closed)} fill="none" stroke={toolOptions.lineColor} strokeWidth={toolOptions.lineWidth} strokeLinejoin="round" strokeLinecap="round" />
        {gp.points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={3 * px} fill="var(--accent)" />)}
      </g>
    );
  } else if (draft?.kind === 'pencil') {
    const segs = strokeSegments(draft.raw) as PressurePoint[][];
    const pressured = toolOptions.pencilPressure !== false && segs.some((s) => s.some((q) => typeof q.p === 'number'));
    const lw = toolOptions.lineWidth;
    draftView = (
      <g>
        {pressured && segs.map((seg, i) => (
          <g key={`p${i}`} stroke={toolOptions.lineColor} strokeLinecap="round" opacity={0.85}>
            {seg.slice(1).map((q, j) => <line key={j} x1={seg[j].x} y1={seg[j].y} x2={q.x} y2={q.y} strokeWidth={Math.max(0.3, lw * (0.12 + 1.78 * (q.p ?? 0.5)))} />)}
          </g>
        ))}
        {segs.map((seg, i) => <polyline key={i} points={seg.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--accent)" strokeOpacity={shapePreview ? 0.35 : 1} strokeWidth={2 * px} strokeLinejoin="round" strokeLinecap="round" />)}
        {shapePreview && shapePreview.points.length > 1 && <path d={pointsToD(shapePreview.points, shapePreview.closed)} fill="none" stroke={toolOptions.lineColor} strokeWidth={Math.max(2 * px, toolOptions.lineWidth)} strokeLinejoin="round" strokeLinecap="round" />}
        {segs.slice(1).map((seg, i) => <rect key={`c${i}`} x={seg[0].x - 4 * px} y={seg[0].y - 4 * px} width={8 * px} height={8 * px} fill="#fff" stroke="var(--accent)" strokeWidth={1.5 * px} />)}
      </g>
    );
  } else if (draft?.kind === 'pen') {
    const last = draft.points[draft.points.length - 1];
    draftView = (
      <g>
        <path d={pointsToD(draft.points, false)} fill="none" stroke={toolOptions.lineColor} strokeWidth={toolOptions.lineWidth} strokeLinejoin="round" />
        {draft.hover && last && <line x1={last.x} y1={last.y} x2={draft.hover.x} y2={draft.hover.y} stroke="var(--accent)" strokeWidth={1.5 * px} strokeDasharray={`${4 * px} ${3 * px}`} />}
        {draft.points.map((p, i) => (
          <g key={i}>
            {p.out && <line x1={p.in!.x} y1={p.in!.y} x2={p.out.x} y2={p.out.y} stroke="var(--accent)" strokeWidth={px} />}
            <rect x={p.x - 4 * px} y={p.y - 4 * px} width={8 * px} height={8 * px} fill={i === 0 ? 'var(--accent)' : '#fff'} stroke="var(--accent)" strokeWidth={1.5 * px} />
          </g>
        ))}
      </g>
    );
  }

  // Mask layers are invisible: outline the ones that belong to the selection.
  const maskOutlineIds: string[] = [];
  if (tool === 'select' || tool === 'direct') {
    const picked = new Set(selectedIds);
    for (const { id, mask } of maskPairs(project.nodes)) {
      if (picked.has(id)) maskOutlineIds.push(mask);
      if (picked.has(mask) && !maskOutlineIds.includes(mask)) maskOutlineIds.push(mask);
    }
  }
  const onionView = <OnionSkins project={project} time={time} />;

  const drawing = tool === 'pen' || tool === 'pencil' || tool === 'erase' || tool === 'shape' || tool === 'text' || tool === 'assistant';
  // Placed with a transform (not left / top) on a layer of its own: panning then slides the
  // picture already drawn instead of drawing thousands of paths again (zooming redraws it sharp).
  // Placed with a transform (not left / top): with a GPU layer while the view moves (see
  // viewMoves), panning slides the picture already drawn. Whole device pixels: a layer at a
  // fraction of a pixel is resampled, which softens every edge.
  const snapPx = (v: number) => Math.round(v * dpr) / dpr;
  const tx = snapPx(ox), ty = snapPx(oy);
  const artStyle = { left: 0, top: 0, transform: `translate(${tx}px, ${ty}px)${rot ? ` rotate(${rot}deg)` : ''}`, ...(rot ? { transformOrigin: `${size.w / 2 - tx}px ${size.h / 2 - ty}px` } : { transformOrigin: '0 0' }) };
  const showUnion = tool === 'select' && unionBox;

  return (
    <main
      className={`canvas${drawing ? ' drawing' : ''}${tool === 'style' ? ' style-tool' : ''}${handCursor ? ' panning' : ''}${canvasPrefs.rulers && !rot ? ' with-rulers' : ''}`}
      ref={wrapRef}
      aria-label="Canvas"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => { setPathHint(null); setGuideAt(null); if (!draftRef.current && !strokeRef.current) setGuides({}); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files);
        if (!files.length) return;
        e.preventDefault();
        void handleFiles(files, toArt(e.clientX, e.clientY));
      }}
      onDoubleClick={(e) => {
        const ad = areaDraftRef.current;
        if (tool === 'area' && ad?.poly) { finishArea({ ...ad, pts: ad.pts.slice(0, -1) }); return; }
        if (draftRef.current?.kind === 'pen') { finishPen(false); return; }
        // Point select: double-click on a segment of the selected path adds a point there.
        if (tool === 'direct' && addPointUnder(e.clientX, e.clientY)) return;
        // The pointer is captured by the canvas while pressed, so look up what is under it.
        const under = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest?.('svg.artboard [data-node-id]')).find(Boolean);
        const id = under?.getAttribute('data-node-id');
        if (!id) return;
        if (tool === 'select') {
          // A group drawn as a picture: enter it (drawn live now), then pick the layer under the pointer.
          if (under && pictureOf(under)) {
            flushSync(() => enterGroup(id));
            const leaf = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest?.('svg.artboard [data-node-id]')).find(Boolean)?.getAttribute('data-node-id');
            const inner = leaf ? chainOf(leaf) : [];
            const k = inner.indexOf(id);
            if (k >= 0 && k < inner.length - 1) selectNode(inner[k + 1]);
            return;
          }
          // Double-click a group: enter it (the rest fades, new layers go in) and pick the layer under the pointer.
          const chain = chainOf(id);
          const at = chain.findIndex((x) => getState().selectedIds.includes(x));
          if (at >= 0 && at < chain.length - 1) { enterGroup(chain[at]); selectNode(chain[at + 1]); return; }
        }
        const n = lookupNode(getState().project.nodes, id);
        // Text: type on the canvas (text along a path: in Properties, its letters don't sit on a line).
        if (n?.type === 'text') {
          if (n.geom.onPath) window.dispatchEvent(new CustomEvent('menagori:edit-text'));
          else { selectNode(n.id); setUi({ textEdit: { id: n.id, fresh: false } }); }
        }
      }}
      onContextMenu={(e) => {
        // Right-click: a menu for the layers (tablet mode has its own quick menu on this button).
        if (getState().tabletMode || tool !== 'select') return;
        e.preventDefault();
        const leaf = (e.target as Element).closest?.('svg.artboard [data-node-id]')?.getAttribute('data-node-id');
        if (leaf) { const pick = resolveClick(leaf); if (!getState().selectedIds.includes(pick)) selectNode(pick); }
        setUi({ contextMenu: { x: e.clientX, y: e.clientY } });
      }}
    >
      {insideId ? (
        // Presses here are the crumbs' own: the canvas would start a drag (and capture the
        // pointer, so the click never reached the button).
        <nav className="canvas-meta group-crumbs" aria-label="You are inside" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => leaveGroup(true)} title="Leave all groups (Esc leaves one at a time)">Artboard</button>
          {insideChain.map((gid) => (
            <Fragment key={gid}>
              <span aria-hidden="true">›</span>
              <button type="button" className={gid === insideId ? 'on' : ''} onClick={() => gid !== insideId && enterGroup(gid)}>{lookupNode(project.nodes, gid)?.name ?? 'Group'}</button>
            </Fragment>
          ))}
          <span className="crumb-hint">New layers go into this group · Esc leaves</span>
        </nav>
      ) : (
        <div className="canvas-meta">
          {project.width} × {project.height}{isStill(project) ? '' : ` · ${project.fps} fps · ${project.duration}s`}
        </div>
      )}
      {fadeCss && <style>{fadeCss}</style>}
      <ToolOptionsBar />
      <PenBar scale={scale} />
      {rot !== 0 && (
        <div className="canvas-rotated" role="status">
          View rotated {rot}° · snapping and rulers are off
          <button type="button" onClick={() => setUi({ viewRotation: 0 })}>Reset</button>
        </div>
      )}
      <svg
        ref={svgRef}
        className={`artboard${moving ? ' view-moving' : ''}`}
        style={artStyle}
        width={project.width * scale}
        height={project.height * scale}
        viewBox={`0 0 ${project.width} ${project.height}`}
        role="img"
        aria-label={`Artboard of ${project.name}`}
      >
        <PictureCtx.Provider value={pictureCtx}>
          <ChainCtx.Provider value={chainCtx}>
            <SceneContent project={project} time={time} under={<><RefImages front={false} />{onionView}<MotionPreviewGhosts /></>} over={<RefImages front />} outlineIds={maskOutlineIds} />
          </ChainCtx.Provider>
        </PictureCtx.Provider>
        {areaView}
        {tool === 'builder' && builder && (
          <g className={`builder-regions${combineKept ? ' previewing' : ''}`}>
            {builder.regions.map((r, i) => (
              <path
                key={i}
                data-region={i}
                d={r.d}
                className={`region${picked?.ids.includes(i) ? (picked.remove ? ' removing' : ' picked') : ''}${combineKept ? (combineKept.has(i) ? ' keep' : ' drop') : ''}`}
                strokeWidth={1 / scale}
              />
            ))}
          </g>
        )}
        {canvasPrefs.grid && (
          <g className="grid-overlay" aria-hidden="true">
            <defs>
              <pattern id="kf-grid" width={toolOptions.gridSize} height={toolOptions.gridSize} patternUnits="userSpaceOnUse">
                <path d={`M${toolOptions.gridSize} 0 H0 V${toolOptions.gridSize}`} fill="none" stroke="#a8a29e" strokeOpacity={0.45} strokeWidth={px} />
              </pattern>
            </defs>
            <rect x={0} y={0} width={project.width} height={project.height} fill="url(#kf-grid)" />
          </g>
        )}
      </svg>
      {/*
        Live previews (Pencil, Pen and shape drafts, the eraser, the area lasso) on a layer of their
        own over the artboard: drawing then repaints only this thin layer, not the thousands of
        paths under it. Same place, size and units as the artboard; it never takes the pointer.
      */}
      <svg className="artboard-draft" style={artStyle} width={project.width * scale} height={project.height * scale} viewBox={`0 0 ${project.width} ${project.height}`} aria-hidden="true">
        {areaClip && <defs><clipPath id="kf-area-clip-draft"><path d={area!.outside ? BIG + areaD : areaD} clipRule="evenodd" /></clipPath></defs>}
        {areaDraftView}
        {eraseTrail && (
          <g className="erase-trail">
            {eraseTrail.pts.length > 1
              ? <polyline points={eraseTrail.pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" strokeWidth={eraseTrail.r * 2} strokeLinecap="round" strokeLinejoin="round" />
              : <circle cx={eraseTrail.pts[0].x} cy={eraseTrail.pts[0].y} r={eraseTrail.r} />}
          </g>
        )}
        {!eraseTrail && eraseHover && tool === 'erase' && (
          <circle className="erase-cursor" cx={eraseHover.x} cy={eraseHover.y} r={(toolOptions.eraseSize ?? 20) / 2 / scale} strokeWidth={1 / scale} />
        )}
        {/* While drawing, the preview shows only what will be kept (inside the drawing area). */}
        {areaClip ? <g clipPath="url(#kf-area-clip-draft)">{draftView}</g> : draftView}
      </svg>
      {canvasPrefs.showAssistants !== false || tool === 'assistant' ? (
        <AssistantsLayer
          assistants={project.assistants ?? []}
          mirror={project.mirror && (!project.mirror.off || tool === 'assistant') ? project.mirror : null}
          draft={draft?.kind === 'assist' ? draft.as : null}
          px={px}
          reach={(Math.hypot(size.w, size.h) * 2) / scale + Math.max(project.width, project.height) * 2}
          editing={tool === 'assistant'}
          selectedId={selectedAssistant}
          activeId={activeAs?.id ?? null}
          following={following}
          preview={!following && guideAt && activeAs && !isFixed(activeAs) && (tool === 'pencil' || tool === 'pen') ? guideFor(activeAs, guideAt) : null}
          style={artStyle}
          width={project.width * scale}
          height={project.height * scale}
          viewBox={`0 0 ${project.width} ${project.height}`}
        />
      ) : null}

      {!rot && <RulersAndGuides ox={ox} oy={oy} scale={scale} width={size.w} height={size.h} interactive={tool === 'select' || tool === 'direct'} canvasEl={() => wrapRef.current} />}
      <ViewMenu />
      <MotionPathOverlay canvasEl={() => wrapRef.current} />
      <WidthToolOverlay canvasEl={() => wrapRef.current} />
      <GradientOverlay canvasEl={() => wrapRef.current} />
      <TextEditOverlay canvasEl={() => wrapRef.current} />
      <CircleEditOverlay canvasEl={() => wrapRef.current} />
      <ExtendToolOverlay />
      <FillOverlay />
      <PolishOverlay />
      <LowPolyOverlay canvasEl={() => wrapRef.current} />
      <PouchOverlay />
      <PhysicsOverlay />
      <ForceOverlay />
      <PoseOverlay />
      <ConstraintMarks />
      <MotionSketchOverlay />
      <MotionMenu />
      <MotionCheckPanel />
      <RecipeAskLayer />
      <RecipeAskPanel />
      <svg className="overlay" aria-hidden="true">
        {pivot && !draft && canvasPrefs.showPivot && (() => {
          const r = pivotBig ? 11 : 6;
          return (
            <g className={`pivot-mark${pivotBig ? ' big' : ''}`} transform={`translate(${pivot.x} ${pivot.y})`}>
              {pivotSnap && <circle className="pivot-snap" cx={pivotSnap.x - pivot.x} cy={pivotSnap.y - pivot.y} r={r + 5} />}
              <circle className="pivot-ring" r={r} />
              <path className="pivot-cross" d={`M${-r - 4} 0H${r + 4}M0 ${-r - 4}V${r + 4}`} />
              <circle
                className="pivot-hit"
                r={pivotBig ? r + 6 : r + 3}
                aria-label="Pivot: drag to move it"
                onPointerDown={(e) => { if (e.button === 0) startPivotDrag(e, pivot.id); }}
              >
                <title>Pivot: the layer turns and scales around this point. Drag to move it (Alt: no snapping).</title>
              </circle>
            </g>
          );
        })()}
        {marquee && <rect className="marquee" x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} />}
        {editEnds && !draft && editEnds.map((p, i) => <circle key={`end${i}`} className="edit-end" cx={p.x} cy={p.y} r={5} />)}
        {refFrame && (() => {
          const ref = project.references?.find((x) => x.id === refFrame.id);
          if (!ref) return null;
          const [tl, tr] = refFrame.pts;
          const ang = (Math.atan2(tr.y - tl.y, tr.x - tl.x) * 180) / Math.PI;
          const cursor = (i: number) => { const a = ((((i % 2 === 0 ? 45 : 135) + ang) % 180) + 180) % 180; return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize'; };
          return (
            <g className="ref-frame">
              <polygon className="sel-box" points={refFrame.pts.map((p) => `${p.x},${p.y}`).join(' ')} />
              {refFrame.pts.map((p, i) => (
                <rect
                  key={i}
                  className="sel-handle live"
                  x={p.x - 5}
                  y={p.y - 5}
                  width={10}
                  height={10}
                  style={{ cursor: cursor(i) }}
                  aria-label="Resize reference image"
                  onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); startRefResize(e.nativeEvent, ref, i); }}
                />
              ))}
            </g>
          );
        })()}
        {boxes.length > 1 && tool !== 'builder' && boxes.map((b, i) => (
          <rect key={i} x={b.left - 1} y={b.top - 1} width={b.width + 2} height={b.height + 2} className="sel-outline" />
        ))}
        {tool === 'direct' && boxes.length === 1 && !pointsView && (
          <rect x={boxes[0].left - 1} y={boxes[0].top - 1} width={boxes[0].width + 2} height={boxes[0].height + 2} className="sel-outline" />
        )}
        {showUnion && frame && (() => {
          const [tl, tr, br, bl, top, mid] = frame.pts;
          const lerp = (a: Vec, b: Vec, k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
          // Knob sits 26px beyond the top edge, along the frame's own "up".
          const len = Math.hypot(top.x - mid.x, top.y - mid.y) || 1;
          const knob = { x: top.x + ((top.x - mid.x) / len) * 26, y: top.y + ((top.y - mid.y) / len) * 26 };
          const handles: [number, number, Vec][] = [
            [0, 0, tl], [0.5, 0, lerp(tl, tr, 0.5)], [1, 0, tr], [1, 0.5, lerp(tr, br, 0.5)],
            [1, 1, br], [0.5, 1, lerp(br, bl, 0.5)], [0, 1, bl], [0, 0.5, lerp(bl, tl, 0.5)],
          ];
          const ang = (Math.atan2(tr.y - tl.y, tr.x - tl.x) * 180) / Math.PI;
          const cursor = (hx: number, hy: number) => {
            const base = hx === 0.5 ? 90 : hy === 0.5 ? 0 : (hx === hy ? 45 : 135);
            const a = (((base + ang) % 180) + 180) % 180;
            return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
          };
          const ids = selectedIds;
          return (
            <g className="xform">
              <polygon className="sel-box" points={[tl, tr, br, bl].map((p) => `${p.x},${p.y}`).join(' ')} />
              <line className="rot-stem" x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} />
              <circle
                className="rot-knob"
                cx={knob.x}
                cy={knob.y}
                r={6}
                aria-label="Rotate"
                onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); startRotate(e.nativeEvent, ids, frame.f, setDragLabel); }}
              />
              {handles.map(([hx, hy, p]) => (
                <rect
                  key={`${hx}-${hy}`}
                  className="sel-handle live"
                  x={p.x - 5}
                  y={p.y - 5}
                  width={10}
                  height={10}
                  style={{ cursor: cursor(hx, hy) }}
                  data-handle={`${hx},${hy}`}
                  onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); startResize(e.nativeEvent, ids, frame.f, hx, hy, setDragLabel); }}
                />
              ))}
            </g>
          );
        })()}
        {dragLabel?.lines?.x != null && <line className="guide" x1={dragLabel.lines.x - wrapRect().left} x2={dragLabel.lines.x - wrapRect().left} y1={0} y2="100%" />}
        {dragLabel?.lines?.y != null && <line className="guide" y1={dragLabel.lines.y - wrapRect().top} y2={dragLabel.lines.y - wrapRect().top} x1={0} x2="100%" />}
        {guides.x != null && <line className="guide" x1={guides.x} x2={guides.x} y1={0} y2="100%" />}
        {guides.y != null && <line className="guide" y1={guides.y} y2={guides.y} x1={0} x2="100%" />}
        {arcGuide && (
          <g className="arc-guide" aria-label={`Arc radius ${Math.round(arcGuide.r * 10) / 10}`}>
            <line x1={arcGuide.c.x} y1={arcGuide.c.y} x2={arcGuide.p.x} y2={arcGuide.p.y} />
            <path d={`M${arcGuide.c.x - 5} ${arcGuide.c.y}h10M${arcGuide.c.x} ${arcGuide.c.y - 5}v10`} />
            <text x={(arcGuide.c.x + arcGuide.p.x) / 2 + 6} y={(arcGuide.c.y + arcGuide.p.y) / 2 - 6}>r {Math.round(arcGuide.r * 10) / 10}</text>
          </g>
        )}
        {pointsView && (
          <g className="points">
            {pointsView.map((p, i) => p.selected && (
              <g key={`h${i}`}>
                {p.in && <line className="handle-line" x1={p.x} y1={p.y} x2={p.in.x} y2={p.in.y} />}
                {p.out && <line className="handle-line" x1={p.x} y1={p.y} x2={p.out.x} y2={p.out.y} />}
                {p.in && <circle className="handle-dot" cx={p.in.x} cy={p.in.y} r={4} onPointerDown={(e) => startPointDrag(e, i, 'in')} />}
                {p.out && <circle className="handle-dot" cx={p.out.x} cy={p.out.y} r={4} onPointerDown={(e) => startPointDrag(e, i, 'out')} />}
              </g>
            ))}
            {pointsView.map((p, i) => (
              <rect
                key={`p${i}`}
                className={`point${p.selected ? ' selected' : ''}${p.in || p.out ? ' smooth' : ''}`}
                x={p.x - 5}
                y={p.y - 5}
                width={10}
                height={10}
                rx={p.in || p.out ? 5 : 1.5}
                onPointerDown={(e) => startPointDrag(e, i, 'point')}
                onDoubleClick={(e) => { e.stopPropagation(); togglePointType(i); }}
              >
                {p.joined ? <title>{`Joined with ${p.joined} other shape${p.joined > 1 ? 's' : ''}: they move together`}</title> : null}
              </rect>
            ))}
            {pointsView.map((p, i) => p.joined ? <circle key={`j${i}`} className={`joint-ring${toolOptions.joinPoints === false ? ' off' : ''}`} cx={p.x} cy={p.y} r={8.5} /> : null)}
            {pointsView.map((p, i) => p.pin && (
              <g key={`pin${i}`} className="pin-badge" aria-label={`Morph pin ${p.pin}`}>
                <rect x={p.x + 6} y={p.y - 20} width={14} height={14} rx={7} />
                <text x={p.x + 13} y={p.y - 13}>{p.pin}</text>
              </g>
            ))}
          </g>
        )}
      </svg>

      {pathHint && (
        <span className={`path-hint ${pathHint.kind}`} style={{ left: pathHint.x + 12, top: pathHint.y + 10 }}>
          {pathHint.text ?? { add: '+ Add point', remove: '− Remove point', close: 'Close path', continue: 'Continue path', redraw: 'Redraw from here', replace: 'Replace up to here', bend: 'Drag to bend' }[pathHint.kind]}
        </span>
      )}
      {dragLabel && (
        <span className="drag-label" style={{ left: dragLabel.x - wrapRect().left + 14, top: dragLabel.y - wrapRect().top + 14 }}>{dragLabel.text}</span>
      )}
      {showUnion && selectedIds.length === 1 && unionBox && selectedId && (
        <span className="selection-label" style={{ left: unionBox.left + unionBox.width + 10, top: unionBox.top - 26 }}>
          {lookupNode(project.nodes, selectedId)?.name}
        </span>
      )}
      {tool === 'builder' && builder?.message && <div className="builder-message" role="status">{builder.message}</div>}
      {project.nodes.length === 0 && !draft && <div className="canvas-empty">Draw something, or import an SVG to start animating.</div>}
      <div className="zoom-control" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out (⌘−)" title="Zoom out (⌘−)" onClick={() => zoomStep(-1)}>−</button>
        <button type="button" className="zoom-value" aria-haspopup="menu" aria-expanded={zoomMenu} title="Zoom options" onClick={() => setZoomMenu(!zoomMenu)}>{Math.round(scale * 100)}%</button>
        <button type="button" aria-label="Zoom in (⌘+)" title="Zoom in (⌘+)" onClick={() => zoomStep(1)}>+</button>
      </div>
      {zoomMenu && createPortal(
        <div ref={zoomMenuRef} {...portalEvents} className="zoom-menu" role="menu" style={aboveButton(wrapRef.current?.querySelector('.zoom-control') ?? null)}>
          <button type="button" role="menuitem" onClick={() => { fitView(); setZoomMenu(false); }}>Fit to window <kbd>⌘0</kbd></button>
          {[0.5, 1, 2, 4].map((z) => (
            <button key={z} type="button" role="menuitem" onClick={() => { zoomTo(z); setZoomMenu(false); }}>{z * 100}%{z === 1 && <kbd>⌘1</kbd>}</button>
          ))}
          <p className="zoom-hint">Pinch or ⌘ + scroll to zoom · Scroll or Space + drag to pan</p>
        </div>,
        document.body,
      )}
    </main>
  );
}
