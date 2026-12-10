// A small store: one state object, immutable project snapshots, undo/redo.
// Projects are small, so every edit clones the project and mutates the clone.

import type { StylePart } from '../core/style';
import type { CombineOp } from '../core/combine';
import { withCurrentFormat } from '../core/projectFile';
import { findNode } from '../core/tree';
import { isStill } from '../core/projectMode';
import { spreadEdit } from '../core/spreadEdit';
import { fromInputView, inputView, seedGenerators, toInputView } from '../core/generators';
// Constraints (pin, look at, hold) and springs are small: registered up front, so a project's never show frozen.
import '../core/constraints';
import '../core/springs';
import '../core/skin';
import '../core/liveScripts';
import { getImage, putImage } from './imageStore';
import { saveToLibrary } from './library';
import { staticSvg } from '../core/svgExport';
import { useSyncExternalStore, useRef } from 'react';
import { snapTime } from '../core/keyframes';
import { sampleProject } from '../core/sample';
import { liveRefs } from '../core/multiKey';
import type { PencilMode } from '../core/pathPoints';
import type { ShapeKind, ShapeOptions } from '../core/shapes';
import { LINE_STROKE, SHAPE_FILL } from '../core/shapes';
import type { KeyRef } from '../core/multiKey';
import type { Assistant, AssistantKind, DrawingSettings, Project, SceneNode, ShapeLook, Vec } from '../core/types';
import type { MotionFinding } from '../core/motionCheck';
import type { AskRequest, MotionRecipeStep } from '../core/motionRecipes';
import type { RecorderState } from '../core/motionRecipeFiles';
import { cleanDrawing } from '../core/projectFile';
import { copyLayers, shareUnchanged } from '../core/share';

export type TimeUnit = 'seconds' | 'frames';
export type ToolId = 'select' | 'direct' | 'pen' | 'extend' | 'pencil' | 'erase' | 'fill' | 'width' | 'shape' | 'text' | 'builder' | 'style' | 'assistant' | 'lowpoly' | 'pose' | 'polish' | 'area' | 'motion' | 'motiontool'
  /** Polish tools: a script or recipe as a tool of its own (state/polishTools.ts). */
  | 'ptool1' | 'ptool2' | 'ptool3' | 'ptool4' | 'ptool5';

export interface ToolOptions extends ShapeOptions {
  shape: ShapeKind;
  penRadius: number;
  pencilMode: PencilMode;
  smoothing: number;
  /** Pencil snaps to a grid and only draws 0/45/90/135° lines. */
  /** Pencil snaps to the project grid (canvasPrefs.grid; size gridSize). Only while that grid is shown: read with pencilOnGrid(). */
  pencilGrid: boolean;
  /** Pencil turns strokes into straight lines and circular arcs only (any angle). */
  pencilShapes: boolean;
  gridSize: number;
  /**
   * The project's line width (Project → Style defaults; kept with the project): every new line
   * gets it: Pencil (before pressure), Pen, Line, Arrow, shape outlines, ⇧X on a shape without one.
   * The other style defaults (lineColor, fillColor, shapeLook, cornerRadius) are in ShapeOptions.
   */
  lineWidth: number;
  lineColor: string;
  fillColor: string;
  shapeLook: ShapeLook;
  /** Pen pressure changes the pencil line's width (a width profile on the new path). */
  pencilPressure: boolean;
  /** Pencil: a stroke that ends this near its start (screen pixels) is closed; 0 never closes. Read with pencilCloseDist(). */
  pencilClose?: number;
  /** Pencil: a stroke that starts on the selected drawing (not at an end) redraws that part of it. Default on; false: it starts a new drawing. For the session. */
  pencilRedraw?: boolean;
  /** Point select: arcs and rounded corners of the selected path shown as circles to move and resize. */
  showCircles?: boolean;
  /** Drawing area tool: drag a free-hand lasso, or click a polygon's corners. */
  areaMode?: 'free' | 'polygon';
  /** Style tool and ⌥⌘V: what a style paste carries (default: everything but effects). */
  styleParts?: StylePart[];
  /** Eraser size in screen pixels (its diameter; pen pressure makes it up to 1.5× bigger). */
  eraseSize?: number;
  /** Fill tool: the colour of new fills (default: the project's fill colour, fillColor). */
  fillToolColor?: string;
  /** Fill tool: lines that almost meet, this near (artboard px), count as closed (default 4). */
  fillGap?: number;
  /** Fill tool: pieces of lines up to this size (artboard px) inside an area are filled over (default 6). */
  fillSkip?: number;
  /** Assistant tool: what a drag makes. */
  /** The Assistant tool adds this kind (or the mirror). */
  assistKind: AssistantKind | 'mirror';
  /** Extend tool: grow a line's end to the next crossing, or cut it back to the last one (Alt flips). */
  extendMode?: 'extend' | 'shorten';
  /** Low-poly tool: colour of new faces (without a reference), colour from the reference image, palette size (0 = free), snap to edges in the reference. */
  lpColor?: string;
  /** Low-poly tool: what a drag from a point or a side does (default connect). */
  lpMode?: 'connect' | 'move';
  /** Motion pencil (⇧N): how closely the path follows the stroke (0…100, like the Pencil's Smoothing; default 50). */
  motionSmoothing?: number;
  /** Motion pencil: the drawn speed, steady speed, or easing in and out (default 'drawn'). */
  motionTiming?: 'drawn' | 'even' | 'ease';
  /** Motion pencil: animation seconds per drawn second (½: draw in slow motion; default 1). */
  motionSpeed?: number;
  /** Motion pencil: the clock starts at the first move, not at the press (default on). */
  motionStartOnMove?: boolean;
  /** Motion pencil: the layers turn to face where they go (sets autoOrient). */
  motionTurn?: boolean;
  /** Motion pencil: a path that comes back near its start ends on it. */
  motionLoop?: boolean;
  /** Motion pencil, several layers: one after another, this many seconds apart (0: together). */
  motionGap?: number;
  /** Motion pencil: draw a path, or record Turn / Size / Opacity by dragging up and down (default 'path'). */
  motionRecord?: 'path' | 'rotation' | 'scale' | 'opacity';
  /** Motion pencil with a pen: its pressure sets Size or Opacity while drawing a path (default 'none'). */
  motionPressure?: 'none' | 'scale' | 'opacity';
  /** Motion pencil with a pen: leaning it turns the layers. */
  motionTilt?: boolean;
  lpFromRef?: boolean;
  lpPalette?: number;
  lpSnap?: boolean;
  /** Point select: points of other shapes on the same spot (joints) move along. */
  joinPoints?: boolean;
  /** Pose tool: key every joint it turns (not only the animated ones). */
  poseKeyAll?: boolean;
  /** Select tool: moving an animated layer moves its whole animation (Alt reverses it). */
  moveWhole?: boolean;
  /**
   * Draw view of an animated project: edits to animated layers change the whole animation
   * (every key alike, no keys added) or only the key at the playhead. Default 'whole'.
   */
  drawScope?: 'key' | 'whole';
  /** Polish tool: what scripts run on: the lasso, the selection or the whole drawing. */
  polishScope?: 'lasso' | 'selection' | 'all';
  /** Polish tool: drag a free-hand lasso, or click a polygon's corners (like the drawing area). */
  polishLassoMode?: 'free' | 'polygon';
  /** Polish tool: the script every lasso runs, or 'ask' (a menu after each lasso). */
  polishScript?: string;
  /** Polish tool: each script's settings (script id → setting key → value). */
  polishValues?: Record<string, Record<string, number | boolean | string>>;
  /** Motion tool: what the scripts work on (default 'range': the time lasso). */
  motionScope?: 'range' | 'selection' | 'all';
  /** Motion tool: the script its bar runs ('ask': the menu). */
  motionScriptId?: string;
  /** Motion tool: each script's settings, by script id (only changed ones). */
  motionValues?: Record<string, Record<string, number | boolean | string>>;
}

