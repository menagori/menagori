import { addInto, chainTo, emptyGroup, moveBetween } from '../core/groups';
import { parentMatrix } from '../core/rigSpace';
import { centreOn } from '../core/placement';
import { IDENTITY, mulMat } from '../core/drawList';
import type { Mat2D } from '../core/drawList';
import { flattenAt, isStill } from '../core/projectMode';
import { optimizeProject, reportEmpty } from '../core/optimize';
import { extractPouch } from '../core/pouchExtract';
import { joinCopies } from './physics';
import { inputView } from '../core/generators';
import { rememberColor } from './store';
import { replaceColor } from '../core/palette';
import type { Suggestion } from '../core/suggest';
import type { OptimizeReport } from '../core/optimize';
import { hasSize, sizeDetached } from '../core/size';
import { importSvg } from '../core/importSvg';
import { keyAt, setPropValue, toggleKeyAt, upsertKey, withShapeAt } from '../core/keyframes';
import { positionAt } from '../core/interpolate';
import { ensureEditablePoints } from '../core/shapes';
import { makeClip, uniqueClipName } from '../core/clips';
import { extractSmear } from '../core/smearExtract';
import { clearHeights, generateHeights, setHeights } from '../core/heights';
import { addOutline, meshFromOutline } from '../core/mesh';
import type { Mesh, MVec } from '../core/mesh';
import { apply, insideMatrix, invert, makePart, moveJoinedPoints, newMeshGroup, ownMatrix, readMesh, writeMesh } from '../core/meshGroup';
import { bakeBend, jointDistance } from '../core/bend';
import { POUCH_DEFAULTS } from '../core/pouch';
import type { PouchSettings } from '../core/pouch';
import type { HeightNoise } from '../core/heights';
import type { SmearPart } from '../core/smearExtract';
import { DEFAULT_CLOSENESS, reduceKeys, reducePlan } from '../core/keyReduce';
import { cutRange, makeSeamless, pingPong, repeatAll, repeatToFill, reverseRange, scaleKeys, setLength, trimTo } from '../core/retime';
import { detachBodies } from './physics';
import { allKeyRefs, deleteKeys, timesOf, moveKeysFrom, scaleKeysFrom, setKeysEasing } from '../core/multiKey';
import { clipRefs, removeEffect, stretchKeys } from '../core/effects';
import { copyKeys, pasteKeys } from '../core/clipboard';
import type { CopiedKey } from '../core/clipboard';
import type { KeyRef } from '../core/multiKey';
import { applyPreset, PRESETS } from '../core/presets';
import type { Preset } from '../core/presets';
import { emptyProject, sampleProject } from '../core/sample';
import { FILE_EXTENSION, parseProject, serializeProject } from '../core/projectFile';
import { findNode, flattenForPanel, insertAfter, removeNode, walk } from '../core/tree';
import { autoHandles, pathKeyTimes } from '../core/motion';
import { clipboardLayers, cloneWithNewIds, layersToClipboardText, shiftPosition } from '../core/transformGeom';
import { applyShift } from '../core/shift';
import type { DrawArea, Mirror, Vec, AnimClip, Project, Assistant, Bezier, EasingName, PathPoint, PropName, PropValue, RefImage, SceneNode, ShapeValue, StrokeStyle, WidthPoint } from '../core/types';
import { newId } from '../core/ids';
import { linesArcsTolerance, simplifyToLinesAndArcs } from '../core/lineArcFit';
import { outlineStroke } from '../core/outlineStroke';
import { outlineGeom, rasterText, traceRaster } from '../core/textOutline';
import { lettersAlong } from '../core/textPath';
import { movePivot, parentToLocal } from '../core/transformGeom';
import { clampStretch } from '../core/stretch';
import { DEFAULT_CAP, DEFAULT_JOIN } from '../core/strokes';
import { shapeAt } from '../core/keyframes';
import { resolveProps } from '../core/interpolate';
import { invertIds, sameLookIds, selectableIds } from '../core/selection';
import { applyStyle, DEFAULT_STYLE_PARTS, styleOf } from '../core/style';
import { offsetParts, tidyRing } from '../core/combine';
import { eraseAlong } from '../core/erase';
import { mirrorDrawing } from '../core/mirror';
import { buildRepeat, pathPolyline, repeatPlacements } from '../core/repeat';
import type { RepeatOptions } from '../core/repeat';
import { clipToArea, hasArea } from '../core/drawArea';
import { parseSubpaths, pointsToD } from '../core/pathPoints';
import { splitPieces } from '../core/shapeBuilder';
import type { LayerStyle, StylePart } from '../core/style';
import { fitPlan } from '../core/contentBox';
import { activeAssistantOf, beginGesture, edit, nameNextStep, getState, insideGroupOf, setPhase, undo, hydrateReferences, replaceProject, saveCurrentToLibrary, setCanvasPrefs, setTime, setUi, showToast } from './store';
import { listLibrary, loadFromLibrary, removeFromLibrary } from './library';
import { addVersionsFromFile, deleteVersionsOf, versionBefore, versionsForSave, versionsInFile } from './versions';
import { versionsForFile, versionsFromFile } from '../core/versions';
import type { ToolId, ToolOptions } from './store';
import { isPolishTool } from './polishTools';

/** Selects a layer. additive (Shift/⌘) adds or removes it from the current selection. */
export function selectNode(id: string | null, additive = false): void {
  const s = getState();
  // Picking a layer outside the group you are inside leaves it.
  const inside = insideGroupOf(s);
  if (id && inside && id !== inside && !chainTo(s.project.nodes, id).includes(inside)) setUi({ insideGroup: null });
  if (additive && id) {
    const has = s.selectedIds.includes(id);
    const ids = has ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id];
    setUi({ selectedIds: ids, selectedId: has ? ids[ids.length - 1] ?? null : id, selectedPoints: [], selectedKeys: [] });
    return;
  }
  setUi({ selectedId: id, selectedKeys: [] });
}

export function setTool(tool: ToolId): void {
  // Leaving the Polish tool lets go of its lasso (it stays from Polish to a polish tool and back).
  const was = getState().tool;
  const polishing = tool === 'polish' || isPolishTool(tool);
  // Leaving the Motion tool lets go of its time lasso, menu and preview.
  const motionOff = tool !== 'motiontool' ? { motionLasso: null, motionMenu: null, motionPreview: null, motionCheck: null } : {};
  setUi({ tool, selectedPoints: [], ...(was !== tool ? { prevTool: was } : {}), ...(!polishing ? { polishLasso: null } : {}), ...(tool !== 'polish' ? { polishMenu: false } : {}), ...motionOff });
}

export function setToolOptions(patch: Partial<ToolOptions>): void {
  setUi({ toolOptions: { ...getState().toolOptions, ...patch } });
}

/** Adds a new top-level layer (in front) and selects it. */
/**
 * Adds a new layer, made in artboard coordinates: on top inside the group you are in (Enter
 * group), placed so it shows where it was made, else on top of the artboard.
 */
export function addNode(node: SceneNode): void {
  const inside = insideGroupOf();
  edit((p) => { addInto(p, inside, [node], getState().time); });
  setUi({ selectedId: node.id, selectedKeys: [] });
}

// ---------- Groups: new, enter, leave ----------

/** A new, empty group on top of where you are (the artboard, or the group you are inside). */
export function newGroup(): void {
  const s = getState();
  const inside = insideGroupOf();
  let n = 0;
  walk(s.project.nodes, (x) => { if (x.type === 'group') n++; });
  const g = emptyGroup(`Group ${n + 1}`, { x: s.project.width / 2, y: s.project.height / 2 });
  edit((p) => { addInto(p, inside, [g], s.time); });
  setUi({ selectedId: g.id, selectedIds: [g.id], selectedKeys: [] });
  showToast('New empty group. Double-click it in Layers (or use its ⤵) to go inside and draw into it.');
}

/** Goes inside a group: everything else fades, and new layers go into it. */
export function enterGroup(id: string): void {
  const g = findNode(getState().project.nodes, id);
  if (!g || g.type !== 'group') return;
  setUi({ insideGroup: id, selectedId: null, selectedIds: [], selectedPoints: [], selectedKeys: [] });
}

/** Leaves the group you are in (to its parent group, or all the way out with `all`); the group is selected. */
export function leaveGroup(all = false): void {
  const s = getState();
  const id = insideGroupOf(s);
  if (!id) { if (s.insideGroup) setUi({ insideGroup: null }); return; }
  const chain = chainTo(s.project.nodes, id);
  const parent = all ? null : chain.length > 1 ? chain[chain.length - 2] : null;
  setUi({ insideGroup: parent, selectedId: id, selectedIds: [id], selectedPoints: [], selectedKeys: [] });
}

/** Changes one layer through a callback. history: false while dragging (after beginGesture). */
export function editNode(id: string, fn: (n: SceneNode) => void, history = true): void {
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (n) fn(n);
  }, { history, only: [id] });
}

/** Number of layers, used for default names like "Rectangle 4". */
export function nextLayerNumber(): number {
  let count = 0;
  walk(getState().project.nodes, () => { count++; });
  return count + 1;
}

/** Sets one property at the playhead (a key when it is animated). */
function setPropOn(n: SceneNode, prop: PropName, value: PropValue, t: number): void {
  // Position animated: changing X or Y keys both, so the keys stay on one motion path.
  if ((prop === 'x' || prop === 'y') && (n.tracks.x?.length || n.tracks.y?.length)) {
    const other = prop === 'x' ? 'y' : 'x';
    const pos = positionAt(n, t);
    upsertKey(n, prop, t, value);
    upsertKey(n, other, t, Math.round(pos[other] * 100) / 100);
    return;
  }
  if (prop === 'stretch' && typeof value === 'number') value = clampStretch(value);
  // Stretch and its direction animate together (like X and Y), so the direction never drifts between keys.
  if ((prop === 'stretch' || prop === 'stretchAngle') && (n.tracks.stretch?.length || n.tracks.stretchAngle?.length)) {
    const other = prop === 'stretch' ? 'stretchAngle' : 'stretch';
    const now = resolveProps(n, t);
    upsertKey(n, prop, t, value);
    upsertKey(n, other, t, Math.round((now[other] ?? 0) * 1000) / 1000);
    return;
  }
  // A layer without a stroke that gets a stroke colour gets the project's line width too.
  if (prop === 'stroke' && typeof value === 'string' && visibleColor(value) && !visibleColor(n.base.stroke) && !n.tracks.stroke?.length && !n.tracks.strokeWidth?.length) {
    n.base.strokeWidth = getState().toolOptions.lineWidth;
  }
  setPropValue(n, prop, t, value);
}

const visibleColor = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

/** Sets a property on one layer, or on several at once (one undo step). */
export function setProp(nodeId: string | string[], prop: PropName, value: PropValue, history = true): void {
  const t = getState().time;
  const ids = Array.isArray(nodeId) ? nodeId : [nodeId];
  edit((p) => {
    for (const id of ids) {
      const n = findNode(p.nodes, id);
      if (n) setPropOn(n, prop, value, t);
    }
  }, { history, only: ids });
}

/** Moves one layer's position to x, y at the playhead (a key when it is animated): one edit, so generators run once. */
export function setPosition(id: string, x: number, y: number, history = true): void {
  const t = getState().time;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    setPropOn(n, 'x', x, t);
    setPropOn(n, 'y', y, t);
  }, { history, only: [id] });
}

/** Sets a property to a different value per layer (scrubbing several layers keeps their differences). */
export function setPropEach(values: { id: string; value: PropValue }[], prop: PropName, history = true): void {
  const t = getState().time;
  edit((p) => {
    for (const { id, value } of values) {
      const n = findNode(p.nodes, id);
      if (n) setPropOn(n, prop, value, t);
    }
  }, { history, only: values.map((v) => v.id) });
}

/**
 * Keyframe button for several layers: when every one has a key here they are all removed,
 * otherwise the ones without get one.
 */
export function toggleKeyMany(ids: string[], prop: PropName): void {
  if (ids.length === 1) return toggleKey(ids[0], prop);
  const t = getState().time;
  const nodes = ids.map((id) => findNode(getState().project.nodes, id)).filter((n): n is SceneNode => !!n && !keyBlocked(n, prop));
  if (!nodes.length) return;
  const allOn = nodes.every((n) => !!keyAt(n.tracks[prop], t));
  edit((p) => {
    for (const n0 of nodes) {
      const n = findNode(p.nodes, n0.id);
      if (!n) continue;
      const on = !!keyAt(n.tracks[prop], t);
      if (allOn ? on : !on) toggleKeyOn(n, prop, t);
    }
  });
}

/** Toggles a key on one layer (inside an edit). */
function toggleKeyOn(n: SceneNode, prop: PropName, t: number): void {
  if (prop === 'shape') ensureEditablePoints(n);
  // X and Y are keyed together, so position keys always line up into a motion path.
  if (prop === 'x' || prop === 'y') {
    const other = prop === 'x' ? 'y' : 'x';
    const adding = !keyAt(n.tracks[prop], t);
    const pos = positionAt(n, t);
    toggleKeyAt(n, prop, t);
    const has = !!keyAt(n.tracks[other], t);
    if (adding && !has) upsertKey(n, other, t, Math.round(pos[other] * 100) / 100);
    if (!adding && has) toggleKeyAt(n, other, t);
    return;
  }
  toggleKeyAt(n, prop, t);
}

/** Why this layer can't get a key for this property (shown as a message), or null. */
function keyBlocked(n: SceneNode, prop: PropName): string | null {
  if (prop === 'shape' && sizeDetached(n)) return 'The size is animated. Remove the Width and Height keyframes to morph this shape.';
  if ((prop === 'width' || prop === 'height') && !hasSize(n)) return 'Width and Height can’t be animated on this layer (it morphs, or it is not a shape).';
  return null;
}

export function toggleKey(nodeId: string, prop: PropName): void {
  const t = getState().time;
  const n0 = findNode(getState().project.nodes, nodeId);
  const why = n0 && keyBlocked(n0, prop);
  if (why) { showToast(why); return; }
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) toggleKeyOn(n, prop, t);
  });
}

/** Moves a layer's (or one property's) keyframes by dt, starting from a snapshot taken when the drag began. */
export function shiftAnimation(nodeId: string, original: SceneNode, dt: number, prop?: PropName): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) applyShift(n, original, dt, prop);
  }, { history: false, only: [nodeId] });
}

/** Deletes the selected keyframes (or the selected effect). Returns false when none are selected. */
export function deleteSelectedKeys(): boolean {
  const { selectedKeys: refs, selectedEffect } = getState();
  if (!refs.length) return false;
  nameNextStep('Deleted keyframes');
  edit((p) => {
    if (selectedEffect) {
      const n = findNode(p.nodes, selectedEffect.nodeId);
      if (n) removeEffect(n, selectedEffect.effectId);
    } else deleteKeys(p.nodes, refs);
  });
  setUi({ selectedKeys: [] });
  return true;
}

