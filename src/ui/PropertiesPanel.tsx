import { useStill } from './viewItems';
import { useEffect, useMemo, useRef, useState } from 'react';
import { setJoint } from '../state/pose';
import { setSpring, setSpringy } from '../state/springs';
import { makeSkinEditable, setSkinSoftness, unbindSkin } from '../state/skin';
import { skinOf, skinSettings } from '../core/skin';
import { canBeSpringy, springOf, springSettings } from '../core/springs';
import { liveOn, makeLiveEditable, removeLive, setLiveOff, setLiveRange, setLiveValue } from '../state/liveScripts';
import { liveError, liveScriptOf, liveSettings } from '../core/liveScripts';
import { motionValues } from '../core/motionScripts/index';
import { SettingInputs } from './SettingInputs';
import { constraintsOn, isThrown, makeConstraintEditable, removeConstraint, setConstraint, setConstraintOff, setThrow } from '../state/constraints';
import { constraintTarget, holdSettings, lookAtSettings, pinSettings } from '../core/constraints';
import { bonesOf, ownRotation } from '../core/rig';
import { addFloor, addForcePoint, addWalls, bodyOf, forceOf, makeBodyEditable, makePhysical, physicsOf, removeForce, removePhysical, setBody, setForce, setGuidePhysics, setWorld } from '../state/physics';
import { physicsSettings, physicsStart } from '../core/physics/settings';
import { worldPivot } from '../core/rigSpace';
import { FORCES, MATERIALS, WORLDS, forcePresetOf, materialOf, worldOf } from '../core/physics/presets';
import type { BodySettings, ForceSettings } from '../core/physics/settings';
import { inputView } from '../core/generators';
import { EASINGS } from '../core/easing';
import { ownProps, resolveProps } from '../core/interpolate';
import { findNode, walk, lookupNode } from '../core/tree';
import type { AnimClip, EasingName, MotionLines, PropName, SceneNode, ShapeLook, ShapeValue, BlendMode, LayerShadow, Project } from '../core/types';
import { PROP_LABELS } from '../core/types';
import { hasSize, sizeAnimated } from '../core/size';
import { canMaskDraw } from '../core/widthStroke';
import { usedColors } from '../core/palette';
import { LINE_DEFAULTS, trailBlock } from '../core/smear';
import { clipLoops } from '../core/clips';
import type { SmearPart } from '../core/smearExtract';
import { setPivotInParent, outlineStrokeSelection, outlineTextSelection, simplifySelection, swapFillStroke, ARTBOARD_PRESETS, artboardPreset, setArtboardSize, fitArtboardToContent, setBackground, setSeams, setFps, deleteSelectedKeys, editNode, editShape, maskWithFront, setStrokeStyle, setWidthProfile, releaseMask, removeEffectById, setAutoOrient, setMask, siblingsOf, shapeMotionPath, shiftMorphStart, renameNode, selectEffect, setDuration, setProp, setPropEach, closeSelection, layersKeyRange, addClip, extractSmearPart, cutTime, deleteClip, keepTime, playClip, updateClip, fewerKeys, loopFill, playBackwards, loopPingPong, loopRepeat, loopSeamless, replaceColorEverywhere, setToolOptions, useLineWidthEverywhere, setLayersSpan, setSelectedKeysSpan, setSelectedKeysEasing, toggleKey, toggleKeyMany } from '../state/actions';
import { beginGesture, rememberColor, setCanvasPrefs, useEditor } from '../state/store';
import { openGrow } from './GrowPanel';
import { GradientEditor } from './GradientEditor';
import { ColorInput } from './ColorInput';
import { ColorPicker } from './ColorPicker';
import { WidthProfileEditor } from './WidthProfileEditor';
import { FOXPACK } from '../features';
import { pathCandidates } from '../core/textPath';
import { Icon, ICONS } from './Icon';
import { MoreSections, PanelLayoutReset, Sec } from './PanelSection';
import { CurveEditor } from './CurveEditor';
import { ReferencesSection } from './ReferencesSection';
import { clipRange, liveEffects } from '../core/effects';
import { TEXT_FONTS, textCenter } from '../core/shapes';
import { morphSelectionInto, setPivotToFrame } from './measure';
import { pivotInParent } from '../core/transformGeom';
import { formatStep, sliderRef } from './TabletSlider';
import { keyAt, shapeAt } from '../core/keyframes';
import { pinStatus } from '../core/morph';
import { curvedSegments, hasMotionPath } from '../core/motion';
import { dashKind, dashPreset } from '../core/strokes';
import { getState, setUi, showToast } from '../state/store';
import { HEIGHT_NOISE_DEFAULTS, heightRange } from '../core/heights';
import { extractPouchSkin, makePouch, setPouch, setPouchContent } from '../state/actions';
import { clearHeightsForSelection, generateHeightsForSelection, isMeshPart, setPartBend, setPartBendZone, removePartBendKey, clearPartBend } from '../state/actions';
import { bendAngleAt } from '../core/bend';

type Kind = 'num' | 'pct' | 'deg' | 'color';
interface FieldDef { prop: PropName; short: string; kind: Kind; min?: number; max?: number; /** Grid the tablet slider snaps to, in shown units (default 1). */ step?: number; /** Tooltip on the label (else "Drag to change"). */ tip?: string }

const TRANSFORM: FieldDef[] = [
  { prop: 'x', short: 'X', kind: 'num' },
  { prop: 'y', short: 'Y', kind: 'num' },
  { prop: 'rotation', short: 'R', kind: 'deg' },
  { prop: 'scale', short: 'S', kind: 'pct', min: 0 },
];
/** Squash and stretch (core/stretch.ts). */
const STRETCH: FieldDef[] = [
  { prop: 'stretch', short: 'Stretch', kind: 'pct', min: -80, max: 300, tip: 'Squash (below 0) or stretch (above 0) along the direction. The shape keeps its area: squashed flat, it gets wider. Drag to change' },
  { prop: 'stretchAngle', short: 'Direction', kind: 'deg', tip: 'Which way it stretches: 0° = sideways, 90° = up and down. It stays put when the layer turns. Drag to change' },
];
const SIZE: FieldDef[] = [
  { prop: 'width', short: 'W', kind: 'num', min: 0 },
  { prop: 'height', short: 'H', kind: 'num', min: 0 },
];
const APPEARANCE: FieldDef[] = [
  { prop: 'opacity', short: 'Opacity', kind: 'pct', min: 0, max: 100 },
  { prop: 'fill', short: 'Fill', kind: 'color' },
  { prop: 'fillOpacity', short: 'Fill opacity', kind: 'pct', min: 0, max: 100 },
  { prop: 'stroke', short: 'Stroke', kind: 'color' },
  { prop: 'strokeWidth', short: 'Stroke width', kind: 'num', min: 0, step: 0.25 },
  { prop: 'draw', short: 'Draw', kind: 'pct', min: 0, max: 100 },
  { prop: 'reveal', short: 'Text reveal', kind: 'pct', min: 0, max: 100 },
];

/** Slant (skew) along the layer's own x, round its pivot. */
const SLANT: FieldDef = { prop: 'skew', short: 'Slant', kind: 'deg', min: -80, max: 80, tip: 'Leans the layer over (like italic letters), round its pivot: 0 = upright, ±80° the most. Drag to change' };
const BLUR: FieldDef = { prop: 'blur', short: 'Blur', kind: 'num', min: 0, max: 500, step: 0.5, tip: 'How soft the whole layer is, in px: 0 = sharp. Animate it to bring things into focus. Drag to change' };
const BLEND_CHOICES: [BlendMode | '', string][] = [['', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Colour dodge'], ['color-burn', 'Colour burn'], ['difference', 'Difference']];

/** Shadow and blur: the layer's blur (animatable) and a drop shadow (fixed). */
/** Which optional sections (PanelSection.OPTIONAL_SECTIONS) a layer uses: those always show. */
function optionalInUse(node: SceneNode, project: Project, time: number): Record<string, boolean> {
  let maskOf = false;
  walk(project.nodes, (n) => { if (n.mask?.id === node.id) maskOf = true; });
  return {
    shadow: !!node.shadow || ((ownProps(node, time).blur ?? 0) as number) > 0.01,
    mask: !!node.mask || maskOf,
    smear: !!node.smear,
    physics: !!bodyOf(physicsOf(project), node.id),
    pouch: !!node.pouch,
  };
}

function ShadowSection({ node, time }: { node: SceneNode; time: number }) {
  const blur = (ownProps(node, time).blur ?? 0) as number;
  const sh = node.shadow;
  const set = (patch: Partial<LayerShadow>) => editNode(node.id, (n) => { if (n.shadow) n.shadow = { ...n.shadow, ...patch }; });
  const summary = [blur > 0.01 ? `blur ${Math.round(blur * 10) / 10}` : '', sh ? 'shadow' : ''].filter(Boolean).join(' · ') || 'off';
  return (
    <Sec id="shadow" title="Shadow and blur" summary={summary} optional inUse={!!sh || blur > 0.01}>
      <div className="stack">
        <NumberField node={node} def={BLUR} value={blur} time={time} wide />
        <label className="check" title="A soft shadow under the whole layer; its offset doesn't turn with the layer, so the light stays on one side">
          <input type="checkbox" id="shadow-on" checked={!!sh} onChange={(e) => editNode(node.id, (n) => { if (e.target.checked) n.shadow = { color: '#000000', x: 4, y: 6, blur: 12, opacity: 0.35 }; else delete n.shadow; })} /> Drop shadow
        </label>
        {sh && (
          <>
            <div className="field-row wide">
              <label className="field" htmlFor="shadow-color">
                <span className="field-label">Colour</span>
                <span className="swatch" style={{ background: sh.color }}><ColorInput className="swatch-hit" id="shadow-color" label="Shadow" value={sh.color} onChange={(c) => set({ color: c })} /></span>
                <span className="field-text">{sh.color}</span>
              </label>
            </div>
            <div className="grid-2">
              <SmallNumber id="shadow-x" label="X" value={sh.x} min={-500} max={500} onCommit={(v) => set({ x: v })} />
              <SmallNumber id="shadow-y" label="Y" value={sh.y} min={-500} max={500} onCommit={(v) => set({ y: v })} />
              <SmallNumber id="shadow-blur" label="Softness" value={sh.blur} min={0} max={500} onCommit={(v) => set({ blur: v })} />
              <SmallNumber id="shadow-opacity" label="Opacity %" value={Math.round(sh.opacity * 100)} min={0} max={100} onCommit={(v) => set({ opacity: v / 100 })} />
            </div>
          </>
        )}
      </div>
    </Sec>
  );
}

/** Text along a path: where it starts, in % of the path's length (animatable). */
const TEXT_START: FieldDef = { prop: 'textStart', short: 'Start %', kind: 'num', min: -100, max: 200, tip: 'Where along the path the text sits, in % of its length (0 = its start, 100 = its end). Animate it to slide the text along. Drag to change' };

const num1 = (v: number) => String(Math.round(v * 10) / 10);
/** Widths are on 0.25 steps: two decimals. */
const num2 = (v: number) => String(Math.round(v * 100) / 100);
/** A colour chip with its value, for folded section summaries. */
function Swatch({ color }: { color: string }) {
  return color === 'none' ? <>none</> : <><span className="chip" style={{ background: color }} />{color}</>;
}

/** Which appearance fields a layer type has. */
function appearanceFor(type: SceneNode['type']): FieldDef[] {
  if (type === 'group') return APPEARANCE.filter((d) => d.prop === 'opacity');
  if (type === 'text') return APPEARANCE.filter((d) => d.prop !== 'draw');
  return APPEARANCE.filter((d) => d.prop !== 'reveal');
}

function toDisplay(kind: Kind, v: number): string {
  if (kind === 'pct') return String(Math.round(v * 1000) / 10);
  return String(Math.round(v * 100) / 100);
}
function fromDisplay(kind: Kind, s: string): number | null {
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  return kind === 'pct' ? n / 100 : n;
}
function clamp(def: FieldDef, display: number): number {
  let v = display;
  if (def.min != null) v = Math.max(def.min, v);
  if (def.max != null) v = Math.min(def.max, v);
  return v;
}

function KeyButton(props: { node: SceneNode; prop: PropName; time: number; ids?: string[] }) {
  // A still has no keyframes.
  return useStill() ? null : <KeyToggle {...props} />;
}

function KeyToggle({ node, prop, time, ids }: { node: SceneNode; prop: PropName; time: number; ids?: string[] }) {
  const project = inputView(useEditor().project); // driven tracks: the user's own keys
  const many = ids && ids.length > 1 ? ids.map((id) => lookupNode(project.nodes, id)).filter((n): n is SceneNode => !!n) : [lookupNode(project.nodes, node.id) ?? node];
  const on = many.every((n) => !!keyAt(n.tracks[prop], time));
  const state = on ? 'on' : many.some((n) => n.tracks[prop]?.length) ? 'track' : 'off';
  const label = on ? `Remove ${PROP_LABELS[prop]} keyframe` : `Add ${PROP_LABELS[prop]} keyframe`;
  return (
    <button type="button" className="key-btn" aria-label={label} title={many.length > 1 ? `${label}s (${many.length} layers)` : label} aria-pressed={on} onClick={() => (many.length > 1 ? toggleKeyMany(many.map((n) => n.id), prop) : toggleKey(node.id, prop))}>
      <span className={`diamond ${state}`} />
    </button>
  );
}

/** Current value of a property on several layers (for scrubbing them together). */
function valuesOf(ids: string[], prop: PropName, time: number): { id: string; v: number }[] {
  const nodes = getState().project.nodes;
  return ids.map((id) => { const n = findNode(nodes, id); return { id, v: n ? (ownProps(n, time)[prop] as number) ?? 0 : 0 }; });
}

function NumberField({ node, def, value, time, wide, ids: idsIn, mixed }: { node: SceneNode; def: FieldDef; value: number; time: number; wide?: boolean; ids?: string[]; mixed?: boolean }) {
  const ids = idsIn?.length ? idsIn : [node.id];
  const many = ids.length > 1;
  const shown = mixed ? '' : toDisplay(def.kind, value);
  const [draft, setDraft] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setDraft(shown); }, [shown, focused]);
  const { project } = useEditor();
  const animated = ids.some((id) => (lookupNode(inputView(project).nodes, id)?.tracks[def.prop]?.length ?? 0) > 0);
  const valueRef = useRef(value);
  valueRef.current = value;

  const commit = () => {
    const v = fromDisplay(def.kind, draft);
    if (v == null) return setDraft(shown);
    const display = def.kind === 'pct' ? v * 100 : v;
    const clamped = clamp(def, display);
    const final = def.kind === 'pct' ? clamped / 100 : clamped;
    if (mixed || Math.abs(final - value) > 1e-9) setProp(ids, def.prop, final);
  };
  /** Several layers: each moves by the same amount from where it was. */
  const shiftAll = (from: { id: string; v: number }[], deltaDisplay: number, history: boolean) => {
    setPropEach(from.map(({ id, v }) => {
      const d = clamp(def, (def.kind === 'pct' ? v * 100 : v) + deltaDisplay);
      return { id, value: def.kind === 'pct' ? d / 100 : d };
    }), def.prop, history);
  };

  // Drag the label sideways to scrub the value.
  const onLabelDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    const startX = e.clientX;
    const startDisplay = def.kind === 'pct' ? value * 100 : value;
    const from = many ? valuesOf(ids, def.prop, time) : [];
    let began = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!began && Math.abs(dx) < 2) return;
      if (!began) { beginGesture(); began = true; }
      // Fine fields (Stroke width: 0.25) move by their step per pixel; Shift: 10× as far.
      const q = def.kind === 'pct' ? 1 : Math.min(1, def.step ?? 1);
      const snap = (v: number) => Math.round(v / q) * q;
      const delta = snap(dx * (ev.shiftKey ? 10 : 1) * (def.kind === 'num' || def.kind === 'deg' ? q : 0.5));
      if (many) { shiftAll(from, delta, false); return; }
      const display = clamp(def, snap(startDisplay + delta));
      setProp(node.id, def.prop, def.kind === 'pct' ? display / 100 : display, false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const id = `f-${def.prop}`;
  return (
    <div className={`field-row${wide ? ' wide' : ''}`}>
      <label htmlFor={id} className={`field${animated ? ' animated' : ''}`}>
        <span className="field-label scrub" onPointerDown={onLabelDown} title={def.tip ?? 'Drag to change'}>{def.short}</span>
        <input
          id={id}
          inputMode="decimal"
          value={draft}
          ref={sliderRef({
            get: () => (def.kind === 'pct' ? valueRef.current * 100 : valueRef.current),
            set: (d, history) => {
              const v = def.kind === 'pct' ? clamp(def, d) / 100 : clamp(def, d);
              if (many) {
                // Move every layer by the change of the one shown.
                const cur = def.kind === 'pct' ? valueRef.current * 100 : valueRef.current;
                shiftAll(valuesOf(ids, def.prop, time), clamp(def, d) - cur, history);
              } else setProp(node.id, def.prop, v, history);
              setDraft(toDisplay(def.kind, v)); // the field is focused while the slider is used: show the new value
            },
            perPx: def.kind === 'pct' ? 0.5 : (def.step ?? 1) < 1 ? (def.step ?? 1) * 0.25 : 1,
            step: def.step ?? 1,
            min: def.min,
            max: def.max,
            format: (d) => `${formatStep(d, def.step ?? 1)}${def.kind === 'pct' ? ' %' : def.kind === 'deg' ? '°' : ''}`,
          })}
          placeholder={mixed ? 'Mixed' : undefined}
          title={mixed ? 'The selected layers differ: type a value to set it on all of them, or drag the label to change each one by the same amount' : undefined}
          onFocus={(e) => { setFocused(true); e.target.select(); }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { setFocused(false); commit(); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') { setDraft(shown); (e.target as HTMLInputElement).blur(); }
          }}
        />
        {def.kind === 'pct' && <span className="unit">%</span>}
      </label>
      <KeyButton node={node} prop={def.prop} time={time} ids={ids} />
    </div>
  );
}