export type { KeyRef } from '../core/multiKey';

export interface CanvasPrefs {
  rulers: boolean;
  /** General grid (its size is toolOptions.gridSize, shared with the pencil). */
  grid: boolean;
  snap: boolean;
  snapGrid: boolean;
  snapGuides: boolean;
  /** Edges, centres and points of other layers, and the artboard. */
  snapLayers: boolean;
  showRefs: boolean;
  /** Drawing assistants (rulers and circles from the Assistant tool). */
  showAssistants: boolean;
  /** The selected layer's pivot (⊕) on the canvas, to drag (Properties → Transform → Pivot). Off by default: it is easy to grab by mistake. */
  showPivot?: boolean;
  /** Big groups (50+ layers) drawn as one picture on the canvas while nothing is done inside them: much faster with thousands of paths. On unless false. */
  pictures?: boolean;
  /** Rigs' bones drawn over the canvas with any tool (the Pose tool always shows them). */
  skeleton?: boolean;
  /** Onion skin: faint copies of earlier (orange) and later (blue) moments. */
  onion: boolean;
  onionBefore: number;
  onionAfter: number;
  /** Frames between onion copies. */
  onionStep: number;
}

const CANVAS_PREFS_KEY = 'velori.ui.canvas';
const DEFAULT_CANVAS_PREFS: CanvasPrefs = { rulers: false, grid: false, snap: true, snapGrid: true, snapGuides: true, snapLayers: true, showRefs: true, showAssistants: true, onion: false, onionBefore: 2, onionAfter: 2, onionStep: 3 };
function loadCanvasPrefs(): CanvasPrefs {
  try { return { ...DEFAULT_CANVAS_PREFS, ...JSON.parse(localStorage.getItem(CANVAS_PREFS_KEY) ?? '{}') }; } catch { return DEFAULT_CANVAS_PREFS; }
}
export function setCanvasPrefs(patch: Partial<CanvasPrefs>): void {
  const next = { ...state.canvasPrefs, ...patch };
  try { localStorage.setItem(CANVAS_PREFS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  setUi({ canvasPrefs: next });
}

export interface EditorState {
  project: Project;
  /** Library id of the open project (autosaves under it). */
  projectId: string;
  /** Projects window open. */
  projectsOpen: boolean;
  /** Versions window open, for this library project. */
  versionsOf: string | null;
  /** Settings window (what each view shows, pen buttons, polish scripts). */
  settingsOpen: boolean;
  /** The Settings window's tab. */
  settingsTab: 'views' | 'pen' | 'polish' | 'motion';
  /**
   * The group you are inside (Enter group): everything else fades, clicks stay inside it and new
   * layers go into it. Not part of undo; read it with insideGroupOf() (an undo may remove it).
   */
  insideGroup: string | null;
  /** The primary selected layer (shown in Properties). */
  selectedId: string | null;
  /** Every selected layer, including the primary one. */
  selectedIds: string[];
  /** Selected point indexes of the primary layer (Point select tool). */
  selectedPoints: number[];
  tool: ToolId;
  toolOptions: ToolOptions;
  /** Selected keyframes in the timeline (any layers). */
  selectedKeys: KeyRef[];
  /** The effect bar whose keyframes are selected, if the selection came from one. */
  selectedEffect: { nodeId: string; effectId: string } | null;
  /** Snap timeline drags to the playhead and other keyframes. */
  timelineSnap: boolean;
  time: number;
  playing: boolean;
  loop: boolean;
  /** Only this part of the timeline plays (and loops), in seconds. Not saved, not exported. */
  playRange: { from: number; to: number } | null;
  /** Playback speed in the editor (1 = real time). Not exported. */
  playSpeed: number;
  /** Pen bar: a bigger pivot marker, easier to grab with a pen. */
  pivotBig: boolean;
  unit: TimeUnit;
  /** Timeline rows opened to show their property tracks. */
  expanded: Record<string, boolean>;
  /** Layer groups folded in the layers panel. */
  collapsed: Record<string, boolean>;
  timelineZoom: number;
  /** Timeline shows bars (keyframes) or curves (graph editor). */
  timelineMode: 'bars' | 'curves';
  /** Timeline folded down to its toolbar and ruler. Remembered between sessions. */
  timelineCollapsed: boolean;
  /** Pen tablet mode: side buttons open the quick menu / undo, and the pen bar is offered. Remembered. */
  tabletMode: boolean;
  /** Pen bar shown (tablet mode only). Remembered. */
  penBarOpen: boolean;
  /** Round quick menu open at this screen point (tablet mode). */
  quickMenu: { x: number; y: number } | null;
  /** Right-click menu for the selected layers (screen position). */
  contextMenu: { x: number; y: number } | null;
  /** Shape builder bar: the combine button under the pointer, previewed on the canvas. */
  combinePreview: CombineOp | null;
  /** The Grow / shrink panel is open at this screen point (from Properties → Shape or the right-click menu). */
  growOpen: { x: number; y: number } | null;
  /** Properties → Fill shows a gradient for this layer: its handles are drawn on the canvas. */
  gradientHandles: string | null;
  /** The Repeat panel is open at this screen point (right-click menu, ⇧⌘D). */
  repeatOpen: { x: number; y: number } | null;
  /** Typing on the canvas: the text layer being edited (just made: its placeholder is selected). */
  textEdit: { id: string; fresh: boolean } | null;
  /** Colours used lately, newest first (remembered between sessions). */
  recentColors: string[];
  exportOpen: boolean;
  /** Rulers, grid, snapping, reference images. Remembered between sessions. */
  canvasPrefs: CanvasPrefs;
  /** Canvas view: fit to the window, or a zoom level with the artboard's top-left at (x, y) inside the canvas. */
  view: { fit: boolean; zoom: number; x: number; y: number };
  /** Canvas rotation in degrees, around the middle of the canvas. A view aid only; never exported. */
  viewRotation: number;
  /** Assistant tool: the selected drawing assistant (for moving and deleting). */
  selectedAssistant: string | null;
  /**
   * The one drawing assistant strokes snap to (keys 1–9 pick it, 0 picks none). Editor-only, not
   * part of undo. May name an assistant an undo removed: read it with activeAssistantOf().
   */
  activeAssistant: string | null;
  /** Select tool: the reference image showing resize handles (only when it is unlocked). */
  selectedRef: string | null;
  toast: { text: string; kind: 'info' | 'error'; action?: { label: string; run: () => void } } | null;
  /**
   * Animated projects have two views: Draw (drawing; edits to animated layers follow
   * toolOptions.drawScope) and Animate (edits key the playhead). A still is always Draw: read it
   * with phaseOf(). Remembered per project on this device.
   */
  phase: 'draw' | 'animate';
  /** The question "drawing changes the whole animation or this key?" is open (asked when switching to Draw). */
  scopeAsk: boolean;
  /** Polish tool: the lasso (artboard units), its script menu, and the script that ran last. */
  polishLasso: { add: Vec[][]; sub: Vec[][] } | null;
  polishMenu: boolean;
  polishLast: string | null;
  /** Motion tool (⇧Q): the time lasso (layers × a stretch of time), its menu, the script that ran last, its hover preview. */
  motionLasso: { ids: string[]; from: number; to: number } | null;
  motionMenu: { left: number; top: number } | null;
  motionLast: string | null;
  motionPreview: { nodes: SceneNode[]; times: number[]; note?: string } | null;
  /** Motion tool: the Motion check's findings and where its list is (null: closed). */
  motionCheck: { findings: MotionFinding[]; left: number; top: number } | null;
  /**
   * A motion recipe's ask step waiting for the user (null: none): what it asks, and the answer so
   * far (settings typed in, the point clicked, the line drawn). state/motionRecipes.ts.
   */
  recipeAsk: { recipe: string; req: AskRequest; values: Record<string, number | boolean | string>; point?: Vec; points?: Vec[]; lines?: [Vec, Vec][]; layers?: string[] } | null;
  /** Motion recipes: what Record has caught so far (null: not recording). state/motionRecording.ts. */
  motionRecording: RecorderState | null;
  /** Polish: the steps recorded so far while Record is on (null: not recording). */
  polishRecording: { script: string; values: Record<string, number | boolean | string> }[] | null;
  /** The custom script editor is open: a custom script's id, or 'new'. */
  scriptEditor: string | null;
  /** The tool used before the current one (a pen button can switch back to it). */
  prevTool: ToolId | null;
  /** The left panel's tab: the layer list or the History of undo steps. */
  leftTab: 'layers' | 'history';
}

const AUTOSAVE_KEY = 'velori.autosave.v1';
const HISTORY_LIMIT = 200;

function loadAutosave(): Project | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const p = withCurrentFormat(JSON.parse(raw) as Project);
    return p && p.format === 'velori' && Array.isArray(p.nodes) ? p : null;
  } catch {
    return null;
  }
}