/** Selects an effect bar: its layer and all its keyframes. */
export function selectEffect(nodeId: string, effectId: string): void {
  const n = findNode(getState().project.nodes, nodeId);
  const clip = n?.effects?.find((c) => c.id === effectId);
  if (!n || !clip) return;
  setUi({ selectedId: nodeId, selectedKeys: clipRefs(n, clip), selectedEffect: { nodeId, effectId } });
}

export function removeEffectById(nodeId: string, effectId: string): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) removeEffect(n, effectId);
  });
  const se = getState().selectedEffect;
  if (se?.effectId === effectId) setUi({ selectedKeys: [] });
}

/** Time-stretches keyframes around an anchor during a drag (from a snapshot). */
export function stretchSelected(nodeId: string, original: SceneNode, refs: KeyRef[], anchor: number, factor: number): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) stretchKeys(n, original, refs, anchor, factor);
  }, { history: false, only: [nodeId] });
}

export function setSelectedKeysBezier(bezier: Bezier, history = true): void {
  const refs = getState().selectedKeys;
  if (!refs.length) return;
  edit((p) => {
    for (const r of refs) {
      const k = findNode(p.nodes, r.nodeId)?.tracks[r.prop]?.find((x) => x.id === r.keyId);
      if (k) { k.easing = 'custom'; k.bezier = [...bezier] as Bezier; }
    }
  }, { history });
}

let clipboard: CopiedKey[] = [];
let lastCopyKind: 'keys' | 'layers' | null = null;

export function copySelectedKeys(): boolean {
  const s = getState();
  if (!s.selectedKeys.length) return false;
  clipboard = copyKeys(s.project.nodes, s.selectedKeys);
  lastCopyKind = 'keys';
  showToast(`Copied ${clipboard.length} keyframe${clipboard.length === 1 ? '' : 's'}. Paste with ⌘V at the playhead.`);
  return true;
}

export function pasteKeysAtPlayhead(): void {
  if (!clipboard.length) return;
  const s = getState();
  // Paste onto the selected layer if exactly one is selected, else back onto the original layers.
  const target = s.selectedIds.length === 1 ? s.selectedIds[0] : undefined;
  let refs: KeyRef[] = [];
  nameNextStep('Pasted keyframes');
  edit((p) => { refs = pasteKeys(p.nodes, clipboard, s.time, p.duration, target); });
  setUi({ selectedKeys: refs });
  if (!refs.length) showToast('Nothing to paste onto. Select a layer first.');
}

export function setSelectedKeysEasing(easing: EasingName): void {
  const refs = getState().selectedKeys;
  if (refs.length) edit((p) => setKeysEasing(p.nodes, refs, easing));
}

/** Moves the selected keyframes by dt, from a snapshot taken when the drag began. */
export function moveSelectedKeys(original: SceneNode[], refs: KeyRef[], dt: number): void {
  edit((p) => moveKeysFrom(p.nodes, original, refs, dt), { history: false, only: refs.map((r) => r.nodeId) });
}

/** Stretches keyframes of any layers around `anchor` during a drag (from an untouched copy). */
export function scaleSelectedKeys(original: SceneNode[], refs: KeyRef[], anchor: number, factor: number): void {
  edit((p) => scaleKeysFrom(p.nodes, original, refs, anchor, factor), { history: false, only: refs.map((r) => r.nodeId) });
}

export function selectAllKeys(): void {
  const s = getState();
  setUi({ selectedKeys: allKeyRefs(inputView(s.project).nodes) });
}

export function deleteSelectedNode(): void {
  const ids = getState().selectedIds;
  if (!ids.length) return;
  edit((p) => {
    for (const id of ids) removeNode(p.nodes, id);
  });
  setUi({ selectedId: null, selectedKeys: [] });
}

export function toggleHidden(nodeId: string): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) n.hidden = !n.hidden;
  });
}

export function renameNode(nodeId: string, name: string): void {
  const clean = name.trim();
  if (!clean) return;
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) { n.name = clean; n.named = true; }
  });
}

/**
 * Applies an effect to every selected layer at the playhead.
 * With several layers, each starts `stagger` seconds after the previous one (in layer-list order).
 */
export function applyPresetToSelection(presetOrId: string | Preset, stagger = 0, order?: string[]): void {
  const s = getState();
  // A built-in effect by id, or one of yours (Effects → Mine) as a preset.
  const preset = typeof presetOrId === 'string' ? PRESETS.find((x) => x.id === presetOrId) : presetOrId;
  if (!preset) return;
  if (!s.selectedIds.length) {
    showToast('Select a layer first, then pick an effect.');
    return;
  }
  order ??= flattenForPanel(s.project).map((r) => r.node.id).filter((id) => s.selectedIds.includes(id));
  let made = 0;
  edit((p) => {
    order.forEach((id, i) => {
      const n = findNode(p.nodes, id);
      if (n) made += applyPreset(n, preset, s.time + i * stagger, p.duration).length;
    });
  });
  if (!made) {
    showToast(preset.textOnly ? `${preset.label} works on text layers. Add one with the Text tool (T).` : `${preset.label} could not be added here.`);
    return;
  }
  setUi({ expanded: { ...getState().expanded, ...Object.fromEntries(order.map((id) => [id, true])) } });
  const where = order.length > 1 ? ` to ${order.length} layers${stagger ? `, ${stagger}s apart` : ''}` : '';
  showToast(`${preset.label} added${where} at ${s.time.toFixed(2)}s.`);
}

// ---------- Still and animated projects ----------

/** A still gets a timeline: one undo step. */
export function addAnimation(): void {
  if (!isStill(getState().project)) return;
  edit((p) => { p.mode = 'animated'; });
  setPhase('animate');
  showToast('Animation added: the timeline is below the canvas. Undo takes it back.');
}

/**
 * Makes the project a still picture of the playhead's moment: keys, effects, clips and physics
 * go, the picture stays. One undo step (asks first in the UI).
 */
export function makeStill(): void {
  const s = getState();
  if (isStill(s.project)) return;
  // Flattened from the project as drawn (with generators' results), not the editing view.
  const flat = flattenAt(s.project, s.time);
  edit((p) => {
    for (const k of Object.keys(p) as (keyof Project)[]) delete p[k];
    Object.assign(p, flat);
  });
  setUi({ time: 0, playing: false, selectedKeys: [], selectedEffect: null, ...(s.tool === 'pose' ? { tool: 'select' as const } : {}) });
  showToast('This is a still picture now. Undo brings the animation back.');
}

export function togglePlay(): void {
  const s = getState();
  if (isStill(s.project)) return; // a still has no timeline
  if (!s.playing && s.time >= s.project.duration - 1e-6) setTime(0);
  setUi({ playing: !getState().playing });
}

export function stepFrames(n: number): void {
  const s = getState();
  if (isStill(s.project)) return; // a still has one moment
  setUi({ playing: false });
  setTime(s.time + n / s.project.fps);
}

/** Starts a new project. The one that was open stays in the library (Projects). */
export function newProject(withSample = false): void {
  // The save takes its snapshot right away; the new project opens without waiting for it.
  void saveCurrentToLibrary();
  replaceProject(withSample ? sampleProject() : emptyProject());
}

/** Opens a project from the library (the current one is saved first). */
export async function switchProject(id: string): Promise<void> {
  if (id === getState().projectId) { setUi({ projectsOpen: false }); return; }
  await saveCurrentToLibrary();
  const p = await loadFromLibrary(id);
  if (!p) { showToast('That project could not be found in this browser.', 'error'); return; }
  replaceProject(p, id);
  setUi({ projectsOpen: false });
  void hydrateReferences();
}

/** A copy of a library project, opened right away. */
export async function duplicateLibraryProject(id: string): Promise<void> {
  await saveCurrentToLibrary();
  const p = await loadFromLibrary(id);
  if (!p) return;
  replaceProject({ ...structuredClone(p), name: `${p.name} copy` });
  setUi({ projectsOpen: false });
  void hydrateReferences();
  showToast(`Opened a copy: ${p.name} copy`);
}

/** Deletes a project from the library; deleting the open one opens the most recent other (or a new one). */
export async function deleteLibraryProject(id: string): Promise<void> {
  await removeFromLibrary(id);
  await deleteVersionsOf(id).catch(() => {});
  if (id !== getState().projectId) return;
  const rest = await listLibrary();
  const next = rest.find((m) => m.id !== id);
  const p = next ? await loadFromLibrary(next.id) : null;
  if (next && p) { replaceProject(p, next.id); void hydrateReferences(); }
  else replaceProject(emptyProject());
}

export function renameProject(name: string): void {
  const clean = name.trim();
  if (clean) edit((p) => { p.name = clean; });
}

export function setDuration(seconds: number, scaleKeys = false): void {
  if (!(seconds > 0)) return;
  const old = getState().project.duration;
  let merged = 0;
  edit((p) => { merged = setLength(p, seconds, scaleKeys).merged; });
  const s = getState();
  if (scaleKeys && old > 0) setTime(Math.min(s.project.duration, s.time * (s.project.duration / old)));
  else if (s.time > s.project.duration) setTime(s.project.duration);
  if (merged) showToast(`${merged} keyframe${merged > 1 ? 's' : ''} landed on another one and merged.`);
  else if (!scaleKeys && seconds < old && keysAfter(s.project.nodes, seconds)) showToast('Some keyframes are past the new end: they will not play. Turn on “Keys stretch with it” to squeeze them in instead.');
}

/** Is there a keyframe after time t? */
function keysAfter(nodes: SceneNode[], t: number): boolean {
  let found = false;
  walk(nodes, (n) => { for (const keys of Object.values(n.tracks)) if (keys?.some((k) => k.time > t + 1e-4)) found = true; });
  return found;
}

/** The selected layers (and what's inside them) are played faster or slower: their keys stretch from their first one. */
export function setLayersSpan(ids: string[], seconds: number): void {
  if (!(seconds > 0) || !ids.length) return;
  const range = layersKeyRange(ids);
  if (!range || range[1] - range[0] < 1e-6) return;
  let res = { merged: 0, end: 0 };
  edit((p) => { res = scaleKeys(p, seconds / (range[1] - range[0]), range[0], null, ids); if (res.end > p.duration + 1e-6) p.duration = Math.min(600, Number(res.end.toFixed(6))); });
  if (res.end > getState().project.duration - 1e-6 && res.end > range[1]) showToast(`The animation got longer to fit (${getState().project.duration.toFixed(2)} s).`);
  if (res.merged) showToast(`${res.merged} keyframe${res.merged > 1 ? 's' : ''} landed on another one and merged.`);
}

/** Earliest and latest keyframe of these layers and everything inside them. */
export function layersKeyRange(ids: string[]): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const p = getState().project;
  for (const id of ids) {
    const n = findNode(p.nodes, id);
    if (n) walk([n], (m) => { for (const keys of Object.values(m.tracks)) for (const k of keys ?? []) { lo = Math.min(lo, k.time); hi = Math.max(hi, k.time); } });
  }
  return lo === Infinity ? null : [lo, hi];
}

/** The selected keyframes take `seconds` from the first to the last (their spacing stays in proportion). */
export function setSelectedKeysSpan(seconds: number): void {
  const s = getState();
  const times = timesOf(s.project.nodes, s.selectedKeys);
  if (times.length < 2 || !(seconds > 0)) return;
  const lo = Math.min(...times), hi = Math.max(...times);
  if (hi - lo < 1e-6) return;
  let res = { merged: 0, end: 0 };
  edit((p) => { res = scaleKeys(p, seconds / (hi - lo), lo, s.selectedKeys); if (res.end > p.duration + 1e-6) p.duration = Math.min(600, Number(res.end.toFixed(6))); });
  if (res.merged) showToast(`${res.merged} keyframe${res.merged > 1 ? 's' : ''} landed on another one and merged.`);
}

/** Every moving property ends where it starts, so the loop has no jump (whole project, or these layers). */
export function loopSeamless(ids: string[] | null = null): void {
  let n = 0;
  edit((p) => { n = makeSeamless(p, ids); });
  showToast(n ? `${n} propert${n > 1 ? 'ies' : 'y'} now end${n > 1 ? '' : 's'} where ${n > 1 ? 'they start' : 'it starts'}: the loop has no jump.` : 'Already loops without a jump.');
}

/** Plays the whole animation `times` times in a row. */
export function loopRepeat(times: number): void {
  const before = getState().project.duration;
  if (before * times > 600) { showToast('That would be longer than 10 minutes.', 'error'); return; }
  edit((p) => repeatAll(p, times));
  showToast(`Repeated ${times}×: now ${getState().project.duration.toFixed(2)} s.`);
}

/**
 * Keyframes of these layers (and what's inside them) become fewer, with curves between them,
 * staying within `within` px of the original (turns, scale and opacity alike). Any motion can be
 * simplified; at the default it looks the same.
 */
export function fewerKeys(ids: string[] | null, within = DEFAULT_CLOSENESS): void {
  const opts = { within, any: true };
  if (!reducePlan(getState().project, ids, opts).length) {
    showToast(within > DEFAULT_CLOSENESS ? 'Nothing to simplify: every keyframe here is needed even at this closeness. Try a bigger number.' : 'Nothing to simplify: every keyframe here is needed to move the same. Try a bigger number to allow some change.');
    return;
  }
  let before = 0, after = 0;
  edit((p) => { const r = reduceKeys(p, ids, opts); before = r.before; after = r.after; });
  setUi({ selectedKeys: [] });
  showToast(`${before} keyframes → ${after}, with curves between them: ${within <= DEFAULT_CLOSENESS + 1e-9 ? 'it moves the same' : `within ${Number(within.toFixed(2))} px of how it moved`}. ⌘Z brings them back.`);
}

/** Repeats these layers' animation back to back until the end. */
export function loopFill(ids: string[]): void {
  let made = 0;
  edit((p) => { made = repeatToFill(p, ids); });
  showToast(made ? 'Repeated to the end of the animation.' : 'Nothing to repeat: the animation needs at least two keyframes at different times, and room after them.');
}

/**
 * Play backwards: these layers' animation over the play range (the timeline's [ ]), or the
 * whole animation, plays the other way round. Physical layers among them first become
 * editable (their motion turns into plain keys), in the same undo step.
 */