function ColorField({ node, def, value, time, ids: idsIn, mixed }: { node: SceneNode; def: FieldDef; value: string; time: number; ids?: string[]; mixed?: boolean }) {
  const ids = idsIn?.length ? idsIn : [node.id];
  const [draft, setDraft] = useState(mixed ? '' : value);
  useEffect(() => setDraft(mixed ? '' : value), [value, mixed]);
  const { recentColors, project } = useEditor();
  const canPick = typeof window !== 'undefined' && 'EyeDropper' in window;
  const apply = (c: string) => { setProp(ids, def.prop, c.toLowerCase()); rememberColor(c); };
  const animated = ids.some((id) => (lookupNode(inputView(project).nodes, id)?.tracks[def.prop]?.length ?? 0) > 0);
  const hex6 = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : /^#[0-9a-f]{3}$/i.test(value) ? '#' + value.slice(1).split('').map((c) => c + c).join('') : '#000000';
  const id = `f-${def.prop}`;
  return (
    <div className="field-row wide">
      <label htmlFor={id} className={`field${animated ? ' animated' : ''}`}>
        <span className="field-label">{def.short}</span>
        <span className={`swatch${mixed ? ' is-mixed' : value === 'none' ? ' is-none' : ''}`} style={mixed || value === 'none' ? undefined : { background: value }} title={mixed ? 'The selected layers have different colours' : undefined}>
          <ColorInput className="swatch-hit" label={def.short} value={mixed ? hex6 : value} onChange={(c) => setProp(ids, def.prop, c)} />
        </span>
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={mixed ? 'Mixed' : undefined}
          onBlur={() => { const v = draft.trim().toLowerCase(); if (v && (mixed || v !== value)) { setProp(ids, def.prop, v); rememberColor(v); } }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </label>
      <KeyButton node={node} prop={def.prop} time={time} ids={ids} />
      <div className="color-extras">
        {canPick && (
          <button
            type="button"
            className="mini-btn"
            title="Pick a colour from anywhere on the screen"
            aria-label={`Pick ${def.short} colour from the screen`}
            onClick={() => { new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper().open().then((r) => apply(r.sRGBHex)).catch(() => { /* cancelled */ }); }}
          >
            <Icon d="M14 6l4 4M12 8l4 4-7.500 7.500H5v-3.500zM15 5l1.500-1.500a2.100 2.100 0 0 1 3 3L18 8" size={14} />
          </button>
        )}
        <button type="button" className="swatch is-none tiny" title="None" aria-label={`${def.short}: none`} onClick={() => setProp(ids, def.prop, 'none')} />
        {recentColors.map((c) => (
          <button key={c} type="button" className="swatch tiny" style={{ background: c }} title={c} aria-label={`${def.short}: ${c}`} onClick={() => apply(c)} />
        ))}
      </div>
    </div>
  );
}

export function PropertiesPanel() {
  const { project, selectedId, selectedIds, time } = useEditor();
  const node = selectedId ? lookupNode(project.nodes, selectedId) : null;
  const others = node ? selectedIds.filter((id) => id !== node.id).map((id) => lookupNode(project.nodes, id)).filter((n): n is SceneNode => !!n) : [];
  if (node && others.length) return <MultiProperties nodes={[node, ...others]} time={time} />;

  if (!node) {
    return (
      <aside className="panel right" aria-label="Properties">
        <div className="panel-title">
          <div className="title">Project</div>
          <div className="sub">Select a layer to edit it</div>
        </div>
        <KeySection />
        <Sec id="p-animation" title="Animation" summary={`${project.duration} s · ${project.fps} fps`}>
          <ProjectDuration duration={project.duration} />
          <LoopTools />
          <CutTools />
          <div className="field-row wide" style={{ marginTop: 8 }}>
            <label className="field" htmlFor="proj-fps">
              <span className="field-label">Frame rate</span>
              <select id="proj-fps" value={project.fps} onChange={(e) => setFps(parseInt(e.target.value, 10))}>
                {[...new Set([12, 15, 24, 25, 30, 50, 60, project.fps])].sort((a, b) => a - b).map((f) => <option key={f} value={f}>{f} fps</option>)}
              </select>
            </label>
          </div>
        </Sec>
        <ClipsSection />
        <ArtboardSection />
        <StyleDefaultsSection />
        <ColorsSection />
        <ReferencesSection />
        <Sec id="p-shortcuts" title="Shortcuts">
          <ul className="shortcuts">
            <li><kbd>⌘K</kbd> search: any tool, action, effect, setting or lesson by name</li>
            <li><kbd>Space</kbd> play / pause</li>
            <li><kbd>←</kbd> <kbd>→</kbd> step one frame</li>
            <li><kbd>⌘Z</kbd> undo, <kbd>⇧⌘Z</kbd> redo</li>
            <li><kbd>⇧</kbd>-click or drag a box to select keyframes</li>
            <li><kbd>⌘A</kbd> select all: layers in Draw, keyframes in Animate</li>
            <li><kbd>⌥⌘C</kbd> <kbd>⌥⌘V</kbd> copy, paste a layer's style</li>
            <li><kbd>⇧H</kbd> <kbd>⇧V</kbd> flip horizontal, vertical</li>
            <li><kbd>⌘C</kbd> <kbd>⌘V</kbd> copy keyframes, paste at playhead</li>
            <li><kbd>⌫</kbd> delete keyframes or layer</li>
            <li><kbd>⌘S</kbd> save project file</li>
            <li><kbd>⌘D</kbd> duplicate layer · <kbd>⇧⌘D</kbd> repeat · <kbd>⌘C</kbd> <kbd>⌘V</kbd> copy, paste layers</li>
            <li><kbd>\</kbd> collapse or expand the timeline</li>
            <li><kbd>F</kbd> full screen</li>
            <li><kbd>J</kbd> Pose tool: drag hands and feet, the limbs follow</li>
            <li><kbd>A</kbd> again: Extend / Shorten a line's end (<kbd>Alt</kbd> switches) · <kbd>E</kbd> Erase</li>
            <li><kbd>1</kbd>–<kbd>9</kbd> draw with that assistant · <kbd>0</kbd> with none</li>
            <li><kbd>Alt</kbd>-drag a layer: move a copy of it · <kbd>Alt</kbd> + arrows: the other way of moving an animated layer (whole animation or this moment)</li>
            <li><kbd>⇧R</kbd> rulers and guides · <kbd>⌘'</kbd> grid · <kbd>O</kbd> onion skin · <kbd>G</kbd> curves</li>
          </ul>
        </Sec>
        <PanelLayoutReset />
      </aside>
    );
  }

  const p = ownProps(node, time);
  const isGroup = node.type === 'group';
  const isShape = node.type === 'path' || node.type === 'rect' || node.type === 'ellipse';
  const strokeOn = p.stroke !== 'none' || !!node.tracks.stroke?.length;
  const fieldsFor = (props: PropName[]) => APPEARANCE.filter((d) => props.includes(d.prop)).map((def) =>
    def.kind === 'color'
      ? <ColorField key={def.prop} node={node} def={def} value={p[def.prop] as string} time={time} />
      : <NumberField key={def.prop} node={node} def={def} value={p[def.prop] as number} time={time} wide />);

  return (
    <aside className="panel right" aria-label="Properties">
      <div className="panel-title">
        <NameField key={node.id} id={node.id} name={node.name} />
        <div className="sub">{node.type[0].toUpperCase() + node.type.slice(1)}</div>
      </div>

      <KeySection />

      {node.type === 'text' && <TextSection key={node.id} node={node} />}

      <Sec id="transform" title="Transform" summary={`${num1(p.x)}, ${num1(p.y)}${p.rotation ? ` · ${num1(p.rotation)}°` : ''}${p.scale !== 1 ? ` · ${Math.round(p.scale * 100)}%` : ''}${p.stretch ? ` · stretch ${Math.round(p.stretch * 100)}%` : ''}`}>
        <div className="grid-2">
          {TRANSFORM.map((def) => <NumberField key={def.prop} node={node} def={def} value={p[def.prop] as number} time={time} />)}
        </div>
        <div className="stack stretch-rows">
          {STRETCH.map((def) => <NumberField key={def.prop} node={node} def={def} value={(p[def.prop] as number | undefined) ?? 0} time={time} wide />)}
          <NumberField node={node} def={SLANT} value={p.skew ?? 0} time={time} wide />
        </div>
        <PivotRow node={node} x={p.x} y={p.y} />
      </Sec>

      {isShape && <ShapeRow node={node} time={time} />}

      {!isGroup && (
        <Sec id="fill" title="Fill" summary={p.fillGradient && p.fill !== 'none' ? <>{p.fillGradient.startsWith('radial') ? 'Radial' : 'Linear'} gradient</> : <Swatch color={p.fill} />}
          actions={<button type="button" className="btn-chip small" title="Swap fill and stroke colours (⇧X)" aria-label="Swap fill and stroke (Shift+X)" onClick={swapFillStroke}>⇄ Stroke</button>}>
          <div className="stack">
            {/* With a gradient showing, its stops are the colours: the plain fill colour is only a fallback. */}
            {fieldsFor(p.fillGradient && p.fill !== 'none' && node.type !== 'text' ? ['fillOpacity'] : ['fill', 'fillOpacity'])}
            {node.type !== 'text' && <GradientEditor node={node} time={time} keyButton={<KeyButton node={node} prop="fillGradient" time={time} />} />}
          </div>
        </Sec>
      )}

      {!isGroup && (
        <Sec id="stroke" title="Stroke" summary={strokeOn ? <><Swatch color={p.stroke} /> · {num2(p.strokeWidth)} px{node.strokeStyle?.dash?.length ? ' · dashed' : ''}</> : 'none'}>
          <div className="stack">
            {fieldsFor(strokeOn ? (node.type === 'text' ? ['stroke', 'strokeWidth'] : ['stroke', 'strokeWidth', 'draw']) : ['stroke'])}
          </div>
          {isShape && strokeOn && <StrokeStyleFields node={node} time={time} width={p.strokeWidth} dashOffset={p.dashOffset ?? 0} />}
        </Sec>
      )}

      <Sec id="opacity" title="Opacity" summary={`${Math.round(p.opacity * 100)}%`}>
        <div className="stack">
          {fieldsFor(['opacity'])}
          <div className="field-row wide">
            <label className="field" htmlFor="f-blend" title="How the layer mixes with what is behind it: Multiply darkens (like ink), Screen lightens (like light), Overlay adds contrast, Difference turns colours round">
              <span className="field-label">Blend</span>
              <select id="f-blend" value={node.blend ?? ''} onChange={(e) => { const v = e.target.value as BlendMode | ''; editNode(node.id, (n) => { if (v) n.blend = v; else delete n.blend; }); }}>
                {BLEND_CHOICES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </label>
            <span className="key-btn" aria-hidden="true" />
          </div>
        </div>
        {isGroup && <p className="note">Colours and drawing are set on the shapes inside the group.</p>}
      </Sec>
      <ShadowSection node={node} time={time} />

      <TimingSection ids={[node.id]} />
      <MotionSection node={node} />
      <MaskSection node={node} />
      <MorphSection />
      <SmearSection node={node} />
      <PhysicsSection node={node} />
      <ForceSection node={node} />
      {FOXPACK && (node.type === 'path' || isGroup) && <HeightsSection nodes={[node]} />}
      {isMeshPart(node) && <BendSection node={node} />}
      {isGroup && <JointSection node={node} />}
      <ConstraintsSection node={node} />
      <SkinSection node={node} />
      <LiveScriptsSection node={node} />
      {isGroup && !forceOf(physicsOf(project), node.id) && <PouchSection node={node} />}
      <PouchMemberRow node={node} />
      <EffectsList node={node} />
      {isGroup && <ColorsSection ids={[node.id]} />}
      <MoreSections ids={['shadow', 'mask', 'smear', ...(forceOf(physicsOf(project), node.id) ? [] : ['physics']), ...(isGroup && !forceOf(physicsOf(project), node.id) ? ['pouch'] : [])]} inUse={optionalInUse(node, project, time)} />
      <PanelLayoutReset />
    </aside>
  );
}

function NameField({ id, name }: { id: string; name: string }) {
  const [v, setV] = useState(name);
  useEffect(() => setV(name), [name]);
  return (
    <input
      className="title-input"
      aria-label="Layer name"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => (v.trim() ? renameNode(id, v) : setV(name))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** Fit to content's margin: remembered on this device. */
const MARGIN_KEY = 'menagori.artboard.fitMargin';
function readMargin(): string {
  try { return localStorage.getItem(MARGIN_KEY) ?? '0'; } catch { return '0'; }
}
function saveMargin(v: string): void {
  try { localStorage.setItem(MARGIN_KEY, String(Math.max(0, parseInt(v, 10) || 0))); } catch { /* private window: just for now */ }
}

/** Artboard size (with presets), keeping the content centred or anchored top-left; background colour; Fit to content. */
function ArtboardSection() {
  const { project } = useEditor();
  const [w, setW] = useState(String(project.width));
  const [h, setH] = useState(String(project.height));
  const [centred, setCentred] = useState(true);
  const [margin, setMargin] = useState(readMargin);
  const hasVisible = project.nodes.some((n) => !n.hidden);
  const [bg, setBg] = useState(project.background);
  useEffect(() => { setW(String(project.width)); setH(String(project.height)); }, [project.width, project.height]);
  useEffect(() => setBg(project.background), [project.background]);
  const commit = (nw = parseInt(w, 10), nh = parseInt(h, 10)) => {
    if (nw >= 16 && nh >= 16 && (nw !== project.width || nh !== project.height)) setArtboardSize(nw, nh, centred);
    else { setW(String(project.width)); setH(String(project.height)); }
  };
  const preset = artboardPreset(project.width, project.height);
  const landscape = preset >= 0 && ARTBOARD_PRESETS[preset].group === 'Paper' && project.width > project.height;
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && (e.target as HTMLInputElement).blur();
  return (
    <Sec id="p-artboard" title="Artboard">
      <div className="field-row wide">
        <label className="field" htmlFor="artboard-preset">
          <span className="field-label">Size</span>
          <select id="artboard-preset" value={preset} title="Paper sizes are at 96 px per inch, so a plot at actual size comes out on that paper; ⇄ Rotate turns them landscape" onChange={(e) => { const pr = ARTBOARD_PRESETS[parseInt(e.target.value, 10)]; if (pr) setArtboardSize(landscape && pr.group === 'Paper' ? pr.h : pr.w, landscape && pr.group === 'Paper' ? pr.w : pr.h, centred); }}>
            <option value={-1}>Custom</option>
            {(['Video and screen', 'Social', 'Paper'] as const).map((grp) => (
              <optgroup key={grp} label={grp}>
                {ARTBOARD_PRESETS.map((pr, i) => (pr.group === grp ? <option key={pr.label} value={i}>{pr.label}{i === preset && landscape ? ' (landscape)' : ''}</option> : null))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <div className="grid-2" style={{ marginTop: 8 }}>
        <label className="field" htmlFor="artboard-w"><span className="field-label">W</span><input id="artboard-w" inputMode="numeric" value={w} onChange={(e) => setW(e.target.value)} onBlur={() => commit()} onKeyDown={enter} /><span className="unit">px</span></label>
        <label className="field" htmlFor="artboard-h"><span className="field-label">H</span><input id="artboard-h" inputMode="numeric" value={h} onChange={(e) => setH(e.target.value)} onBlur={() => commit()} onKeyDown={enter} /><span className="unit">px</span></label>
      </div>
      <div className="artboard-row">
        <label className="check"><input type="checkbox" checked={centred} onChange={(e) => setCentred(e.target.checked)} /> Keep content centred</label>
        <button type="button" className="btn small" style={{ marginLeft: 'auto' }} title="Swap width and height" onClick={() => setArtboardSize(project.height, project.width, centred)}>⇄ Rotate</button>
      </div>
      <div className="artboard-row">
        <label className="field artboard-margin" htmlFor="artboard-margin" title="Room left round the drawing when fitting">
          <span className="field-label">Margin</span>
          <input id="artboard-margin" inputMode="numeric" value={margin} onChange={(e) => setMargin(e.target.value)} onBlur={() => saveMargin(margin)} onKeyDown={enter} />
          <span className="unit">px</span>
        </label>
        <button type="button" className="btn small" style={{ marginLeft: 'auto' }} disabled={!hasVisible} title={hasVisible ? 'Makes the artboard just big enough for your drawing, over the whole animation. Margin adds room around it. ⌘Z puts it back.' : 'Nothing to fit yet'} onClick={() => { saveMargin(margin); fitArtboardToContent(Math.max(0, parseInt(margin, 10) || 0)); }}>⤢ Fit to content</button>
      </div>
      <div className="field-row wide" style={{ marginTop: 8 }}>
        <label className="field" htmlFor="artboard-bg">
          <span className="field-label">Background</span>
          <ColorInput id="artboard-bg-pick" label="Background" value={/^#[0-9a-f]{6}$/i.test(project.background) ? project.background : '#ffffff'} onChange={(c) => setBackground(c)} />
          <input id="artboard-bg" value={bg} onChange={(e) => setBg(e.target.value)} onBlur={() => { if (/^#[0-9a-f]{6}$/i.test(bg.trim())) setBackground(bg.trim().toLowerCase()); else setBg(project.background); }} onKeyDown={enter} />
        </label>
      </div>
      <p className="note">Exports can still leave the background out (Transparent background).</p>
      <label className="check" style={{ marginTop: 8 }} title="Shapes that touch edge to edge (low-poly art, puzzles) show thin lines of background between them. This gives every filled shape without an outline a hairline outline in its own colour, which covers them. In the editor and every export.">
        <input type="checkbox" checked={!!project.seams} onChange={(e) => setSeams(e.target.checked)} /> Hide seams between touching shapes
      </label>
    </Sec>
  );
}

const STRETCH_KEY = 'menagori.ui.stretchKeys';
function ProjectDuration({ duration }: { duration: number }) {
  const [v, setV] = useState(String(duration));
  const [stretch, setStretch] = useState(() => { try { return localStorage.getItem(STRETCH_KEY) === '1'; } catch { return false; } });
  useEffect(() => setV(String(duration)), [duration]);
  const toggle = (on: boolean) => { setStretch(on); try { localStorage.setItem(STRETCH_KEY, on ? '1' : '0'); } catch { /* private mode */ } };
  return (
    <>
      <div className="field-row wide">
        <label className="field" htmlFor="proj-duration">
          <span className="field-label">Length</span>
          <input id="proj-duration" inputMode="decimal" data-min={0.1} data-step={0.1} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = parseFloat(v); if (n > 0 && Math.abs(n - duration) > 1e-9) setDuration(n, stretch); else setV(String(duration)); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
          <span className="unit">s</span>
        </label>
      </div>
      <label className="check" style={{ marginTop: 6 }} title="On: every keyframe moves with the new length, so the whole animation plays faster or slower with the same timing. Off: the keyframes stay; time is added or cut at the end.">
        <input type="checkbox" checked={stretch} onChange={(e) => toggle(e.target.checked)} /> Keys stretch with it
      </label>
    </>
  );
}


/** Named clips: parts of the timeline that play and export as animations of their own. */
function ClipsSection() {
  const { project, playRange } = useEditor();
  const clips = project.clips ?? [];
  const [name, setName] = useState('');
  return (
    <Sec id="p-clips" title="Clips" summary={clips.length ? clips.map((c) => c.name).join(', ') : 'none'}
      info="Name parts of the timeline (idle, jump, wave…). Each plays on its own (▶ or click it above the timeline) and exports as its own animation: one file per clip, or all of them in one SVG that switches between them.">
      {clips.map((c) => <ClipRow key={c.id} clip={c} duration={project.duration} />)}
      <div className="field-row wide" style={{ marginTop: clips.length ? 8 : 0, gap: 6 }}>
        <label className="field" htmlFor="clip-new-name">
          <span className="field-label">Name</span>
          <input id="clip-new-name" value={name} placeholder={`clip ${clips.length + 1}`} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { addClip(name || undefined); setName(''); } }} />
        </label>
        <button type="button" className="btn-chip small" title={playRange ? 'A clip over the play range' : 'A clip from the playhead to the end (or set the [ ] play range first)'} onClick={() => { addClip(name || undefined); setName(''); }}>+ Add clip</button>
      </div>
      <p className="note">{playRange ? `Adds ${playRange.from.toFixed(2)}–${playRange.to.toFixed(2)} s (the play range).` : 'Set the stretch with the [ ] play range in the timeline, then add it.'}</p>
    </Sec>
  );
}

function ClipRow({ clip, duration }: { clip: AnimClip; duration: number }) {
  const [nm, setNm] = useState(clip.name);
  const [from, setFrom] = useState(String(clip.from));
  const [to, setTo] = useState(String(clip.to));
  useEffect(() => setNm(clip.name), [clip.name]);
  useEffect(() => { setFrom(String(Number(clip.from.toFixed(3)))); setTo(String(Number(clip.to.toFixed(3)))); }, [clip.from, clip.to]);
  const commitTime = (which: 'from' | 'to', v: string) => {
    const n = parseFloat(v);
    if (Number.isFinite(n) && n >= 0 && n <= duration) updateClip(clip.id, { [which]: n });
    else { setFrom(String(clip.from)); setTo(String(clip.to)); }
  };
  return (
    <div className="clip-row" style={{ display: 'grid', gridTemplateColumns: '1fr 52px 52px auto', gap: 4, alignItems: 'center', marginBottom: 6 }}>
      <input aria-label="Clip name" value={nm} onChange={(e) => setNm(e.target.value)} onBlur={() => { if (nm.trim() && nm !== clip.name) updateClip(clip.id, { name: nm.trim() }); else setNm(clip.name); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <input aria-label={`${clip.name} starts at (s)`} title="Starts at (s)" inputMode="decimal" data-min={0} value={from} onChange={(e) => setFrom(e.target.value)} onBlur={() => commitTime('from', from)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <input aria-label={`${clip.name} ends at (s)`} title="Ends at (s)" inputMode="decimal" data-min={0} value={to} onChange={(e) => setTo(e.target.value)} onBlur={() => commitTime('to', to)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <span style={{ display: 'inline-flex', gap: 2 }}>
        <button type="button" className="mini-btn" title={`Play ${clip.name}`} aria-label={`Play ${clip.name}`} onClick={() => playClip(clip.id)}>▶</button>
        <button type="button" className={`mini-btn${clipLoops(clip) ? ' on' : ''}`} title={clipLoops(clip) ? 'Loops when exported (click: plays once)' : 'Plays once when exported (click: loops)'} aria-label={`${clip.name}: ${clipLoops(clip) ? 'loops' : 'plays once'}`} aria-pressed={clipLoops(clip)} onClick={() => updateClip(clip.id, { loop: !clipLoops(clip) })}>{clipLoops(clip) ? '↻' : '→'}</button>
        <button type="button" className="mini-btn" title={`Delete ${clip.name}`} aria-label={`Delete ${clip.name}`} onClick={() => deleteClip(clip.id)}><Icon d={ICONS.trash} size={12} /></button>
      </span>
    </div>
  );
}

/** Loop tools for the whole animation. */
function LoopTools() {
  const [times, setTimes] = useState('2');
  return (
    <div className="loop-tools" style={{ marginTop: 10 }}>
      <span className="field-label">Loop</span>
      <div className="btn-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4, alignItems: 'center' }}>
        <button type="button" className="btn-chip small" title="Every moving property gets a keyframe at the end with the value it starts with, so the loop has no jump" onClick={() => loopSeamless(null)}>Make seamless</button>
        <button type="button" className="btn-chip small" title="Plays forwards, then backwards (twice as long)" onClick={loopPingPong}>Ping-pong</button>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <button type="button" className="btn-chip small" title="Plays the whole animation this many times in a row" onClick={() => { const n = Math.round(parseFloat(times)); if (n >= 2) loopRepeat(n); else setTimes('2'); }}>Repeat ×</button>
          <input aria-label="Repeat how many times" inputMode="numeric" value={times} onChange={(e) => setTimes(e.target.value)} style={{ width: 38 }} />
        </span>
      </div>
      <p className="note">Whether the exported file plays once or loops is set when you export.</p>
    </div>
  );
}

/** Cut a stretch of time out, or keep only it (From / To follow the timeline's play range, else the playhead to the end). */
function CutTools() {
  const { playRange, time, project } = useEditor();
  const defFrom = playRange ? playRange.from : time;
  const defTo = playRange ? playRange.to : project.duration;
  const fmt = (v: number) => String(Number(v.toFixed(3)));
  const [from, setFrom] = useState(fmt(defFrom));
  const [to, setTo] = useState(fmt(defTo));
  useEffect(() => { setFrom(fmt(defFrom)); setTo(fmt(defTo)); }, [defFrom, defTo]);
  const a = parseFloat(from), b = parseFloat(to);
  const ok = Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) > 1e-3;
  return (
    <div className="cut-tools" style={{ marginTop: 10 }}>
      <span className="field-label" title="Set a stretch with the [ ] play range in the timeline, or type it here">Cut or trim</span>
      <div className="grid-2" style={{ marginTop: 4 }}>
        <div className="field-row"><label className="field" htmlFor="cut-from"><span className="field-label">From</span><input id="cut-from" inputMode="decimal" data-min={0} value={from} onChange={(e) => setFrom(e.target.value)} /><span className="unit">s</span></label></div>
        <div className="field-row"><label className="field" htmlFor="cut-to"><span className="field-label">To</span><input id="cut-to" inputMode="decimal" data-min={0} value={to} onChange={(e) => setTo(e.target.value)} /><span className="unit">s</span></label></div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        <button type="button" className="btn-chip small" disabled={!ok} title="Removes this stretch: what comes after plays earlier, and the animation gets shorter" onClick={() => cutTime(a, b)}>Cut out</button>
        <button type="button" className="btn-chip small" disabled={!ok} title="Keeps only this stretch: it becomes the whole animation" onClick={() => keepTime(a, b)}>Keep only this</button>
      </div>
      <p className="note">{playRange ? 'From the play range set in the timeline.' : 'Tip: set the stretch with the [ ] play range in the timeline.'} Keyframes are split where the cut falls, so what's left plays exactly as before. ⌘Z undoes any of these.</p>
    </div>
  );
}

/** Timing of the selected layers: how long their animation takes, and loop tools for them. */
function TimingSection({ ids }: { ids: string[] }) {
  useEditor(); // re-read when the project changes
  const range = layersKeyRange(ids);
  const span = range ? range[1] - range[0] : 0;
  const shown = span > 0 ? String(Number(span.toFixed(3))) : '';
  const [v, setV] = useState(shown);
  const [within, setWithin] = useState('0.2');
  useEffect(() => setV(shown), [shown]);
  if (!range) return null;
  return (
    <Sec id="timing" title="Timing" summary={span > 0 ? `${range[0].toFixed(2)}–${range[1].toFixed(2)} s` : `${range[0].toFixed(2)} s`}
      info="How long this animation takes from its first keyframe to its last. Change it to play it faster or slower: the keyframes keep their spacing. You can also drag the edges of its bar in the timeline.">
      {span > 0 && (
        <div className="field-row wide">
          <label className="field" htmlFor="timing-span">
            <span className="field-label">Plays in</span>
            <input id="timing-span" inputMode="decimal" data-min={0.1} data-step={0.1} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = parseFloat(v); if (n > 0 && Math.abs(n - span) > 1e-9) setLayersSpan(ids, n); else setV(shown); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <span className="unit">s</span>
          </label>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        <button type="button" className="btn-chip small" title="Each moving property gets a keyframe at the end of the animation with the value it starts with" onClick={() => loopSeamless(ids)}>Make seamless</button>
        {span > 0 && <button type="button" className="btn-chip small" title="Repeats this animation back to back, from its first to its last keyframe, until the end" onClick={() => loopFill(ids)}>Repeat to the end</button>}
        <button type="button" className="btn-chip small" id="timing-backwards" title="Plays this animation the other way round, in the same time: over the timeline's [ ] range if you set one, else the whole animation. Physics on it becomes ordinary keyframes first." onClick={() => playBackwards(ids)}>Play backwards</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6, alignItems: 'center' }}>
        <button type="button" className="btn-chip small" title="Keeps only the keyframes the motion needs, with curves between them, so it is easier to edit" onClick={() => { const w = parseFloat(within); if (w >= 0) fewerKeys(ids, w); else setWithin('0.2'); }}>Fewer keyframes</button>
        <label className="field" htmlFor="fewer-within" title="How far the motion may change, in pixels (turns, size and fades change alike). 0.2 looks the same; bigger numbers keep fewer keyframes and smooth the motion out more">
          <span className="field-label">within</span>
          <input id="fewer-within" inputMode="decimal" data-min={0} value={within} onChange={(e) => setWithin(e.target.value)} style={{ width: 44 }} />
          <span className="unit">px</span>
        </label>
      </div>
    </Sec>
  );
}

/** Easing and delete for the keyframes selected in the timeline (one or many). */
function KeySection() {
  const { project, selectedKeys, selectedEffect } = useEditor();
  if (!selectedKeys.length) return null;
  const keys = selectedKeys
    .map((r) => ({ r, k: lookupNode(inputView(project).nodes, r.nodeId)?.tracks[r.prop]?.find((x) => x.id === r.keyId) }))
    .filter((x) => x.k);
  if (!keys.length) return null;
  const easings = new Set(keys.map((x) => x.k!.easing));
  const shared = easings.size === 1 ? [...easings][0] : '';
  const one = keys.length === 1 ? keys[0] : null;
  const fxNode = selectedEffect ? lookupNode(project.nodes, selectedEffect.nodeId) : null;
  const fx = fxNode?.effects?.find((c) => c.id === selectedEffect!.effectId);
  const title = fx
    ? `Effect · ${fx.label}`
    : one
      ? `Keyframe · ${PROP_LABELS[one.r.prop]} at ${one.k!.time.toFixed(2)}s`
      : `${keys.length} keyframes selected`;
  const first = keys[0].k!;
  return (
    <section className="section key-section">
      <h2>{title}</h2>
      <div className="field-row wide">
        <label className="field" htmlFor="key-easing">
          <span className="field-label">Easing</span>
          <select id="key-easing" value={shared} onChange={(e) => setSelectedKeysEasing(e.target.value as EasingName)}>
            {!shared && <option value="" disabled>Mixed</option>}
            {EASINGS.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
        </label>
        <button type="button" className="key-btn" aria-label={fx ? 'Remove effect' : one ? 'Delete keyframe' : 'Delete keyframes'} title="Delete (⌫)" onClick={deleteSelectedKeys}><Icon d={ICONS.trash} size={15} /></button>
      </div>
      {!one && <KeysSpan times={keys.map((x) => x.k!.time)} />}
      <CurveEditor easing={shared || first.easing} bezier={first.bezier} />
      <p className="note">
        {fx
          ? 'Drag the bar to move this effect; drag its edges to make it faster or slower. ⌫ removes it.'
          : one
            ? 'Easing shapes the motion from this keyframe to the next one. Drag the handles for a custom curve.'
            : 'The curve applies to all selected keyframes. Drag any keyframe to move them together.'}
      </p>
    </section>
  );
}

/** From the first to the last selected keyframe: change it to stretch or squeeze them. */
function KeysSpan({ times }: { times: number[] }) {
  const span = Math.max(...times) - Math.min(...times);
  const shown = String(Number(span.toFixed(3)));
  const [v, setV] = useState(shown);
  useEffect(() => setV(shown), [shown]);
  if (!(span > 1e-6)) return null;
  return (
    <div className="field-row wide" style={{ marginTop: 6 }}>
      <label className="field" htmlFor="keys-span" title="Time from the first to the last selected keyframe. Change it to make them faster or slower (they keep their spacing, from the first one).">
        <span className="field-label">Span</span>
        <input id="keys-span" inputMode="decimal" data-min={0.1} data-step={0.1} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = parseFloat(v); if (n > 0 && Math.abs(n - span) > 1e-9) setSelectedKeysSpan(n); else setV(shown); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <span className="unit">s</span>
      </label>
    </div>
  );
}

/** Sets the corner radius of every point of a path at once. */
function CornersField({ id, radii }: { id: string; radii: number[] }) {
  const same = radii.every((r) => r === radii[0]);
  const shown = same ? String(radii[0]) : '';
  const [v, setV] = useState(shown);
  useEffect(() => setV(shown), [shown]);
  const commit = () => {
    const n = parseFloat(v);
    if (!Number.isFinite(n) || n < 0) return setV(shown);
    editShape(id, (sh) => {
      for (const p of sh.points) {
        if (p.in || p.out) continue;
        p.radius = n > 0 ? n : undefined;
      }
    });
  };
  return (
    <div className="field-row wide">
      <label className="field" htmlFor="f-corners">
        <span className="field-label">Corners</span>
        <input id="f-corners" inputMode="decimal" data-min={0} data-step={1} placeholder="Mixed" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <span className="unit">px</span>
      </label>
      <span className="key-btn" aria-hidden="true" />
    </div>
  );
}

/** The effects on the selected layer, as in the mockup: click to select, × to remove. */
function EffectsList({ node }: { node: SceneNode }) {
  const { selectedEffect } = useEditor();
  const effects = liveEffects(node);
  if (!effects.length) return null;
  return (
    <Sec id="effects" title="Applied effects">
      <ul className="fx-list">
        {effects.map((c) => {
          const r = clipRange(node, c);
          const on = selectedEffect?.effectId === c.id;
          return (
            <li key={c.id} className={`fx-item${on ? ' on' : ''}`}>
              <button type="button" className="fx-name" onClick={() => selectEffect(node.id, c.id)}>
                <span>{c.label}</span>
                {r && <span className="fx-range">{r[0].toFixed(2)}–{r[1].toFixed(2)}s</span>}
              </button>
              <button type="button" className="mini-btn" aria-label={`Remove ${c.label}`} title="Remove effect" onClick={() => removeEffectById(node.id, c.id)}>
                <Icon d={ICONS.close} size={12} width={2} />
              </button>
            </li>
          );
        })}
      </ul>
    </Sec>
  );
}

/** Text content and typography of a text layer. */
function TextSection({ node }: { node: SceneNode }) {
  const g = node.geom;
  const [text, setText] = useState(g.text ?? '');
  useEffect(() => setText(g.text ?? ''), [g.text]);
  const ref = useRef<HTMLTextAreaElement>(null);

  // The Text tool and double-clicking a text on the canvas jump here.
  useEffect(() => {
    const focus = () => { ref.current?.focus(); ref.current?.select(); };
    window.addEventListener('menagori:edit-text', focus);
    return () => window.removeEventListener('menagori:edit-text', focus);
  }, []);

  const setGeom = (patch: Partial<SceneNode['geom']>) =>
    editNode(node.id, (n) => {
      Object.assign(n.geom, patch);
      n.anchor = textCenter(n.geom);
    });

  const fontValue = TEXT_FONTS.find((f) => f.css === g.fontFamily)?.css ?? TEXT_FONTS[0].css;
  const pathOptions = pathCandidates(useEditor().project.nodes, node.id);
  const anchors: { id: 'start' | 'middle' | 'end'; label: string }[] = [
    { id: 'start', label: 'Left' },
    { id: 'middle', label: 'Centre' },
    { id: 'end', label: 'Right' },
  ];

  return (
    <Sec id="text" title="Text">
      <label className="sr-only" htmlFor="text-content">Text content</label>
      <textarea
        id="text-content"
        ref={ref}
        className="text-input"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))}
        onBlur={() => { if (text !== g.text) setGeom({ text }); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
      />
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="field-row wide">
          <label className="field" htmlFor="text-font">
            <span className="field-label">Font</span>
            <select id="text-font" value={fontValue} onChange={(e) => setGeom({ fontFamily: e.target.value })}>
              {TEXT_FONTS.map((f) => <option key={f.label} value={f.css}>{f.label}</option>)}
            </select>
          </label>
        </div>
        <div className="grid-2">
          <SmallNumber id="text-size" label="Size" value={g.fontSize ?? 16} min={4} max={800} onCommit={(v) => setGeom({ fontSize: v })} />
          <label className="field" htmlFor="text-weight">
            <span className="field-label">Weight</span>
            <select id="text-weight" value={g.fontWeight ?? 400} onChange={(e) => setGeom({ fontWeight: parseInt(e.target.value, 10) })}>
              {[300, 400, 500, 600, 700, 800].map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
          </label>
          <SmallNumber id="text-spacing" label="Spacing" value={g.letterSpacing ?? 0} min={-50} max={200} onCommit={(v) => setGeom({ letterSpacing: v })} />
          <div className="seg" role="group" aria-label="Text alignment">
            {anchors.map((a) => (
              <button key={a.id} type="button" className={(g.textAnchor ?? 'start') === a.id ? 'on' : ''} aria-pressed={(g.textAnchor ?? 'start') === a.id} onClick={() => setGeom({ textAnchor: a.id })}>{a.label}</button>
            ))}
          </div>
        </div>
        <div className="field-row wide">
          <label className="field" htmlFor="text-path" title="Lay the text along the outline of another layer: the letters follow it as it moves and changes shape">
            <span className="field-label">Along</span>
            <select id="text-path" value={g.onPath && pathOptions.some((n) => n.id === g.onPath!.id) ? g.onPath.id : ''}
              onChange={(e) => { const id = e.target.value; editNode(node.id, (n) => { if (id) n.geom.onPath = { id, ...(n.geom.onPath?.flip ? { flip: true } : {}) }; else delete n.geom.onPath; }); }}>
              <option value="">A straight line</option>
              {pathOptions.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </label>
        </div>
        {g.onPath && (
          <>
            <NumberField node={node} def={TEXT_START} value={(ownProps(node, getState().time).textStart ?? 0) as number} time={getState().time} wide />
            <label className="check" title="Put the text on the other side of the path, running the other way">
              <input type="checkbox" checked={!!g.onPath.flip} onChange={(e) => editNode(node.id, (n) => { if (n.geom.onPath) n.geom.onPath = { ...n.geom.onPath, flip: e.target.checked || undefined }; })} /> Other side
            </label>
            <p className="note">The text follows its path: move or reshape the path to move it. Alignment sets which part of the text sits at Start.</p>
          </>
        )}
        {g.revealMode && (
          <div className="field-row wide">
            <label className="field" htmlFor="text-reveal-mode">
              <span className="field-label">Reveal style</span>
              <select id="text-reveal-mode" value={g.revealMode} onChange={(e) => setGeom({ revealMode: e.target.value as 'type' | 'fade' })}>
                <option value="type">Typewriter</option>
                <option value="fade">Letters fade in</option>
              </select>
            </label>
          </div>
        )}
      </div>
      <div className="stack" style={{ marginTop: 8 }}>
        <NumberField node={node} def={APPEARANCE.find((d) => d.prop === 'reveal')!} value={(ownProps(node, getState().time).reveal ?? 1) as number} time={getState().time} wide />
      </div>
      <div className="btn-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        <button type="button" className="btn-chip small" id="outline-text" title="Turn the letters into shapes you can reshape, in this font, as they look at the playhead. The text can no longer be typed; colours and animation stay. Undo brings the text back." onClick={() => void outlineTextSelection()}>Outline text</button>
      </div>
    </Sec>
  );
}

function SmallNumber({ id, label, value, min, max, onCommit }: { id: string; label: string; value: number; min: number; max: number; onCommit: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}</span>
      <input
        id={id}
        inputMode="decimal"
        value={v}
        data-min={min}
        data-step={1}
        data-max={max}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { const n = parseFloat(v); if (Number.isFinite(n)) onCommit(Math.min(max, Math.max(min, n))); else setV(String(value)); }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

/** Shape keyframes: ◇ keys the outline at the playhead; change points at another time to morph. */
function ShapeRow({ node, time }: { node: SceneNode; time: number }) {
  const { selectedKeys } = useEditor();
  const animated = (node.tracks.shape?.length ?? 0) > 0;
  const sel = selectedKeys.length === 1 && selectedKeys[0].nodeId === node.id && selectedKeys[0].prop === 'shape' ? node.tracks.shape?.find((k) => k.id === selectedKeys[0].keyId) : undefined;
  const pins = animated ? pinStatus(node.tracks.shape!.map((k) => k.value as ShapeValue)) : null;
  return (
    <Sec id="shape" title="Shape" summary={(() => { const r = resolveProps(node, time); return hasSize(node) && r.width != null ? `${num1(r.width)} × ${num1(r.height ?? 0)}` : ''; })()}
      info="Width and height grow around the pivot; corners and stroke stay. Key the outline (◇ on Morph) and change points with Point select at another time to morph it, or select two shapes to morph one into the other.">
      {hasSize(node) && (
        <>
          <div className="grid-2" style={{ marginBottom: 4 }}>
            {SIZE.map((def) => <NumberField key={def.prop} node={node} def={def} value={(resolveProps(node, time)[def.prop] as number) ?? 0} time={time} />)}
          </div>
        </>
      )}
      {(() => { const sh = shapeAt(node, time); return sh ? <CornersField id={node.id} radii={sh.points.map((pt) => pt.radius ?? 0)} /> : null; })()}
      {sizeAnimated(node) ? <p className="note">The size is animated: to edit its points or morph it, remove the Width and Height keyframes first.</p> : <div className="field-row wide">
        <div className={`field${animated ? ' animated' : ''}`}>
          <span className="field-label">Morph</span>
          <span className="field-text">{animated ? `${node.tracks.shape!.length} shape keyframes` : 'Not animated'}</span>
        </div>
        <KeyButton node={node} prop="shape" time={time} />
      </div>}
      {sel && node.tracks.shape!.length > 1 && !pins?.active && (
        <div className="field-row wide" style={{ marginTop: 8 }}>
          <div className="field">
            <span className="field-label">Start point</span>
            <span className="field-text">{sel.morphOffset ? (sel.morphOffset > 0 ? `+${sel.morphOffset}` : sel.morphOffset) : 'auto'}</span>
            <button type="button" className="mini-btn" aria-label="Move morph start back" title="If the morph twists, try moving its start point" onClick={() => shiftMorphStart(node.id, sel.id, -1)}>◀</button>
            <button type="button" className="mini-btn" aria-label="Move morph start forward" onClick={() => shiftMorphStart(node.id, sel.id, 1)}>▶</button>
          </div>
          <span className="key-btn" aria-hidden="true" />
        </div>
      )}
      {pins && pins.letters.length > 0 && (
        <p className={`note${pins.problem ? ' warn' : ''}`} role="status">
          {pins.active ? `Morph pins matched: ${pins.letters.join(', ')}` : `Pins ${pins.letters.join(', ')} not used: ${pins.problem}. Automatic matching is used instead.`}
        </p>
      )}
      <div className="sec-row" role="group" aria-label="Shape actions">
        {node.type === 'path' && !!node.geom.points && (!node.geom.closed || !!node.tracks.shape?.some((k) => !(k.value as ShapeValue).closed)) && (
          <button type="button" className="btn-chip small" title="Join the last point to the first, so it can be filled, smeared and merged like any shape" onClick={closeSelection}>Close shape</button>
        )}
        <button type="button" className="btn-chip small" title="Rebuild this path from straight lines and circular arcs only (as tidy as the Pencil's Lines & arcs). For a part of a drawing, or to set how tidy, use the Polish tool's Lines & arcs." onClick={simplifySelection}>Simplify</button>
        <button type="button" className="btn-chip small" disabled={node.base.stroke === 'none' && !node.tracks.stroke?.length} title="Turn the stroke into a filled shape you can edit (as it looks at the playhead)" onClick={outlineStrokeSelection}>Outline stroke</button>
        {node.type !== 'text' && <button type="button" className="btn-chip small" id="grow-shrink" title="Make the outline bigger or smaller all round by a distance: sticker outlines, cut margins, thinner shapes" onClick={(e) => openGrow(e.currentTarget)}>Grow / shrink…</button>}
      </div>
    </Sec>
  );
}

const DASH_LABELS = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted', dashdot: 'Dash-dot', custom: 'Custom' } as const;

/** Dashes, line ends, corners and stroke position. */
function StrokeStyleFields({ node, time, width, dashOffset, multi, ids }: { node: SceneNode; time: number; width: number; dashOffset: number; multi?: boolean; ids?: string[] }) {
  const st = node.strokeStyle ?? {};
  const [forceCustom, setForceCustom] = useState(false);
  const kind = forceCustom && st.dash?.length ? 'custom' : dashKind(st.dash, width);
  const [custom, setCustom] = useState(st.dash?.join(' ') ?? '');
  useEffect(() => setCustom(st.dash?.join(' ') ?? ''), [st.dash]);
  const closed = node.type !== 'path' || !!node.geom.closed || !!node.tracks.shape?.some((k) => (k.value as ShapeValue).closed);
  const noStroke = node.base.stroke === 'none' && !node.tracks.stroke?.length;
  // Width along the line: every selected line (they all get the same profile when it is changed).
  const allNodes = useEditor().project.nodes;
  const targets = multi && ids?.length ? ids : [node.id];
  const profiles = targets.map((tid) => JSON.stringify(lookupNode(allNodes, tid)?.widthProfile ?? []));
  const mixedProfile = profiles.some((p) => p !== profiles[0]);
  const anyProfile = profiles.some((p) => p !== '[]');
  const seg = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void, disabled = false) => (
    <div className="stroke-row">
      <span className="stroke-label">{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} disabled={disabled} onClick={() => set(v)}>{l}</button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="stroke-style">
      <div className="stroke-head">Stroke style{noStroke ? <span className="muted"> · give it a stroke colour to see it</span> : null}</div>
      <div className="stroke-row wp-row">
        <span className="stroke-label">Width{mixedProfile ? <span className="muted"> · Mixed</span> : null}</span>
        <WidthProfileEditor ids={targets} profile={node.widthProfile} width={196} height={52} />
        {anyProfile && <button type="button" className="btn small" style={{ marginLeft: 0 }} title="The same width all along" onClick={() => setWidthProfile(null, targets)}>Uniform</button>}
      </div>
      {mixedProfile && <p className="note">The selected lines have different widths along them; the graph shows the first one, and a change gives them all the same.</p>}
      {anyProfile && <p className="note">Also on the canvas with the Width tool (W). While the width varies, dashes and inside / outside are not used.</p>}
      {!multi && canMaskDraw(node) && (
        <label className="check" style={{ marginTop: 6 }} title="Animated SVG: reveal the finished stroke through a moving mask instead of writing its outline for every frame. Much smaller; the tip is round while it draws.">
          <input type="checkbox" checked={node.widthDraw === 'mask'} onChange={(e) => editNode(node.id, (n) => { if (e.target.checked) n.widthDraw = 'mask'; else delete n.widthDraw; })} /> Light draw-on (much smaller SVG)
        </label>
      )}
      <div className="stroke-row">
        <span className="stroke-label">Dashes</span>
        <select
          id="stroke-dash"
          value={kind}
          onChange={(e) => {
            const k = e.target.value as keyof typeof DASH_LABELS;
            setForceCustom(k === 'custom');
            if (k === 'custom') setStrokeStyle({ dash: st.dash?.length ? st.dash : [Math.max(1, width) * 2, Math.max(1, width) * 2] });
            else setStrokeStyle(dashPreset(k, width));
          }}
        >
          {(Object.keys(DASH_LABELS) as (keyof typeof DASH_LABELS)[]).map((k) => <option key={k} value={k}>{DASH_LABELS[k]}</option>)}
        </select>
      </div>
      {kind === 'custom' && (
        <div className="stroke-row">
          <span className="stroke-label">Pattern</span>
          <input
            id="stroke-dash-custom"
            className="stroke-pattern"
            value={custom}
            placeholder="dash gap dash gap…"
            title="Lengths of dashes and gaps, repeating, e.g. 12 4 2 4"
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => { const v = custom.split(/[\s,]+/).map(Number).filter((x) => Number.isFinite(x) && x >= 0); setStrokeStyle({ dash: v.length ? v : undefined }); }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        </div>
      )}
      {!!st.dash?.length && (
        <div className="stroke-offset">
          <NumberField node={node} def={{ prop: 'dashOffset', short: 'Dash offset', kind: 'num' }} value={dashOffset} time={time} wide ids={ids} />
          <p className="note">Key ◇ the offset and change it later in time for marching ants or flowing lines.</p>
        </div>
      )}
      {seg('Ends', st.cap ?? 'round', [['butt', 'Flat'], ['round', 'Round'], ['square', 'Square']], (v) => setStrokeStyle({ cap: v }))}
      {seg('Corners', st.join ?? 'round', [['miter', 'Sharp'], ['round', 'Round'], ['bevel', 'Bevel']], (v) => setStrokeStyle({ join: v }))}
      {seg('Position', st.align ?? 'center', [['inside', 'Inside'], ['center', 'Centre'], ['outside', 'Outside']], (v) => setStrokeStyle({ align: v }), !closed)}
      {!closed && <p className="note">Inside and outside need a closed shape.</p>}
    </div>
  );
}

/** Motion path: auto-orient, smooth / straight path, and how to bend it. */
function MotionSection({ node }: { node: SceneNode }) {
  const moving = !!(node.tracks.x?.length || node.tracks.y?.length);
  if (!moving) return null;
  const path = hasMotionPath(node);
  const curved = curvedSegments(node).length > 0;
  return (
    <Sec id="motion" title="Motion path">
      <label className="check">
        <input type="checkbox" checked={!!node.autoOrient} onChange={(e) => setAutoOrient(node.id, e.target.checked)} />
        Auto-orient: turn along the path
      </label>
      {path ? (
        <>
          <div className="field-row wide" style={{ marginTop: 8, gap: 6 }}>
            <button type="button" className="btn small" style={{ marginLeft: 0 }} onClick={() => shapeMotionPath(node.id, true)}>Smooth curve</button>
            <button type="button" className="btn small" style={{ marginLeft: 0 }} disabled={!curved} onClick={() => shapeMotionPath(node.id, false)}>Straight lines</button>
          </div>
          <p className="note">On the canvas (Select tool): drag a ◆ to move it, Alt-drag it to pull out curve handles, double-click it to smooth or straighten it, click it to jump to its time.</p>
        </>
      ) : (
        <p className="note">Key X and Y at the same moments (the ◇ next to X keys both) to get a path you can curve.</p>
      )}
    </Sec>
  );
}

/** Masks: show this layer only inside (or outside) another layer of the same group. */
function MaskSection({ node }: { node: SceneNode }) {
  const { project, selectedIds } = useEditor();
  const siblings = siblingsOf(project.nodes, node.id) ?? [];
  if (selectedIds.length === 2) {
    const other = siblings.find((n) => n.id !== node.id && selectedIds.includes(n.id));
    return (
      <Sec id="mask" title="Mask" defaultOpen optional>
        {other ? (
          <>
            <button type="button" className="btn small" style={{ marginLeft: 0 }} onClick={maskWithFront}>Use the front layer as a mask</button>
            <p className="note">The layer in front becomes the mask: the other one shows only inside it.</p>
          </>
        ) : <p className="note">To mask one of these with the other, put both in the same group first.</p>}
      </Sec>
    );
  }
  if (selectedIds.length > 1) {
    return (
      <Sec id="mask" title="Mask" optional>
        <p className="note">Select two layers of the same group to mask one with the other, or one layer to pick its mask.</p>
      </Sec>
    );
  }
  const masked: string[] = [];
  walk(project.nodes, (n) => { if (n.mask?.id === node.id) masked.push(n.name); });
  if (masked.length) {
    return (
      <Sec id="mask" title="Mask" summary={`mask of ${masked.join(', ')}`} defaultOpen>
        <p className="note">This layer is the mask of {masked.join(', ')}. It is not drawn itself; its outline shows dashed while selected. Animate it like any layer for wipes and reveals.</p>
        <button type="button" className="btn small" style={{ marginLeft: 0, marginTop: 6 }} onClick={() => releaseMask(node.id)}>Stop using as mask</button>
      </Sec>
    );
  }
  const options = siblings.filter((n) => n.id !== node.id);
  const current = node.mask?.id ?? '';
  const maskName = node.mask ? options.find((n) => n.id === node.mask!.id)?.name : undefined;
  return (
    <Sec id="mask" title="Mask" summary={node.mask ? `${node.mask.invert ? 'outside' : 'inside'} ${maskName ?? '?'}` : 'none'} defaultOpen={!!node.mask} optional inUse={!!node.mask}>
      {!options.length && !node.mask ? (
        <p className="note">A mask is another layer of the same group. Add or move a shape into this layer's group (it can be drawn in front of this one), then pick it here.</p>
      ) : (
        <>
          <div className="field-row wide">
            <label className="field">
              <span className="field-label">Show only</span>
              <select id="mask-source" value={current} onChange={(e) => setMask(node.id, e.target.value || null, !!node.mask?.invert)}>
                <option value="">everywhere (no mask)</option>
                {options.map((n) => <option key={n.id} value={n.id}>{node.mask?.invert ? 'outside' : 'inside'} {n.name}</option>)}
              </select>
            </label>
          </div>
          {node.mask && (
            <label className="check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={!!node.mask.invert} onChange={(e) => setMask(node.id, node.mask!.id, e.target.checked)} />
              Inverted: show only outside the mask
            </label>
          )}
          {!node.mask && <p className="note">Pick a layer of the same group as a mask, or select two layers and use the front one.</p>}
        </>
      )}
    </Sec>
  );
}

/** Two shapes selected: morph the first into the second. */
function MorphSection() {
  const { selectedIds, project } = useEditor();
  const [dur, setDur] = useState('1');
  if (selectedIds.length !== 2) return null;
  const [a, b] = selectedIds.map((id) => lookupNode(project.nodes, id));
  if (!a || !b || a.type === 'group' || b.type === 'group' || a.type === 'text' || b.type === 'text') return null;
  return (
    <Sec id="morph" title="Morph" summary={`${a.name} → ${b.name}`}>
      <p className="note" style={{ marginTop: 0, marginBottom: 8 }}><strong>{a.name}</strong> turns into <strong>{b.name}</strong>, starting at the playhead. {b.name} is hidden.</p>
      <div className="field-row wide">
        <label className="field" htmlFor="morph-dur">
          <span className="field-label">Duration</span>
          <input id="morph-dur" inputMode="decimal" data-min={0.1} data-step={0.1} value={dur} onChange={(e) => setDur(e.target.value)} />
          <span className="unit">s</span>
        </label>
        <button type="button" className="btn primary small" onClick={() => {
          const err = morphSelectionInto(Math.max(0.05, parseFloat(dur) || 1));
          showToast(err ?? `${a.name} now morphs into ${b.name}.`, err ? 'error' : 'info');
          if (!err) setUi({ selectedId: a.id, expanded: { ...getState().expanded, [a.id]: true } });
        }}>Morph</button>
      </div>
    </Sec>
  );
}

/**
 * Pivot: the point the layer turns and scales around, shown on the artboard (Pivot X / Y), with a
 * picker for the corners, edge middles and centre of the layer. Moving it never moves the layer.
 */
function PivotRow({ node, x, y }: { node: SceneNode; x: number; y: number }) {
  const showPivot = !!useEditor().canvasPrefs.showPivot;
  const at = pivotInParent(node, x, y);
  const [dx, setDx] = useState(String(Math.round(at.x * 10) / 10));
  const [dy, setDy] = useState(String(Math.round(at.y * 10) / 10));
  useEffect(() => { setDx(String(Math.round(at.x * 10) / 10)); setDy(String(Math.round(at.y * 10) / 10)); }, [at.x, at.y]);
  const commit = () => {
    const nx = parseFloat(dx), ny = parseFloat(dy);
    if (Number.isFinite(nx) && Number.isFinite(ny) && (Math.abs(nx - at.x) > 1e-3 || Math.abs(ny - at.y) > 1e-3)) setPivotInParent(node.id, { x: nx, y: ny });
  };
  const spots: [number, number, string][] = [[0, 0, 'top left'], [0.5, 0, 'top'], [1, 0, 'top right'], [0, 0.5, 'left'], [0.5, 0.5, 'centre'], [1, 0.5, 'right'], [0, 1, 'bottom left'], [0.5, 1, 'bottom'], [1, 1, 'bottom right']];
  return (
    <>
    <div className="pivot-row">
      <span className="field-label" title="The point the layer turns and scales around. Type a position or pick a spot; with Show on canvas, drag the ⊕ there. The layer itself does not move.">Pivot</span>
      <label className="field" htmlFor="pivot-x">
        <span className="field-label">X</span>
        <input id="pivot-x" inputMode="decimal" data-step={1} value={dx} onChange={(e) => setDx(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      </label>
      <label className="field" htmlFor="pivot-y">
        <span className="field-label">Y</span>
        <input id="pivot-y" inputMode="decimal" data-step={1} value={dy} onChange={(e) => setDy(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      </label>
      <div className="pivot-grid" role="group" aria-label="Put the pivot at">
        {spots.map(([fx, fy, label]) => (
          <button key={label} type="button" title={`Pivot at the ${label}`} aria-label={`Pivot at the ${label}`} onClick={() => setPivotToFrame(node.id, fx, fy)} />
        ))}
      </div>
    </div>
    <div className="pivot-show">
      <button
        type="button"
        id="pivot-show"
        className={`btn-chip small${showPivot ? ' on' : ''}`}
        aria-pressed={showPivot}
        title={showPivot ? 'The ⊕ shows on the canvas: drag it to move the pivot. Click to hide it, so it cannot be grabbed instead of the layer.' : 'Show the pivot (⊕) on the canvas, to drag it. Hidden, it cannot be grabbed by mistake instead of the layer.'}
        onClick={() => setCanvasPrefs({ showPivot: !showPivot })}
      >
        ⊕ Show on canvas
      </button>
    </div>
    </>
  );
}

/** Physics for several layers: the settings of the first physical one, changed on all of them (or Make physical). */
function MultiPhysics({ nodes, primary }: { nodes: SceneNode[]; primary: SceneNode }) {
  const { project } = useEditor();
  const world = physicsOf(project);
  const shown = (bodyOf(world, primary.id) ? primary : nodes.find((n) => bodyOf(world, n.id))) ?? primary;
  return <PhysicsSection node={shown} />;
}

/**
 * Several layers selected: the settings they share, applied to all of them at once. A field
 * shows "Mixed" when the layers differ; typing sets the value on all, dragging the label (or
 * the tablet slider) changes each by the same amount. Keyframe buttons key them all.
 */
function MultiProperties({ nodes, time }: { nodes: SceneNode[]; time: number }) {
  const { project } = useEditor();
  const primary = nodes[0];
  const supports = (n: SceneNode, prop: PropName) => appearanceFor(n.type).some((d) => d.prop === prop);
  const field = (def: FieldDef, forAll: boolean) => {
    const targets = forAll ? nodes : nodes.filter((n) => supports(n, def.prop));
    if (!targets.length) return null;
    const vals = targets.map((n) => ownProps(n, time)[def.prop]);
    const mixed = vals.some((v) => (typeof v === 'string' && typeof vals[0] === 'string' ? v.toLowerCase() !== vals[0].toLowerCase() : Math.abs((v as number) - (vals[0] as number)) > 1e-9));
    const shown = targets.includes(primary) ? primary : targets[0];
    const ids = targets.map((n) => n.id);
    return def.kind === 'color'
      ? <ColorField key={def.prop} node={shown} def={def} value={vals[0] as string} time={time} ids={ids} mixed={mixed} />
      : <NumberField key={def.prop} node={shown} def={def} value={(targets.includes(primary) ? ownProps(primary, time)[def.prop] : vals[0]) as number} time={time} wide={!forAll} ids={ids} mixed={mixed} />;
  };
  const shapes = nodes.filter((n) => n.type === 'path' || n.type === 'rect' || n.type === 'ellipse');
  const hasPaint = nodes.some((n) => n.type !== 'group');
  return (
    <aside className="panel right" aria-label="Properties">
      <div className="panel-title">
        <div className="title">{nodes.length} layers</div>
        <div className="sub">Changes apply to all of them</div>
      </div>
      <KeySection />
      <Sec id="transform" title="Transform">
        <div className="grid-2">
          {TRANSFORM.filter((d) => d.prop === 'rotation' || d.prop === 'scale').map((d) => field(d, true))}
        </div>
        <p className="note">Move them by dragging or with the arrow keys.</p>
      </Sec>
      <Sec id="appearance" title="Appearance" actions={hasPaint ? <button type="button" className="btn-chip small" title="Swap fill and stroke colours (⇧X)" aria-label="Swap fill and stroke (Shift+X)" onClick={swapFillStroke}>⇄ Fill / stroke</button> : null}>
        <div className="stack">
          {APPEARANCE.map((d) => field(d, false))}
        </div>
        {shapes.length > 0 && <StrokeStyleFields node={shapes.includes(primary) ? primary : shapes[0]} time={time} width={ownProps(shapes[0], time).strokeWidth} dashOffset={ownProps(shapes[0], time).dashOffset ?? 0} multi ids={shapes.map((n) => n.id)} />}
        {!hasPaint && <p className="note">Colours and drawing are set on the shapes inside the groups.</p>}
      </Sec>
      <TimingSection ids={nodes.map((n) => n.id)} />
      <MaskSection node={primary} />
      <MorphSection />
      <MultiPhysics nodes={nodes} primary={primary} />
      {FOXPACK && <HeightsSection nodes={nodes} />}
      <ColorsSection ids={nodes.map((n) => n.id)} />
      <MoreSections ids={['mask', 'physics']} inUse={{ mask: !!primary.mask, physics: nodes.some((n) => !!bodyOf(physicsOf(project), n.id)) }} />
      <PanelLayoutReset />
    </aside>
  );
}

/**
 * The colours in use (the whole project, or the selected layers and what's inside them).
 * Click one to replace it everywhere at once: fills, strokes and keyframes.
 */
function ColorsSection({ ids }: { ids?: string[] }) {
  const { project, recentColors } = useEditor();
  // Only when the layers change (edits keep untouched layers the same objects): with many layers this runs on every render otherwise.
  const idsKey = ids?.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const used = useMemo(() => usedColors(project, ids), [project.nodes, project.background, idsKey]);
  const [picked, setPicked] = useState<string | null>(null);
  const [to, setTo] = useState('#000000');
  const [draft, setDraft] = useState('#000000');
  useEffect(() => { if (picked && !used.some((u) => u.color === picked)) setPicked(null); }, [used, picked]);
  if (!used.length) return null;
  const pick = (c: string) => { setPicked(c === picked ? null : c); setTo(c); setDraft(c); };
  const replace = () => { if (picked && to && to !== picked) { replaceColorEverywhere(picked, to, ids); setPicked(null); } };
  const u = used.find((x) => x.color === picked);
  return (
    <Sec id="colors" title={`Colours${ids ? ' in selection' : ''}`} summary={`${used.length} in use`}>
      <div className="used-colors" role="list" aria-label="Colours in use">
        {used.map((c) => (
          <button key={c.color} type="button" role="listitem" className={`swatch palette-swatch${picked === c.color ? ' on' : ''}`} style={{ background: c.color }}
            title={`${c.color} · used ${c.uses}× on ${c.layers} ${c.layers === 1 ? 'layer' : 'layers'}. Click to replace it everywhere.`}
            aria-label={`${c.color}, used ${c.uses} ${c.uses === 1 ? "time" : "times"}. Replace`} aria-pressed={picked === c.color} onClick={() => pick(c.color)} />
        ))}
      </div>
      {picked && u && (
        <div className="replace-color">
          <span className="swatch" style={{ background: picked }} aria-hidden="true" />
          <span className="muted" aria-hidden="true">→</span>
          <span className="swatch" style={{ background: to }}>
            <ColorInput className="swatch-hit" label="New colour" value={/^#[0-9a-f]{6}/i.test(to) ? to.slice(0, 7) : '#000000'} onChange={(c) => { setTo(c); setDraft(c); }} />
          </span>
          <input className="replace-hex" aria-label="New colour value" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { const v = draft.trim().toLowerCase(); if (/^#([0-9a-f]{3,8})$/.test(v)) setTo(v); else setDraft(to); }} onKeyDown={(e) => { if (e.key === 'Enter') { const v = draft.trim().toLowerCase(); if (/^#([0-9a-f]{3,8})$/.test(v)) setTo(v); (e.target as HTMLInputElement).blur(); } }} />
          <button type="button" className="btn small primary" disabled={to === picked} onClick={replace}>Replace {u.uses > 1 ? `all ${u.uses}` : ''}</button>
          {recentColors.length > 0 && (
            <div className="color-extras" style={{ flexBasis: '100%' }}>
              {recentColors.map((c) => <button key={c} type="button" className="swatch tiny" style={{ background: c }} title={c} aria-label={`New colour: ${c}`} onClick={() => { setTo(c); setDraft(c); }} />)}
            </div>
          )}
        </div>
      )}
    </Sec>
  );
}

/** A colour with its hex value, for settings that are not undo steps (no gesture, no keys). */
function PlainColor({ id, label, value, onChange, title }: { id: string; label: string; value: string; onChange: (hex: string) => void; title?: string }) {
  const { recentColors } = useEditor();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { const v = draft.trim().toLowerCase(); if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(v)) { if (v !== value) { onChange(v); rememberColor(v); } } else setDraft(value); };
  return (
    <div className="field-row wide">
      <label className="field" htmlFor={id} title={title}>
        <span className="field-label">{label}</span>
        <span className="swatch" style={{ background: value }}>
          <ColorPicker className="swatch-hit" label={label} value={value} recent={recentColors} onDragEnd={rememberColor} onChange={(c, live) => { onChange(c.toLowerCase()); if (!live) rememberColor(c); }} />
        </span>
        <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </label>
      <span className="key-btn" aria-hidden="true" />
    </div>
  );
}

const SHAPE_LOOKS: [ShapeLook, string, string][] = [
  ['fill', 'Fill', 'New shapes are filled, with no outline'],
  ['outline', 'Outline', 'New shapes are outlined, with no fill'],
  ['both', 'Both', 'New shapes are filled and outlined'],
];

/**
 * Project → Style defaults: how new lines, shapes and text look in this project. Kept with the
 * project (project.drawing), like the grid; changing them is not an undo step and changes no layer.
 */
function StyleDefaultsSection() {
  const { toolOptions: o } = useEditor();
  return (
    <Sec id="p-style" title="Style defaults" summary={<>{num2(o.lineWidth)} px · <span className="chip" style={{ background: o.lineColor }} /><span className="chip" style={{ background: o.fillColor }} /></>}>
      <p className="note" style={{ marginTop: 0 }}>How new things you draw in this project look. Changing these leaves what is drawn as it is.</p>
      <div className="stack">
        <PlainNumber id="style-width" label="Line width" unit="px" value={o.lineWidth} min={0.25} max={200} step={0.25}
          onChange={(v) => setToolOptions({ lineWidth: Math.round(v * 4) / 4 })}
          title="Every new line gets this width: Pencil, Pen, Line and Arrow, shape outlines, and ⇧X or a stroke colour on a shape without one" />
        <PlainColor id="style-line" label="Line colour" value={o.lineColor} onChange={(c) => setToolOptions({ lineColor: c })} title="Colour of new lines, outlines and text" />
        <PlainColor id="style-fill" label="Fill colour" value={o.fillColor} onChange={(c) => setToolOptions({ fillColor: c })} title="Colour new shapes are filled with" />
        <div className="stroke-row">
          <span className="stroke-label">Shapes</span>
          <div className="seg" role="group" aria-label="New shapes">
            {SHAPE_LOOKS.map(([v, l, tip]) => (
              <button key={v} type="button" className={o.shapeLook === v ? 'on' : ''} aria-pressed={o.shapeLook === v} title={tip} onClick={() => setToolOptions({ shapeLook: v })}>{l}</button>
            ))}
          </div>
        </div>
        <PlainNumber id="style-radius" label="Corner radius" unit="px" value={o.cornerRadius} min={0} max={999} step={0.25}
          onChange={(v) => setToolOptions({ cornerRadius: v })} title="Rounded corners of new rectangles, polygons and stars (0 = sharp)" />
      </div>
      <button type="button" className="btn small" style={{ marginTop: 8 }} onClick={useLineWidthEverywhere}
        title="Gives every line and outline already drawn this width, as it looks on the artboard. Lines with an animated width are left alone. ⌘Z puts it back">
        Use {num2(o.lineWidth)} px on every line
      </button>
    </Sec>
  );
}

/** A small number field for settings that are not animated. */
function PlainNumber({ id, label, value, min, max, step = 1, onChange, title, unit }: { id: string; label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; title?: string; unit?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => { const v = parseFloat(draft); if (Number.isFinite(v)) { const c = Math.min(max, Math.max(min, v)); if (c !== value) onChange(c); else setDraft(String(value)); } else setDraft(String(value)); };
  return (
    <div className="field-row">
      <label className="field" htmlFor={id} title={title}>
        <span className="field-label">{label}</span>
        <input id={id} inputMode="decimal" value={draft} data-min={min} data-max={max} data-step={step} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        {unit && <span className="unit">{unit}</span>}
      </label>
      <span className="key-btn" aria-hidden="true" />
    </div>
  );
}

/**
 * Smear: echoes (fading copies behind the layer, any layer) and a trail drawn out of the
 * outline (closed shapes): streaks that follow the motion, from separate to one blob.
 */
function SmearSection({ node }: { node: SceneNode }) {
  const sm = node.smear ?? {};
  const set = (patch: Partial<NonNullable<SceneNode['smear']>>) => editNode(node.id, (n) => {
    const next = { ...n.smear, ...patch };
    if (!(next.echoes! > 0) && !(next.length! > 0) && !(next.lines?.count! > 0)) delete n.smear; else n.smear = next;
  });
  const { time } = useEditor();
  const block = trailBlock(node, time);
  const canTrail = !block;
  const sep = Math.round((sm.separation ?? 1) * 100);
  const dragging = useRef(false);
  return (
    <Sec id="smear" title="Smear" optional inUse={!!node.smear} summary={[sm.echoes ? `${sm.echoes} echoes` : '', sm.length ? `trail ${sm.length}` : '', sm.lines?.count ? `${sm.lines.count} lines` : ''].filter(Boolean).join(' · ') || 'off'}
      info="Echoes are fading copies behind the layer. A trail draws the shape out backwards along its real motion (moves, turns, morphs, and the groups around it); faster parts get a longer trail, and it only shows while the layer moves. Motion lines are thick lines behind the moving edge, along the way it came: straight for a move, arcs for a turn.">
      <div className="grid-2">
        <PlainNumber id="smear-echoes" label="Echoes" value={sm.echoes ?? 0} min={0} max={8} onChange={(v) => set({ echoes: Math.round(v) })} title="Fading copies that trail behind the layer (0 = none)" />
        {(sm.echoes ?? 0) > 0 && <PlainNumber id="smear-gap" label="Spacing" value={sm.echoGap ?? 2} min={0.5} max={10} step={0.5} onChange={(v) => set({ echoGap: v })} title="Frames between one echo and the next" />}
      </div>
      {(sm.echoes ?? 0) > 0 && <ExtractButton id={node.id} part="echoes" label="Extract echoes as layers" />}
      {canTrail ? (
        <>
          <div className="grid-2" style={{ marginTop: 6 }}>
            <PlainNumber id="smear-length" label="Trail" value={sm.length ?? 0} min={0} max={12} step={0.5} onChange={(v) => set({ length: v })} title="How many frames back the shape is drawn out (0 = none). Faster parts get a longer trail." />
            {(sm.length ?? 0) > 0 && <PlainNumber id="smear-count" label="Streaks" value={sm.count ?? 3} min={0} max={8} onChange={(v) => set({ count: Math.round(v) })} title="How many streaks the trail has (0 = one plain stretch)" />}
          </div>
          {(sm.length ?? 0) > 0 && (sm.count ?? 3) > 0 && <label className="field smear-sep" htmlFor="smear-sep" title="From one continuous blob to separate, pointed streaks">
            <span className="field-label">Blob</span>
            <input id="smear-sep" type="range" min={0} max={100} value={sep} disabled={!(sm.length! > 0) || (sm.count ?? 3) === 0} onPointerUp={() => { dragging.current = false; }} onBlur={() => { dragging.current = false; }} onChange={(e) => { if (!dragging.current) { beginGesture(); dragging.current = true; } editNode(node.id, (n) => { n.smear = { ...n.smear, separation: Number(e.target.value) / 100 }; }, false); }} aria-label="Separation of the streaks" />
            <span className="field-label" style={{ textAlign: 'right' }}>Streaks</span>
          </label>}
          {(sm.length ?? 0) > 0 && <ExtractButton id={node.id} part="trail" label="Extract trail as a layer" />}
        </>
      ) : (
        <div className="note smear-block">
          {block === 'type' && <span>Echoes follow this layer's own animation and everything inside it. Trails are for single shapes.</span>}
          {block === 'open' && <><span>A trail needs a closed shape.</span>{node.geom.points ? <button type="button" className="btn-chip small" onClick={closeSelection}>Close shape</button> : null}</>}
          {block === 'width' && <><span>No trail while the stroke width varies along the line.</span><button type="button" className="btn-chip small" title="Turn the stroke into a filled shape, which can have a trail" onClick={outlineStrokeSelection}>Outline stroke</button><button type="button" className="btn-chip small" onClick={() => setWidthProfile(null, [node.id])}>Uniform width</button></>}
          {block === 'align' && <><span>No trail while the stroke is inside or outside.</span><button type="button" className="btn-chip small" onClick={() => setStrokeStyle({ align: 'center' }, [node.id])}>Centre the stroke</button></>}
          {block === 'parts' && <span>No trail: this path is made of several parts (imported), which can't be smeared yet. Echoes work.</span>}
        </div>
      )}
      <MotionLinesFields node={node} />
    </Sec>
  );
}

/** Turns a smear part into ordinary layers, with the warning that they stop following the shape. */
function ExtractButton({ id, part, label }: { id: string; part: SmearPart; label: string }) {
  const what = part === 'echoes' ? 'the echoes' : part === 'trail' ? 'the trail' : 'the lines';
  return (
    <div className="smear-extract" style={{ marginTop: 6 }}>
      <button type="button" className="btn-chip small" title={`Makes ${what} into layers of their own, keyed frame by frame, to change by hand`} onClick={() => extractSmearPart(id, part)}>{label}</button>
      <p className="note" style={{ marginTop: 4 }}>This removes the link to this shape: the new layers are a copy of what you see now and won’t follow later changes to its animation ({what} here {part === 'trail' ? 'is' : 'are'} turned off). Finish the animation first.</p>
    </div>
  );
}

/** A 0…1 setting as a slider (one undo step per drag). */
function Slider01({ id, label, left, right, value, onChange, title }: { id: string; label: string; left: string; right: string; value: number; onChange: (v: number, commit: boolean) => void; title?: string }) {
  const dragging = useRef(false);
  const end = () => { dragging.current = false; };
  return (
    <label className="field smear-sep" htmlFor={id} title={title}>
      <span className="field-label">{left}</span>
      <input id={id} type="range" min={0} max={100} value={Math.round(value * 100)} aria-label={label} onPointerUp={end} onBlur={end}
        onChange={(e) => { const first = !dragging.current; if (first) { beginGesture(); dragging.current = true; } onChange(Number(e.target.value) / 100, false); }} />
      <span className="field-label" style={{ textAlign: 'right' }}>{right}</span>
    </label>
  );
}

/** Motion lines settings (part of Smear). */
function MotionLinesFields({ node }: { node: SceneNode }) {
  if (node.type !== 'path' && node.type !== 'rect' && node.type !== 'ellipse') return null;
  const ml: MotionLines = node.smear?.lines ?? { count: 0 };
  const on = ml.count > 0;
  const set = (patch: Partial<MotionLines>, history = true) => editNode(node.id, (n) => {
    const lines = { ...(n.smear?.lines ?? { count: 0 }), ...patch };
    const next: NonNullable<SceneNode['smear']> = { ...n.smear, lines };
    if (!(lines.count > 0)) delete next.lines;
    if (!(next.echoes! > 0) && !(next.length! > 0) && !next.lines) delete n.smear; else n.smear = next;
  }, history);
  const D = LINE_DEFAULTS;
  return (
    <div className="motion-lines" style={{ marginTop: 10 }}>
      <div className="grid-2">
        <PlainNumber id="lines-count" label="Lines" value={ml.count} min={0} max={40} onChange={(v) => set({ count: Math.round(v) })} title="Motion lines behind the moving edge (0 = none)" />
        {on && <PlainNumber id="lines-length" label="Length" value={ml.length ?? D.length} min={0.5} max={30} step={0.5} onChange={(v) => set({ length: v })} title="How many frames back the lines reach: faster motion gives longer lines" />}
      </div>
      {on && (
        <>
          <div className="grid-2" style={{ marginTop: 6 }}>
            <PlainNumber id="lines-width" label="Thickness" value={ml.width ?? D.width} min={0.25} max={60} step={0.25} onChange={(v) => set({ width: v })} title="Line thickness" />
            <PlainNumber id="lines-gap" label="Gap" value={ml.gap ?? D.gap} min={0} max={200} onChange={(v) => set({ gap: v })} title="Space between the layer and where the lines start" />
            <PlainNumber id="lines-offset" label="Push out" value={ml.offset ?? D.offset} min={-100} max={200} onChange={(v) => set({ offset: v })} title="Moves the lines out from the outline, sideways: arcs around a spinning wheel, lines wider than the shape" />
            <PlainNumber id="lines-min" label="Shortest" value={ml.min ?? (ml.width ?? D.width)} min={0.5} max={200} onChange={(v) => set({ min: v })} title="Lines shorter than this are not drawn, so slow motion shows no lines" />
          </div>
          <Slider01 id="lines-spread" label="Spread of the lines" left="Bunched" right="Spread" value={ml.spread ?? D.spread} onChange={(v, h) => set({ spread: v }, h)} title="How much of the trailing edge the lines cover" />
          <Slider01 id="lines-jitter" label="Spacing" left="Even" right="Random" value={ml.jitter ?? D.jitter} onChange={(v, h) => set({ jitter: v }, h)} title="How far each line wanders from even spacing" />
          <Slider01 id="lines-vary" label="Lengths" left="Same" right="Varied" value={ml.vary ?? D.vary} onChange={(v, h) => set({ vary: v }, h)} title="How much shorter some lines are than others" />
          <Slider01 id="lines-opacity" label="Opacity" left="Faint" right="Solid" value={ml.opacity ?? D.opacity} onChange={(v, h) => set({ opacity: v }, h)} />
          <div className="field-row wide" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="field-label">Colour</span>
            {ml.color
              ? <>
                  <ColorInput label="Line colour" value={ml.color} onChange={(c) => set({ color: c })} />
                  <button type="button" className="btn-chip small" onClick={() => set({ color: undefined })}>Layer colour</button>
                </>
              : <>
                  <span className="note" style={{ margin: 0 }} title="The layer's fill (or its stroke when it has no fill)">the layer's</span>
                  <button type="button" className="btn-chip small" onClick={() => set({ color: node.base.fill !== 'none' ? node.base.fill : node.base.stroke !== 'none' ? node.base.stroke : '#000000' })}>Own colour</button>
                </>}
            <button type="button" className="btn-chip small" title="Draw a different random layout" onClick={() => set({ seed: (ml.seed ?? D.seed) + 1 })}>Shuffle</button>
          </div>
          <div className="field-row wide" style={{ marginTop: 6, gap: 12 }}>
            <label className="check"><input type="checkbox" checked={(ml.cap ?? 'round') === 'round'} onChange={(e) => set({ cap: e.target.checked ? 'round' : 'butt' })} /> Round ends</label>
            <label className="check"><input type="checkbox" checked={!!ml.front} onChange={(e) => set({ front: e.target.checked })} /> In front</label>
          </div>
          <ExtractButton id={node.id} part="lines" label="Extract lines as layers" />
        </>
      )}
    </div>
  );
}

/** Heights of path points, for low-poly lighting in FoxPack (not drawn in menagori or its SVG). */
function HeightsSection({ nodes }: { nodes: SceneNode[] }) {
  const [o, setO] = useState(HEIGHT_NOISE_DEFAULTS);
  let lo = Infinity, hi = -Infinity, paths = 0;
  walk(nodes, (n) => {
    if (n.type !== 'path') return;
    paths++;
    const r = heightRange(n);
    if (r) { lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]); }
  });
  if (!paths) return null;
  const has = lo <= hi;
  return (
    <Sec id="heights" title="Heights" summary={has ? `${Math.round(lo)} to ${Math.round(hi)}` : 'flat'}
      info="How far each point stands out of the picture. menagori and its SVG ignore heights; in FoxPack, the scene light shades each face by how it turns towards the light, for a low-poly look. Corners that touch get the same height, so faces stay joined. Set one point's height with the Direct selection tool.">
      <div className="grid-2">
        <PlainNumber id="height-scale" label="Size" value={o.scale} min={10} max={2000} step={10} onChange={(v) => setO({ ...o, scale: v })} title="How big the hills and valleys are, in pixels" />
        <PlainNumber id="height-strength" label="Height" value={o.strength} min={0} max={500} step={5} onChange={(v) => setO({ ...o, strength: v })} title="How high the hills are, in pixels" />
        <PlainNumber id="height-seed" label="Variation" value={o.seed} min={1} max={9999} onChange={(v) => setO({ ...o, seed: Math.round(v) })} title="Another number gives other hills" />
      </div>
      <div className="row" style={{ marginTop: 6, gap: 6, display: 'flex' }}>
        <button type="button" className="btn small" style={{ marginLeft: 0 }} onClick={() => generateHeightsForSelection(o)}>Generate heights</button>
        {has && <button type="button" className="btn small" onClick={clearHeightsForSelection}>Make flat</button>}
      </div>
      <p className="note">Applies to {nodes.length > 1 || nodes[0].type === 'group' ? `the ${paths} paths selected` : 'this path'}. Rectangles and ellipses need converting to paths first.</p>
    </Sec>
  );
}

/** Low-poly part: bend at the joint instead of turning (keys at the playhead). */
function BendSection({ node }: { node: SceneNode }) {
  const { time } = useEditor();
  const b = node.bend;
  const angle = b ? Math.round(bendAngleAt(b, time) * 10) / 10 : 0;
  const keyHere = !!b?.keys.some((k) => Math.abs(k.time - time) < 1e-4);
  return (
    <Sec id="bend" title="Bend" summary={b ? `${angle}°${b.keys.length > 1 ? ` · ${b.keys.length} keys` : ''}` : 'off'}
      info="Bending keeps the corners this part shares with the body where they are and turns the rest gradually: the triangles near the joint stretch, so no gap opens (no joint cap needed). Each angle is keyed at the playhead. Use it instead of rotating the part.">
      <div className="grid-2">
        <PlainNumber id="bend-angle" label={keyHere ? '◆ Angle' : 'Angle'} value={angle} min={-360} max={360} step={5} onChange={(v) => setPartBend(node.id, v)} title="Bend angle in degrees, keyed at the playhead" />
        {b && <PlainNumber id="bend-zone" label="Zone" value={b.zone} min={1} max={5000} step={5} onChange={(v) => setPartBendZone(node.id, v)} title="How far from the joint the bend reaches its full angle: small = a sharp knee, large = a soft curve" />}
      </div>
      {b && (
        <div className="row" style={{ marginTop: 6, gap: 6, display: 'flex' }}>
          {keyHere && <button type="button" className="btn small" style={{ marginLeft: 0 }} onClick={() => removePartBendKey(node.id)}>Remove key here</button>}
          <button type="button" className="btn small" style={{ marginLeft: keyHere ? undefined : 0 }} onClick={() => clearPartBend(node.id)}>Clear bend</button>
        </div>
      )}
      <p className="note">{b ? 'Move the playhead and set another angle to animate it. The faces get outline keys from the bend; edit the bend here, not the faces.' : 'Type an angle to bend the part at its joint instead of turning it.'}</p>
    </Sec>
  );
}

/** Shape Pouch: a skin wrapped round the group's shapes (see core/pouch.ts). */
function PouchSection({ node }: { node: SceneNode }) {
  const o = node.pouch;
  const set = (patch: Parameters<typeof setPouch>[1]) => setPouch(node.id, patch);
  if (!o) {
    return (
      <Sec id="pouch" title="Pouch" summary="off" optional info="A pouch wraps one organic skin round the shapes inside the group: it bridges near shapes, stretches as they move and pinches off the ones that go out of reach.">
        <button type="button" className="btn small" style={{ marginLeft: 0 }} onClick={() => { setUi({ selectedId: node.id, selectedIds: [node.id] }); makePouch(); }}>Make this group a pouch</button>
      </Sec>
    );
  }
  const kids = node.children ?? [];
  return (
    <Sec id="pouch" title="Pouch" summary={`${o.mode === 'blob' ? 'blob' : 'polygon'} · ${o.use === 'skin' ? 'skin' : o.use === 'clip' ? 'clip' : 'skin + clip'}`}
      info="One skin round the shapes inside: Tension sets how tightly it wraps (low: hugs each shape with thin tendrils; high: taut like shrink-wrap). Shapes within Reach of the anchor stay in it; as one moves out, its bridge thins and parts at zero width (Let go sets how gradually). The pouch never moves the shapes.">
      <div className="pouch-form">
        <div className="pouch-row">
          <span className="field-label">Shape</span>
          <div className="seg" role="group" aria-label="Pouch shape">
            <button type="button" className={o.mode === 'blob' ? 'on' : ''} aria-pressed={o.mode === 'blob'} title="Smooth curves" onClick={() => set({ mode: 'blob' })}>Blob</button>
            <button type="button" className={o.mode === 'polygon' ? 'on' : ''} aria-pressed={o.mode === 'polygon'} title="Straight sides" onClick={() => set({ mode: 'polygon' })}>Polygon</button>
          </div>
        </div>
        <label className="pouch-row" title="Skin: drawn behind the shapes. Clip: the shapes show only inside it (a shape out of reach is masked out). Both.">
          <span className="field-label">Use as</span>
          <select value={o.use} onChange={(e) => set({ use: e.target.value as typeof o.use })}>
            <option value="skin">Skin behind the shapes</option>
            <option value="clip">Clip the shapes</option>
            <option value="both">Skin and clip</option>
          </select>
        </label>
        <label className="pouch-row" title="The nucleus: Reach is measured from it">
          <span className="field-label">Anchor</span>
          <select value={o.anchor} onChange={(e) => set({ anchor: e.target.value })}>
            <option value="auto">Auto (middle)</option>
            {kids.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <div className="pouch-nums" style={{ marginTop: 8 }}>
        <PlainNumber id="pouch-tension" label="Tension" unit="%" value={Math.round(o.tension * 100)} min={0} max={100} step={5} onChange={(v) => set({ tension: v / 100 })} title="0: hugs each shape with thin tendrils · 100: taut round them all, like shrink-wrap. Fills the dips between shapes; it never pushes the skin out past them." />
        <PlainNumber id="pouch-padding" label="Padding" unit="px" value={o.padding} min={-200} max={500} step={1} onChange={(v) => set({ padding: v })} title="Room between the shapes and the skin (negative: tighter). At 0 the skin touches their outer edges." />
        {o.mode === 'polygon' && <PlainNumber id="pouch-detail" label="Detail" unit="px" value={o.detail} min={0.5} max={200} step={1} onChange={(v) => set({ detail: v })} title="How far a straight side may stray from the smooth outline: bigger = fewer, longer sides" />}
      </div>
      <label className="check pouch-check"><input type="checkbox" checked={o.reach !== null} onChange={(e) => set({ reach: e.target.checked ? 300 : null })} /> Limit the reach</label>
      {o.reach !== null && (
        <div className="pouch-nums" style={{ marginTop: 4 }}>
          <PlainNumber id="pouch-reach" label="Reach" unit="px" value={Math.round(o.reach)} min={0} max={100000} step={10} onChange={(v) => set({ reach: v })} title="Shapes farther than this from the anchor pinch off and detach (or drag the handle on the canvas)" />
          <PlainNumber id="pouch-letgo" label="Let go" unit="px" value={Math.round(o.letGo)} min={0} max={100000} step={5} onChange={(v) => set({ letGo: v })} title="How gradually a shape lets go before Reach: its bridge thins over this distance" />
        </div>
      )}
      <label className="check pouch-check" title="Gaps the skin goes all the way round stay open"><input type="checkbox" checked={o.holes} onChange={(e) => set({ holes: e.target.checked })} /> Keep holes</label>
      {o.use !== 'clip' && (
        <div className="pouch-form" style={{ marginTop: 8 }}>
          <PouchPaint id="pouch-fill" label="Fill" value={o.fill} fallback="#e1f5ee" onChange={(c) => set({ fill: c })} />
          <PouchPaint id="pouch-stroke" label="Outline" value={o.strokeWidth > 0 ? o.stroke : 'none'} fallback="#0f6e56" onChange={(c) => set(c === 'none' ? { stroke: 'none' } : { stroke: c, strokeWidth: o.strokeWidth > 0 ? o.strokeWidth : getState().toolOptions.lineWidth })} />
          {o.stroke !== 'none' && o.strokeWidth > 0 && (
            <div className="pouch-nums"><PlainNumber id="pouch-sw" label="Width" unit="px" value={o.strokeWidth} min={0} max={100} step={0.25} onChange={(v) => set({ strokeWidth: v })} title="Outline width (0 = none)" /></div>
          )}
        </div>
      )}
      <div className="ph-actions">
        <button type="button" className="btn small" title="The skin becomes an ordinary layer, keyed frame by frame, to change by hand (a mask for the shapes when the pouch clips them). The pouch is removed, so the picture stays the same but the shapes no longer reshape it." onClick={() => extractPouchSkin(node.id)}>Extract as layer</button>
        <button type="button" className="btn small" onClick={() => set(null)}>Remove pouch</button>
      </div>
    </Sec>
  );
}

/** A skin colour: swatch (picker), hex, and None. */
function PouchPaint({ id, label, value, fallback, onChange }: { id: string; label: string; value: string; fallback: string; onChange: (c: string) => void }) {
  const none = value === 'none';
  const [draft, setDraft] = useState(none ? '' : value);
  useEffect(() => setDraft(none ? '' : value), [value, none]);
  const hex6 = /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return (
    <div className="pouch-row">
      <label className="field" htmlFor={id}>
        <span className="field-label">{label}</span>
        <span className={`swatch${none ? ' is-none' : ''}`} style={none ? undefined : { background: value }}>
          <ColorInput className="swatch-hit" label={label} value={hex6} onChange={(c) => onChange(c.toLowerCase())} />
        </span>
        <input id={id} value={draft} placeholder="none" onChange={(e) => setDraft(e.target.value)} onBlur={() => { const v = draft.trim().toLowerCase(); if (!v || v === 'none') { if (!none) onChange('none'); } else if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(v)) { if (v !== value) onChange(v); } else setDraft(none ? '' : value); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </label>
      <button type="button" className={`btn-chip small${none ? ' on' : ''}`} aria-pressed={none} title={none ? `No ${label.toLowerCase()} (pick a colour to add one)` : `Remove the ${label.toLowerCase()}`} onClick={() => onChange(none ? fallback : 'none')}>{none ? 'Add' : 'None'}</button>
    </div>
  );
}

/** A layer inside a pouch: does it shape the skin, or is it content only (drawn and clipped)? */
function PouchMemberRow({ node }: { node: SceneNode }) {
  const { project } = useEditor();
  let parent: SceneNode | null = null;
  walk(project.nodes, (n, _d, par) => { if (n.id === node.id) parent = par ?? null; });
  const p = parent as SceneNode | null;
  if (!p?.pouch) return null;
  return (
    <section className="section">
      <label className="check" style={{ display: 'flex', gap: 6 }} title="Off: this layer is drawn (and clipped in Clip mode) but the skin ignores it: a texture or highlight inside the pouch">
        <input type="checkbox" checked={!node.pouchContent} onChange={(e) => setPouchContent(node.id, !e.target.checked)} /> Shapes the pouch “{p.name}”
      </label>
    </section>
  );
}

/** Physics: make a layer physical, its throw and material, the world, floors and walls. */
function PhysicsSection({ node }: { node: SceneNode }) {
  const { project, time, selectedIds } = useEditor();
  const world = physicsOf(project);
  const b = bodyOf(world, node.id);
  const info = 'Physical layers fall, bounce, slide and roll, and hit each other and solid guides (floors and walls). Nothing else collides. The motion is ordinary keyframes, made again whenever you change a setting; your own keys stay underneath.';
  // A force point has its own section.
  if (forceOf(world, node.id)) return null;
  if (!b) {
    const empty = node.type === 'group' && !node.children?.length;
    return (
      <Sec id="physics" title="Physics" summary="off" info={info} optional>
        <div className="ph-actions" style={{ marginTop: 0 }}>
          {!empty && <button type="button" className="btn small" onClick={() => { const sel = getState().selectedIds; void makePhysical(sel.includes(node.id) ? sel : [node.id]); }}
            title="It starts at the playhead: from there physics moves it">Make physical</button>}
          <button type="button" className="btn small" onClick={() => void addForcePoint()}
            title="A point that pushes physical layers away (a burst) or pulls them in. It goes in the middle of the selection, and the selected layers become physical.">Add force point</button>
        </div>
      </Sec>
    );
  }
  // Every selected physical layer changes together (the one shown first).
  const s = physicsSettings(world!);
  const ids = [node.id, ...selectedIds.filter((id) => id !== node.id && s.bodies.some((x) => x.id === id))];
  const set = (patch: Partial<BodySettings>) => setBody(ids, patch);
  const start = b.start === 'time' ? b.at : 0;
  const material = materialOf(b);
  const worldPreset = worldOf(s);
  const solid = (project.guides ?? []).filter((g) => g.solid);
  return (
    <Sec id="physics" title="Physics" summary={b.start === 'hit' ? 'when hit' : b.start === 'never' ? 'obstacle' : `from ${num1(b.at)} s`} info={info}>
      <div className="pouch-form">
        <div className="pouch-row">
          <span className="field-label">Starts</span>
          <div className="seg" role="group" aria-label="When physics starts">
            <button type="button" className={b.start === 'time' ? 'on' : ''} aria-pressed={b.start === 'time'} title="From a moment on, physics moves it. Before that it follows its own keys and pushes physical layers it touches." onClick={() => set({ start: 'time' })}>At a moment</button>
            <button type="button" className={b.start === 'hit' ? 'on' : ''} aria-pressed={b.start === 'hit'} title="It waits where it is at the start until a physical layer hits it (dominoes, bowling pins)." onClick={() => set({ start: 'hit' })}>When hit</button>
            <button type="button" className={b.start === 'never' ? 'on' : ''} aria-pressed={b.start === 'never'} title="A solid obstacle (a ramp, a paddle, a moving platform): it keeps its own animation and pushes physical layers it meets; nothing pushes it." onClick={() => set({ start: 'never' })}>Never</button>
          </div>
        </div>
        <label className="pouch-row" title={material ? `${material.label}: ${material.hint}` : 'Pick what it is made of: bounciness, friction, weight, air drag and squash all at once. Changing any of them makes it Custom.'}>
          <span className="field-label">Material</span>
          <select id="ph-material" value={material?.id ?? ''} onChange={(e) => { const m = MATERIALS.find((x) => x.id === e.target.value); if (m) set({ ...m.set }); }}>
            {!material && <option value="">Custom</option>}
            {MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      </div>
      <div className="pouch-nums" style={{ marginTop: 8 }}>
        {b.start === 'time' && <PlainNumber id="ph-at" label="At" unit="s" value={b.at} min={0} max={project.duration} step={0.1} onChange={(v) => set({ at: v })} title="When physics takes over (the throw starts here)" />}
        {b.start === 'time' && <button type="button" className="btn-chip small" title="Start at the playhead" onClick={() => set({ at: time })}>Playhead</button>}
        {b.start === 'time' && <PlainNumber id="ph-force" label="Force" unit="px/s" value={b.force} min={0} max={20000} step={50} onChange={(v) => set({ force: v })} title="How hard it's thrown, along the arrow on the canvas (drag its tip). 0 = it just drops." />}
        {b.start === 'time' && <PlainNumber id="ph-dir" label="Direction" unit="°" value={b.direction} min={-360} max={360} step={5} onChange={(v) => set({ direction: v })} title="Where it's thrown: 0 = right, −90 = up, 90 = down" />}
        {b.start === 'time' && <PlainNumber id="ph-spin" label="Spin" unit="turns/s" value={b.spin} min={-50} max={50} step={0.25} onChange={(v) => set({ spin: v })} title="Turns per second at the start; negative turns the other way" />}
        <PlainNumber id="ph-bounce" label="Bounciness" unit="%" value={Math.round(b.bounciness * 100)} min={0} max={100} step={5} onChange={(v) => set({ bounciness: v / 100 })} title="0 = lands dead · 100 = bounces back as high as it fell" />
        <PlainNumber id="ph-friction" label="Friction" unit="%" value={Math.round(b.friction * 100)} min={0} max={100} step={5} onChange={(v) => set({ friction: v / 100 })} title="How much it grips when sliding: 0 = ice · 100 = rubber. Grip is what makes things roll." />
        {b.start !== 'never' && <PlainNumber id="ph-weight" label="Weight" value={b.weight} min={0.01} max={100} step={0.5} onChange={(v) => set({ weight: v })} title="Heavier layers push lighter ones further when they collide" />}
        {b.start !== 'never' && <PlainNumber id="ph-drag" label="Air drag" value={b.airDrag} min={0} max={20} step={0.1} onChange={(v) => set({ airDrag: v })} title="Slows it in the air: 0 = none · high = a feather" />}
      </div>
      {b.start === 'never' && <p className="note">An obstacle: it keeps its own animation (a ramp, a paddle, a moving platform) and pushes physical layers it meets.</p>}
      <div className="pouch-nums one" style={{ marginTop: 6 }}>
        {b.start !== 'never' && <PlainNumber id="ph-rest" label="Comes to rest" unit="px/s" value={b.rest} min={0} max={500} step={1} onChange={(v) => set({ rest: v })} title="It stops once it's slower than this, so it doesn't jitter for ever" />}
        {b.start !== 'never' && <PlainNumber id="ph-squash" label="Squash on hits" unit="%" value={Math.round(b.squash * 100)} min={0} max={100} step={5} onChange={(v) => set({ squash: v / 100 })} title="How much it flattens when it lands: 0 = rigid · 100 = jelly (uses Stretch)" />}
        {b.start !== 'never' && <PlainNumber id="ph-sstretch" label="Stretch with speed" unit="%" value={Math.round(b.speedStretch * 100)} min={0} max={200} step={5} onChange={(v) => set({ speedStretch: v / 100 })} title="It stretches along its path when it moves fast (0 = off)" />}
      </div>
      <label className="check pouch-check" title="Off: it only hits floors and walls, and passes through other physical layers"><input type="checkbox" checked={b.hitsOthers} onChange={(e) => set({ hitsOthers: e.target.checked })} /> Hits other layers</label>
      {b.start === 'time' && <label className="check pouch-check" title="It keeps the speed and spin its own animation has when physics takes over (a hand-made throw hands over), plus the Force"><input type="checkbox" checked={b.fromMotion} onChange={(e) => set({ fromMotion: e.target.checked })} /> Start from its motion</label>}
      {b.start !== 'never' && (
        <>
          <label className="check pouch-check" title="From a moment on, a spring pulls it back to where it was when physics took over (its place and turn), and gravity lets go of it: burst, hang, snap back">
            <input id="ph-home-on" type="checkbox" checked={b.home > 0} onChange={(e) => set(e.target.checked ? { home: 0.5, homeAt: time > start + 0.05 ? time : start + 1 } : { home: 0 })} /> Go home
          </label>
          {b.home > 0 && (
            <div className="pouch-nums" style={{ marginTop: 4 }}>
              <PlainNumber id="ph-home-at" label="From" unit="s" value={b.homeAt} min={0} max={project.duration} step={0.1} onChange={(v) => set({ homeAt: v })} title="When it starts going back" />
              <button type="button" className="btn-chip small" title="Go home from the playhead" onClick={() => set({ homeAt: time })}>Playhead</button>
              <PlainNumber id="ph-home" label="Speed" unit="%" value={Math.round(b.home * 100)} min={1} max={100} step={5} onChange={(v) => set({ home: v / 100 })} title="How fast it goes back: 10 = drifts home slowly · 100 = snaps back" />
              <PlainNumber id="ph-home-wobble" label="Wobble" unit="%" value={Math.round(b.homeWobble * 100)} min={0} max={100} step={5} onChange={(v) => set({ homeWobble: v / 100 })} title="0 = settles straight onto its place · 100 = swings past it and back a few times" />
            </div>
          )}
          {b.home > 0 && <label className="check pouch-check" title="The last quarter second eases it onto its place exactly, even if something knocked it on the way"><input type="checkbox" checked={b.homeExact} onChange={(e) => set({ homeExact: e.target.checked })} /> Lands exactly</label>}
        </>
      )}
      {ids.length > 1 && <p className="note">Changes all {ids.length} selected physical layers.</p>}

      <div className="ph-sub">Whole project</div>
      <div className="pouch-form" style={{ marginBottom: 6 }}>
        <label className="pouch-row" title={worldPreset ? `${worldPreset.label}: ${worldPreset.hint}` : 'Pick a world: how strongly and which way things fall. Changing Gravity or Pulls makes it Custom.'}>
          <span className="field-label">World</span>
          <select id="ph-world" value={worldPreset?.id ?? ''} onChange={(e) => { const w = WORLDS.find((x) => x.id === e.target.value); if (w) setWorld({ ...w.set }); }}>
            {!worldPreset && <option value="">Custom</option>}
            {WORLDS.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </label>
      </div>
      <div className="pouch-nums">
        <PlainNumber id="ph-g" label="Gravity" unit="px/s²" value={s.gravity} min={0} max={20000} step={50} onChange={(v) => setWorld({ gravity: v })} title="How strongly things fall (980 ≈ Earth at 100 px per metre; 0 = space)" />
        <PlainNumber id="ph-ga" label="Pulls" unit="°" value={s.gravityAngle} min={-360} max={360} step={5} onChange={(v) => setWorld({ gravityAngle: v })} title="Which way gravity pulls: 90 = down, 0 = right (wind), −90 = up" />
        <PlainNumber id="ph-end" label="Ends at" unit="s" value={world!.to} min={0} max={project.duration} step={0.1} onChange={(v) => setWorld({ to: v })} title="Physics writes keys up to here; afterwards everything holds still" />
      </div>
      <BackwardsField id="ph-backwards" />

      <div className="ph-sub">Floors and walls</div>
      {!solid.length && <p className="note">Nothing to land on: physical layers fall off the artboard. Add a floor, or right-click a ruler guide and make it solid.</p>}
      {solid.map((g) => (
        <div key={g.id} className="ph-guide">
          <span className="ph-guide-name">{g.axis === 'y' ? 'Floor' : 'Wall'} at {g.axis === 'y' ? 'y' : 'x'} {num1(g.pos)}</span>
          <div className="pouch-nums">
            <PlainNumber id={`ph-gb-${g.id}`} label="Bounce" unit="%" value={Math.round((g.bounciness ?? 0) * 100)} min={0} max={100} step={5} onChange={(v) => setGuidePhysics(g.id, { bounciness: v / 100 })} title="0: the layers' own bounciness decides · higher: a trampoline (the larger of the two counts)" />
            <PlainNumber id={`ph-gf-${g.id}`} label="Grip" unit="%" value={Math.round((g.friction ?? 0.6) * 100)} min={0} max={100} step={5} onChange={(v) => setGuidePhysics(g.id, { friction: v / 100 })} title="0 = ice · 100 = rubber (mixed with the layer's friction)" />
          </div>
          <button type="button" className="btn-chip small" title="Make it a plain guide again" onClick={() => setGuidePhysics(g.id, { solid: false })}>Not solid</button>
        </div>
      ))}
      <div className="ph-actions">
        {!solid.some((g) => g.axis === 'y') && <button type="button" className="btn small" onClick={addFloor}>Add a floor</button>}
        {!solid.some((g) => g.axis === 'x') && <button type="button" className="btn small" onClick={addWalls}>Add walls</button>}
      </div>
      <div className="ph-actions">
        <button type="button" className="btn small" title="A point that pushes physical layers away (a burst) or pulls them in, in the middle of the selection" onClick={() => void addForcePoint()}>Add force point</button>
      </div>
      <div className="ph-actions">
        <button type="button" className="btn small" title="Its motion becomes ordinary keyframes to change by hand; it leaves physics" onClick={() => makeBodyEditable(node.id)}>Make editable</button>
        <button type="button" className="btn small" title="It leaves physics and gets its own keys back" onClick={() => removePhysical([node.id])}>Remove physics</button>
      </div>
    </Sec>
  );
}

/**
 * Backwards (the whole physics world): the motion is played in reverse, so the layers end where
 * they were drawn (a burst becomes pieces flying in). With hints for what looks odd backwards.
 */
function BackwardsField({ id }: { id: string }) {
  const { project } = useEditor();
  const world = physicsOf(project);
  if (!world) return null;
  const s = physicsSettings(world);
  const end = Math.min(world.to, project.duration);
  const w0 = physicsStart(s, end);
  // Still moving at the end of the forward run = moving at the start of the reversed one.
  let moving = 0;
  if (s.backwards) {
    for (const b of s.bodies) {
      if (b.start === 'never') continue;
      const n = lookupNode(project.nodes, b.id);
      if (!n) continue;
      const p0 = worldPivot(project.nodes, n, w0 + 1e-3), p1 = worldPivot(project.nodes, n, Math.min(end, w0 + 2 / project.fps));
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1) moving++;
    }
  }
  return (
    <>
      <label className="check pouch-check" title="Plays the physics in reverse: the layers start where physics leaves them and end exactly where you drew them. A burst becomes pieces flying in and coming together.">
        <input id={id} type="checkbox" checked={s.backwards} onChange={(e) => setWorld({ backwards: e.target.checked })} /> Backwards (come together)
      </label>
      {s.backwards && s.gravity > 0 && (
        <p className="note">Backwards looks best without gravity: played in reverse, things leap up off the floor. <button type="button" className="btn-chip small" onClick={() => setWorld({ gravity: 0 })}>Use Space</button></p>
      )}
      {s.backwards && w0 > 1e-3 && <p className="note">Physics starts at {num1(w0)} s: there the layers jump from where they were to where physics leaves them, then fly back.</p>}
      {s.backwards && moving > 0 && <p className="note">{moving === 1 ? 'A layer is' : `${moving} layers are`} still moving at the start, so {moving === 1 ? 'it starts' : 'they start'} in mid-flight: give physics more time (Ends at) or more Air drag.</p>}
    </>
  );
}

/** A force point (an empty group): pushes physical layers away or pulls them in. */
function ForceSection({ node }: { node: SceneNode }) {
  const { project, time } = useEditor();
  const world = physicsOf(project);
  const f = forceOf(world, node.id);
  if (!f || !world) return null;
  const set = (patch: Partial<ForceSettings>) => setForce(node.id, patch);
  const preset = forcePresetOf(f);
  const once = f.when === 'once', pulse = f.when === 'pulse';
  const bodies = physicsSettings(world).bodies.filter((b) => b.start !== 'never');
  const name = (id: string) => lookupNode(project.nodes, id)?.name ?? 'Layer';
  const info = 'A force point pushes physical layers away from it or pulls them in. It is an empty group: move it, give it keyframes or a motion path, and the force moves with it. It is never drawn in exports. Only physical layers feel it.';
  return (
    <Sec id="force" title="Force point" summary={`${preset ? preset.label.toLowerCase() : f.kind}, ${once ? `at ${num1(f.at)} s` : `${num1(f.at)}–${num1(f.until)} s`}`} info={info} defaultOpen>
      <div className="pouch-form">
        <label className="pouch-row" title={preset ? `${preset.label}: ${preset.hint}` : 'Pick a kind of force: push or pull, once or the whole time, strength and reach at once. Changing any of them makes it Custom.'}>
          <span className="field-label">Kind</span>
          <select id="fp-kind" value={preset?.id ?? ''} onChange={(e) => { const k = FORCES.find((x) => x.id === e.target.value); if (k) set({ ...k.set }); }}>
            {!preset && <option value="">Custom</option>}
            {FORCES.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </label>
        <div className="pouch-row">
          <span className="field-label">Does</span>
          <div className="seg" role="group" aria-label="Push or pull">
            <button type="button" className={f.kind === 'push' ? 'on' : ''} aria-pressed={f.kind === 'push'} title="Pushes physical layers away from the point" onClick={() => set({ kind: 'push' })}>Push</button>
            <button type="button" className={f.kind === 'pull' ? 'on' : ''} aria-pressed={f.kind === 'pull'} title="Pulls physical layers in towards the point" onClick={() => set({ kind: 'pull' })}>Pull</button>
          </div>
        </div>
        <div className="pouch-row">
          <span className="field-label">When</span>
          <div className="seg" role="group" aria-label="When it acts">
            <button type="button" className={once ? 'on' : ''} aria-pressed={once} title="One kick at a moment: the layers get a speed and fly on by themselves" onClick={() => set({ when: 'once' })}>Once</button>
            <button type="button" className={pulse ? 'on' : ''} aria-pressed={pulse} title="A kick again and again, every so often, from one moment to another" onClick={() => set({ when: 'pulse' })}>Pulse</button>
            <button type="button" className={f.when === 'steady' ? 'on' : ''} aria-pressed={f.when === 'steady'} title="The whole time from one moment to another (From … To), like gravity towards (or away from) the point" onClick={() => set({ when: 'steady' })}>Steady</button>
          </div>
        </div>
      </div>
      <div className="pouch-nums" style={{ marginTop: 8 }}>
        <PlainNumber id="fp-at" label={once ? 'At' : 'From'} unit="s" value={f.at} min={0} max={project.duration} step={0.1} onChange={(v) => set({ at: v })} title={once ? 'When the kick happens' : pulse ? 'When the first kick happens' : 'When the force starts'} />
        <button type="button" className="btn-chip small" title="Start at the playhead" onClick={() => set({ at: time })}>Playhead</button>
        {!once && <PlainNumber id="fp-until" label="To" unit="s" value={f.until} min={0} max={project.duration} step={0.1} onChange={(v) => set({ until: v })} title={pulse ? 'No more kicks from here on' : 'When the force stops (the layers go on with the speed they have)'} />}
        {pulse && <PlainNumber id="fp-every" label="Every" unit="s" value={f.every} min={0.05} max={60} step={0.1} onChange={(v) => set({ every: v })} title="Time between kicks: short = a fast flutter, long = slow beats" />}
      </div>
      <div className="pouch-nums one" style={{ marginTop: 6 }}>
        <PlainNumber id="fp-strength" label="Strength" unit={once ? 'px/s' : 'px/s²'} value={f.strength} min={0} max={20000} step={once ? 50 : 100} onChange={(v) => set({ strength: v })}
          title={once ? 'How fast the kick sends a layer off (at the point; less further out with Softer far away)' : 'How hard it pushes or pulls, like gravity: 980 is as strong as falling on Earth. Light and heavy layers move alike.'} />
        <PlainNumber id="fp-reach" label="Reach" unit="px" value={f.reach} min={0} max={10000} step={10} onChange={(v) => set({ reach: v })} title="Layers further away than this feel nothing (drag the ring on the canvas). 0 = everywhere." />
        <PlainNumber id="fp-fade" label="Softer far away" unit="%" value={Math.round(f.fade * 100)} min={0} max={100} step={5} onChange={(v) => set({ fade: v / 100 })} title="0 = the same everywhere in reach · 100 = strongest at the point, nothing at the edge of the ring" />
        <PlainNumber id="fp-swirl" label="Swirl" unit="%" value={Math.round(f.swirl * 100)} min={-100} max={100} step={5} onChange={(v) => set({ swirl: v / 100 })}
          title={f.when === 'steady' ? 'Sends layers round the point: 0 = straight in or out · 100 = round in circles (with Pull) · less = spiralling in. Negative goes anticlockwise.' : 'Turns the kick sideways: 0 = straight out or in · 100 = sideways, round the point. Negative goes anticlockwise.'} />
        {f.when !== 'steady' && <PlainNumber id="fp-spread" label="Spreads at" unit="px/s" value={f.spread} min={0} max={20000} step={50} onChange={(v) => set({ spread: v })} title="The kick spreads out from the point like a ring at this speed, so near layers go first and far ones after (a shockwave). 0 = all at once." />}
      </div>
      <BackwardsField id="fp-backwards" />
      {!bodies.length && <p className="note">Nothing is physical yet, so nothing moves: select the layers it should push and press <b>Make physical</b> (or Add force point with them selected).</p>}
      {bodies.length > 0 && (
        <details className="fp-affects">
          <summary title="Which physical layers feel this force">Affects: {f.only ? `${f.only.length} of ${bodies.length} layers` : 'all physical layers'}</summary>
          <label className="check pouch-check"><input type="checkbox" checked={!f.only} onChange={(e) => set({ only: e.target.checked ? undefined : bodies.map((b) => b.id) })} /> All physical layers</label>
          {f.only && bodies.map((b) => (
            <label key={b.id} className="check pouch-check"><input type="checkbox" checked={f.only!.includes(b.id)}
              onChange={(e) => set({ only: e.target.checked ? [...f.only!, b.id] : f.only!.filter((x) => x !== b.id) })} /> {name(b.id)}</label>
          ))}
        </details>
      )}
      <div className="ph-actions">
        <button type="button" className="btn small" title="It stops pushing or pulling and becomes an ordinary empty group" onClick={() => removeForce(node.id)}>Not a force point</button>
      </div>
    </Sec>
  );
}

/** A rig's bone (a group in a rig): how far its joint may turn, how stiff it is for IK, where IK stops. */
/** Constraints on this layer (Pin, Look at, Hold): each one's range, settings, and what to do with it. */
function ConstraintsSection({ node }: { node: SceneNode }) {
  const { project } = useEditor();
  const list = constraintsOn(project, node.id);
  if (!list.length) return null;
  const info = 'Ties this layer to something for a while: a foot that stays on the spot, a head that keeps facing something, a ball that moves with a hand. menagori writes ordinary keys and makes them again when anything they follow changes. Your own keys stay underneath.';
  return (
    <Sec id="constraints" title="Constraints" summary={list.length === 1 ? list[0].label : `${list.length}`} info={info}>
      {list.map((g) => {
        const target = constraintTarget(g);
        const id = (k: string) => `cn-${k}-${g.id}`;
        return (
          <div key={g.id} className="ph-guide" data-constraint={g.kind}>
            <p className="note" style={{ marginTop: 0 }}><strong>{g.label}</strong>{g.off ? ' (off)' : ''}{target && !findNode(project.nodes, target) ? ' · what it follows is gone' : ''}</p>
            <div className="pouch-nums" style={{ marginTop: 4 }}>
              <PlainNumber id={id('from')} label="From" unit="s" value={Math.round(g.from * 100) / 100} min={0} max={project.duration} step={0.1} onChange={(v) => setConstraint(g.id, { from: v })} title={g.kind === 'hold' ? 'When it starts moving with the other layer (it keeps where it is relative to it then)' : 'When it starts (it eases in over the Blend before)'} />
              <PlainNumber id={id('to')} label={g.kind === 'hold' ? 'Lets go' : 'To'} unit="s" value={Math.round(g.to * 100) / 100} min={0} max={project.duration} step={0.1} onChange={(v) => setConstraint(g.id, { to: v })} title={g.kind === 'hold' ? 'When it lets go: it stays where it is then (or is thrown)' : 'When it stops (it eases out over the Blend after)'} />
            </div>
            {g.kind === 'pin' && (
              <div className="pouch-nums one" style={{ marginTop: 8 }}>
                <PlainNumber id={id('blend')} label="Blend" unit="frames" value={pinSettings(g).blend} min={0} max={30} step={1} onChange={(v) => setConstraint(g.id, { settings: { blend: v } })} title="How many frames it eases in before and out after, so the limb doesn't snap: 0 = at once" />
              </div>
            )}
            {g.kind === 'lookAt' && lookAtSettings(g).point && (
              <div className="pouch-nums" style={{ marginTop: 8 }}>
                <PlainNumber id={id('px')} label="Spot X" unit="px" value={Math.round(lookAtSettings(g).point!.x)} min={-100000} max={100000} step={1} onChange={(v) => setConstraint(g.id, { settings: { point: { ...lookAtSettings(g).point!, x: v } } })} title="Where the spot it keeps facing is, across the artboard (or drag its mark on the canvas)" />
                <PlainNumber id={id('py')} label="Spot Y" unit="px" value={Math.round(lookAtSettings(g).point!.y)} min={-100000} max={100000} step={1} onChange={(v) => setConstraint(g.id, { settings: { point: { ...lookAtSettings(g).point!, y: v } } })} title="Where the spot it keeps facing is, down the artboard (or drag its mark on the canvas)" />
              </div>
            )}
            {g.kind === 'lookAt' && (
              <div className="pouch-nums" style={{ marginTop: 8 }}>
                <PlainNumber id={id('strength')} label="Strength" unit="%" value={Math.round(lookAtSettings(g).strength * 100)} min={0} max={100} step={10} onChange={(v) => setConstraint(g.id, { settings: { strength: v / 100 } })} title="How much it turns to keep facing: 100 = all the way · 50 = halfway, a lazy glance" />
                <PlainNumber id={id('offset')} label="Turn more" unit="°" value={lookAtSettings(g).offset} min={-180} max={180} step={5} onChange={(v) => setConstraint(g.id, { settings: { offset: v } })} title="Turns it further than the way it faced the target at the start" />
                <PlainNumber id={id('blend')} label="Blend" unit="frames" value={lookAtSettings(g).blend} min={0} max={30} step={1} onChange={(v) => setConstraint(g.id, { settings: { blend: v } })} title="How many frames it eases in before and out after: 0 = at once" />
              </div>
            )}
            {g.kind === 'hold' && (
              <label className="check pouch-check" title="When it lets go, physics takes it over with the speed and spin it has then, so it flies off and falls">
                <input type="checkbox" checked={isThrown(project, g)} onChange={(e) => void setThrow(g.id, e.target.checked)} /> Then throw
              </label>
            )}
            {g.kind === 'hold' && holdSettings(g).throw && !isThrown(project, g) && <p className="note">Physics on it was removed, so it isn't thrown: tick Then throw again.</p>}
            <div className="ph-actions">
              <button type="button" className="btn-chip small" title={g.off ? 'Turn it on again' : 'Keep it, but show the layer\'s own keys'} onClick={() => setConstraintOff(g.id, !g.off)}>{g.off ? 'Turn on' : 'Turn off'}</button>
              <button type="button" className="btn-chip small" title="The motion it makes becomes ordinary keys you can edit; the constraint goes" onClick={() => makeConstraintEditable(g.id)}>Make editable</button>
              <button type="button" className="btn-chip small" title="Remove it: the layer gets its own keys back" onClick={() => removeConstraint(g.id)}>Remove</button>
            </div>
          </div>
        );
      })}
    </Sec>
  );
}

/** Live scripts on this layer: motion scripts kept on it that run again when its keys change. */
function LiveScriptsSection({ node }: { node: SceneNode }) {
  const { project } = useEditor();
  const list = liveOn(project, node.id);
  if (!list.length) return null;
  const info = 'Motion scripts kept on this layer (Motion tool → a script → Keep live). Each one runs again whenever the keys under it change, and writes ordinary keys over yours. Your own keys stay underneath: the timeline shows them.';
  return (
    <Sec id="live-scripts" title="Live scripts" summary={list.length === 1 ? liveSettings(list[0]).name : `${list.length}`} info={info}>
      {list.map((g) => {
        const s = liveSettings(g), sc = liveScriptOf(g), err = liveError(g.id);
        const others = s.layers.length - 1;
        const id = (k: string) => `ls-${k}-${g.id}`;
        const values = sc ? motionValues(sc, s.values) : {};
        return (
          <div key={g.id} className="ph-guide" data-live-script={s.script}>
            <p className="note" style={{ marginTop: 0 }}><strong>{s.name}</strong>{g.off ? ' (off)' : ''}{others > 0 ? ` · with ${others} more layer${others === 1 ? '' : 's'}` : ''}</p>
            {!sc && <p className="note">The script isn’t on this device, so its keys stay as they are. Add it in Settings → Motion scripts (same name) or press Make editable.</p>}
            {sc?.custom && !sc.custom.approved && <p className="note">This script came from someone else: open it in Settings → Motion scripts, read it and press Trust, and it runs again.</p>}
            {err && <p className="note" role="alert">It failed{err.line ? ` on line ${err.line}` : ''}: {err.error} The last keys it made stay.</p>}
            <div className="pouch-nums" style={{ marginTop: 4 }}>
              <PlainNumber id={id('from')} label="From" unit="s" value={Math.round(g.from * 100) / 100} min={0} max={project.duration} step={0.1} onChange={(v) => setLiveRange(g.id, { from: v })} title="Where its stretch of time starts: the motion before stays yours" />
              <PlainNumber id={id('to')} label="To" unit="s" value={Math.round(g.to * 100) / 100} min={0} max={project.duration} step={0.1} onChange={(v) => setLiveRange(g.id, { to: v })} title="Where its stretch of time ends: the motion after stays yours" />
            </div>
            {sc && sc.settings.length > 0 && <div className="polish-row-settings" style={{ marginTop: 8 }}><SettingInputs settings={sc.settings} get={(k) => values[k]} set={(k, v) => setLiveValue(g.id, k, v)} /></div>}
            <div className="ph-actions">
              <button type="button" className="btn-chip small" title={g.off ? 'Turn it on again' : 'Keep it, but show the layers’ own keys'} onClick={() => setLiveOff(g.id, !g.off)}>{g.off ? 'Turn on' : 'Turn off'}</button>
              <button type="button" className="btn-chip small" title="The keys it made become ordinary keys you can edit; the live script goes" onClick={() => makeLiveEditable(g.id)}>Make editable</button>
              {sc?.custom && <button type="button" className="btn-chip small" title="Open it in the script editor: when you save, it runs again" onClick={() => setUi({ scriptEditor: sc.id })}>Edit script</button>}
              <button type="button" className="btn-chip small" title="Remove it: the layers get their own keys back" onClick={() => removeLive(g.id)}>Remove</button>
            </div>
          </div>
        );
      })}
    </Sec>
  );
}

/** Joint → Springy: it lags behind when the body moves and wobbles back (core/springs.ts). */
function SpringRows({ node }: { node: SceneNode }) {
  const { project } = useEditor();
  const g = springOf(project, node.id);
  const sp = g ? springSettings(g) : null;
  return (
    <>
      <label className="check pouch-check" title="It lags behind when the body moves and wobbles back: tails, hair, antennas, ears. menagori writes its Rotation keys; your own keys are what it springs towards">
        <input id="joint-springy" type="checkbox" checked={!!g} onChange={(e) => setSpringy([node.id], e.target.checked)} /> Springy
      </label>
      {sp && (
        <>
          <div className="pouch-nums" style={{ marginTop: 8 }}>
            <PlainNumber id="spring-stiff" label="Stiffness" unit="%" value={Math.round(sp.stiffness * 100)} min={0} max={100} step={10} onChange={(v) => setSpring(node.id, { stiffness: v / 100 })} title="How fast it springs back: 0 = floppy, swings slowly · 100 = stiff, barely lags" />
            <PlainNumber id="spring-wobble" label="Wobble" unit="%" value={Math.round(sp.wobble * 100)} min={0} max={100} step={10} onChange={(v) => setSpring(node.id, { wobble: v / 100 })} title="0 = settles without swinging back and forth · 100 = keeps wobbling for a long time" />
            <PlainNumber id="spring-droop" label="Droop" unit="%" value={Math.round(sp.droop * 100)} min={0} max={100} step={10} onChange={(v) => setSpring(node.id, { droop: v / 100 })} title="How much gravity pulls it down: 0 = none · 100 = hangs heavily (a floppy ear)" />
          </div>
          <label className="check pouch-check" title="For an animation that loops: the end leads into the start without a jump (it plays the loop round until the wobble repeats)">
            <input id="spring-seamless" type="checkbox" checked={sp.seamless} onChange={(e) => setSpring(node.id, { seamless: e.target.checked })} /> Seamless loop
          </label>
          <p className="note">Changes here apply to the springy bones hanging from it too.</p>
        </>
      )}
    </>
  );
}

/** Bends with bones (smooth bends, core/skin.ts): the shape follows a chain of bones. */
function SkinSection({ node }: { node: SceneNode }) {
  const { project } = useEditor();
  const g = skinOf(project, node.id);
  if (!g) return null;
  const s = skinSettings(g);
  const names = s.bones.map((id) => findNode(project.nodes, id)?.name ?? '?');
  const info = 'This shape bends smoothly with a chain of bones: pose them with the Pose tool (J), pin them, make them springy. menagori writes the bent outlines as keys, and makes them again when the bones move. Its own outline (and outline keys) stay underneath.';
  return (
    <Sec id="skin" title="Bends with bones" summary={`${s.bones.length} ${s.bones.length === 1 ? 'bone' : 'bones'}`} info={info}>
      <p className="note" style={{ marginTop: 0 }}>Bones: {names.join(' → ')}</p>
      <div className="pouch-nums one">
        <PlainNumber id="skin-softness" label="Softness" unit="%" value={Math.round(s.softness * 100)} min={0} max={100} step={10} onChange={(v) => setSkinSoftness(node.id, v / 100)} title="How far along the bones a bend spreads: 0 = a sharp bend right at the joint · 100 = a long, soft curve" />
      </div>
      <div className="ph-actions">
        <button type="button" className="btn-chip small" title="The shape stops following the bones and keeps its own outline (the bones stay; delete them in Layers if you don't need them)" onClick={() => unbindSkin(node.id)}>Unbind</button>
        <button type="button" className="btn-chip small" title="The bent outlines become the shape's own outline keys, to edit by hand; it stops following the bones" onClick={() => makeSkinEditable(node.id)}>Make editable</button>
      </div>
    </Sec>
  );
}

function JointSection({ node }: { node: SceneNode }) {
  const { project, time } = useEditor();
  if (!bonesOf(project.nodes).has(node.id)) return null;
  const j = node.joint ?? {};
  const r = Math.round(ownRotation(node, time));
  const limited = j.min !== undefined || j.max !== undefined;
  const info = 'This group is a bone of a rig: it turns round its pivot, and the Pose tool (J) turns it when you drag a hand or foot. Limits keep a joint natural (an elbow or knee bends one way).';
  return (
    <Sec id="joint" title="Joint" summary={limited ? `${j.min ?? '…'}° … ${j.max ?? '…'}°` : 'free'} info={info}>
      <div className="ph-actions" style={{ marginTop: 0 }}>
        <button type="button" className={`btn-chip${limited ? ' on' : ''}`} aria-pressed={limited}
          title="Straight at Rotation 0, bending only one way up to 150° (the way it bends now): an elbow or knee"
          onClick={() => setJoint(node.id, r >= 0 ? { min: 0, max: 150 } : { min: -150, max: 0 })}>Bends one way</button>
        <button type="button" className={`btn-chip${!limited ? ' on' : ''}`} aria-pressed={!limited} title="It may turn any amount" onClick={() => setJoint(node.id, { min: undefined, max: undefined })}>Free</button>
      </div>
      {limited && (
        <div className="pouch-nums" style={{ marginTop: 8 }}>
          <PlainNumber id="joint-min" label="From" unit="°" value={j.min ?? -180} min={-720} max={720} step={5} onChange={(v) => setJoint(node.id, { min: v })} title="The smallest Rotation it turns to (drag the wedge's end in the Pose tool)" />
          <PlainNumber id="joint-max" label="To" unit="°" value={j.max ?? 180} min={-720} max={720} step={5} onChange={(v) => setJoint(node.id, { max: v })} title="The largest Rotation it turns to" />
        </div>
      )}
      <div className="pouch-nums one" style={{ marginTop: 8 }}>
        <PlainNumber id="joint-stiff" label="Stiffness" unit="%" value={Math.round((j.stiffness ?? 0) * 100)} min={0} max={95} step={5} onChange={(v) => setJoint(node.id, { stiffness: v / 100 })} title="When you drag a hand or foot, a stiff joint turns less and the others more: 0 = turns easily" />
      </div>
      {!node.bone && (
        <div className="pouch-nums one" style={{ marginTop: 8 }}>
          <PlainNumber id="joint-reach" label="Stretch to reach" unit="%" value={Math.round((j.reach ?? 0) * 100)} min={0} max={50} step={5} onChange={(v) => setJoint(node.id, { reach: v / 100 })} title="When you drag a hand or foot further than the limb reaches, this bone grows along its length to get there: 0 = it stops short · 50 = up to half again as long (rubber-hose arms)" />
        </div>
      )}
      <label className="check pouch-check" title="Dragging a hand or foot turns the limb up to this bone and no further (stops IK from bending the body)"><input type="checkbox" checked={!!j.chainStart} onChange={(e) => setJoint(node.id, { chainStart: e.target.checked })} /> IK stops here</label>
      {canBeSpringy(project, node.id) && <SpringRows node={node} />}
      <p className="note">Rotation now: {r}°</p>
    </Sec>
  );
}