const CURRENT_ID_KEY = 'velori.currentProjectId';
const makeProjectId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function loadCurrentId(): string {
  try { return localStorage.getItem(CURRENT_ID_KEY) || makeProjectId(); } catch { return makeProjectId(); }
}

// ---------- Draw / Animate ----------

const PHASE_KEY = 'velori.ui.phase.v1';
function loadPhase(projectId: string): 'draw' | 'animate' {
  try { return (JSON.parse(localStorage.getItem(PHASE_KEY) ?? '{}') as Record<string, string>)[projectId] === 'draw' ? 'draw' : 'animate'; } catch { return 'animate'; }
}
function savePhase(projectId: string, phase: 'draw' | 'animate'): void {
  try {
    const all = JSON.parse(localStorage.getItem(PHASE_KEY) ?? '{}') as Record<string, string>;
    all[projectId] = phase;
    localStorage.setItem(PHASE_KEY, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}

let state: EditorState = {
  project: loadAutosave() ?? sampleProject(),
  projectId: loadCurrentId(),
  projectsOpen: false,
  versionsOf: null,
  settingsOpen: false,
  settingsTab: 'views',
  insideGroup: null,
  selectedId: null,
  selectedIds: [],
  selectedPoints: [],
  tool: 'select',
  toolOptions: { shape: 'rect', cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5, penRadius: 8, pencilMode: 'curves', smoothing: 50, pencilGrid: false, pencilShapes: false, gridSize: 20, lineWidth: 3, lineColor: LINE_STROKE, fillColor: SHAPE_FILL, shapeLook: 'fill', pencilPressure: true, pencilClose: 8, assistKind: 'line' },
  selectedKeys: [],
  selectedEffect: null,
  timelineSnap: true,
  time: 0,
  playing: false,
  loop: true,
  playRange: null,
  playSpeed: 1,
  pivotBig: false,
  unit: 'seconds',
  expanded: {},
  collapsed: {},
  timelineZoom: 1,
  tabletMode: (() => { try { return localStorage.getItem('velori.ui.tabletMode') === '1'; } catch { return false; } })(),
  penBarOpen: (() => { try { return localStorage.getItem('velori.ui.penBarOpen') !== '0'; } catch { return true; } })(),
  quickMenu: null,
  contextMenu: null,
  combinePreview: null,
  growOpen: null,
  gradientHandles: null,
  textEdit: null,
  repeatOpen: null,
  recentColors: (() => { try { const v = JSON.parse(localStorage.getItem('velori.ui.recentColors') ?? '[]'); return Array.isArray(v) ? v.filter((c) => typeof c === 'string').slice(0, 8) : []; } catch { return []; } })(),
  timelineMode: 'bars',
  timelineCollapsed: (() => { try { return localStorage.getItem('velori.ui.timelineCollapsed') === '1'; } catch { return false; } })(),
  exportOpen: false,
  canvasPrefs: loadCanvasPrefs(),
  view: { fit: true, zoom: 1, x: 0, y: 0 },
  viewRotation: 0,
  selectedAssistant: null,
  activeAssistant: null,
  selectedRef: null,
  toast: null,
  phase: loadPhase(loadCurrentId()),
  scopeAsk: false,
  polishLasso: null,
  motionLasso: null,
  motionMenu: null,
  motionLast: null,
  motionPreview: null,
  motionCheck: null,
  recipeAsk: null,
  motionRecording: null,
  polishMenu: false,
  polishLast: null,
  leftTab: 'layers',
  prevTool: null,
  polishRecording: null,
  scriptEditor: null,
};
state = { ...state, ...drawingPatch(state.project, state) };

// ---------- Drawing settings kept with the project ----------
// The style defaults (line width and colour, fill colour, shape look, corner radius), the pencil's
// pressure and assistant and the grid live in toolOptions, canvasPrefs and
// activeAssistant like every setting; a copy is kept in project.drawing (written without an undo
// step; undo and versions leave it as it is) and applied when a project opens.

/** The editor's drawing settings as stored with a project. */
function drawingOf(s: Pick<EditorState, 'toolOptions' | 'canvasPrefs' | 'activeAssistant'>): DrawingSettings {
  const o = s.toolOptions, c = s.canvasPrefs;
  return { lineWidth: o.lineWidth, lineColor: o.lineColor, fillColor: o.fillColor, shapeLook: o.shapeLook, cornerRadius: o.cornerRadius, pencilPressure: o.pencilPressure !== false, assistant: s.activeAssistant, grid: c.grid, gridSize: o.gridSize, snapGrid: c.snapGrid, pencilGrid: o.pencilGrid };
}

/** The editor settings for opening `project`: its stored drawing settings over the current ones. */
function drawingPatch(project: Project, s: Pick<EditorState, 'toolOptions' | 'canvasPrefs'>): Pick<EditorState, 'toolOptions' | 'canvasPrefs' | 'activeAssistant'> {
  const d = cleanDrawing(project.drawing) ?? {};
  const first = project.assistants?.[0]?.id ?? null;
  const pick = <T,>(v: T | undefined, cur: T): T => (v === undefined ? cur : v);
  return {
    toolOptions: { ...s.toolOptions, lineWidth: pick(d.lineWidth, s.toolOptions.lineWidth), lineColor: pick(d.lineColor, s.toolOptions.lineColor), fillColor: pick(d.fillColor, s.toolOptions.fillColor), shapeLook: pick(d.shapeLook, s.toolOptions.shapeLook), cornerRadius: pick(d.cornerRadius, s.toolOptions.cornerRadius), pencilPressure: pick(d.pencilPressure, s.toolOptions.pencilPressure), gridSize: pick(d.gridSize, s.toolOptions.gridSize), pencilGrid: pick(d.pencilGrid, s.toolOptions.pencilGrid) },
    canvasPrefs: { ...s.canvasPrefs, grid: pick(d.grid, s.canvasPrefs.grid), snapGrid: pick(d.snapGrid, s.canvasPrefs.snapGrid) },
    activeAssistant: d.assistant === undefined ? first : d.assistant,
  };
}

const sameDrawing = (a: DrawingSettings | undefined, b: DrawingSettings): boolean => !!a && (Object.keys(b) as (keyof DrawingSettings)[]).every((k) => a[k] === b[k]);

/** After a settings change: the project's copy follows (no undo step). */
function syncDrawing(): void {
  const d = drawingOf(state);
  if (sameDrawing(state.project.drawing, d)) return;
  state = { ...state, project: { ...state.project, drawing: d } };
  scheduleAutosave();
}

/** `project` with the open project's drawing settings (undo, redo and versions don't change them). */
function keepDrawing(project: Project): Project {
  const d = state.project.drawing;
  if (project.drawing === d) return project;
  if (d) return { ...project, drawing: d };
  const { drawing: _, ...rest } = project;
  return rest;
}

/** The Pencil snaps to the grid: its "Snap to grid" is on and the project grid is shown (one grid for everything). */
export const pencilCloseDist = (o: Pick<ToolOptions, 'pencilClose'>): number => Math.max(0, o.pencilClose ?? 8);
export const pencilOnGrid = (s: Pick<EditorState, 'toolOptions' | 'canvasPrefs'>): boolean => !!s.toolOptions.pencilGrid && !!s.canvasPrefs.grid;

/** The assistant strokes snap to now, if any (and if assistants are shown). */
export function activeAssistantOf(s: EditorState): Assistant | null {
  if (!s.activeAssistant || s.canvasPrefs.showAssistants === false) return null;
  return s.project.assistants?.find((a) => a.id === s.activeAssistant) ?? null;
}

/**
 * An undo step: the project before a change, the change's name (when the action gave one; the
 * History panel names the others by comparing), what it was (polish runs, for recipes) and when.
 * In `future`, `project` is the project after the change (what redo brings back).
 */
interface Step { project: Project; label?: string; meta?: StepMeta; at: number }
/** What a step was, for features that reuse steps (a polish run can become a recipe step). */
export type StepMeta =
  | { kind: 'polish'; steps: { script: string; values: Record<string, number | boolean | string> }[] }
  /** Motion scripts, physics commands and motion recipes: steps of a motion recipe. */
  | { kind: 'motion'; steps: MotionRecipeStep[] };
let past: Step[] = [];
let future: Step[] = [];
const listeners = new Set<() => void>();
let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

function emit() {
  for (const l of listeners) l();
}

/** Reference images already copied to IndexedDB (their data never changes after import). */
const storedImages = new Set<string>();

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const refs = state.project.references ?? [];
    for (const r of refs) {
      if (r.src.startsWith('idb:') || storedImages.has(r.id)) continue;
      storedImages.add(r.id);
      putImage(r.id, r.src).catch(() => storedImages.delete(r.id));
    }
    try {
      const slim = refs.length ? { ...state.project, references: refs.map((r) => ({ ...r, src: `idb:${r.id}` })) } : state.project;
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(slim));
    } catch {
      /* storage full or unavailable: ignore */
    }
    scheduleLibrarySave();
  }, 400);
}