export function playBackwards(ids: string[]): void {
  const st = getState();
  const r = st.playRange ?? { from: 0, to: st.project.duration };
  const a = Math.max(0, Math.min(r.from, r.to)), b = Math.min(st.project.duration, Math.max(r.from, r.to));
  if (b - a < 1e-3) { showToast('Pick a stretch of time with the timeline\'s [ ] first, or clear it to reverse the whole animation.', 'error'); return; }
  let changed = 0, detached = 0;
  edit((p) => { detached = detachBodies(p, ids); changed = reverseRange(p, ids, a, b); });
  if (!changed) { showToast('Nothing to play backwards: there are no keyframes here.'); return; }
  const span = st.playRange ? `from ${a.toFixed(2)} to ${b.toFixed(2)} s` : 'over the whole animation';
  showToast(`Plays backwards ${span}.${detached ? ` Its physics became ordinary keyframes first (${detached === 1 ? 'one layer' : `${detached} layers`}).` : ''} ⌘Z undoes it.`);
}

/** Removes the time from `from` to `to`: what came after plays earlier. */
export function cutTime(from: number, to: number): void {
  const D = getState().project.duration;
  const a = Math.max(0, Math.min(from, to)), b = Math.min(D, Math.max(from, to));
  if (b - a < 1e-3) { showToast('Pick a stretch of time to cut (From and To).', 'error'); return; }
  if (b - a >= D - 1e-3) { showToast('That is the whole animation: nothing would be left.', 'error'); return; }
  edit((p) => cutRange(p, a, b));
  setUi({ playRange: null });
  setTime(Math.min(a, getState().project.duration));
  showToast(`Cut ${(b - a).toFixed(2)} s: now ${getState().project.duration.toFixed(2)} s. ⌘Z brings it back.`);
}

/** Keeps only the time from `from` to `to`. */
export function keepTime(from: number, to: number): void {
  const D = getState().project.duration;
  const a = Math.max(0, Math.min(from, to)), b = Math.min(D, Math.max(from, to));
  if (b - a < 1e-3) { showToast('Pick a stretch of time to keep (From and To).', 'error'); return; }
  edit((p) => trimTo(p, a, b));
  setUi({ playRange: null });
  setTime(0);
  showToast(`Kept ${a.toFixed(2)}–${b.toFixed(2)} s: now ${getState().project.duration.toFixed(2)} s. ⌘Z brings the rest back.`);
}

/** Turns one part of a layer's smear into layers of their own (editable by hand, no longer linked). */
export function extractSmearPart(id: string, part: SmearPart): void {
  let made: string[] = [];
  edit((p) => { made = extractSmear(p, id, part); });
  if (!made.length) { showToast('Nothing to extract: this smear doesn\u2019t draw anything yet (the layer needs to move).', 'error'); return; }
  const what = part === 'echoes' ? `${made.length} echo layer${made.length > 1 ? 's' : ''}` : part === 'trail' ? 'a trail layer' : 'a group of motion line layers';
  setUi({ selectedIds: made, selectedId: made[made.length - 1], selectedPoints: [], selectedKeys: [] });
  showToast(`Extracted ${what}. They no longer follow the shape: ⌘Z puts the smear back.`);
}

/** Hairline outlines in each shape's fill colour, to hide seams between touching shapes. */
export function setSeams(on: boolean): void {
  edit((p) => { if (on) p.seams = true; else delete p.seams; });
}

// ---------- Named clips ----------

/** Adds a clip over the play range (or from the playhead to the end). */
export function addClip(name?: string): void {
  const s = getState();
  const r = s.playRange ?? { from: s.time >= s.project.duration - 1e-3 ? 0 : s.time, to: s.project.duration };
  if (r.to - r.from < 1e-3) { showToast('Set a stretch with the [ ] play range first.', 'error'); return; }
  let made: AnimClip | null = null;
  edit((p) => { made = makeClip(p.clips ?? [], r.from, r.to, name); p.clips = [...(p.clips ?? []), made]; });
  if (made) showToast(`Clip “${(made as AnimClip).name}” added: ${r.from.toFixed(2)}–${r.to.toFixed(2)} s.`);
}

export function updateClip(id: string, patch: Partial<AnimClip>, history = true): void {
  edit((p) => {
    const c = p.clips?.find((x) => x.id === id);
    if (!c) return;
    if (patch.name !== undefined) patch = { ...patch, name: uniqueClipName((p.clips ?? []).filter((x) => x.id !== id), patch.name) };
    Object.assign(c, patch);
    c.from = Math.max(0, Math.min(p.duration, c.from)); c.to = Math.max(0, Math.min(p.duration, c.to));
    if (c.to < c.from) [c.from, c.to] = [c.to, c.from];
  }, { history });
}

export function deleteClip(id: string): void {
  edit((p) => { p.clips = (p.clips ?? []).filter((c) => c.id !== id); if (!p.clips.length) delete p.clips; });
}

/** Plays one clip (sets the play range to it). */
export function playClip(id: string): void {
  const c = getState().project.clips?.find((x) => x.id === id);
  if (!c) return;
  setUi({ playRange: { from: c.from, to: c.to } });
  setTime(c.from);
  setUi({ playing: true });
}

/** Forwards, then backwards. */
export function loopPingPong(): void {
  if (getState().project.duration * 2 > 600) { showToast('That would be longer than 10 minutes.', 'error'); return; }
  edit((p) => pingPong(p));
  showToast(`Plays forwards, then backwards: now ${getState().project.duration.toFixed(2)} s.`);
}

// ---- Files ----

function download(filename: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Downloads the project as a .menagori.json (compact JSON), with its versions unless that is turned
 * off (menu → Include versions, or the Versions window).
 */
export async function saveProjectFile(): Promise<void> {
  const { project: p, projectId } = getState();
  let text = serializeProject(p, false);
  if (versionsInFile()) {
    const got = await versionsForSave(projectId).catch(() => null);
    if (got?.versions.length) text = serializeProject({ ...p, ...versionsForFile(p, got.versions, got.images) }, false);
  }
  download(`${p.name || 'untitled'}${FILE_EXTENSION}`, text, 'application/json');
}

export async function openProjectFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const project = parseProject(text);
    await saveCurrentToLibrary();
    replaceProject(project);
    const { versions, images } = versionsFromFile(JSON.parse(text), parseProject);
    if (versions.length) await addVersionsFromFile(getState().projectId, versions, images).catch(() => {});
    showToast(`Opened ${file.name}. It is now in Projects too${versions.length ? `, with ${versions.length} version${versions.length > 1 ? 's' : ''}` : ''}.`);
  } catch (e) {
    showToast((e as Error).message, 'error');
  }
}

/** Imports an SVG file; `at`: where its middle goes on the artboard (else where the file puts it). */
export async function importSvgFile(file: File, at?: Vec): Promise<void> {
  let text: string;
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return; }
  importSvgText(text, file.name, at);
}

/** Imports SVG markup (a file's text, or SVG pasted from another app); `at` as in importSvgFile. */
export function importSvgText(text: string, fileName: string, at?: Vec): void {
  versionBefore('import');
  try {
    const { width, height, duration: projectDuration } = getState().project;
    const { node, skipped, duration, notes } = importSvg(text, width, height, projectDuration);
    node.name = fileName.replace(/\.svg$/i, '') || 'imported';
    if (at) centreOn([node], getState().time, at);
    const longer = duration > projectDuration + 1e-6;
    const inside = insideGroupOf();
    nameNextStep(`Imported ${fileName}`);
    edit((p) => {
      addInto(p, inside, [node], getState().time);
      // The animation needs the time it takes.
      if (longer) p.duration = Math.round(duration * 1000) / 1000;
    });
    setUi({ selectedId: node.id, selectedIds: [node.id], selectedKeys: [] });
    const parts = [duration ? `Imported ${fileName} with its animation${longer ? ` (the project is now ${Math.round(duration * 100) / 100} s long)` : ''}` : `Imported ${fileName}`];
    if (notes.length) parts.push(`Not brought in exactly: ${notes.join(', ')}`);
    if (skipped.length) parts.push(`Not supported yet, skipped: ${skipped.join(', ')}`);
    showToast(parts.join('. '));
  } catch (e) {
    showToast((e as Error).message, 'error');
  }
}

/** Edits a layer's outline at the playhead (goes into a shape keyframe when the shape is animated). */
export function editShape(id: string, fn: (s: ShapeValue) => void, history = true): void {
  const t = getState().time;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (n) withShapeAt(n, t, fn);
  }, { history, only: [id] });
}

/** Changes where a shape keyframe's morph starts (rotates the matching of points). */
export function shiftMorphStart(nodeId: string, keyId: string, delta: number): void {
  edit((p) => {
    const k = findNode(p.nodes, nodeId)?.tracks.shape?.find((x) => x.id === keyId);
    if (k) k.morphOffset = (k.morphOffset ?? 0) + delta;
  });
}

/** Folds the timeline down to its toolbar and ruler, or opens it again (remembered between sessions). */
export function toggleTimelineCollapsed(): void {
  const next = !getState().timelineCollapsed;
  setUi({ timelineCollapsed: next });
  try { localStorage.setItem('menagori.ui.timelineCollapsed', next ? '1' : '0'); } catch { /* storage unavailable */ }
}

/** Switches the whole editor in and out of the browser's full screen. */
export function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else if (document.documentElement.requestFullscreen) void document.documentElement.requestFullscreen().catch(() => showToast('This browser would not go full screen.'));
  else showToast('Full screen is not available in this browser.');
}

const remember = (key: string, on: boolean) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* storage unavailable */ } };

/** Pen tablet mode on/off (side buttons: lower opens the quick menu, upper undoes). */
export function toggleTabletMode(): void {
  const next = !getState().tabletMode;
  setUi({ tabletMode: next, quickMenu: null });
  remember('menagori.ui.tabletMode', next);
  showToast(next ? 'Tablet mode on: lower pen button opens the quick menu, upper button undoes.' : 'Tablet mode off.');
}

export function setPenBarOpen(open: boolean): void {
  setUi({ penBarOpen: open });
  remember('menagori.ui.penBarOpen', open);
}

// ---------- Duplicate, copy and paste layers ----------

/** Selected layers without those whose group is selected too (the group brings them along). */
function topSelected(): SceneNode[] {
  const s = getState();
  const ids = new Set(s.selectedIds);
  const out: SceneNode[] = [];
  walk(s.project.nodes, (n, _d, parent) => {
    if (!ids.has(n.id)) return;
    let p = parent, covered = false;
    while (p) { if (ids.has(p.id)) { covered = true; break; } p = findParentOf(s.project.nodes, p.id); }
    if (!covered) out.push(n);
  });
  return out;
}

function findParentOf(nodes: SceneNode[], id: string): SceneNode | null {
  let found: SceneNode | null = null;
  walk(nodes, (n, _d, parent) => { if (n.id === id) found = parent; });
  return found;
}

/** How far a pasted or duplicated copy lands from its original (right and down): one ⇧-arrow nudge, so ⇧← ⇧↑ puts it back. */
const PASTE_OFFSET = 10;

/** ⌘D: copies of the selected layers (with their animation), slightly offset, right above them. */
export function duplicateSelection(): void {
  if (!topSelected().length) { showToast('Select a layer to duplicate.'); return; }
  nameNextStep(`Duplicated ${namedList(topSelected())}`);
  makeCopies(PASTE_OFFSET, { history: true });
}

/**
 * Alt-drag with Select: copies of the selected layers on the same spot, right above them, which
 * the drag then moves (called inside the drag's gesture, so the copy and the move are one undo
 * step). Copies of locked layers are unlocked, so they can move. Returns copy id → original id.
 */
export function duplicateInPlace(): Map<string, string> {
  return makeCopies(0, { history: false, unlock: true });
}

function makeCopies(offset: number, { history, unlock = false }: { history: boolean; unlock?: boolean }): Map<string, string> {
  const originals = topSelected();
  const made = new Map<string, string>();
  if (!originals.length) return made;
  edit((p) => {
    const pairs: { from: string; to: string }[] = [];
    for (const o of originals) {
      const c = cloneWithNewIds(o);
      c.name = copyName(o.name);
      if (offset) shiftPosition(c, offset, offset);
      if (unlock) delete c.locked;
      insertAfter(p.nodes, o.id, [c]);
      made.set(c.id, o.id);
      pairs.push({ from: o.id, to: c.id });
    }
    // A physical layer's copy is physical too.
    joinCopies(p, pairs);
  }, { history });
  const ids = [...made.keys()];
  setUi({ selectedIds: ids, selectedId: ids[ids.length - 1], selectedKeys: [] });
  return made;
}

/** A layer's name, or how many there are (for History). */
const namedList = (nodes: { name: string }[]): string => (nodes.length === 1 ? nodes[0].name || 'a layer' : `${nodes.length} layers`);

const copyName = (name: string) => (/ copy( \d+)?$/.test(name) ? name.replace(/ copy( (\d+))?$/, (_m, _a, n) => ` copy ${n ? Number(n) + 1 : 2}`) : `${name} copy`);

/** The layers copied last in this tab, with each one's parent coordinates → artboard then. */
let layerClipboard: { nodes: SceneNode[]; parents: Mat2D[] } | null = null;

/** Copies the selected layers; returns the clipboard text (for other tabs / projects), or null. */
export function copySelectedLayers(): string | null {
  const nodes = topSelected();
  if (!nodes.length) return null;
  const s = getState();
  layerClipboard = { nodes: structuredClone(nodes), parents: nodes.map((n) => parentMatrix(s.project.nodes, n.id, s.time)) };
  lastCopyKind = 'layers';
  showToast(`Copied ${nodes.length} layer${nodes.length === 1 ? '' : 's'}.`);
  return layersToClipboardText(layerClipboard.nodes, layerClipboard.parents);
}

/**
 * Pastes layers (from clipboard text, or the last layers copied in this tab) above the selection,
 * or into the group you are in. They show where they were on the artboard, even in another group
 * or project; next to their originals they are offset so the copy is visible, unless `inPlace`.
 */