/** Project library: the open project is saved under its id a moment after it changes. */
let libraryTimer: ReturnType<typeof setTimeout> | undefined;
let librarySaving: Promise<void> = Promise.resolve();
function scheduleLibrarySave(delay = 1200) {
  clearTimeout(libraryTimer);
  libraryTimer = setTimeout(() => { void saveCurrentToLibrary(); }, delay);
}
/** Saves the open project to the library right away (before switching projects). */
export function saveCurrentToLibrary(): Promise<void> {
  clearTimeout(libraryTimer);
  const { project, projectId } = state;
  const thumb = projectThumb(project);
  librarySaving = librarySaving.then(() => saveToLibrary(projectId, project, thumb)).catch(() => {});
  return librarySaving;
}

/** A small SVG picture of a project (for Projects and Versions). */
export function projectThumb(project: Project): string {
  const t = Math.min(project.duration, project.duration * 0.6);
  try { return staticSvg(project, t, { scale: Math.min(1, 240 / Math.max(project.width, project.height)) }); } catch { return ''; }
}

function rememberCurrentId(id: string) {
  try { localStorage.setItem(CURRENT_ID_KEY, id); } catch { /* ignore */ }
}
rememberCurrentId(state.projectId);
// Make sure the project open at start is in the library (first run after the update, too).
setTimeout(() => scheduleLibrarySave(300), 0);