export function pasteLayers(text?: string, opts: { inPlace?: boolean } = {}): boolean {
  const clip = (text ? clipboardLayers(text) : null) ?? layerClipboard;
  if (!clip?.nodes.length) return false;
  const s = getState();
  const after = s.selectedIds.length ? s.selectedIds[s.selectedIds.length - 1] : null;
  const inside = insideGroupOf();
  const made: string[] = [];
  nameNextStep(`${opts.inPlace ? 'Pasted in place' : 'Pasted'} ${namedList(clip.nodes)}`);
  edit((p) => {
    // Where they go: next to the selection (in its parent), else into the open group, else on top.
    const g = !after && inside ? findNode(p.nodes, inside) : null;
    const group = g?.type === 'group' ? g : null;
    const into = after ? parentMatrix(p.nodes, after, s.time) : group ? (insideMatrix(p.nodes, group.id, s.time) ?? IDENTITY) : IDENTITY;
    const added = clip.nodes.map((n, i) => {
      // Text from before parents were stored: as it always was (in the parent it lands in; on
      // the artboard when it goes into a group).
      const from = clip.parents?.[i] ?? (after ? into : IDENTITY);
      // Next to the originals: offset on the artboard so the copy is visible.
      const offset = !opts.inPlace && !!findNode(p.nodes, n.id);
      const c = moveBetween(cloneWithNewIds(n), offset ? mulMat([1, 0, 0, 1, PASTE_OFFSET, PASTE_OFFSET], from) : from, into);
      made.push(c.id);
      return c;
    });
    if (after) insertAfter(p.nodes, after, added);
    else if (group) group.children = [...(group.children ?? []), ...added];
    else p.nodes.push(...added);
  });
  setUi({ selectedIds: made, selectedId: made[made.length - 1], selectedKeys: [] });
  return true;
}

/** What ⌘C copied last: keyframes or layers (decides what ⌘V pastes). */
export const KEYS_CLIPBOARD_TEXT = '{"menagori-keyframes":1}';

/** Copy for buttons (pen bar): keyframes if any are selected, else layers. */
export function copySelection(): void {
  if (!copySelectedKeys()) copySelectedLayers();
}

/** Paste in place for menus: the layers copied last, exactly where they were. */
export function pasteInPlace(): void {
  if (!pasteLayers(undefined, { inPlace: true })) showToast('Copy layers first, then Paste in place puts them exactly where they were.');
}

/** Paste for buttons (pen bar): whatever was copied last in this tab. */
export function pasteLast(): void {
  if (lastCopyKind === 'layers') pasteLayers();
  else if (lastCopyKind === 'keys') pasteKeysAtPlayhead();
  else showToast('Nothing copied yet.');
}

// ---------- Guides ----------

export function addGuide(axis: 'x' | 'y', pos: number): void {
  edit((p) => { p.guides = [...(p.guides ?? []), { id: newId('g'), axis, pos: Math.round(pos * 100) / 100 }]; });
}
export function moveGuide(id: string, pos: number): void {
  edit((p) => { p.guides = (p.guides ?? []).map((g) => (g.id === id ? { ...g, pos: Math.round(pos * 10) / 10 } : g)); });
}
export function removeGuide(id: string): void {
  edit((p) => { p.guides = (p.guides ?? []).filter((g) => g.id !== id); });
}
export function clearGuides(): void {
  if (!getState().project.guides?.length) return;
  edit((p) => { p.guides = []; });
}

// ---------- Drawing assistants ----------

const rv = (v: { x: number; y: number }) => ({ x: Math.round(v.x * 100) / 100, y: Math.round(v.y * 100) / 100 });

/** Keys 1–9 pick an assistant, so there can be up to nine. */
export const MAX_ASSISTANTS = 9;

const ASSIST_NAMES: Record<Assistant['kind'], string> = { line: 'ruler', circle: 'circle', parallel: 'parallel', concentric: 'concentric', vanishing: 'vanishing point' };
/** A short name for an assistant: "2 · circle". */
export const assistantLabel = (list: Assistant[], as: Assistant): string => `${list.indexOf(as) + 1} · ${ASSIST_NAMES[as.kind]}`;

/** The assistant that was active before snapping was turned off (to turn it back on). */
let lastActiveAssistant: string | null = null;

export function addAssistant(kind: Assistant['kind'], a: { x: number; y: number }, b: { x: number; y: number }): string | null {
  if ((getState().project.assistants?.length ?? 0) >= MAX_ASSISTANTS) {
    showToast(`${MAX_ASSISTANTS} assistants is the most; delete one to add another`, 'error');
    return null;
  }
  const id = newId('as');
  edit((p) => { p.assistants = [...(p.assistants ?? []), { id, kind, a: rv(a), b: rv(b) }]; });
  // A new assistant is the one strokes snap to.
  setUi({ selectedAssistant: id, activeAssistant: id });
  return id;
}
/** Moves an assistant's points. history false while dragging (after beginGesture). */
export function updateAssistant(id: string, patch: Partial<Pick<Assistant, 'a' | 'b'>>, history = true): void {
  edit((p) => {
    p.assistants = (p.assistants ?? []).map((x) => (x.id === id ? { ...x, ...(patch.a ? { a: rv(patch.a) } : {}), ...(patch.b ? { b: rv(patch.b) } : {}) } : x));
  }, { history });
}
export function removeAssistant(id: string): void {
  edit((p) => { p.assistants = (p.assistants ?? []).filter((x) => x.id !== id); });
  const s = getState();
  setUi({
    ...(s.selectedAssistant === id ? { selectedAssistant: null } : {}),
    ...(s.activeAssistant === id ? { activeAssistant: null } : {}),
  });
}
export function clearAssistants(): void {
  if (!getState().project.assistants?.length) return;
  edit((p) => { p.assistants = []; });
  setUi({ selectedAssistant: null, activeAssistant: null });
}

/**
 * Keys 1–9: strokes snap to assistant n (in the order they were added); 0: to none (drawing
 * freely). Pressing the number of the active one again keeps it. Returns false when there is no
 * assistant n.
 */
export function pickAssistant(n: number): boolean {
  const s = getState();
  const list = s.project.assistants ?? [];
  if (n === 0) {
    const cur = activeAssistantOf(s);
    if (cur) lastActiveAssistant = cur.id;
    setUi({ activeAssistant: null });
    if (list.length) showToast('No assistant: drawing freely');
    return true;
  }
  const as = list[n - 1];
  if (!as) {
    if (list.length) showToast(`There is no assistant ${n} (there ${list.length === 1 ? 'is 1' : `are ${list.length}`})`);
    return false;
  }
  setUi({ activeAssistant: as.id, ...(s.tool === 'assistant' ? { selectedAssistant: as.id } : {}) });
  if (s.canvasPrefs.showAssistants === false) setCanvasPrefs({ showAssistants: true });
  showToast(`Assistant ${assistantLabel(list, as)}`);
  return true;
}

/**
 * Steps through the assistants (a pen button's *Next* / *Previous assistant*): forwards 1 → 2 →
 * … → the last → none (drawing freely) → 1; backwards the other way round (none → the last).
 */
function stepAssistant(dir: 1 | -1): void {
  const s = getState();
  const list = s.project.assistants ?? [];
  if (!list.length) { showToast('No assistants yet: add one with the Assistant tool'); return; }
  const cur = activeAssistantOf(s);
  // Positions 0 … n-1 are the assistants, n is none.
  const at = cur ? list.indexOf(cur) : list.length;
  const to = (at + dir + list.length + 1) % (list.length + 1);
  pickAssistant(to === list.length ? 0 : to + 1);
}
export const nextAssistant = (): void => stepAssistant(1);
export const previousAssistant = (): void => stepAssistant(-1);

/** The "Snap" switch: off is the same as key 0; on brings back the last assistant used (or the first). */
export function toggleAssistSnap(): void {
  const s = getState();
  if (activeAssistantOf(s)) { pickAssistant(0); return; }
  const list = s.project.assistants ?? [];
  const back = list.findIndex((a) => a.id === lastActiveAssistant);
  if (list.length) pickAssistant(back >= 0 ? back + 1 : 1);
}

// ---------- Reference images ----------

const MAX_REF_SIDE = 2400;

/** Reads an image file into a data URL, shrinking very large images so projects stay manageable. */
function loadImageFile(file: File): Promise<{ src: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.onload = () => {
      const src = reader.result as string;
      const img = new Image();
      img.onerror = () => reject(new Error('This file is not an image menagori can show.'));
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight;
        const k = Math.min(1, MAX_REF_SIDE / Math.max(w, h));
        if (k >= 1 && file.size < 4_000_000) { resolve({ src, w, h }); return; }
        const c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        resolve({ src: c.toDataURL('image/webp', 0.9), w: c.width, h: c.height });
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

/** Adds a reference image, fitted inside the artboard (centred, or centred on `at`). */
export async function addReferenceImage(file: File, at?: { x: number; y: number }): Promise<void> {
  try {
    const { src, w, h } = await loadImageFile(file);
    const { width: W, height: H } = getState().project;
    const k = Math.min(1, W / w, H / h);
    const rw = Math.round(w * k), rh = Math.round(h * k);
    const cx = at?.x ?? W / 2, cy = at?.y ?? H / 2;
    const ref: RefImage = {
      id: newId('ref'), name: file.name.replace(/\.[a-z0-9]+$/i, '') || 'reference', src,
      x: Math.round(cx - rw / 2), y: Math.round(cy - rh / 2), width: rw, height: rh,
      opacity: 0.5, visible: true, locked: true,
    };
    nameNextStep('Added a reference image');
    edit((p) => { p.references = [...(p.references ?? []), ref]; });
    if (!getState().canvasPrefs.showRefs) setCanvasPrefs({ showRefs: true });
    showToast('Reference image added. It is locked and never exported; change it under Reference images in Properties.');
  } catch (e) {
    showToast((e as Error).message, 'error');
  }
}

export function editReference(id: string, patch: Partial<RefImage>, history = true): void {
  edit((p) => { p.references = (p.references ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)); }, { history });
}
export function removeReference(id: string): void {
  edit((p) => { p.references = (p.references ?? []).filter((r) => r.id !== id); });
}

// ---------- Motion paths ----------

export function setAutoOrient(nodeId: string, on: boolean): void {
  edit((p) => { const n = findNode(p.nodes, nodeId); if (n) n.autoOrient = on || undefined; });
}

/** Smooth curves through every motion path point, or (smooth = false) straight lines. */
export function shapeMotionPath(nodeId: string, smooth: boolean): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (!n?.tracks.x || !n.tracks.y) return;
    const times = pathKeyTimes(n);
    const pts = times.map((t) => ({ t, p: positionAt(n, t) }));
    n.tracks.x = n.tracks.x.map((k) => {
      const { pathIn: _i, pathOut: _o, ...rest } = k;
      const i = times.findIndex((t) => Math.abs(t - k.time) < 1e-6);
      return smooth && i >= 0 ? { ...rest, ...autoHandles(pts, i) } : rest;
    });
  });
}

// ---------- Masks ----------

/** The list a layer lives in (its siblings), anywhere in the tree. */
export function siblingsOf(nodes: SceneNode[], id: string): SceneNode[] | null {
  if (nodes.some((n) => n.id === id)) return nodes;
  for (const n of nodes) {
    const hit = n.children ? siblingsOf(n.children, id) : null;
    if (hit) return hit;
  }
  return null;
}

/** Masks `targetId` with `maskId` (a layer of the same group), or removes its mask (null). */
export function setMask(targetId: string, maskId: string | null, invert = false): void {
  edit((p) => {
    const t = findNode(p.nodes, targetId);
    if (!t) return;
    if (!maskId) { delete t.mask; return; }
    t.mask = { id: maskId, ...(invert ? { invert: true } : {}) };
    // A mask layer cannot be masked itself.
    const m = findNode(p.nodes, maskId);
    if (m?.mask) delete m.mask;
  });
}

/** Stops using a layer as a mask (everything it masked shows in full again). */
export function releaseMask(maskId: string): void {
  edit((p) => walk(p.nodes, (n) => { if (n.mask?.id === maskId) delete n.mask; }));
}

/** Two layers of the same group selected: the one in front becomes the mask of the other. */
export function maskWithFront(): void {
  const s = getState();
  if (s.selectedIds.length !== 2) return;
  const list = siblingsOf(s.project.nodes, s.selectedIds[0]);
  if (!list || !list.some((n) => n.id === s.selectedIds[1])) { showToast('Both layers need to be in the same group to mask one with the other.', 'error'); return; }
  const [a, b] = s.selectedIds.map((id) => list.findIndex((n) => n.id === id));
  const front = list[Math.max(a, b)], back = list[Math.min(a, b)];
  setMask(back.id, front.id);
  setUi({ selectedId: back.id, selectedIds: [back.id] });
  showToast(`${back.name} now shows only inside ${front.name}.`);
}

// ---------- Stroke styles ----------

/** Changes the stroke style of the selected layers (or one layer). */
export function setStrokeStyle(patch: Partial<StrokeStyle>, ids = getState().selectedIds): void {
  edit((p) => {
    for (const id of ids) {
      const n = findNode(p.nodes, id);
      if (!n || n.type === 'group') continue;
      const next: StrokeStyle = { ...n.strokeStyle, ...patch };
      for (const k of Object.keys(next) as (keyof StrokeStyle)[]) if (next[k] === undefined) delete next[k];
      if (!next.dash?.length) delete next.dash;
      n.strokeStyle = Object.keys(next).length ? next : undefined;
      if (!n.strokeStyle) delete n.strokeStyle;
    }
  });
}

// ---------- Width profiles ----------

/** Sets (or with null removes) the width profile of the selected strokes. */
export function setWidthProfile(points: WidthPoint[] | null, ids = getState().selectedIds): void {
  edit((p) => {
    for (const id of ids) {
      const n = findNode(p.nodes, id);
      if (!n || n.type === 'group' || n.type === 'text') continue;
      if (points?.length) n.widthProfile = points.map((q) => ({ ...q }));
      else delete n.widthProfile;
    }
  });
}

// ---------- Artboard ----------

/** Paper in artboard pixels: 1 px = 1/96 inch, as the plot export's actual size (A4 plots on A4). */
const mm = (v: number) => Math.round((v * 96) / 25.4);
const inch = (v: number) => Math.round(v * 96);

export const ARTBOARD_PRESETS: { label: string; w: number; h: number; group: 'Video and screen' | 'Social' | 'Paper' }[] = [
  { label: 'HD 1920 × 1080', w: 1920, h: 1080, group: 'Video and screen' },
  { label: 'HD 1280 × 720', w: 1280, h: 720, group: 'Video and screen' },
  { label: '4K 3840 × 2160', w: 3840, h: 2160, group: 'Video and screen' },
  { label: 'Wide 800 × 450', w: 800, h: 450, group: 'Video and screen' },
  { label: 'Icon 512 × 512', w: 512, h: 512, group: 'Video and screen' },
  { label: 'Banner 728 × 90', w: 728, h: 90, group: 'Video and screen' },
  { label: 'Square 1080 × 1080', w: 1080, h: 1080, group: 'Social' },
  { label: 'Portrait 4:5 · 1080 × 1350', w: 1080, h: 1350, group: 'Social' },
  { label: 'Story 1080 × 1920', w: 1080, h: 1920, group: 'Social' },
  { label: 'Social card 1200 × 630', w: 1200, h: 630, group: 'Social' },
  { label: 'A3 · 297 × 420 mm', w: mm(297), h: mm(420), group: 'Paper' },
  { label: 'A4 · 210 × 297 mm', w: mm(210), h: mm(297), group: 'Paper' },
  { label: 'A5 · 148 × 210 mm', w: mm(148), h: mm(210), group: 'Paper' },
  { label: 'A6 · 105 × 148 mm', w: mm(105), h: mm(148), group: 'Paper' },
  { label: 'Letter · 8.5 × 11 in', w: inch(8.5), h: inch(11), group: 'Paper' },
  { label: 'Legal · 8.5 × 14 in', w: inch(8.5), h: inch(14), group: 'Paper' },
  { label: 'Tabloid · 11 × 17 in', w: inch(11), h: inch(17), group: 'Paper' },
];

/** The preset an artboard size is (turned sideways counts: an A4 in landscape is still A4), or -1. */
export function artboardPreset(w: number, h: number): number {
  const i = ARTBOARD_PRESETS.findIndex((pr) => pr.w === w && pr.h === h);
  return i >= 0 ? i : ARTBOARD_PRESETS.findIndex((pr) => pr.w === h && pr.h === w && pr.group === 'Paper');
}

/**
 * Changes the artboard size. With `keepCentred`, everything (layers, guides, reference images)
 * moves by half the change so it stays in the middle; otherwise it stays put from the top-left.
 */
export function setArtboardSize(width: number, height: number, keepCentred = true): void {
  const w = Math.round(Math.min(8192, Math.max(16, width)));
  const h = Math.round(Math.min(8192, Math.max(16, height)));
  const p = getState().project;
  resizeArtboard(w, h, keepCentred ? (w - p.width) / 2 : 0, keepCentred ? (h - p.height) / 2 : 0);
}

/**
 * New artboard size, with everything on it moved by (dx, dy): layers (their position keys too),
 * guides, reference images, assistants, the drawing area and the mirror line. One undo step.
 */
function resizeArtboard(w: number, h: number, dx: number, dy: number): void {
  const mv = (v: Vec) => rv({ x: v.x + dx, y: v.y + dy });
  edit((p) => {
    p.width = w; p.height = h;
    if (!dx && !dy) return;
    for (const n of p.nodes) shiftPosition(n, dx, dy);
    p.guides = p.guides?.map((g) => ({ ...g, pos: Math.round((g.pos + (g.axis === 'x' ? dx : dy)) * 100) / 100 }));
    p.references = p.references?.map((r) => ({ ...r, x: Math.round(r.x + dx), y: Math.round(r.y + dy) }));
    p.assistants = p.assistants?.map((s) => ({ ...s, a: mv(s.a), b: mv(s.b) }));
    if (p.drawArea) p.drawArea = { ...p.drawArea, add: p.drawArea.add.map((r) => r.map(mv)), sub: p.drawArea.sub.map((r) => r.map(mv)) };
    if (p.mirror) p.mirror = { ...p.mirror, a: mv(p.mirror.a), b: mv(p.mirror.b) };
  });
  setUi({ view: { fit: true, zoom: 1, x: 0, y: 0 } });
}

/**
 * Project → Style defaults → Use on every line: every visible stroke in the project gets the
 * project's line width, as it looks on the artboard (a layer scaled 2× gets half). Locked layers
 * and widths that are animated are left alone. One undo step.
 */
export function useLineWidthEverywhere(): void {
  const s = getState();
  const width = s.toolOptions.lineWidth;
  const changes: { id: string; w: number }[] = [];
  let animated = 0;
  walk(s.project.nodes, (n) => {
    if (n.type === 'group' || n.locked) return;
    const stroked = visibleColor(n.base.stroke) || !!n.tracks.stroke?.some((k) => visibleColor(k.value as string));
    if (!stroked) return;
    if (n.tracks.strokeWidth?.length) { animated++; return; }
    const m = parentMatrix(s.project.nodes, n.id, s.time);
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * Math.abs(resolveProps(n, s.time).scale || 1);
    const w = Math.round((width / (k || 1)) * 1000) / 1000;
    if (Math.abs(w - n.base.strokeWidth) > 1e-6) changes.push({ id: n.id, w });
  });
  const note = animated ? ` (${animated} with an animated width left as they are)` : '';
  if (!changes.length) { showToast(`Every line is ${width} px already${note}.`); return; }
  nameNextStep(`Line width ${width} px everywhere`);
  edit((p) => { for (const c of changes) { const n = findNode(p.nodes, c.id); if (n) n.base.strokeWidth = c.w; } });
  showToast(`${changes.length} layer${changes.length === 1 ? '' : 's'} now ${width} px wide${note}.`);
}

/**
 * Fit to content: the artboard just big enough for everything drawn over the whole animation,
 * with `margin` px round it. Says so when there is nothing to fit or it already fits.
 */
export function fitArtboardToContent(margin = 0): void {
  const p = getState().project;
  const plan = fitPlan(p, margin);
  if (!plan) { showToast('Nothing to fit yet: draw something first.'); return; }
  if (plan.width === p.width && plan.height === p.height && !plan.dx && !plan.dy) { showToast('Already fits.'); return; }
  nameNextStep('Fit to content');
  resizeArtboard(plan.width, plan.height, plan.dx, plan.dy);
  showToast(`Artboard fitted: ${plan.width} × ${plan.height}. ⌘Z puts it back.`);
}

export function setFps(fps: number): void {
  if (!(fps >= 1 && fps <= 120)) return;
  edit((p) => { p.fps = Math.round(fps); });
}

export function setBackground(color: string): void {
  edit((p) => { p.background = color; });
}

/**
 * Swaps fill and stroke colours of the selected layers (inside groups too), keyframes included,
 * like Shift+X in Illustrator. A stroke that gets a colour but has no width gets a visible one.
 */
// ---------- Select all, Invert, Select same ----------

/** The layers Select all and Invert work on: the entered group's, or the artboard's. */
function selectionLevel(): SceneNode[] {
  const s = getState();
  const inside = insideGroupOf(s);
  return (inside ? findNode(s.project.nodes, inside)?.children : s.project.nodes) ?? [];
}

function selectIds(ids: string[], empty: string): void {
  if (!ids.length) { showToast(empty); return; }
  setUi({ selectedIds: ids, selectedId: ids[ids.length - 1], selectedPoints: [], selectedKeys: [] });
}

/** ⌘A in Draw: every visible, unlocked layer (inside an entered group: its layers). */
export function selectAllLayers(): void {
  selectIds(selectableIds(selectionLevel()), 'Nothing to select here.');
}

/** Selects the layers that are not selected, at the same level. */
export function invertSelection(): void {
  selectIds(invertIds(selectionLevel(), getState().selectedIds), 'Everything is selected already.');
}

/** Selects every layer with the same fill colour (or the same stroke colour and width) as the selection, at the playhead. */
export function selectSame(what: 'fill' | 'stroke'): void {
  const s = getState();
  const inside = insideGroupOf(s);
  const scope = (inside ? findNode(s.project.nodes, inside)?.children : s.project.nodes) ?? [];
  const refs = s.selectedIds.map((id) => findNode(s.project.nodes, id)).filter((n): n is SceneNode => !!n);
  if (!refs.length) { showToast('Select a layer first.'); return; }
  selectIds(sameLookIds(scope, refs, s.time, what), what === 'fill' ? 'The selection has no fill.' : 'The selection has no stroke.');
}

// ---------- Copy / Paste style ----------

let styleClipboard: LayerStyle | null = null;

/** Remembers the look of the first selected layer (⌥⌘C). */
export function copyStyle(): void {
  const s = getState();
  const n = s.selectedIds.length ? findNode(s.project.nodes, s.selectedIds[0]) : null;
  const st = n ? styleOf(n, s.time) : null;
  if (!st) { showToast('Select a layer to copy its style.'); return; }
  styleClipboard = st;
  showToast('Style copied. Select other layers and paste it with ⌥⌘V.');
}

export const hasCopiedStyle = (): boolean => !!styleClipboard;

/** What a style paste carries: the Style tool's chips (shared with ⌥⌘V). */
const styleParts = (): StylePart[] => getState().toolOptions.styleParts ?? DEFAULT_STYLE_PARTS;

/**
 * Style tool: takes the look of layer `id` (the shape clicked) and, when other layers are
 * selected, gives it to them at once (one undo step). It is also kept for ⌥⌘V.
 */
export function styleFromLayer(id: string): void {
  const s = getState();
  const src = findNode(s.project.nodes, id);
  const st = src ? styleOf(src, s.time) : null;
  if (!st) { showToast('That layer has no look to take.'); return; }
  styleClipboard = st;
  const ids = s.selectedIds.filter((x) => x !== id);
  if (!ids.length) { showToast('Style picked. Select the layers to change (⌘-click), then click a shape again, or paste it with ⌥⌘V.'); return; }
  const parts = styleParts();
  if (!parts.length) { showToast('Turn on at least one of Fill, Stroke, Width profile, Opacity or Effects in the bar.'); return; }
  nameNextStep(`Took the style of ${src!.name}`);
  edit((p) => {
    for (const n of topSelectedOf(p.nodes, new Set(ids))) if (!n.locked) applyStyle(n, st, s.time, parts);
  });
}

/** Gives the selected layers the copied look (⌥⌘V), at the playhead. One undo step. */
export function pasteStyle(): void {
  const style = styleClipboard;
  const ids = getState().selectedIds;
  if (!style) { showToast('Copy a style first (⌥⌘C).'); return; }
  if (!ids.length) { showToast('Select the layers to paste the style on.'); return; }
  const t = getState().time;
  nameNextStep('Pasted style');
  edit((p) => {
    for (const n of topSelectedOf(p.nodes, new Set(ids))) if (!n.locked) applyStyle(n, style, t, styleParts());
  });
}

export function swapFillStroke(): void {
  const ids = getState().selectedIds;
  if (!ids.length) return;
  nameNextStep('Swapped fill and stroke');
  const width = getState().toolOptions.lineWidth;
  edit((p) => {
    const seen = new Set<string>();
    const swap = (n: SceneNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n.type === 'group') { n.children?.forEach(swap); return; }
      const { fill, stroke } = n.base;
      n.base.fill = stroke;
      n.base.stroke = fill;
      const tf = n.tracks.fill, ts = n.tracks.stroke;
      if (ts) n.tracks.fill = ts; else delete n.tracks.fill;
      if (tf) n.tracks.stroke = tf; else delete n.tracks.stroke;
      // A stroke that is new gets the project's line width (a stroke that had a width keeps it).
      if (visibleColor(n.base.stroke) && !visibleColor(stroke) && !ts?.length && !n.tracks.strokeWidth?.length) n.base.strokeWidth = width;
    };
    for (const id of ids) { const n = findNode(p.nodes, id); if (n) swap(n); }
  });
}

/**
 * Simplify: rebuilds the selected paths (inside groups too) from straight lines and circular arcs,
 * at the playhead. Uses the pencil's Tidiness setting, in artboard pixels. One undo step.
 */
export function simplifySelection(): void {
  const st = getState();
  if (!st.selectedIds.length) { showToast('Select a path to simplify.'); return; }
  const tol = linesArcsTolerance(st.toolOptions.smoothing);
  let before = 0, after = 0, done = 0;
  edit((p) => {
    const seen = new Set<string>();
    const run = (n: SceneNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n.type === 'group') { n.children?.forEach(run); return; }
      if (n.type === 'text' || !ensureEditablePoints(n)) return;
      withShapeAt(n, st.time, (sh) => {
        const res = simplifyToLinesAndArcs(sh, tol);
        if (!res) return;
        before += sh.points.length;
        after += res.points.length;
        done++;
        sh.points = res.points;
        sh.closed = res.closed;
      });
    };
    for (const id of st.selectedIds) { const n = findNode(p.nodes, id); if (n) run(n); }
  });
  setUi({ selectedPoints: [] });
  showToast(done ? `Simplified to lines and arcs: ${before} → ${after} points` : 'Nothing to simplify here.');
}

// ---------- Layer order ----------

/** The list a layer sits in (the project's top level or its group's children), in a draft project. */
function siblingList(nodes: SceneNode[], id: string): SceneNode[] | null {
  if (nodes.some((n) => n.id === id)) return nodes;
  for (const n of nodes) {
    const r = n.children ? siblingList(n.children, id) : null;
    if (r) return r;
  }
  return null;
}

/**
 * Moves the selected layers in the stacking order, each within its own group:
 * to the front, one step forward, one step backward, or to the back.
 */
export function arrangeSelection(how: 'front' | 'forward' | 'backward' | 'back'): void {
  const ids = topSelected().map((n) => n.id);
  if (!ids.length) { showToast('Select a layer to reorder.'); return; }
  edit((p) => {
    const lists = new Set<SceneNode[]>();
    for (const id of ids) { const l = siblingList(p.nodes, id); if (l) lists.add(l); }
    for (const list of lists) {
      const picked = list.filter((n) => ids.includes(n.id)), rest = list.filter((n) => !ids.includes(n.id));
      let next: SceneNode[];
      if (how === 'front') next = [...rest, ...picked];
      else if (how === 'back') next = [...picked, ...rest];
      else {
        next = [...list];
        // Step each picked layer past its neighbour; go from the far side so they do not pass each other.
        const order = how === 'forward' ? [...next.keys()].reverse() : [...next.keys()];
        for (const i of order) {
          const j = how === 'forward' ? i + 1 : i - 1;
          if (!ids.includes(next[i].id) || j < 0 || j >= next.length || ids.includes(next[j].id)) continue;
          [next[i], next[j]] = [next[j], next[i]];
        }
      }
      list.splice(0, list.length, ...next);
    }
  });
}

/**
 * Drag and drop in the Layers panel: puts the layers above or below the target row (above is
 * nearer the front), or into a group as its front-most layer. A group cannot go into itself.
 */
export function moveLayers(ids: string[], targetId: string, where: 'above' | 'below' | 'into'): void {
  const st = getState();
  const set = new Set(ids);
  const moving = topSelectedOf(st.project.nodes, set);
  if (!moving.length || set.has(targetId)) return;
  // Not into (or next to something inside) one of the layers being moved.
  for (const m of moving) if (findNode(m.children ?? [], targetId)) { showToast('A group cannot be moved into itself.'); return; }
  edit((p) => {
    const taken: SceneNode[] = [];
    for (const m of moving) { const n = findNode(p.nodes, m.id); if (n && removeNode(p.nodes, m.id)) taken.push(n); }
    const target = findNode(p.nodes, targetId);
    if (!target) return;
    if (where === 'into' && target.type === 'group') { (target.children ??= []).push(...taken); return; }
    const list = siblingList(p.nodes, targetId);
    if (!list) return;
    const i = list.findIndex((n) => n.id === targetId);
    list.splice(where === 'above' ? i + 1 : i, 0, ...taken);
  });
}