/** After a reload, fetches the reference images that autosave parked in IndexedDB. */
export async function hydrateReferences() {
  const refs = state.project.references;
  if (!refs?.some((r) => r.src.startsWith('idb:'))) return;
  const filled = await Promise.all(refs.map(async (r) => {
    if (!r.src.startsWith('idb:')) return r;
    const src = await getImage(r.id).catch(() => null);
    if (src) storedImages.add(r.id);
    return src ? { ...r, src } : r;
  }));
  const ids = new Set(filled.map((r) => r.id));
  const cur = state.project.references ?? [];
  // Keep any edits made meanwhile; only swap in the image data.
  const merged = cur.map((r) => (r.src.startsWith('idb:') && ids.has(r.id) ? { ...r, src: filled.find((f) => f.id === r.id)!.src } : r));
  state = { ...state, project: { ...state.project, references: merged } };
  past = past.map((st) => { const p = st.project; return p.references ? { ...st, project: { ...p, references: p.references.map((r) => merged.find((m) => m.id === r.id && r.src.startsWith('idb:')) ?? r) } } : st; });
  emit();
}
setTimeout(() => { hydrateReferences().catch(() => {}); }, 0);

export function getState(): EditorState {
  return state;
}

/** UI-only changes (selection, playhead…). Not undoable. */
export function setUi(patch: Partial<EditorState>): void {
  // Keep the multi-selection in step when only the primary layer is set.
  if ('selectedId' in patch && !('selectedIds' in patch)) {
    patch = { ...patch, selectedIds: patch.selectedId ? [patch.selectedId] : [] };
  }
  if ('selectedId' in patch && patch.selectedId !== state.selectedId && !('selectedPoints' in patch)) {
    patch = { ...patch, selectedPoints: [] };
  }
  // Any other change of keyframe selection drops the effect highlight.
  if ('selectedKeys' in patch && !('selectedEffect' in patch)) patch = { ...patch, selectedEffect: null };
  state = { ...state, ...patch };
  if ('toolOptions' in patch || 'canvasPrefs' in patch || 'activeAssistant' in patch) syncDrawing();
  emit();
}