/** The given layers without those already inside another given layer, in stacking order. */
function topSelectedOf(nodes: SceneNode[], ids: Set<string>): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (list: SceneNode[]) => { for (const n of list) { if (ids.has(n.id)) out.push(n); else if (n.children) visit(n.children); } };
  visit(nodes);
  return out;
}

// ---------- Groups ----------

/** Puts the selected layers into a new group, in their place in the stacking order (⌘G). */
export function groupSelection(): void {
  const picked = topSelected();
  if (!picked.length) { showToast('Select the layers to group.'); return; }
  const ids = new Set(picked.map((n) => n.id));
  const gid = newId();
  let ok = false;
  const name = `Group ${nextLayerNumber()}`;
  nameNextStep('Grouped layers');
  edit((p) => {
    const list = siblingList(p.nodes, picked[0].id);
    if (!list || !picked.every((n) => list.some((x) => x.id === n.id))) return;
    const members = list.filter((n) => ids.has(n.id)); // stacking order kept
    const at = list.findIndex((n) => n.id === members[members.length - 1].id) - (members.length - 1);
    const cx = members.reduce((t, n) => t + n.anchor.x + n.base.x, 0) / members.length;
    const cy = members.reduce((t, n) => t + n.anchor.y + n.base.y, 0) / members.length;
    const group: SceneNode = { id: gid, name, type: 'group', base: { ...members[0].base, x: 0, y: 0, rotation: 0, scale: 1, opacity: 1 }, anchor: { x: Math.round(cx * 100) / 100, y: Math.round(cy * 100) / 100 }, geom: {}, tracks: {}, children: members };
    const rest = list.filter((n) => !ids.has(n.id));
    rest.splice(Math.max(0, Math.min(rest.length, at)), 0, group);
    list.splice(0, list.length, ...rest);
    ok = true;
  });
  if (!ok) { showToast('Layers in different groups cannot be grouped together. Move them into the same group first.'); return; }
  setUi({ selectedIds: [gid], selectedId: gid, selectedKeys: [] });
}

/**
 * Takes the layers out of the selected groups and removes the groups (⇧⌘G). A group that was only
 * moved hands its offset to its layers; one that is rotated, scaled, faded, animated, masked or
 * has effects stays, because its layers would look different without it.
 */
export function ungroupSelection(): void {
  const groups = topSelected().filter((n) => n.type === 'group');
  if (!groups.length) { showToast('Select a group to ungroup.'); return; }
  const freed: string[] = [];
  let kept = 0;
  nameNextStep('Ungrouped');
  edit((p) => {
    const maskIds = new Set<string>();
    walk(p.nodes, (n) => { if (n.mask) maskIds.add(n.mask.id); });
    for (const g0 of groups) {
      const g = findNode(p.nodes, g0.id);
      const list = siblingList(p.nodes, g0.id);
      if (!g || !list) continue;
      const plain = g.base.rotation === 0 && g.base.scale === 1 && g.base.opacity === 1 && !g.geom.transform
        && !Object.values(g.tracks).some((k) => k && k.length) && !g.effects?.length && !g.mask && !maskIds.has(g.id);
      if (!plain) { kept++; continue; }
      const kids = g.children ?? [];
      for (const c of kids) shiftPosition(c, g.base.x, g.base.y);
      list.splice(list.findIndex((n) => n.id === g.id), 1, ...kids);
      freed.push(...kids.map((c) => c.id));
    }
  });
  if (freed.length) setUi({ selectedIds: freed, selectedId: freed[freed.length - 1], selectedKeys: [] });
  if (kept) showToast(kept === groups.length ? 'This group is rotated, scaled, faded, animated, masked or has effects, so ungrouping would change how its layers look. Reset those first.' : `${kept} group${kept > 1 ? 's were' : ' was'} kept: rotated, scaled, animated or masked groups cannot be ungrouped.`);
}

/** Cut (⌘X): copies the selected layers and removes them. Returns the clipboard text, or null. */
export function cutSelectedLayers(): string | null {
  const text = copySelectedLayers();
  if (text) deleteSelectedNode();
  return text;
}

/** Locks or unlocks a layer (locked layers cannot be clicked or moved on the canvas). */
export function toggleLocked(nodeId: string): void {
  edit((p) => {
    const n = findNode(p.nodes, nodeId);
    if (n) { if (n.locked) delete n.locked; else n.locked = true; }
  });
}

/** Locks the selected layers, or unlocks them when all are locked already. */
export function toggleLockSelection(): void {
  const ids = getState().selectedIds;
  if (!ids.length) return;
  edit((p) => {
    const nodes = ids.map((id) => findNode(p.nodes, id)).filter(Boolean) as SceneNode[];
    const allLocked = nodes.every((n) => n.locked);
    for (const n of nodes) { if (allLocked) delete n.locked; else n.locked = true; }
  });
}

export function toggleHideSelection(): void {
  const ids = getState().selectedIds;
  if (!ids.length) return;
  edit((p) => {
    const nodes = ids.map((id) => findNode(p.nodes, id)).filter(Boolean) as SceneNode[];
    const allHidden = nodes.every((n) => n.hidden);
    for (const n of nodes) n.hidden = !allHidden;
  });
}

/** Cut for menus and buttons: copies the selected layers in this tab, then removes them. */
export function cutSelection(): void {
  if (copySelectedLayers()) deleteSelectedNode();
}

// ---------- Path tools ----------

const paints = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

// ---------- Drawing area ----------

/**
 * Changes the drawing area: add a ring to it (or cut one out of it), set Outside / Off, or with
 * null clear it. Every change is one undo step.
 */
export function setDrawArea(change: { add?: Vec[]; sub?: Vec[]; replace?: Vec[]; outside?: boolean; off?: boolean } | null): void {
  edit((p) => {
    if (!change) { delete p.drawArea; return; }
    const cur: DrawArea = p.drawArea ?? { add: [], sub: [] };
    const ring = (r: Vec[]) => r.map(rv);
    const next: DrawArea = {
      add: change.replace ? [ring(change.replace)] : change.add ? [...cur.add, ring(change.add)] : cur.add,
      sub: change.replace ? [] : change.sub ? [...cur.sub, ring(change.sub)] : cur.sub,
      ...((change.outside ?? cur.outside) ? { outside: true } : {}),
      ...((change.off ?? (change.replace || change.add ? false : cur.off)) ? { off: true } : {}),
    };
    if (!next.add.length) delete p.drawArea; else p.drawArea = next;
  });
}

/** The drawing area the tools obey right now (none while it is off or empty). */
export function activeArea(s = getState()): DrawArea | null {
  const a = s.project.drawArea;
  return a && !a.off && hasArea(a) ? a : null;
}

// ---------- Mirror drawing ----------

/** Sets (or with null removes) the mirror. history false while dragging (after beginGesture). */
export function setMirror(m: Partial<Mirror> | null, history = true): void {
  edit((p) => {
    if (!m) { delete p.mirror; return; }
    const cur = p.mirror ?? { a: { x: p.width / 2, y: 0 }, b: { x: p.width / 2, y: p.height }, copies: 1 };
    const next: Mirror = { ...cur, ...m };
    next.a = rv(next.a); next.b = rv(next.b);
    if (!next.off) delete next.off;
    p.mirror = next;
  }, { history });
}

/** The mirror new drawings follow right now (none while it is off or assistants are hidden). */
export function activeMirror(s = getState()): Mirror | null {
  const m = s.project.mirror;
  return m && !m.off && s.canvasPrefs.showAssistants !== false ? m : null;
}

/**
 * Adds a layer a drawing tool made (Pencil, Pen, Shapes), with its mirrored copies when the
 * mirror is on (one undo step). `near`: how close an end must be to the mirror line to join it
 * with its copy (artboard units).
 */
export function addDrawn(node: SceneNode, near: number): void {
  // The drawing area first (only what is in it stays), then the mirror (its copies are not cut).
  const area = activeArea();
  const kept = area ? clipToArea(node, area, () => newId()) : [node];
  if (!kept.length) { showToast('That was outside the drawing area (the Drawing area tool, D, changes it).'); return; }
  const m = activeMirror();
  if (!m && kept.length === 1) { addNode(kept[0]); return; }
  const nodes = m ? kept.flatMap((k) => mirrorDrawing(k, m, () => newId(), near)) : kept;
  const inside = insideGroupOf();
  edit((p) => { addInto(p, inside, nodes, getState().time); });
  setUi({ selectedId: nodes[0].id, selectedKeys: [] });
}

// ---------- Erase ----------

/**
 * Erase (Pencil → Erase, or a pen's eraser end): rubs out what the sweep went over (artboard
 * points, radius r on the artboard), in every visible, unlocked layer (inside an entered group:
 * only there), at the playhead. One undo step; nothing happens when it touched nothing.
 */
export function eraseSweep(sweep: Vec[], r: number): void {
  const s = getState();
  const nodes = structuredClone(s.project.nodes);
  const report = eraseAlong(nodes, sweep, r, s.time, () => newId(), insideGroupOf(s), activeArea(s));
  if (!report.changed) return;
  nameNextStep('Erased');
  edit((p) => { p.nodes = nodes; });
  const sel = s.selectedIds.filter((id) => findNode(nodes, id));
  if (sel.length !== s.selectedIds.length) setUi({ selectedIds: sel, selectedId: sel[sel.length - 1] ?? null, selectedPoints: [] });
}

// ---------- Repeat ----------

/** The open Repeat panel: the project before it (every change previews from scratch) and what is repeated. */
let repeatSession: { before: Project; ids: string[]; parent: string | null } | null = null;
let repeatMade: string | null = null;

/**
 * Repeat panel: shows these options on the selection (live, one undo step for the whole panel).
 * `box`: the selection's box in its parent's coordinates. Returns a message when it can't.
 */
export function repeatPreview(o: RepeatOptions, delay: number, box: { x: number; y: number; w: number; h: number }, pathId: string | null): string | null {
  const s = getState();
  if (!repeatSession) {
    const tops = topSelected();
    if (!tops.length) return 'Select what to repeat first.';
    const parents = new Set(tops.map((n) => findParentOf(s.project.nodes, n.id)?.id ?? null));
    if (parents.size > 1) return 'Select layers in the same group to repeat them together.';
    beginGesture();
    repeatSession = { before: s.project, ids: tops.map((n) => n.id), parent: [...parents][0] };
  }
  const { before, ids, parent } = repeatSession;
  const t = s.time;
  let msg: string | null = null;
  edit((p) => {
    p.nodes = structuredClone(before.nodes);
    repeatMade = null;
    const list = parent ? findNode(p.nodes, parent)?.children : p.nodes;
    if (!list) return;
    const originals = ids.map((id) => list.find((n) => n.id === id)).filter((n): n is SceneNode => !!n);
    if (!originals.length) return;
    const path = o.kind === 'path' ? (pathId ? pathPolyline(p.nodes, pathId, parent, t) : null) : undefined;
    if (o.kind === 'path' && !path) { msg = 'Pick a path for the copies to follow.'; return; }
    const placements = repeatPlacements(o, box, path ?? undefined);
    if (!placements.length) return;
    const g = buildRepeat(originals.map((n) => structuredClone(n)), placements, delay, () => newId(), o.kind === 'path');
    const at = Math.min(...originals.map((n) => list.indexOf(n)));
    for (const n of originals) list.splice(list.indexOf(n), 1);
    list.splice(Math.min(at, list.length), 0, g);
    repeatMade = g.id;
  }, { history: false });
  return msg;
}

/** Closes the Repeat panel: keep (the new group selected) or cancel (back to how it was). */
export function repeatFinish(keep: boolean): void {
  const g = repeatSession;
  repeatSession = null;
  setUi({ repeatOpen: null });
  if (!g) return;
  if (!keep) { undo(); return; }
  if (repeatMade) setUi({ selectedId: repeatMade, selectedIds: [repeatMade], selectedPoints: [], selectedKeys: [] });
}

// ---------- Grow / shrink outline ----------

export interface GrowOptions {
  /** Artboard px: above 0 grows, below 0 shrinks. */
  distance: number;
  corners: 'round' | 'sharp';
  /** Keep the original and add the result as a new layer (grown: behind it; shrunk: in front). */
  asNew: boolean;
}

/** The open Grow / shrink panel: the project before it, so every change previews from scratch. */
let growSession: { before: Project; ids: string[]; made: string[] } | null = null;

/** Layers made from pieces of polygons, in the layer's own coordinates, looking like `n`. */
function piecesToNodes(n: SceneNode, pieces: Vec[][][], name: string, keepId: boolean): SceneNode[] {
  return pieces.map((rings, i) => {
    const geom = rings.length === 1
      ? { points: tidyRing(rings[0]), closed: true }
      : { d: rings.map((r) => pointsToD(tidyRing(r), true)).join(' ') };
    const out: SceneNode = {
      ...structuredClone(n),
      id: keepId && i === 0 ? n.id : newId(),
      name: pieces.length > 1 ? `${name} ${i + 1}` : name,
      type: 'path',
      geom: { ...geom, ...(n.geom.transform ? { transform: n.geom.transform } : {}) },
      tracks: Object.fromEntries(Object.entries(n.tracks).filter(([k]) => ['x', 'y', 'rotation', 'scale', 'opacity', 'fill', 'stroke', 'strokeWidth', 'fillOpacity'].includes(k))),
    };
    delete out.widthProfile;
    delete out.widthDraw;
    if (!keepId || i > 0) { delete out.effects; delete out.mask; delete out.children; }
    return out;
  });
}

/** The outline(s) grow / shrink works on: one editable outline, or every part of a path of several parts or with holes. */
function growParts(n: SceneNode, t: number): ShapeValue[] | null {
  if (ensureEditablePoints(n)) { const s = shapeAt(n, t); return s ? [s] : null; }
  if (n.type !== 'path' || !n.geom.d || n.tracks.pathData?.length) return null;
  return parseSubpaths(n.geom.d);
}

/**
 * Grow / shrink panel: shows the result of these options on the selected layers (live, in every
 * view). The first call starts one undo step; growFinish keeps or drops it.
 * Returns how many layers vanished (shrunk away), for the panel to say so.
 */
export function growPreview(opts: GrowOptions): { changed: number; vanished: number } {
  const s = getState();
  if (!growSession) {
    if (!s.selectedIds.length) return { changed: 0, vanished: 0 };
    beginGesture();
    growSession = { before: s.project, ids: [...s.selectedIds], made: [] };
  }
  const { before, ids } = growSession;
  const t = s.time;
  let changed = 0, vanished = 0;
  const made: string[] = [];
  edit((p) => {
    p.nodes = structuredClone(before.nodes);
    if (!opts.distance) return;
    const seen = new Set<string>();
    const run = (n: SceneNode) => {
      if (seen.has(n.id) || n.locked) return;
      seen.add(n.id);
      if (n.type === 'group') { [...(n.children ?? [])].forEach(run); return; }
      if (n.type === 'text') return;
      const copy = structuredClone(n);
      const parts = growParts(copy, t);
      if (!parts) return;
      const look = resolveProps(n, t);
      const scale = Math.abs(look.scale) || 1;
      // A filled outline grows as an area, even when it is open (pencil drawings often are).
      const filled = look.fill !== 'none' && (look.fillOpacity ?? 1) > 0;
      const pieces = offsetParts(parts, opts.distance / scale, opts.corners, filled);
      const list = siblingList(p.nodes, n.id);
      if (!list) return;
      changed++;
      const at = list.findIndex((x) => x.id === n.id);
      const grow = opts.distance > 0;
      if (opts.asNew) {
        if (!pieces.length) { vanished++; return; }
        const outs = piecesToNodes(copy, pieces, `${n.name} ${grow ? 'grown' : 'shrunk'}`, false);
        list.splice(grow ? at : at + 1, 0, ...outs);
        made.push(...outs.map((o) => o.id));
        return;
      }
      if (!pieces.length) { vanished++; list.splice(at, 1); return; }
      if (pieces.length === 1 && pieces[0].length === 1 && n.type === 'path' && !n.tracks.pathData) {
        // One plain outline: change it in place (a shape key at the playhead when it morphs).
        ensureEditablePoints(n);
        withShapeAt(n, t, (sh) => { sh.points = tidyRing(pieces[0][0]); sh.closed = true; });
        delete n.widthProfile;
        delete n.widthDraw;
        return;
      }
      const outs = piecesToNodes(copy, pieces, n.name, true);
      list.splice(at, 1, ...outs);
    };
    for (const id of ids) { const n = findNode(p.nodes, id); if (n) run(n); }
  }, { history: false });
  growSession.made = made;
  return { changed, vanished };
}

/** Closes the Grow / shrink panel: keep (one undo step; new layers get selected) or cancel (back to how it was). */
export function growFinish(keep: boolean): void {
  const g = growSession;
  growSession = null;
  setUi({ growOpen: null });
  if (!g) return;
  if (!keep) { undo(); return; }
  if (g.made.length) setUi({ selectedIds: g.made, selectedId: g.made[g.made.length - 1], selectedPoints: [], selectedKeys: [] });
}


/**
 * Outline stroke: turns the stroke of the selected paths into a filled, editable shape (as the
 * stroke looks at the playhead: width, width profile, line ends and corners). A layer that also
 * has a fill keeps it, and the outline becomes a new layer above it.
 */
export function outlineStrokeSelection(): void {
  const st = getState();
  if (!st.selectedIds.length) { showToast('Select a path with a stroke.'); return; }
  const made: string[] = [];
  edit((p) => {
    const seen = new Set<string>();
    const run = (n: SceneNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n.type === 'group') { [...(n.children ?? [])].forEach(run); return; }
      if (n.type === 'text') return;
      const props = resolveProps(n, st.time);
      if (!paints(props.stroke) || !(props.strokeWidth > 0)) return;
      const copy = structuredClone(n);
      if (!ensureEditablePoints(copy)) return;
      const shape = shapeAt(copy, st.time);
      const res = shape ? outlineStroke(shape, props.strokeWidth, { cap: n.strokeStyle?.cap ?? DEFAULT_CAP, join: n.strokeStyle?.join ?? DEFAULT_JOIN }, n.widthProfile) : null;
      const list = siblingList(p.nodes, n.id);
      if (!res || !list) return;
      const keepFill = paints(props.fill);
      const out: SceneNode = {
        ...copy,
        id: keepFill ? newId() : n.id,
        name: keepFill ? `${n.name} outline` : n.name,
        type: 'path',
        geom: { points: res.points, closed: true, ...(n.geom.transform ? { transform: n.geom.transform } : {}) },
        base: { ...n.base, fill: props.stroke, fillOpacity: 1, stroke: 'none', draw: 1, dashOffset: 0 },
        tracks: Object.fromEntries(Object.entries(n.tracks).filter(([k]) => ['x', 'y', 'rotation', 'scale', 'opacity'].includes(k))),
      };
      if (n.tracks.stroke) out.tracks.fill = n.tracks.stroke;
      delete out.strokeStyle;
      delete out.widthProfile;
      if (keepFill) { delete out.effects; delete out.mask; }
      const i = list.findIndex((x) => x.id === n.id);
      if (keepFill) {
        // The original keeps its fill and loses its stroke.
        n.base.stroke = 'none';
        delete n.tracks.stroke;
        delete n.widthProfile;
        list.splice(i + 1, 0, out);
      } else list.splice(i, 1, out);
      made.push(out.id);
    };
    for (const id of st.selectedIds) { const n = findNode(p.nodes, id); if (n) run(n); }
  });
  if (!made.length) { showToast('Nothing to outline: the selected layers have no visible stroke.'); return; }
  setUi({ selectedIds: made, selectedId: made[made.length - 1], selectedPoints: [], selectedKeys: [] });
  showToast(made.length > 1 ? `${made.length} strokes turned into shapes.` : 'Stroke turned into a shape.');
}

/**
 * Separate parts: each selected shape made of several pieces (an imported icon, a shape-builder
 * result) becomes one layer per piece, at its place in the layer list. Holes stay with the piece
 * they are in; a piece of one part becomes a shape whose points can be edited. Everything else
 * (look, animation, pivot) is copied to every piece, so nothing changes on screen.
 */
export function separatePartsSelection(): void {
  const st = getState();
  const made: string[] = [];
  let animated = false;
  edit((p) => {
    for (const id of st.selectedIds) {
      const n = findNode(p.nodes, id);
      if (!n || n.type !== 'path' || n.geom.points || !n.geom.d) continue;
      if (n.tracks.pathData?.length || n.tracks.shape?.length || n.geom.dFrames) { animated = true; continue; }
      const pieces = splitPieces(n.geom.d);
      const list = siblingList(p.nodes, n.id);
      if (pieces.length < 2 || !list) continue;
      const layers = pieces.map((d, i): SceneNode => {
        const c = structuredClone(n);
        c.id = i === 0 ? n.id : newId();
        c.name = `${n.name} ${i + 1}`;
        delete c.named;
        const parts = parseSubpaths(d);
        const one = parts?.length === 1 ? parts[0] : null;
        c.geom = { ...(one ? { points: one.points, closed: one.closed } : { d }), ...(n.geom.transform ? { transform: n.geom.transform } : {}) };
        return c;
      });
      list.splice(list.findIndex((x) => x.id === n.id), 1, ...layers);
      made.push(...layers.map((l) => l.id));
    }
  }, { label: 'Separated parts' });
  if (!made.length) { showToast(animated ? 'Shapes with an animated outline can’t be separated.' : 'Nothing to separate: select a shape made of several pieces.'); return; }
  setUi({ selectedIds: made, selectedId: made[made.length - 1], selectedPoints: [], selectedKeys: [] });
}

/**
 * Outline text: the selected texts (or the texts in selected groups) become path layers with
 * the letters' outlines, in their own font, as they sit at the playhead. The layer keeps its id,
 * colours, stroke and animation (not Reveal or Start along a path: there is no text left).
 */
export async function outlineTextSelection(): Promise<void> {
  const st = getState();
  const texts: SceneNode[] = [];
  const seen = new Set<string>();
  const find = (n: SceneNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.type === 'group') (n.children ?? []).forEach(find);
    else if (n.type === 'text' && (n.geom.text ?? '').trim()) texts.push(n);
  };
  for (const id of st.selectedIds) { const n = findNode(st.project.nodes, id); if (n) find(n); }
  if (!texts.length) { showToast('Select a text to outline.'); return; }
  // The font must be loaded, or the letters would be traced in a stand-in.
  const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
  const geoms = new Map<string, SceneNode['geom']>();
  for (const n of texts) {
    const g = n.geom;
    try { await fonts?.load(`${g.fontWeight ?? 400} ${g.fontSize ?? 16}px ${g.fontFamily ?? 'sans-serif'}`, g.text); } catch { /* traced in what the browser has */ }
    const raster = rasterText(n, g.onPath ? lettersAlong(st.project.nodes, n, st.time) : null);
    const geom = raster ? outlineGeom(traceRaster(raster)) : null;
    if (geom) geoms.set(n.id, geom);
  }
  if (!geoms.size) { showToast('Nothing to outline: the text has no letters that can be drawn.'); return; }
  edit((p) => {
    for (const [id, geom] of geoms) {
      const n = findNode(p.nodes, id);
      if (!n || n.type !== 'text') continue;
      n.type = 'path';
      n.geom = { ...geom, ...(n.geom.transform ? { transform: n.geom.transform } : {}) };
      delete n.tracks.reveal;
      delete n.tracks.textStart;
      n.base.reveal = 1;
      delete n.base.textStart;
    }
  });
  const ids = [...geoms.keys()];
  setUi({ selectedIds: ids, selectedId: ids[ids.length - 1], selectedPoints: [], selectedKeys: [] });
  showToast(ids.length > 1 ? `${ids.length} texts turned into shapes.` : 'Text turned into shapes. Its letters can no longer be typed.');
}

/**
 * Cut the selected path at its selected point (Point select): a closed path opens there; an
 * open path splits into two layers.
 */
export function cutPathAtPoint(): void {
  const st = getState();
  const id = st.selectedId;
  const i = st.selectedPoints[0];
  const node = id ? findNode(st.project.nodes, id) : null;
  const shape = node ? shapeAt(node, st.time) : null;
  if (!id || !node || !shape || i === undefined || st.selectedPoints.length !== 1) { showToast('Select one point of a path to cut it there.'); return; }
  const n = shape.points.length;
  if (!shape.closed && (i === 0 || i === n - 1)) { showToast('That is an end of the path already. Pick a point in between.'); return; }
  let second: string | null = null;
  edit((p) => {
    const nd = findNode(p.nodes, id);
    const list = siblingList(p.nodes, id);
    if (!nd || !list || !ensureEditablePoints(nd)) return;
    if (shape.closed) {
      withShapeAt(nd, st.time, (sh) => {
        const at = sh.points[i];
        const a: PathPoint = { ...at }, b: PathPoint = { ...at };
        delete a.in; delete b.out; delete a.radius; delete b.radius;
        sh.points = [a, ...sh.points.slice(i + 1), ...sh.points.slice(0, i), b];
        sh.closed = false;
      });
      return;
    }
    const rest = cloneWithNewIds(nd);
    let tail: PathPoint[] = [];
    withShapeAt(nd, st.time, (sh) => {
      tail = sh.points.slice(i).map((q) => ({ ...q }));
      sh.points = sh.points.slice(0, i + 1).map((q) => ({ ...q }));
      delete sh.points[i].out; delete sh.points[i].radius;
    });
    delete tail[0].in; delete tail[0].radius;
    delete rest.tracks.shape;
    rest.geom = { ...rest.geom, points: tail, closed: false };
    rest.name = `${nd.name} 2`;
    delete rest.widthProfile;
    delete nd.widthProfile;
    list.splice(list.findIndex((x) => x.id === id) + 1, 0, rest);
    second = rest.id;
  });
  setUi({ selectedPoints: [] });
  showToast(shape.closed ? 'The path is open at that point now.' : second ? 'Cut into two paths.' : 'Could not cut this path.');
}

// ---------- Play range ----------

/** Sets the start or end of the play range at the playhead (the other edge defaults to the start / end of the project). */
export function setPlayRangeEdge(edge: 'from' | 'to'): void {
  const s = getState();
  const t = Math.round(s.time * s.project.fps) / s.project.fps;
  const cur = s.playRange ?? { from: 0, to: s.project.duration };
  let next = edge === 'from' ? { from: t, to: cur.to } : { from: cur.from, to: t };
  if (next.to - next.from < 1 / s.project.fps) next = edge === 'from' ? { from: t, to: s.project.duration } : { from: 0, to: t };
  if (next.to - next.from < 1 / s.project.fps) { showToast('Move the playhead first: the play range needs some length.'); return; }
  setUi({ playRange: next });
}

// ---------- Pivot ----------

/**
 * Moves a layer's pivot to `local` (its own coordinates) without moving the layer at the playhead.
 * history false while dragging (after beginGesture).
 */
export function setPivotLocal(id: string, local: { x: number; y: number }, history = true): void {
  const t = getState().time;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    const props = resolveProps(n, t);
    movePivot(n, local, props.rotation, props.scale, props.stretch, props.stretchAngle, props.skew);
  }, { history });
}

/** Moves a layer's pivot to a point given in its parent's coordinates (the Pivot X / Y fields). */
export function setPivotInParent(id: string, at: { x: number; y: number }): void {
  const s = getState();
  const n = findNode(s.project.nodes, id);
  if (!n) return;
  const props = resolveProps(n, s.time);
  setPivotLocal(id, parentToLocal(n, at, props.x, props.y, props.rotation, props.scale, props.stretch, props.stretchAngle, props.skew));
}

/**
 * Optimize, step 1: the safe changes that leave the animation looking the same (one undo step).
 * Returns what was done, or null when there was nothing to do.
 */
export function optimizeAnimation(): OptimizeReport | null {
  const { project, report } = optimizeProject(getState().project);
  if (reportEmpty(report)) return null;
  versionBefore('Optimize');
  edit((p) => { p.nodes = project.nodes; });
  // Selections may point at layers or keys that are gone.
  const st = getState();
  const ids = st.selectedIds.filter((id) => findNode(st.project.nodes, id));
  setUi({ selectedIds: ids, selectedId: st.selectedId && ids.includes(st.selectedId) ? st.selectedId : ids[ids.length - 1] ?? null, selectedPoints: [], selectedKeys: [] });
  return report;
}

/** Applies one optimize suggestion (one undo step). */
export function applySuggestion(s: Suggestion): void {
  if (!s.fix) return;
  edit((p) => s.fix!(p));
  setUi({ selectedPoints: [], selectedKeys: [] });
}

/** Applies several suggestions as one undo step. */
export function applySuggestions(list: Suggestion[]): void {
  edit((p) => { for (const s of list) s.fix?.(p); });
  setUi({ selectedPoints: [], selectedKeys: [] });
}