export interface EditOptions {
  /** false = do not create an undo step (used while dragging; call beginGesture first). */
  history?: boolean;
  /** The step's name in History ("Pasted 2 layers"); without one it is named by what changed. */
  label?: string;
  meta?: StepMeta;
  /**
   * The edit changes only these layers (and what is inside them), nothing else in the project:
   * only they are copied (`copyLayers`), so it costs the same in a project of ten layers or ten
   * thousand. For drags. Ignored when the project has generators (they rewrite other layers).
   */
  only?: string[];
}

/** Changes the project. The callback receives a fresh copy it may mutate (with `only`: those layers are fresh). */
export function edit(fn: (draft: Project) => void, opts: EditOptions = {}): void {
  const inGesture = opts.history === false || holding;
  // A new undoable edit: a drag before it is finished first.
  if (!inGesture) finishScopedEdit();
  const prev = state.project;
  const fast = !!opts.only && !prev.generators?.length;
  let draft = fast ? copyLayers(prev, opts.only!) : structuredClone(prev);
  // Generators: the edit works on the user's own keys; their results are written again after it.
  if (!fast) toInputView(draft);
  fn(draft);
  if (!fast) fromInputView(draft);
  if (opts.history !== false && !holding) pushStep({ project: state.project, label: opts.label ?? takeNextName(), meta: opts.meta, at: Date.now() });
  // Draw view: a drag is spread to the whole animation when it ends, a single edit right away.
  if (editScope()) {
    if (inGesture) { if (!pending) pending = { before: gestureBefore ?? prev }; }
    else draft = applyScope(prev, draft);
  }
  // Layers the edit didn't touch stay the same objects, so the canvas redraws only what changed.
  state = { ...state, project: shareUnchanged(prev, draft) };
  scheduleAutosave();
  emit();
}

/**
 * Runs the generators again without an undo step, when something they read changed outside the
 * project (a live script's answer came, its code was edited). `fn` may change the project too
 * (a live script that now sets more props).
 */
export function refreshGenerators(fn?: (draft: Project) => void): void {
  const prev = state.project;
  if (!prev.generators?.length) return;
  const draft = structuredClone(prev);
  toInputView(draft);
  fn?.(draft);
  fromInputView(draft);
  state = { ...state, project: shareUnchanged(prev, draft) };
  scheduleAutosave();
  emit();
}

let holding = false;
/** While on, edits make no undo steps (a drag that applies values through code that would). */
export function holdHistory(on: boolean): void { holding = on; }