/** Replaces a colour everywhere (or only in these layers), as one undo step. */
export function replaceColorEverywhere(from: string, to: string, ids?: string[]): number {
  let count = 0;
  edit((p) => { count = replaceColor(p, from, to, ids); });
  if (count) showToast(`Replaced in ${count} ${count === 1 ? 'place' : 'places'}`);
  rememberColor(to);
  return count;
}

/**
 * Closes the selected open paths (joins the last point to the first), in every shape keyframe
 * too. If the two ends sit on the same spot they become one point.
 */
export function closeSelection(): void {
  const st = getState();
  let done = 0;
  const close = (sh: { points: SceneNode['geom']['points'] & object; closed: boolean }) => {
    const pts = sh.points;
    if (pts.length > 2) {
      const a = pts[0], b = pts[pts.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) { if (b.in) a.in = b.in; pts.pop(); }
    }
    sh.closed = true;
  };
  edit((p) => {
    const seen = new Set<string>();
    const run = (n: SceneNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n.type === 'group') { n.children?.forEach(run); return; }
      if (n.type !== 'path' || !n.geom.points || n.geom.points.length < 2) return;
      const keys = n.tracks.shape ?? [];
      const open = !n.geom.closed || keys.some((k) => !(k.value as ShapeValue).closed);
      if (!open) return;
      if (!n.geom.closed) { const sh = { points: n.geom.points, closed: false }; close(sh); n.geom.closed = true; }
      for (const k of keys) { const v = k.value as ShapeValue; if (!v.closed) close(v); }
      delete n.geom.arrow;
      done++;
    };
    for (const id of st.selectedIds) { const n = findNode(p.nodes, id); if (n) run(n); }
  });
  showToast(done ? `Closed ${done} ${done === 1 ? 'shape' : 'shapes'}` : 'Nothing to close: select an open path.');
}

/** Selected layers and every layer inside the selected groups (null when nothing is selected: all). */
function selectionDeep(): string[] | null {
  const s = getState();
  if (!s.selectedIds.length) return null;
  const out: string[] = [];
  for (const id of s.selectedIds) {
    const n = findNode(s.project.nodes, id);
    if (n) walk([n], (m) => { out.push(m.id); });
  }
  return out;
}

/** Heights for lighting in FoxPack, from noise: corners on the same spot get the same height. */
export function generateHeightsForSelection(o: HeightNoise): void {
  const ids = selectionDeep();
  let count = 0;
  edit((p) => { count = generateHeights(p.nodes, ids, o, getState().time); });
  showToast(count ? `Heights set on ${count} points. They show as light and shade in FoxPack.` : 'No path points to set heights on: heights work on paths (convert shapes to paths first).');
}

export function clearHeightsForSelection(): void {
  const ids = selectionDeep();
  edit((p) => { clearHeights(p.nodes, ids); });
}

/** The selected points (and the points of other shapes joined to them) get this height. */
export function setPointHeight(z: number | undefined): void {
  const s = getState();
  if (!s.selectedId || !s.selectedPoints.length) return;
  edit((p) => { setHeights(p.nodes, s.selectedId!, s.selectedPoints, z, s.time); });
}

/** Saves the project, then opens FoxPack (in its own tab, reused) with it placed in the open scene. */
export async function sendToFoxPack(): Promise<void> {
  await saveCurrentToLibrary();
  const id = getState().projectId;
  window.open(`foxpack/?add=${encodeURIComponent(id)}`, 'foxpack');
}

// ---------- Low-poly tool ----------

/** The mesh the Low-poly tool works on: the selected group, or the group of the selected face. */
/** The Low-poly tool's mode: Connect (drag draws a line) ⇄ Move (drag moves points and sides). */
export function toggleLowPolyMode(): void {
  const next = (getState().toolOptions.lpMode ?? 'connect') === 'connect' ? 'move' : 'connect';
  setToolOptions({ lpMode: next });
  showToast(next === 'connect' ? 'Connect: drag from a point or a side to join it' : 'Move: drag points and sides');
}

export function lowPolyTarget(): string | null {
  const s = getState();
  if (!s.selectedId) return null;
  const n = findNode(s.project.nodes, s.selectedId);
  if (!n) return null;
  if (n.type === 'group') return n.id;
  let parent: string | null = null;
  walk(s.project.nodes, (x, _d, par) => { if (x.id === n.id && par?.type === 'group') parent = par.id; });
  return parent;
}

/** Changes the mesh of a group (read at the playhead, changed, written back). history false: part of a drag. */
export function editMesh(groupId: string, fn: (m: Mesh) => Mesh | null, history = true): void {
  const t = getState().time;
  if (findNode(getState().project.nodes, groupId)?.bend) { showToast('This part bends: its triangles are set by the bend. Clear the bend (Properties) to edit them.'); return; }
  edit((p) => {
    const g = findNode(p.nodes, groupId);
    if (!g || g.type !== 'group') return;
    const next = fn(readMesh(g, t));
    if (next) writeMesh(g, recolorMesh(next, g, t), t);
  }, { history });
}

/** Hook for colouring faces from the reference image (set by the canvas; identity without one). */
let recolor: ((m: Mesh, inside: (p: MVec) => MVec) => Mesh) | null = null;
export function setMeshRecolor(fn: typeof recolor): void { recolor = fn; }
function recolorMesh(m: Mesh, g: SceneNode, t: number): Mesh {
  if (!recolor) return m;
  const M = insideMatrix(getState().project.nodes, g.id, t);
  if (!M) return m;
  return recolor(m, (p) => ({ x: M[0] * p.x + M[2] * p.y + M[4], y: M[1] * p.x + M[3] * p.y + M[5] }));
}

/**
 * A closed outline (artboard coordinates) drawn with the Low-poly tool: added to the target mesh
 * (corners near its own join them), or a new mesh group when there is none.
 */
export function lowPolyOutline(art: Vec[], tolArt: number): void {
  const s = getState();
  const o = s.toolOptions;
  const fill = o.lpColor ?? '#4ade80';
  const target = lowPolyTarget();
  if (target) {
    const M = insideMatrix(s.project.nodes, target, s.time);
    if (M) {
      const inv = invert(M), k = Math.sqrt(Math.abs(inv[0] * inv[3] - inv[1] * inv[2])) || 1;
      editMesh(target, (m) => addOutline(m, art.map((p) => apply(inv, p)), fill, tolArt * k));
      return;
    }
  }
  let meshes = 0;
  walk(s.project.nodes, (n) => { if (n.type === 'group' && /^Mesh \d+$/.test(n.name)) meshes++; });
  const g = newMeshGroup(`Mesh ${meshes + 1}`);
  const seamsOn = !s.project.seams;
  const inside = insideGroupOf();
  edit((p) => {
    // Made as a group on the artboard (its inside is the artboard), then put where you are.
    const m = meshFromOutline(art, fill);
    writeMesh(g, recolor ? recolor(m, (q) => q) : m, s.time);
    addInto(p, inside, [g], s.time);
    p.seams = true;
  });
  setUi({ selectedId: g.id, selectedIds: [g.id], selectedKeys: [] });
  if (seamsOn) showToast('New mesh. “Hide seams” is now on (Artboard), so no hairlines show between its triangles.');
}

/** Low-poly: picked faces of a mesh become a part (see core/meshGroup makePart). */
export function makeMeshPart(groupId: string, faceIds: string[], hinge?: MVec): void {
  const t = getState().time;
  let made: ReturnType<typeof makePart> = null;
  let name = 'Part';
  edit((p) => {
    const g = findNode(p.nodes, groupId);
    if (!g || g.type !== 'group') return;
    const n = (g.children ?? []).filter((c) => c.type === 'group' && /^Part \d+$/.test(c.name)).length + 1;
    name = `Part ${n}`;
    made = makePart(g, faceIds, t, name, hinge);
  });
  const m = made as ReturnType<typeof makePart>;
  if (!m) return;
  setUi({ selectedId: m.part.id, selectedIds: [m.part.id], selectedKeys: [] });
  showToast(m.plan.clean
    ? `${name} turns round its one shared corner: it never comes apart. Turn it with the Select tool (R) to pose it.`
    : m.plan.shared.length
      ? `${name} shares ${m.plan.shared.length} corners with the body: it turns round their ${m.plan.cap && m.plan.shared.length > 1 ? 'middle (or the corner you chose)' : 'joint'}, and a joint cap behind it covers the gap when it turns.`
      : `${name} is loose: it turns round its own middle.`);
}

/** Points of other layers on the dragged corner's spot follow it (parts stay joined to the body). */
export function moveJoinedArt(from: MVec, to: MVec, skip: Set<string>): void {
  const t = getState().time;
  edit((p) => { moveJoinedPoints(p.nodes, from, to, t, skip); }, { history: false });
}

// ---------- bending parts ----------

export const isMeshPart = (n: SceneNode | undefined | null) => !!n && n.type === 'group' && (n.meshRole === 'part' || /^Part \d+$/.test(n.name));

/** Sets a part's bend angle at the playhead (starting the bend if needed). */
export function setPartBend(partId: string, angle: number): void {
  const s = getState();
  const t = s.time;
  let note = '';
  edit((p) => {
    let parent: SceneNode | null = null;
    walk(p.nodes, (n, _d, par) => { if (n.id === partId) parent = par ?? null; });
    const part = findNode(p.nodes, partId);
    if (!part || !isMeshPart(part)) return;
    if (!part.bend) {
      if ((part.children ?? []).some((f) => f.tracks.shape?.some((k) => !k.id.startsWith('bend-')))) { note = 'This part’s faces already change shape over time: bending would replace that. Remove those outline keys first.'; return; }
      // The joint: the part's corners on the body's corners (in the part's own coordinates).
      const pm = ownMatrix(part, t), inv = invert(pm);
      const body = parent ? readMesh(parent as SceneNode, t).verts : [];
      const joint: Vec[] = [];
      for (const f of part.children ?? []) {
        for (const q of f.geom.points ?? []) {
          const at = apply(pm, apply(ownMatrix(f, t), q));
          if (body.some((v) => Math.hypot(v.x - at.x, v.y - at.y) < 0.5) && !joint.some((j) => Math.hypot(j.x - q.x, j.y - q.y) < 0.01)) joint.push({ x: q.x, y: q.y });
        }
      }
      if (!joint.length) joint.push(apply(inv, apply(pm, part.anchor)));
      const reach = Math.max(...(part.children ?? []).flatMap((f) => (f.geom.points ?? []).map((q) => jointDistance(q, joint))), 1);
      part.bend = { joint, zone: Math.round(reach * 0.6), keys: [] };
      // Bending closes the joint itself: its caps go.
      if (parent) (parent as SceneNode).children = (parent as SceneNode).children!.filter((c) => !(c.meshRole === 'cap' && c.name === `${part.name} joint cap`));
      if (part.base.rotation || part.tracks.rotation?.length) note = 'Bending replaces turning: the part’s rotation was reset.';
      part.base.rotation = 0; delete part.tracks.rotation;
    }
    const ks = part.bend.keys;
    const k = ks.find((x) => Math.abs(x.time - t) < 1e-4);
    if (k) k.angle = angle; else { ks.push({ time: t, angle, easing: 'easeInOut' }); ks.sort((a, b) => a.time - b.time); }
    if (bakeBend(part) < 0.1 && !note) note = 'At this angle some triangles fold over. Add points across the bend (clear the bend, add them with the Low-poly tool, bend again) or make the Zone larger.';
  });
  if (note) showToast(note);
}

export function setPartBendZone(partId: string, zone: number): void {
  let folded = false;
  edit((p) => { const part = findNode(p.nodes, partId); if (!part?.bend) return; part.bend.zone = Math.max(1, zone); folded = bakeBend(part) < 0.1; });
  if (folded) showToast('With this zone some triangles fold over: make it larger, or add points across the bend.');
}

/** Removes the bend key at the playhead (the last one: the bend ends, the faces go back to rest). */
export function removePartBendKey(partId: string): void {
  const t = getState().time;
  edit((p) => {
    const part = findNode(p.nodes, partId);
    if (!part?.bend) return;
    part.bend.keys = part.bend.keys.filter((k) => Math.abs(k.time - t) >= 1e-4);
    if (!part.bend.keys.length) delete part.bend;
    bakeBend(part);
  });
}

export function clearPartBend(partId: string): void {
  edit((p) => { const part = findNode(p.nodes, partId); if (!part?.bend) return; delete part.bend; bakeBend(part); });
}

// ---------- Shape Pouch ----------

/** Turns the selected group into a pouch (or groups the selected layers into one first). */
/**
 * Extract: the pouch's skin becomes an ordinary layer keyed frame by frame (and a mask for the
 * shapes when the pouch clips them); the pouch is removed. One undo step.
 */
export function extractPouchSkin(groupId: string): void {
  let made: string[] | null = null;
  const use = findNode(getState().project.nodes, groupId)?.pouch?.use;
  edit((p) => { made = extractPouch(p, groupId); });
  const ids = made as string[] | null;
  if (!ids) { showToast('This pouch draws no skin at any moment, so there is nothing to extract.'); return; }
  setUi({ selectedId: ids[0], selectedIds: [ids[0]] });
  showToast(`The skin is now ${use === 'both' ? 'two layers: Pouch skin (drawn) and Pouch mask (clipping the shapes)' : use === 'clip' ? 'a layer, Pouch mask, clipping the shapes' : 'a layer, Pouch skin, behind the shapes'}, keyed frame by frame. The pouch is gone: changing the shapes no longer reshapes it. ⌘Z undoes it.`);
}

export function makePouch(): void {
  const s = getState();
  let n = s.selectedId ? findNode(s.project.nodes, s.selectedId) : null;
  if (!n) { showToast('Select the shapes to wrap (or a group) first.'); return; }
  if (n.type !== 'group' || s.selectedIds.length > 1) {
    groupSelection();
    const g = getState().selectedId;
    n = g ? findNode(getState().project.nodes, g) : null;
    if (!n || n.type !== 'group') return;
  }
  const id = n.id;
  editNode(id, (g) => { g.pouch = { ...POUCH_DEFAULTS }; if (/^Group( \d+)?$/.test(g.name)) g.name = g.name.replace('Group', 'Pouch'); });
  showToast('A pouch wraps the shapes inside it. Shape it under Pouch in Properties; move or animate the shapes and it follows.');
}

export function setPouch(groupId: string, patch: Partial<PouchSettings> | null, history = true): void {
  editNode(groupId, (g) => { if (patch === null) delete g.pouch; else g.pouch = { ...(g.pouch ?? POUCH_DEFAULTS), ...patch }; }, history);
}

/** Inside a pouch: drawn and clipped, but not shaping the skin. */
export function setPouchContent(id: string, on: boolean): void {
  editNode(id, (n) => { if (on) n.pouchContent = true; else delete n.pouchContent; });
}