/** The group you are inside (Enter group), if it is still there. */
export function insideGroupOf(s: Pick<EditorState, 'project' | 'insideGroup'> = state): string | null {
  if (!s.insideGroup) return null;
  return findNode(s.project.nodes, s.insideGroup)?.type === 'group' ? s.insideGroup : null;
}

/** The view the open project is in: a still is always in Draw. */
export const phaseOf = (s: Pick<EditorState, 'project' | 'phase'> = state): 'draw' | 'animate' => (isStill(s.project) ? 'draw' : s.phase);

/** Switches between Draw and Animate (animated projects only; a still stays in Draw). Remembered per project. */
export function setPhase(phase: 'draw' | 'animate'): void {
  if (isStill(state.project) || state.phase === phase) return;
  finishScopedEdit();
  savePhase(state.projectId, phase);
  dropScopeToast();
  // Switching to Draw asks once how drawing on animated layers should apply.
  setUi({ phase, scopeAsk: phase === 'draw' });
}

/** How edits to animated layers apply now: in the Draw view of an animated project, else null (they key the playhead). */
export function editScope(s: EditorState = state): 'key' | 'whole' | null {
  if (phaseOf(s) !== 'draw' || isStill(s.project)) return null;
  return s.toolOptions.drawScope ?? 'whole';
}

/** The project before the drag that is going on (set by beginGesture). */
let gestureBefore: Project | null = null;
/** A drag in the Draw view whose edits are spread when it ends. */
let pending: { before: Project } | null = null;
/** The last scoped edit, for the toast's "do the other instead". */
let lastScoped: { raw: Project; spread: Project; result: Project; used: 'key' | 'whole' } | null = null;

/**
 * Spreads the change from `before` to `raw` (made at the playhead) over the whole animation, or
 * keeps it at the playhead's key, as the Draw view's scope says. Says which with a toast that can
 * swap it. Returns the project to keep.
 */
function applyScope(before: Project, raw: Project): Project {
  const scope = editScope();
  if (!scope || before === raw) return raw;
  const r = spreadEdit(before, raw, state.time);
  if (!r.touched.length) return raw;
  const result = scope === 'whole' ? r.project : raw;
  lastScoped = { raw, spread: r.project, result, used: scope };
  scopeToast(scope, scope === 'whole' && r.partial.length > 0);
  return result;
}

function scopeToast(used: 'key' | 'whole', partial: boolean): void {
  const text = used === 'whole'
    ? (partial ? 'Changed the whole animation; one outline could only change at this key.' : 'Changed the whole animation.')
    : 'Changed only the key at the playhead.';
  showToast(text, 'info', { label: used === 'whole' ? 'Only this key instead' : 'Whole animation instead', run: swapScope });
}

/** A "do the other instead" toast no longer applies (after undo, redo or a view switch). */
function dropScopeToast(): void {
  if (state.toast?.action?.run === swapScope) state = { ...state, toast: null };
}

/** The toast's button: the last edit made the other way (no new undo step). */
function swapScope(): void {
  const l = lastScoped;
  if (!l || state.project !== l.result) { showToast('Something else changed since; undo it to choose again.'); return; }
  const used = l.used === 'whole' ? 'key' : 'whole';
  const result = used === 'whole' ? l.spread : l.raw;
  lastScoped = { ...l, result, used };
  state = { ...state, project: result };
  scheduleAutosave();
  emit();
  scopeToast(used, false);
}

/** Ends a Draw view drag: its edits are spread now. Runs after every pointer release. */
export function finishScopedEdit(): void {
  const p = pending;
  pending = null;
  gestureBefore = null;
  if (!p) return;
  const result = applyScope(p.before, state.project);
  if (result === state.project) return;
  state = { ...state, project: shareUnchanged(state.project, result) };
  scheduleAutosave();
  emit();
}
if (typeof window !== 'undefined') {
  // After the tool's own pointer-up handler (which may make the drag's last edit).
  const later = () => setTimeout(finishScopedEdit, 0);
  window.addEventListener('pointerup', later);
  window.addEventListener('pointercancel', later);
  window.addEventListener('keyup', later);
}

let nextName: string | null = null;
/**
 * Names the next undo step made in this task (an action that edits in several places, or after
 * some work, says once what it does). Forgotten at the end of the task when no step was made.
 */
export function nameNextStep(label: string): void {
  nextName = label;
  queueMicrotask(() => { nextName = null; });
}
function takeNextName(): string | undefined {
  const n = nextName ?? undefined;
  nextName = null;
  return n;
}

function pushStep(step: Step): void {
  past.push(step);
  if (past.length > HISTORY_LIMIT) past.shift();
  future = [];
}

/** Saves one undo step at the start of a drag; the drag then edits with history: false. */
export function beginGesture(label?: string, meta?: StepMeta): void {
  finishScopedEdit();
  gestureBefore = state.project;
  pushStep({ project: state.project, label: label ?? takeNextName(), ...(meta ? { meta } : {}), at: Date.now() });
}

/**
 * Mid-drag: puts back `project` (what the drag's beginGesture saw; the caller keeps it, as a key
 * let go during the drag clears gestureBefore). Same undo step, nothing new in history. Alt
 * pressed or let go during a Select drag uses it to switch between moving and moving a copy.
 */
export function restoreDuringGesture(project: Project): void {
  gestureBefore = project;
  if (pending) pending = { before: project };
  state = { ...state, project: keepDrawing(project) };
  scheduleAutosave();
  emit();
}

/** One step back or forward without telling anyone (undo, redo and History jumps). */
function stepBy(dir: -1 | 1): boolean {
  const from = dir < 0 ? past : future, to = dir < 0 ? future : past;
  const st = from.pop();
  if (!st) return false;
  to.push({ ...st, project: state.project });
  state = { ...state, project: keepDrawing(st.project), selectedKeys: liveRefs(inputView(st.project).nodes, state.selectedKeys) };
  return true;
}

function moveInHistory(dir: -1 | 1, n: number): void {
  pending = null;
  gestureBefore = null;
  dropScopeToast();
  let moved = false;
  for (let i = 0; i < n; i++) { if (!stepBy(dir)) break; moved = true; }
  if (!moved) return;
  seedGenerators(state.project);
  scheduleAutosave();
  emit();
}

export function undo(): void { moveInHistory(-1, 1); }
export function redo(): void { moveInHistory(1, 1); }

/** A row of the History panel: one change, from `before` to `after`. */
export interface HistoryRow { before: Project; after: Project; label?: string; meta?: StepMeta; at: number; done: boolean }

/** Every undo step, oldest first: the ones done (undo goes back through them), then the ones undone. */
export function historyRows(): HistoryRow[] {
  const rows: HistoryRow[] = past.map((st, i) => ({ before: st.project, after: past[i + 1]?.project ?? state.project, label: st.label, meta: st.meta, at: st.at, done: true }));
  let cur = state.project;
  for (let j = future.length - 1; j >= 0; j--) {
    const st = future[j];
    rows.push({ before: cur, after: st.project, label: st.label, meta: st.meta, at: st.at, done: false });
    cur = st.project;
  }
  return rows;
}

/** Goes to the moment after the first `done` steps (0: before them all), undoing or redoing as many as it takes. */
export function jumpToStep(done: number): void {
  const d = done - past.length;
  if (d < 0) moveInHistory(-1, -d);
  else if (d > 0) moveInHistory(1, d);
}

/** Puts `project` in place of the open one as one undo step (restoring a version). */
export function replaceAsStep(project: Project, label: string): void {
  finishScopedEdit();
  pushStep({ project: state.project, label, at: Date.now() });
  state = { ...state, project: keepDrawing(project), selectedId: null, selectedIds: [], selectedPoints: [], selectedKeys: [], selectedEffect: null, insideGroup: null, time: Math.min(state.time, project.duration) };
  scheduleAutosave();
  emit();
}

/** Forgets every undo step (the project stays as it is). */
export function clearHistory(): void {
  past = [];
  future = [];
  emit();
}

export function canUndo(): boolean {
  return past.length > 0;
}
export function canRedo(): boolean {
  return future.length > 0;
}

/** Replaces the whole project (open file, new project). Clears history. */
export function replaceProject(project: Project, projectId: string = makeProjectId()): void {
  past = [];
  future = [];
  rememberCurrentId(projectId);
  seedGenerators(project);
  pending = null;
  lastScoped = null;
  state = { ...state, project, projectId, phase: loadPhase(projectId), insideGroup: null, scopeAsk: false, polishLasso: null, polishMenu: false, motionLasso: null, motionMenu: null, motionPreview: null, motionCheck: null, recipeAsk: null, selectedId: null, selectedIds: [], selectedPoints: [], selectedKeys: [], selectedEffect: null, selectedAssistant: null, ...drawingPatch(project, state), time: 0, playing: false, expanded: {}, collapsed: {}, view: { fit: true, zoom: 1, x: 0, y: 0 } };
  scheduleAutosave();
  emit();
}

export function setTime(t: number): void {
  const p = state.project;
  setUi({ time: snapTime(t, p.fps, p.duration) });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(text: string, kind: 'info' | 'error' = 'info', action?: { label: string; run: () => void }): void {
  clearTimeout(toastTimer);
  setUi({ toast: { text, kind, ...(action ? { action } : {}) } });
  toastTimer = setTimeout(() => setUi({ toast: null }), kind === 'error' ? 6000 : action ? 5000 : 3000);
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useEditor(): EditorState {
  return useSyncExternalStore(subscribe, getState, getState);
}

/**
 * Only these parts of the editor state: the component re-renders when one of them changes, not
 * on every change (panning, a toast, the playhead…). For panels that draw one row per layer.
 */
export function useEditorPick<K extends keyof EditorState>(keys: readonly K[]): Pick<EditorState, K> {
  const last = useRef<Pick<EditorState, K> | null>(null);
  const get = (): Pick<EditorState, K> => {
    const prev = last.current;
    if (prev && keys.every((k) => prev[k] === state[k])) return prev;
    const next = {} as Pick<EditorState, K>;
    for (const k of keys) next[k] = state[k];
    last.current = next;
    return next;
  };
  return useSyncExternalStore(subscribe, get, get);
}

/** Remembers a colour for the "recent colours" row. */
export function rememberColor(color: string): void {
  const c = color.trim().toLowerCase();
  if (!c || c === 'none') return;
  const next = [c, ...state.recentColors.filter((x) => x !== c)].slice(0, 8);
  if (next.join() === state.recentColors.join()) return;
  setUi({ recentColors: next });
  try { localStorage.setItem('velori.ui.recentColors', JSON.stringify(next)); } catch { /* ignore */ }
}
