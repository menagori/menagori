import { POLISH_SCRIPTS, polishScript } from '../core/polish';
import { DEFAULT_STYLE_PARTS, STYLE_PARTS } from '../core/style';
import type { StylePart } from '../core/style';
import { PolishSettings, openPolishSettings } from './PolishOverlay';
import { getRecipe, runPolishItem, usePolishPrefs } from './polishPrefs';
import { isPolishTool, polishToolById, updatePolishTool, usePolishTools } from '../state/polishTools';
import type { PolishTool } from '../state/polishTools';
import { isRecipeId } from '../core/polish/recipes';
import { runPolish } from '../state/polish';
import { isStill } from '../core/projectMode';
import { toolKept, toolUsable, useViewPrefs } from './viewItems';
import { motionOptions, motionTargets } from './MotionSketchOverlay';
import { MotionSettings } from './MotionOverlay';
import { MOTION_SCRIPTS, motionScript } from '../core/motionScripts/index';
import { motionScopeText, openMotionCheck, runMotion } from '../state/motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toolbarLayout } from '../core/toolbarLayout';
import { toolbarItems } from '../core/toolbarItems';
import { createPortal } from 'react-dom';
import { chainNow, flipBend, makeRig } from '../state/pose';
import { addHold, addLookAt, addLookAtPoint, pinBone } from '../state/constraints';
import { toggleSpringyBelow } from '../state/springs';
import { addBonesTo, bindToBones, canBindSelection } from '../state/skin';
import { canSkin } from '../core/skin';
import { canBeSpringy, springOf } from '../core/springs';
import { bonesOf } from '../core/rig';
import { hasRig } from './PoseOverlay';
import { alignSelection, distributeSelection, flipSelection, turnSelection } from './measure';
import type { AlignMode, AlignTarget } from './measure';
import type { PathPoint, SceneNode } from '../core/types';
import type { ShapeKind } from '../core/shapes';
import { SHAPE_LABELS } from '../core/shapes';
import { lookupNode } from '../core/tree';
import { delaunay, fillWithTriangles, mergeFlat } from '../core/mesh';
import { editMesh, lowPolyTarget, setPointHeight, cutPathAtPoint, clearAssistants, editShape, removeAssistant, pickAssistant, toggleAssistSnap, MAX_ASSISTANTS, selectNode, setTool, setToolOptions, setWidthProfile } from '../state/actions';
import { WIDTH_PROFILES, widthAt } from '../core/widthStroke';
import type { WidthPoint } from '../core/types';
import { keyAt, shapeAt } from '../core/keyframes';
import type { ToolId, ToolOptions } from '../state/store';
import { activeAssistantOf, editScope, getState, pencilCloseDist, pencilOnGrid, setCanvasPrefs, setUi, showToast, useEditor } from '../state/store';
import type { AssistantKind } from '../core/types';
import { COMBINE_HELPERS, Icon, ICONS, PENCIL_HELPERS, SvgIcon } from './Icon';
import { COMBINE_LABELS, builderLayers, combineSelection } from './builder';
import { keepOnScreen } from './fitOnScreen';
import { setDrawArea, setMirror } from '../state/actions';
import { ColorInput } from './ColorInput';
import { FILL_GAP, FILL_SKIP, fillColorOf } from '../state/fill';
import { WidthProfileEditor } from './WidthProfileEditor';
import { FOXPACK } from '../features';
import type { CombineOp } from '../core/combine';

export const SHAPE_ICONS: Record<ShapeKind, string> = {
  rect: ICONS.shapeRect,
  ellipse: ICONS.shapeEllipse,
  polygon: ICONS.shapePolygon,
  star: ICONS.shapeStar,
  line: ICONS.shapeLine,
  arrow: ICONS.shapeArrow,
  logo: ICONS.shapeLogo,
};

/** A tiny picture of a width profile for its button. */
function profileIcon(points: WidthPoint[]): string {
  const xs = Array.from({ length: 21 }, (_, i) => i / 20);
  const top = xs.map((f) => `${(2 + f * 26).toFixed(1)} ${(7 - Math.min(2, widthAt(points, f)) * 2.6).toFixed(1)}`);
  const bottom = xs.slice().reverse().map((f) => `${(2 + f * 26).toFixed(1)} ${(7 + Math.min(2, widthAt(points, f)) * 2.6).toFixed(1)}`);
  return `M${top.join('L')}L${bottom.join('L')}Z`;
}

/** A tool as the toolbar, the quick menu and Settings list it. */
/** `svg`: an SVG file's icon (a polish tool's), drawn instead of `icon`. */
/** `tip`: what the tool does, in a few plain words (tool families' lists, the ⌘K search). */
export interface ToolDef { id: ToolId; label: string; key: string; icon: string; modeOf?: ToolId; letter?: string; svg?: string; tip?: string }

/** `modeOf`: not a button of its own, a mode of that tool (its bar switches to it; its key still works). */
export const TOOLS: ToolDef[] = [
  { id: 'select', label: 'Select', key: 'V', icon: ICONS.toolSelect, tip: 'Pick, move, resize and turn layers' },
  { id: 'direct', label: 'Point select', key: 'A', icon: ICONS.toolDirect, tip: 'Move single points and curve handles' },
  { id: 'pen', label: 'Pen', key: 'P', icon: ICONS.toolPen, tip: 'Click points to make exact lines and curves' },
  { id: 'extend', label: 'Extend / Shorten', key: 'A', icon: ICONS.toolExtend, modeOf: 'direct', tip: 'Grow or cut back the end of a line' },
  { id: 'pencil', label: 'Pencil', key: 'N', icon: ICONS.toolPencil, tip: 'Draw freehand; it smooths as you go' },
  { id: 'erase', label: 'Erase', key: 'E', icon: ICONS.eraser, tip: 'Rub out parts of lines and shapes' },
  { id: 'fill', label: 'Fill', key: 'B', icon: ICONS.toolFill, tip: 'Paint over areas to colour them in' },
  { id: 'width', label: 'Width', key: 'W', icon: ICONS.toolWidth, tip: 'Make a line thicker or thinner along its length' },
  { id: 'shape', label: 'Shapes', key: 'R', icon: ICONS.shapeRect, tip: 'Rectangles, circles, stars, arrows…' },
  { id: 'text', label: 'Text', key: 'T', icon: ICONS.text, tip: 'Type words on the canvas' },
  { id: 'builder', label: 'Shape builder', key: 'M', icon: ICONS.toolBuilder, tip: 'Join, cut and split overlapping shapes' },
  { id: 'style', label: 'Style', key: 'I', icon: ICONS.toolStyle, tip: 'Copy the look of one shape onto others' },
  { id: 'lowpoly', label: 'Low-poly', key: 'L', icon: ICONS.toolLowPoly, tip: 'Build pictures out of triangles' },
  { id: 'pose', label: 'Pose', key: 'J', icon: ICONS.toolPose, tip: 'Drag hands and feet; the limbs follow' },
  { id: 'motion', label: 'Motion pencil', key: '⇧N', icon: ICONS.toolMotion, tip: 'Draw the path a layer moves along' },
  { id: 'motiontool', label: 'Motion', key: '⇧Q', icon: ICONS.toolMotionScripts, tip: 'Fix up timing: smooth, overshoot, stagger…' },
  { id: 'assistant', label: 'Assistant', key: 'K', icon: ICONS.toolAssistant, tip: 'Rulers, circles, perspective and mirror for steady lines' },
  { id: 'polish', label: 'Polish', key: 'Q', icon: ICONS.toolPolish, tip: 'Tidy up a drawing: join ends, smooth, straighten' },
  { id: 'area', label: 'Drawing area', key: 'D', icon: ICONS.toolArea, tip: 'Keep drawing inside (or outside) an area' },
];

const ASSIST_KINDS: { id: AssistantKind | 'mirror'; label: string; tip: string; hint: string }[] = [
  { id: 'line', label: 'Ruler', tip: 'An endless straight line: strokes that start near it follow it', hint: 'Drag from one point to another' },
  { id: 'parallel', label: 'Parallel', tip: 'A direction: every stroke runs parallel to it, wherever it starts', hint: 'Drag out a direction; every stroke runs parallel to it' },
  { id: 'circle', label: 'Circle', tip: 'A circle: strokes that start near it follow it', hint: 'Drag from the centre outwards' },
  { id: 'concentric', label: 'Concentric', tip: 'A centre: every stroke goes round it in a circle, wherever it starts', hint: 'Drag from the centre outwards; every stroke circles round it' },
  { id: 'mirror', label: 'Mirror', tip: 'Mirror drawing: everything you draw also gets mirrored copies (across a line, or round a centre). It works together with the other assistants', hint: 'Drag out the mirror line (round a centre: from the centre outwards); drag its dots or the line to move it' },
  { id: 'vanishing', label: 'Vanishing point', tip: 'A point far away: every stroke heads straight towards it (or away), wherever it starts. Two on one horizon give two-point perspective', hint: 'Drag from the vanishing point along its horizon; every stroke runs towards the point' },
];

/**
 * Which assistant strokes snap to. In the Assistant tool: Snap on/off (same as key 0) and one
 * button per assistant (keys 1–9). For the Pencil and Pen (when there are assistants): one chip
 * naming the active one; clicking it turns snapping off and on.
 */
function AssistPicker({ always = false }: { always?: boolean }) {
  const s = useEditor();
  const list = s.project.assistants ?? [];
  if (!list.length && !always) return null;
  const active = activeAssistantOf(s);
  const names: Record<AssistantKind, string> = { line: 'ruler', circle: 'circle', parallel: 'parallel', concentric: 'concentric', vanishing: 'vanishing point' };
  const n = active ? list.indexOf(active) + 1 : 0;
  if (!always) {
    return (
      <button
        type="button"
        className={`btn-chip icon-chip${active ? ' on' : ''}`}
        aria-pressed={!!active}
        aria-label={active ? `Assistant ${n}` : 'Assistant off'}
        title={`${active ? `Strokes snap to assistant ${n} (${names[active.kind]}). ` : 'Assistant off: strokes are drawn freely. '}Keys 1–9 pick an assistant, 0 none; ⌘/Ctrl draws freely while held`}
        onClick={toggleAssistSnap}
      ><Icon d={ICONS.toolAssistant} size={16} />{active ? <span className="chip-num">{n}</span> : null}</button>
    );
  }
  return (
    <>
      <button
        type="button"
        className={`btn-chip${active ? ' on' : ''}`}
        aria-pressed={!!active}
        disabled={!list.length}
        title="Snap strokes to the chosen assistant (0: draw freely; ⌘/Ctrl: free while held)"
        onClick={toggleAssistSnap}
      >Snap</button>
      {list.length > 0 && (
        <div className="seg assist-pick" role="group" aria-label="Assistant to draw with">
          {list.slice(0, 9).map((a, i) => (
            <button
              key={a.id}
              type="button"
              className={active?.id === a.id ? 'on' : ''}
              aria-pressed={active?.id === a.id}
              title={`Assistant ${i + 1}: ${names[a.kind]} (key ${i + 1})`}
              onClick={() => pickAssistant(i + 1)}
            >{i + 1}</button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * How to use the tool: an ⓘ that shows the text while hovered or focused (the bar stays short).
 * The bubble goes on the page itself: the bar scrolls sideways and is transformed, which would clip it.
 */
function Hint({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const show = () => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ x: Math.min(window.innerWidth - 16, r.left + r.width / 2), y: r.bottom + 8 }); };
  const hide = () => setAt(null);
  return (
    <span ref={ref} className="opt-info" tabIndex={0} role="button" aria-label="How to use this tool" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      ⓘ
      {at && createPortal(<span ref={keepOnScreen} className="opt-info-pop" role="tooltip" style={{ left: at.x, top: at.y }}>{children}</span>, document.body)}
    </span>
  );
}

/** The built-in tools with the polish tools (state/polishTools.ts) after Polish, in their order. */
export function withPolishTools(list: PolishTool[]): ToolDef[] {
  const extra: ToolDef[] = list.map((pt, i) => ({
    id: pt.id,
    label: pt.name,
    key: `⇧${i + 1}`,
    icon: pt.icon === 'drawn' ? pt.drawn ?? '' : pt.icon === 'letter' || pt.icon === 'svg' ? '' : ICONS[pt.icon],
    ...(pt.icon === 'svg' && pt.svg ? { svg: pt.svg } : {}),
    ...(pt.icon === 'letter' || (pt.icon === 'drawn' && !pt.drawn) || (pt.icon === 'svg' && !pt.svg) ? { letter: (pt.name.trim()[0] ?? '?').toUpperCase() } : {}),
  }));
  const at = TOOLS.findIndex((t) => t.id === 'polish') + 1;
  return [...TOOLS.slice(0, at), ...extra, ...TOOLS.slice(at)];
}
/** Every tool, polish tools included (re-renders when they change). */
export const useAllTools = (): ToolDef[] => withPolishTools(usePolishTools());

/** A tool's icon: its drawing, or a polish tool's letter or SVG. */
export function ToolGlyph({ t, size = 18, shapeIcon }: { t: ToolDef; size?: number; shapeIcon?: string }) {
  if (t.svg) return <SvgIcon svg={t.svg} size={size} />;
  if (t.letter) return <span className="tool-letter" style={{ width: size, height: size, fontSize: size * 0.62 }} aria-hidden="true">{t.letter}</span>;
  return <Icon d={t.id === 'shape' && shapeIcon ? shapeIcon : t.icon} size={size} />;
}

/** The More tools button's face while none of its tools is in use. */
const MORE_TOOLS: ToolDef = { id: 'select', label: 'More tools', key: '', icon: ICONS.moreTools };

/**
 * Tool buttons in the top bar: the tools you keep in this view have a button each (the tool
 * showcase: Settings and first run); the others share one More tools button, whose list names
 * each tool, its key and what it does (core/toolbarItems.ts). Every tool's key works.
 */
export function Toolbar() {
  const { tool, toolOptions } = useEditor();
  const s = useEditor();
  const prefs = useViewPrefs();
  const all = useAllTools();
  const navRef = useRef<HTMLElement>(null);
  const [layout, setLayout] = useState<{ group: boolean; perRow: number | null }>({ group: false, perRow: null });
  /** The open list: 'more' or 'polish-tools'. */
  const [openList, setOpenList] = useState<string | null>(null);
  const usable = all.filter((t) => !t.modeOf && toolUsable(t.id, s));
  const byId = new Map(all.map((t) => [t.id as string, t]));
  const polish = usable.filter((t) => isPolishTool(t.id));
  const kept = usable.filter((t) => isPolishTool(t.id) || toolKept(t.id, s, prefs));
  const items = toolbarItems(kept.map((t) => t.id), polish.map((t) => t.id), usable.filter((t) => !kept.includes(t)).map((t) => t.id));
  const total = items.length, polishCount = polish.length;

  // Measure the room left by the rest of the top bar (and again whenever it changes size).
  useLayoutEffect(() => {
    const nav = navRef.current, header = nav?.closest('.topbar') as HTMLElement | null;
    if (!nav || !header) return;
    const measure = () => {
      const cs = getComputedStyle(header);
      const kids = [...header.children] as HTMLElement[];
      // What the other parts need, not what they take: the name area grows to fill spare room.
      const need = (el: HTMLElement): number => {
        const st = getComputedStyle(el);
        if (st.display !== 'flex' || parseFloat(st.flexGrow) === 0) return el.offsetWidth;
        const inner = ([...el.children] as HTMLElement[]).filter((c) => c.offsetWidth > 0);
        return inner.reduce((s, c) => s + c.offsetWidth, 0) + (parseFloat(st.columnGap) || 0) * Math.max(0, inner.length - 1) + parseFloat(st.paddingLeft) + parseFloat(st.paddingRight);
      };
      // Popups that float over the bar (the Draw scope question) take no room in it.
      const inRow = kids.filter((c) => c.offsetWidth > 0 && !['fixed', 'absolute'].includes(getComputedStyle(c).position));
      const others = inRow.filter((c) => c !== nav).reduce((sum, c) => sum + need(c), 0);
      const gaps = (parseFloat(cs.columnGap) || 0) * Math.max(0, inRow.length - 1);
      const avail = header.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - others - gaps;
      const btn = nav.querySelector<HTMLElement>('.tool-btn');
      const next = toolbarLayout(avail, (btn?.offsetWidth ?? 36) + 2, total, polishCount);
      setLayout((l) => (l.group === next.group && l.perRow === next.perRow ? l : next));
      header.classList.toggle('toolbar-rows', next.perRow !== null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    const watch = () => { ro.disconnect(); ro.observe(header); for (const c of header.children) if (c !== nav) ro.observe(c); };
    watch();
    // Parts that come and go (Add animation, a popup) change what is left for the tools.
    const mo = new MutationObserver(() => { watch(); measure(); });
    mo.observe(header, { childList: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [total, polishCount]);

  // An open list closes on a click elsewhere or Esc.
  useEffect(() => {
    if (!openList) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.('.tool-group')) setOpenList(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpenList(null); } };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', key, true); };
  }, [openList]);

  const pick = (id: ToolId) => { setTool(id); setOpenList(null); };
  const isOn = (t: ToolDef) => tool === t.id || TOOLS.some((m) => m.modeOf === t.id && m.id === tool);
  const button = (t: ToolDef) => {
    const on = isOn(t);
    return (
      <button
        key={t.id}
        type="button"
        className={`tool-btn${on ? ' on' : ''}`}
        data-tools={t.id}
        aria-label={`${t.label} (${t.key})`}
        aria-pressed={on}
        title={`${t.label} (${t.key})${t.tip ? `: ${t.tip}` : ''}`}
        onClick={() => pick(t.id)}
      >
        <ToolGlyph t={t} shapeIcon={SHAPE_ICONS[toolOptions.shape]} />
      </button>
    );
  };
  /** One button for several tools: it shows the one in use (else `rest`, or the first) and opens their list. */
  const group = (key: string, label: string, members: ToolDef[], showTips: boolean, rest?: ToolDef) => {
    const current = members.find(isOn);
    const face = current ?? rest ?? members[0];
    const open = openList === key;
    const arrows = (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const list = Array.from(e.currentTarget.closest('.tool-group')?.querySelectorAll<HTMLButtonElement>('.tool-group-item') ?? []);
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      list[i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
    };
    return (
      <span key={`group:${key}`} className="tool-group" onKeyDown={arrows}>
        <button
          type="button"
          className={`tool-btn${current ? ' on' : ''}`}
          data-tools={members.map((m) => m.id).join(' ')}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${label}: ${members.map((m) => m.label).join(', ')}`}
          title={`${label}: ${members.map((m) => `${m.label} (${m.key})`).join(', ')}`}
          onClick={() => setOpenList(open ? null : key)}
        >
          <ToolGlyph t={face} shapeIcon={SHAPE_ICONS[toolOptions.shape]} />
          <span className="tool-group-mark" aria-hidden="true">▾</span>
        </button>
        {open && (
          <span className={`tool-group-list${showTips ? ' with-tips' : ''}`} role="menu" aria-label={label}>
            <span className="tool-group-head">{label}</span>
            {members.map((m) => (
              <button key={m.id} type="button" role="menuitem" data-tools={m.id} className={`tool-group-item${isOn(m) ? ' on' : ''}`} autoFocus={m === (current ?? members[0])} onClick={() => pick(m.id)}>
                <ToolGlyph t={m} size={16} />
                <span className="tool-group-name">{m.label}{showTips && m.tip ? <small>{m.tip}</small> : null}</span>
                <kbd>{m.key}</kbd>
              </button>
            ))}
          </span>
        )}
      </span>
    );
  };

  const folded = layout.group && polishCount >= 2;
  const out: React.ReactNode[] = [];
  for (const item of items) {
    if (item.kind === 'more') {
      out.push(group('more', 'More tools', item.tools.map((id) => byId.get(id)!), true, MORE_TOOLS));
      continue;
    }
    const t = byId.get(item.id)!;
    if (folded && isPolishTool(t.id)) {
      // Your polish tools fold into one button when the top bar is short of room.
      if (t === polish[0]) out.push(group('polish-tools', `Your polish tools (${polishCount})`, polish, false));
      continue;
    }
    out.push(button(t));
  }
  const style = layout.perRow ? { width: layout.perRow * ((navRef.current?.querySelector<HTMLElement>('.tool-btn')?.offsetWidth ?? 36) + 2) + 4 } : undefined;
  return (
    <nav ref={navRef} className={`toolbar${layout.perRow ? ' rows' : ''}`} aria-label="Tools" style={style}>
      {out}
    </nav>
  );
}

const PIN_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/** Morph pin for one selected point: points with the same letter on two shape keys meet in a morph. */
function PinOption({ node, pts, sel, time }: { node: SceneNode | null | undefined; pts: PathPoint[] | undefined; sel: number[]; time: number }) {
  const between = !!node?.tracks.shape?.length && !keyAt(node.tracks.shape, time);
  const one = sel.length === 1 && pts && !between;
  const value = one ? pts![sel[0]]?.pin ?? '' : '';
  const used = new Set((pts ?? []).map((p) => p.pin).filter(Boolean));
  const title = between
    ? 'Move the playhead onto a shape keyframe to set morph pins'
    : sel.length === 1
      ? 'Give this point a letter. In a morph it travels to the point with the same letter on the other shape.'
      : 'Select one point to pin it for morphing';
  return (
    <label className="opt" title={title}>
      Morph pin
      <select
        aria-label="Morph pin"
        value={value}
        disabled={!one}
        onChange={(e) => {
          const letter = e.target.value;
          if (!node || !one) return;
          editShape(node.id, (sh) => {
            for (const p of sh.points) if (letter && p.pin === letter) delete p.pin;
            const p = sh.points[sel[0]];
            if (!p) return;
            if (letter) p.pin = letter; else delete p.pin;
          });
        }}
      >
        <option value="">—</option>
        {PIN_LETTERS.map((l) => (
          <option key={l} value={l}>{l}{used.has(l) && value !== l ? ' (move here)' : ''}</option>
        ))}
      </select>
    </label>
  );
}

function NumberOption({ label, value, min, max, step = 1, onChange, suffix, title }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string; title?: string }) {
  return (
    <label className="opt" title={title}>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
      />
      {suffix && <span className="unit">{suffix}</span>}
    </label>
  );
}

/** The project's line width (Project → Style defaults), in the bars of the tools that draw lines. */
function LineWidthOption({ width }: { width: number }) {
  return (
    <NumberOption label="Width" value={width} min={0.25} max={200} step={0.25} suffix="px"
      title="Line width for everything new you draw in this project (Pencil, Pen, lines, outlines). Also under Project → Style defaults"
      onChange={(v) => setToolOptions({ lineWidth: Math.round(v * 4) / 4 })} />
  );
}

/** Floating bar above the canvas with the active tool's settings. */
export function ToolOptionsBar() {
  const { tool, toolOptions: o, selectedId, selectedIds, selectedPoints, project, time, canvasPrefs, selectedAssistant, recentColors } = useEditor();
  const { recent: polishRecent } = usePolishPrefs();
  const node = selectedId ? lookupNode(project.nodes, selectedId) : null;
  /** Pencil: the selected drawing, which new strokes continue or redraw until it is finished. */
  const editingShape = tool === 'pencil' && node && node.type !== 'group' && node.type !== 'text' ? shapeAt(node, time) : null;

  // Draw view of an animated project: its scope replaces the Select tool's own Whole animation chip.
  const scope = editScope();
  let body: React.ReactNode = null;
  switch (tool) {
    case 'select': {
      const animated = !scope && selectedIds.some((id) => { const n = lookupNode(project.nodes, id); return !!(n?.tracks.x?.length || n?.tracks.y?.length); });
      const whole = animated && (
        <button type="button" className={`btn-chip${o.moveWhole ? ' on' : ''}`} aria-pressed={!!o.moveWhole}
          title="On: dragging (or the arrow keys) moves the layer's whole animation: its path shifts with it. Off: only this moment moves (it gets a key). Alt + arrow keys do the other one; Alt-drag moves a copy."
          onClick={() => setToolOptions({ moveWhole: !o.moveWhole })}>Whole animation</button>
      );
      body = selectedId
        ? <>{whole}<AlignOptions /></>
        : <Hint>Drag to move{isStill(project) ? '' : ' (an animated layer: that moment; the Whole animation chip moves all of it)'} · Alt-drag: move a copy · Square handles resize (Shift keeps proportions, Alt from the centre) · Round knob rotates (Shift: 15° steps) · ⌘D duplicates</Hint>;
      break;
    }
    case 'direct': {
      const pts = node ? shapeAt(node, time)?.points : undefined;
      const circlesOn = !!o.showCircles;
      const sel = pts ? selectedPoints.filter((i) => i < pts.length) : [];
      const radii = sel.map((i) => pts![i].radius ?? 0);
      const shared = radii.length && radii.every((r) => r === radii[0]) ? radii[0] : 0;
      const zs = sel.map((i) => pts![i].z ?? 0);
      const sharedZ = zs.length && zs.every((z) => z === zs[0]) ? zs[0] : 0;
      body = (
        <>
          <PointMode />
          <button type="button" id="circles-chip" className={`btn-chip${circlesOn ? ' on' : ''}`} aria-pressed={circlesOn}
            title={`Circles ${circlesOn ? 'on' : 'off'}: arcs and rounded corners of the selected path show as circles; drag a circle to move it, its knob to resize it, and the outline follows`}
            onClick={() => setToolOptions({ showCircles: !circlesOn })}>Circles</button>
          <button type="button" id="join-points" className={`btn-chip icon-chip${o.joinPoints !== false ? ' on' : ''}`} aria-pressed={o.joinPoints !== false} aria-label="Move joined points together"
            title={`Move joined points together ${o.joinPoints !== false ? 'on' : 'off'}: points of other shapes on the same spot (ringed) move along, so neighbouring shapes stay joined. Drag a point onto another shape's point to join them; turn this off to pull one away.`}
            onClick={() => setToolOptions({ joinPoints: o.joinPoints === false })}>
            <Icon d={ICONS.joined} size={16} />
          </button>
          {/* What a selected point can change: only while points are selected. */}
          {sel.length > 0 && (
            <>
              <span className="opt-divider" aria-hidden="true" />
              <NumberOption
                label="Point radius"
                value={shared}
                min={0}
                max={999}
                onChange={(v) => node && sel.length && editShape(node.id, (sh) => {
                  for (const i of sel) {
                    const p = sh.points[i];
                    if (!p) continue;
                    p.radius = v > 0 ? v : undefined;
                    if (v > 0) { delete p.in; delete p.out; }
                  }
                })}
              />
            </>
          )}
          {/* Height is for FoxPack's lighting of low-poly faces: only there (or once a point has one). */}
          {FOXPACK && node?.type === 'path' && sel.length > 0 && (node.autoFill !== undefined || !!node.meshRole || (pts ?? []).some((q) => q.z)) && (
            <span title="How far the point stands out of the picture: FoxPack's light shades the faces from it (not drawn in menagori). Joined points of other shapes get it too.">
              <NumberOption label="Height" value={Math.round(sharedZ * 10) / 10} min={-999} max={999} onChange={(v) => setPointHeight(v || undefined)} />
            </span>
          )}
          {/* Morph pins only mean something on a morphing outline. */}
          {sel.length > 0 && !!node?.tracks.shape?.length && <PinOption node={node} pts={pts} sel={sel} time={time} />}
          {sel.length === 1 && (
            <button type="button" className="btn-chip icon-chip" aria-label="Cut at point" title="Cut at point: a closed path opens at the selected point, an open path becomes two layers there" onClick={cutPathAtPoint}>
              <Icon d={ICONS.scissors} size={16} />
            </button>
          )}
          {sel.length > 0 && <span className="opt-editing">{sel.length} point{sel.length > 1 ? 's' : ''}</span>}
          <Hint>{sel.length ? 'Alt-drag a point for Bézier handles · double-click to make it a corner' : 'Click a shape, then click or Shift-click its points · Double-click a line to add a point · ⌫ deletes points'}</Hint>
        </>
      );
      break;
    }
    case 'pen':
      body = (
        <>
          <LineWidthOption width={o.lineWidth} />
          <NumberOption label="Corner radius" value={o.penRadius} min={0} max={999} onChange={(v) => setToolOptions({ penRadius: v })} />
          <AssistPicker />
          <MirrorChip />
          <AreaChip />
          <Hint>Click: rounded corner · Drag: Bézier handles · Click the first point to close · Enter to finish · On the selected path: click an end to continue it, a line to add a point, a point to remove it</Hint>
        </>
      );
      break;
    case 'extend': {
      const mode = o.extendMode ?? 'extend';
      body = (
        <>
          <PointMode />
          <span className="opt-divider" aria-hidden="true" />
          <div className="seg" role="group" aria-label="Extend or shorten">
            <button type="button" className={mode === 'extend' ? 'on' : ''} aria-pressed={mode === 'extend'} title="Click a line's end: it grows straight on to the next thing it meets" onClick={() => setToolOptions({ extendMode: 'extend' })}>Extend</button>
            <button type="button" className={mode === 'shorten' ? 'on' : ''} aria-pressed={mode === 'shorten'} title="Click a line's end: it is cut back to the nearest place something crosses it" onClick={() => setToolOptions({ extendMode: 'shorten' })}>Shorten</button>
          </div>
          <Hint>
            {mode === 'extend' ? 'Click near the end of a line to grow it to the next line, shape, ruler or the artboard edge' : 'Click near the end of a line to cut it back to the nearest crossing'}
            {' · Hold Alt to switch'}{getState().tabletMode ? ' · Upper pen button switches' : ''}
          </Hint>
        </>
      );
      break;
    }
    case 'pencil': {
      const onGrid = pencilOnGrid({ toolOptions: o, canvasPrefs });
      // Erase is a tool of its own (E); this chip switches to it.
      const eraseChip = (
        <button type="button" id="pencil-erase" className="btn-chip" aria-pressed={false}
          title="Erase (E): drag over lines and shapes to rub them out (a pen's eraser end does this too)"
          onClick={() => setTool('erase')}>
          <Icon d={ICONS.eraser} size={15} /> Erase
        </button>
      );
      body = (
        <>
          {eraseChip}
          <span className="opt-divider" aria-hidden="true" />
          <span>Output</span>
          <div className="seg" role="group" aria-label="Pencil output">
            <button type="button" className={`icon-seg${o.pencilMode === 'curves' && !o.pencilShapes ? ' on' : ''}`} aria-pressed={o.pencilMode === 'curves' && !o.pencilShapes} aria-label="Smooth curves" title="Smooth curves: fitted to your stroke, few points, sharp turns stay corners" onClick={() => setToolOptions({ pencilMode: 'curves', pencilShapes: false })}><Icon d={ICONS.pencilCurves} helper={PENCIL_HELPERS.curves} size={16} /></button>
            <button type="button" className={`icon-seg${o.pencilMode === 'radius' && !o.pencilShapes ? ' on' : ''}`} aria-pressed={o.pencilMode === 'radius' && !o.pencilShapes} aria-label="Points with radius" title="Points with radius: the stroke's main points, with rounded corners" onClick={() => setToolOptions({ pencilMode: 'radius', pencilShapes: false })}><Icon d={ICONS.pencilRadius} helper={PENCIL_HELPERS.radius} size={16} /></button>
            <button type="button" className={`icon-seg${o.pencilShapes ? ' on' : ''}`} aria-pressed={!!o.pencilShapes} aria-label="Lines and arcs" title="Lines & arcs: straight lines and circular arcs only, at any angle; sharp turns become corners" onClick={() => setToolOptions({ pencilShapes: true, pencilGrid: false })}><Icon d={ICONS.pencilLinesArcs} helper={PENCIL_HELPERS.linesArcs} size={16} /></button>
          </div>
          <label className="opt" title={o.pencilShapes ? 'How far the lines and arcs may stray from what you drew: more is tidier' : onGrid ? undefined : o.pencilMode === 'curves' ? 'How far the curve may stray from what you drew: low follows every wobble, high gives long, even curves with few points' : 'How much the corners are rounded and how many points are kept'}>
            {o.pencilShapes ? 'Tidiness' : onGrid && o.pencilMode === 'radius' ? 'Rounding' : 'Smoothing'}
            <input type="range" min={0} max={100} value={o.smoothing} disabled={onGrid && o.pencilMode === 'curves'} onChange={(e) => setToolOptions({ smoothing: parseInt(e.target.value, 10) })} />
          </label>
          <LineWidthOption width={o.lineWidth} />
          <NumberOption
            label="Close within"
            title="A new drawing that ends this near its start (on screen) is closed. 0: never closes by itself. Press Alt while drawing to do the opposite when you let go"
            value={pencilCloseDist(o)}
            min={0}
            max={60}
            onChange={(v) => setToolOptions({ pencilClose: Math.round(v) })}
            suffix="px"
          />
          <button
            id="pencil-redraw"
            type="button"
            className={`btn-chip${o.pencilRedraw !== false ? ' on' : ''}`}
            aria-pressed={o.pencilRedraw !== false}
            title={`Redraw ${o.pencilRedraw !== false ? 'on' : 'off'}: a stroke that starts on the selected drawing redraws that part of it. Off: it starts a new drawing instead (starting at an end still continues it)`}
            onClick={() => setToolOptions({ pencilRedraw: o.pencilRedraw === false })}
          >Redraw</button>
          <span className="opt-divider" aria-hidden="true" />
          <button type="button" className={`btn-chip icon-chip${o.pencilPressure !== false ? ' on' : ''}`} aria-pressed={o.pencilPressure !== false} aria-label="Pressure" title={`Pressure ${o.pencilPressure !== false ? 'on' : 'off'}: with a pen tablet, pressing harder draws a wider line (makes a width profile)`} onClick={() => setToolOptions({ pencilPressure: o.pencilPressure === false })}>
            <Icon d={ICONS.pressure} size={16} />
          </button>
          <button
            id="pencil-grid"
            type="button"
            className={`btn-chip icon-chip${onGrid ? ' on' : ''}`}
            aria-pressed={onGrid}
            aria-label="Snap to grid"
            title={`Snap to grid ${onGrid ? 'on' : 'off'}: points snap to the project grid (shows it; its size is in the View menu) and lines go only horizontal, vertical or at 45°`}
            onClick={() => {
              const on = !onGrid;
              setToolOptions(on ? { pencilGrid: true, pencilShapes: false } : { pencilGrid: false });
              if (on && !canvasPrefs.grid) setCanvasPrefs({ grid: true });
            }}
          >
            <Icon d={ICONS.gridSnap} size={16} />
          </button>
          <AssistPicker />
          <MirrorChip />
          <AreaChip />
          {editingShape && node ? (
            <>
              <span className="opt-divider" aria-hidden="true" />
              <span className="opt-editing" title={`Strokes that start on this drawing change it: at an end they continue it${o.pencilRedraw !== false ? ', elsewhere they redraw that part' : ' (Redraw is off: elsewhere they start a new drawing)'}`}>Editing <b>{node.name}</b></span>
              <button type="button" className="btn-chip" disabled={editingShape.closed} title="Join its two ends" onClick={() => editShape(node.id, (sh) => { sh.closed = true; })}>Close path</button>
              <button type="button" className="btn-chip" title="Finish this drawing; the next stroke starts a new one (Enter)" onClick={() => selectNode(null)}>Done</button>
            </>
          ) : (
            <Hint>While drawing: Space adds a point · ⌫ removes the last · Esc cancels · End where you started to close it (Alt: the opposite)</Hint>
          )}
        </>
      );
      break;
    }
    case 'erase': {
      body = (
        <>
          <button type="button" id="erase-off" className="btn-chip on" aria-pressed title="Back to the Pencil (N)" onClick={() => setTool('pencil')}>
            <Icon d={ICONS.eraser} size={15} /> Erase
          </button>
          <AreaChip />
          <NumberOption label="Size" value={o.eraseSize ?? 20} min={2} max={200} onChange={(v) => setToolOptions({ eraseSize: Math.round(v) })} suffix="px" title="How wide the eraser is on the screen (pressing harder with a pen makes it bigger)" />
          <Hint>Drag over anything to rub it out: lines lose the part you went over, filled shapes get it cut out (they can split in two or get a hole) · One undo step per stroke · Locked and hidden layers are left alone</Hint>
        </>
      );
      break;
    }
    case 'fill': {
      const color = fillColorOf(getState());
      const recent = recentColors.filter((c) => c !== color.toLowerCase()).slice(0, 6);
      body = (
        <>
          <span className="opt fill-colors">
            <ColorInput label="Fill colour" value={color} onChange={(c) => setToolOptions({ fillToolColor: c })} />
            {recent.map((c) => (
              <button key={c} type="button" className="swatch fill-recent" style={{ background: c }} title={`Fill with ${c}`} aria-label={`Fill colour ${c}`} onClick={() => setToolOptions({ fillToolColor: c })} />
            ))}
          </span>
          <NumberOption label="Close gaps" value={o.fillGap ?? FILL_GAP} min={0} max={20} step={0.5} onChange={(v) => setToolOptions({ fillGap: v })} suffix="px"
            title="Lines that almost meet count as closed if the gap is this small or smaller. 0: only lines that really touch." />
          <NumberOption label="Skip small bits" value={o.fillSkip ?? FILL_SKIP} min={0} max={50} onChange={(v) => setToolOptions({ fillSkip: Math.round(v) })} suffix="px"
            title="Little shapes inside the area up to this size are filled over instead of cut out. 0: every shape inside makes a hole." />
          <Hint>Click inside lines to colour the area, or paint across several to fill them as one shape · The fill goes under its lines · Click a fill to recolour it · ⌥-click takes a colour from the canvas</Hint>
        </>
      );
      break;
    }
    case 'style': {
      const parts = new Set(o.styleParts ?? DEFAULT_STYLE_PARTS);
      const toggle = (id: StylePart) => {
        const next = STYLE_PARTS.map((p) => p.id).filter((x) => (x === id ? !parts.has(x) : parts.has(x)));
        setToolOptions({ styleParts: next });
      };
      body = (
        <>
          <span>Take</span>
          <div className="seg" role="group" aria-label="What the style carries">
            {STYLE_PARTS.map((p) => (
              <button key={p.id} type="button" className={parts.has(p.id) ? 'on' : ''} aria-pressed={parts.has(p.id)} title={`${p.tip} (also for ⌥⌘V)`} onClick={() => toggle(p.id)}>{p.label}</button>
            ))}
          </div>
          <Hint>{getState().selectedIds.length ? 'Click a shape: the selected layers take its style' : 'Select the layers to change (⌘-click or Shift-click here), then click the shape whose style they should take'}</Hint>
        </>
      );
      break;
    }
    case 'polish': {
      const pick = o.polishScript ?? 'ask';
      const chosen = pick === 'ask' ? undefined : polishScript(pick);
      const again = getState().polishLast;
      const againScript = again ? polishScript(again) : undefined;
      const scope = o.polishScope ?? 'lasso';
      // Recently used built-in scripts first (recipes and own scripts are run from the menu).
      const recentBuiltIn = polishRecent.on ? polishRecent.ids.flatMap((id) => POLISH_SCRIPTS.filter((sc) => sc.id === id)) : [];
      body = (
        <>
          <div className="seg" role="group" aria-label="Polish what">
            {SCOPES.map(([id, label, tip]) => (
              <button key={id} type="button" className={scope === id ? 'on' : ''} aria-pressed={scope === id} disabled={id === 'selection' && !selectedIds.length} title={id === 'selection' && !selectedIds.length ? 'Select some layers first' : tip} onClick={() => setToolOptions({ polishScope: id })}>{label}</button>
            ))}
          </div>
          {scope === 'lasso' && <LassoModeSeg />}
          <label className="opt" title="Ask: a menu of scripts opens by every lasso. A script: every lasso runs it at once">
            Script
            <select value={chosen ? pick : 'ask'} onChange={(e) => setToolOptions({ polishScript: e.target.value })}>
              <option value="ask">Ask after each lasso</option>
              {recentBuiltIn.length > 0 && <optgroup label="Recent">{recentBuiltIn.map((s) => <option key={`r${s.id}`} value={s.id}>{s.name}</option>)}</optgroup>}
              <optgroup label={recentBuiltIn.length ? 'All scripts' : 'Scripts'}>{POLISH_SCRIPTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
            </select>
          </label>
          {chosen && <PolishSettings script={chosen} />}
          <button type="button" className="btn-chip" disabled={!againScript || (scope === 'lasso' && !getState().polishLasso)} title="Run the last script again (with the settings it has now)" onClick={() => again && runPolish(again)}>
            Run again{againScript ? `: ${againScript.name}` : ''}
          </button>
          {(scope !== 'lasso' || getState().polishLasso) && !getState().polishMenu && (
            <button type="button" className="btn-chip on" onClick={() => (scope !== 'lasso' && chosen ? runPolish(chosen.id) : setUi({ polishMenu: true }))}>{scope !== 'lasso' && chosen ? `Run ${chosen.name}` : 'Scripts…'}</button>
          )}
          <Hint>{(o.polishLassoMode ?? 'free') === 'polygon' && scope === 'lasso'
            ? `Click the corners round what to tidy · click the first one, double-click or press Enter to close · ⌫ removes the last corner · Esc cancels · Shift when you start: add to the lasso · Alt: take away`
            : 'Drag around what to tidy · Shift-drag adds to the lasso, Alt-drag takes away · Click to let go · Esc clears it'} · Hover a script in the menu to preview it (red goes, green comes)</Hint>
        </>
      );
      break;
    }
    case 'pose': {
      const flipId = selectedId && chainNow(selectedId)?.ids.length && (chainNow(selectedId)!.ids.length >= 2) ? selectedId : null;
      body = (
        <>
          <button type="button" className="btn-chip" disabled={!flipId} title="The selected limb bends its middle joint the other way (an elbow or knee), its hand or foot staying put" onClick={() => {
            if (!flipId) return;
            const r = flipBend(flipId);
            if (r === 'limit') showToast('This joint only bends one way (its limits are under Properties → Joint).');
            else if (r === 'straight') showToast('The limb is straight: bend it a little first, then flip.');
          }}>Flip bend</button>
          <button type="button" id="pose-pin" className="btn-chip" disabled={!selectedId || !bonesOf(getState().project.nodes).has(selectedId)} title="The selected hand or foot stays where it is on the artboard from the playhead for 1 s, while the body moves (P). Change how long under Properties → Constraints." onClick={() => pinBone(selectedId)}>Pin</button>
          <button type="button" id="pose-look" className="btn-chip" disabled={!selectedId} title="The selected bone (a head, an eye) keeps facing a layer you click next, from the playhead on, the way it faces it now" onClick={() => void addLookAt(selectedId)}>Look at…</button>
          <button type="button" id="pose-look-spot" className="btn-chip" disabled={!selectedId} title="The selected bone (a head, an eye) keeps facing a spot you click next, from the playhead on; drag the spot's mark to move it later" onClick={() => void addLookAtPoint(selectedId)}>Look at a spot…</button>
          <button type="button" id="pose-hold" className="btn-chip" disabled={!selectedId} title="The selected layer (a ball, a cup) moves with a layer you click next (a hand), from the playhead on" onClick={() => void addHold(selectedId)}>Hold…</button>
          <button type="button" id="pose-springy" className={`btn-chip${selectedId && springOf(getState().project, selectedId) ? ' on' : ''}`} aria-pressed={!!(selectedId && springOf(getState().project, selectedId))} disabled={!selectedId || !canBeSpringy(getState().project, selectedId)} title="The selected bone and every bone hanging from it lag behind when the body moves and wobble back: a tail, hair, an antenna. Settings under Properties → Joint" onClick={() => toggleSpringyBelow(selectedId)}>Springy</button>
          <button type="button" id="pose-add-bones" className="btn-chip" disabled={!selectedId || !canSkin(lookupNode(getState().project.nodes, selectedId))} title="The selected shape (a noodle arm, a tail, drawn in one piece) gets 3 bones along its middle and bends smoothly with them" onClick={() => addBonesTo(selectedId)}>Add bones</button>
          <button type="button" id="pose-bind" className="btn-chip" disabled={!canBindSelection(getState().selectedIds)} title="In Layers, select a drawn shape and the chain of bones it should follow (⌘-click or Shift-click), then press this: the shape bends with the bones, as they are now" onClick={() => bindToBones(getState().selectedIds)}>Bind to bones</button>
          <button type="button" className="btn-chip" title="The selected parts of a figure (body, head, arms, legs… side by side) become a rig: groups with pivots where the parts overlap. Make sure each part overlaps the one it hangs from." onClick={() => makeRig()}>Make rig</button>
          <button type="button" className={`btn-chip${o.poseKeyAll ? ' on' : ''}`} aria-pressed={!!o.poseKeyAll} title="Key every joint you turn, even ones that aren't animated yet (so poses at different moments don't change each other)" onClick={() => setToolOptions({ poseKeyAll: !o.poseKeyAll })}>Key every joint</button>
          <Hint>{hasRig() ? 'Drag a hand or foot: the limb follows · drag a bone to turn it · Shift: only that bone · drag the root to move the figure · click a joint for its limits' : 'Nothing to pose yet: select the parts of a figure and press Make rig (or group them by hand, pivots at the joints)'}</Hint>
        </>
      );
      break;
    }
    case 'motion': {
      const mo = motionOptions(o);
      const many = motionTargets().length > 1;
      const path = mo.record === 'path';
      const chip = (on: boolean, label: string, title: string, patch: Partial<ToolOptions>) => (
        <button type="button" className={`btn-chip${on ? ' on' : ''}`} aria-pressed={on} title={title} onClick={() => setToolOptions(patch)}>{label}</button>
      );
      body = (
        <>
          <div className="seg" role="group" aria-label="Record">
            {([['path', 'Path', 'Draw where the layers go'], ['rotation', 'Turn', 'Record turning: drag up to turn one way, down the other'], ['scale', 'Size', 'Record size: drag up to grow, down to shrink'], ['opacity', 'Fade', 'Record opacity: drag down to fade out, up to come back']] as const).map(([id, label, tip]) => (
              <button key={id} type="button" className={mo.record === id ? 'on' : ''} aria-pressed={mo.record === id} title={tip} onClick={() => setToolOptions({ motionRecord: id })}>{label}</button>
            ))}
          </div>
          <label className="opt motion-smoothing" title={path ? 'How closely the path follows your hand: low keeps every wobble, high gives a clean curve with few keys' : 'How closely the keys follow your hand: low keeps every wobble, high gives a few smooth keys'}>
            Smoothing
            <input type="range" min={0} max={100} value={mo.smoothing} onChange={(e) => setToolOptions({ motionSmoothing: parseInt(e.target.value, 10) })} />
          </label>
          {path && (
            <label className="opt" title="As drawn: the speed you drew, pauses included · Even speed: your path at a steady speed · Eased: your path, starting and stopping softly (both take as long as you did)">
              Timing
              <select value={mo.timing} onChange={(e) => setToolOptions({ motionTiming: e.target.value as 'drawn' | 'even' | 'ease' })}>
                <option value="drawn">As drawn</option>
                <option value="even">Even speed</option>
                <option value="ease">Eased</option>
              </select>
            </label>
          )}
          <div className="seg" role="group" aria-label="Speed">
            {([[0.5, '½×', 'Draw in slow motion: it plays twice as fast as you drew'], [1, '1×', 'Plays as fast as you drew'], [2, '2×', 'Plays at half the speed you drew: a long, slow move drawn quickly']] as const).map(([v, label, tip]) => (
              <button key={v} type="button" className={mo.speed === v ? 'on' : ''} aria-pressed={mo.speed === v} title={tip} onClick={() => setToolOptions({ motionSpeed: v })}>{label}</button>
            ))}
          </div>
          {chip(mo.startOnMove, 'Start on move', 'The clock starts when the pen first moves, so a pause before you start is not recorded', { motionStartOnMove: !mo.startOnMove })}
          {path && chip(mo.turn, 'Turn along', 'The layers turn to face the way they go', { motionTurn: !mo.turn })}
          {path && chip(mo.loop, 'Loop', 'If you end near where you started, the path ends exactly there, so it can play round and round', { motionLoop: !mo.loop })}
          {/* Pen-only: shown in Tablet mode (the bar is long enough without it). */}
          {path && getState().tabletMode && (
            <label className="opt" title="With a pen: pressing harder makes the layers bigger or more solid (a medium press keeps them as they are), and leaning the pen another way turns them. A mouse does neither">
              Pen
              <select value={`${mo.pressure}${mo.tilt ? '+tilt' : ''}`} onChange={(e) => { const [pr, tl] = e.target.value.split('+'); setToolOptions({ motionPressure: pr as 'none' | 'scale' | 'opacity', motionTilt: tl === 'tilt' }); }}>
                <option value="none">Nothing</option>
                <option value="scale">Pressure: size</option>
                <option value="opacity">Pressure: opacity</option>
                <option value="none+tilt">Tilt: turn</option>
                <option value="scale+tilt">Size and turn</option>
                <option value="opacity+tilt">Opacity and turn</option>
              </select>
            </label>
          )}
          {many && (
            <NumberOption label="One after another" title="With several layers selected: each one starts this many seconds after the one before (0: all together)" value={mo.gap} min={0} max={10} step={0.05} suffix="s" onChange={(v) => setToolOptions({ motionGap: Math.max(0, v) })} />
          )}
          <Hint>{!motionTargets().length ? 'Select what should move, then draw its path here' : path ? 'Draw the path: the selected layers follow your pen, at the speed you draw · hold still to pause · draw again over the same time to redo it' : 'Drag up and down anywhere: the value follows while the playhead runs · hold still to keep it · draw again over the same time to redo it'}</Hint>
        </>
      );
      break;
    }
    case 'motiontool': {
      const scope = o.motionScope ?? 'range';
      const chosen = o.motionScriptId && motionScript(o.motionScriptId) ? o.motionScriptId : 'ask';
      const again = chosen !== 'ask' ? chosen : getState().motionLast;
      body = (
        <>
          <div className="seg" role="group" aria-label="What to change">
            {([['range', 'Range', 'What you drag across in the timeline: some layers, over a stretch of time'], ['selection', 'Selection', 'The selected layers, over the play range (or the whole animation)'], ['all', 'Whole animation', 'Every animated layer, start to end']] as const).map(([id, label, tip]) => (
              <button key={id} type="button" className={scope === id ? 'on' : ''} aria-pressed={scope === id} title={tip} onClick={() => setUi({ toolOptions: { ...o, motionScope: id }, motionPreview: null })}>{label}</button>
            ))}
          </div>
          <label className="opt" title="Ask: a menu of scripts opens when you let go of the range. Or always run one script">
            Script
            <select value={chosen} onChange={(e) => setToolOptions({ motionScriptId: e.target.value })}>
              <option value="ask">Ask</option>
              {MOTION_SCRIPTS.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
            </select>
          </label>
          {chosen !== 'ask' && <MotionSettings id={chosen} />}
          {again && <button type="button" className="btn-chip" title={`Run ${motionScript(again)?.name} on ${motionScopeText()}`} onClick={() => runMotion(again)}>{chosen !== 'ask' ? 'Run' : 'Run again'}</button>}
          <button type="button" className="btn-chip" title="The menu of motion scripts" onClick={() => { const r = document.querySelector('.timeline')?.getBoundingClientRect(); setUi({ motionMenu: { left: Math.max(8, (r?.right ?? window.innerWidth) - 340), top: Math.max(60, (r?.top ?? 500) - 440) }, motionCheck: null }); }}>Scripts…</button>
          <button type="button" className="btn-chip" title="Look over the whole animation for pops, flashing, keys between frames, lockstep moves and jumps at the loop, each with a fix" onClick={() => { const r = document.querySelector('.timeline')?.getBoundingClientRect(); openMotionCheck({ left: Math.max(8, (r?.right ?? window.innerWidth) - 380), top: Math.max(60, (r?.top ?? 500) - 440) }); }}>Check</button>
          <Hint>{scope === 'range' ? 'Drag across layers and a stretch of time in the timeline, then pick a script · Shift-drag adds layers, Alt-drag takes them away · a box on the canvas picks the layers · Esc lets go' : `${motionScopeText()} · Scripts… or Run · drag a box on the canvas to pick layers`}</Hint>
        </>
      );
      break;
    }
    case 'lowpoly':
      body = (
        <>
          <div className="seg" role="group" aria-label="Dragging a point or a side">
            <button type="button" id="lp-connect" className={(o.lpMode ?? 'connect') === 'connect' ? 'on' : ''} aria-pressed={(o.lpMode ?? 'connect') === 'connect'} title="Connect: drag from a point or a side to draw a line that joins them: to a side, a triangle; across faces, a cut (press L to switch)" onClick={() => setToolOptions({ lpMode: 'connect' })}>Connect</button>
            <button type="button" id="lp-move" className={o.lpMode === 'move' ? 'on' : ''} aria-pressed={o.lpMode === 'move'} title="Move: drag points or sides to place them (press L to switch)" onClick={() => setToolOptions({ lpMode: 'move' })}>Move</button>
          </div>
          <label className="opt" title="Colour of new faces when they are not coloured from a reference image">
            Colour <ColorInput label="New faces" value={o.lpColor ?? '#4ade80'} onChange={(c) => setToolOptions({ lpColor: c })} />
          </label>
          <label className="opt" title="Colour each face with the average colour of the reference image under it (updates as points move; faces you recolour by hand keep their colour)">
            <input type="checkbox" checked={o.lpFromRef !== false} onChange={(e) => setToolOptions({ lpFromRef: e.target.checked })} /> Colours from reference
          </label>
          <button type="button" className="btn-chip" disabled={!lowPolyTarget()} title="Colour the mesh's faces from the reference again (after changing the palette or the picture). Faces you coloured by hand keep their colour." onClick={() => { const t = lowPolyTarget(); if (t) editMesh(t, (m) => m); }}>Recolour</button>
          <button type="button" className="btn-chip" disabled={!lowPolyTarget()} title="Neighbouring faces of the same colour become one shape: fewer paths, a smaller SVG, and no hairline between them (a palette makes more of them match)" onClick={() => { const t = lowPolyTarget(); if (t) editMesh(t, mergeFlat); }}>Merge flat areas</button>
          <label className="opt" title="Fewer, cleaner colours: similar colours from the reference become one">
            Palette
            <select value={o.lpPalette ?? 0} onChange={(e) => setToolOptions({ lpPalette: Number(e.target.value) })}>
              <option value={0}>free</option><option value={6}>6 colours</option><option value={12}>12 colours</option><option value={24}>24 colours</option>
            </select>
          </label>
          <label className="opt" title="New points snap onto edges in the reference image (hold ⌘/Ctrl for a free point)">
            <input type="checkbox" checked={o.lpSnap !== false} onChange={(e) => setToolOptions({ lpSnap: e.target.checked })} /> Snap to image edges
          </label>
          <button type="button" className="btn-chip" disabled={!lowPolyTarget()} title="Cuts every shape with more than three corners into triangles; the sides you drew stay. To cut only some, Shift-click them and press Triangles." onClick={() => { const t = lowPolyTarget(); if (t) editMesh(t, (m) => fillWithTriangles(m)); }}>Fill with triangles</button>
          <button type="button" className="btn-chip" disabled={!lowPolyTarget()} title="Evens out thin triangles in the whole mesh. Triangles only change when you ask: to tidy a few, Shift-click them and press Tidy." onClick={() => { const t = lowPolyTarget(); if (t) editMesh(t, (m) => delaunay(m)); }}>Tidy triangles</button>
        </>
      );
      break;
    case 'width': {
      const target = node && (node.type === 'path' || node.type === 'rect' || node.type === 'ellipse') ? node : null;
      body = (
        <>
          <span>Profile</span>
          <div className="seg" role="group" aria-label="Width profile">
            <button type="button" className={!target?.widthProfile?.length ? 'on' : ''} disabled={!target} onClick={() => setWidthProfile(null)} title="Same width everywhere">Uniform</button>
            {Object.entries(WIDTH_PROFILES).map(([id, prof]) => (
              <button key={id} type="button" disabled={!target} title={prof.label} aria-label={prof.label} onClick={() => setWidthProfile(prof.points)}>
                <svg width="30" height="14" viewBox="0 0 30 14" aria-hidden="true"><path d={profileIcon(prof.points)} fill="currentColor" /></svg>
              </button>
            ))}
          </div>
          {target && <WidthProfileEditor ids={selectedIds.filter((sid) => { const n = lookupNode(project.nodes, sid); return !!n && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse'); })} profile={target.widthProfile} width={170} height={28} compact />}
          <Hint>{target ? 'Drag out from the line to make it wider or thinner there · drag a ◆ along the line · double-click a ◆ to remove it' : 'Select a line or shape with a stroke'}</Hint>
        </>
      );
      break;
    }
    case 'assistant': {
      const count = project.assistants?.length ?? 0;
      const kind = o.assistKind ?? 'line';
      body = (
        <>
          <span>Add</span>
          <div className="seg" role="group" aria-label="Assistant kind">
            {ASSIST_KINDS.map((k) => (
              <button key={k.id} type="button" className={kind === k.id ? 'on' : ''} aria-pressed={kind === k.id} title={k.tip} onClick={() => setToolOptions({ assistKind: k.id })}>{k.label}</button>
            ))}
          </div>
          {kind === 'mirror' ? <MirrorOptions /> : <AssistPicker always />}
          <button type="button" className={`btn-chip${canvasPrefs.showAssistants !== false ? ' on' : ''}`} aria-pressed={canvasPrefs.showAssistants !== false} title="Show assistants when using other tools (hidden ones don't snap)" onClick={() => setCanvasPrefs({ showAssistants: canvasPrefs.showAssistants === false })}>Show</button>
          <span className="opt-divider" aria-hidden="true" />
          <button type="button" className="btn-chip" disabled={!selectedAssistant} onClick={() => selectedAssistant && removeAssistant(selectedAssistant)}>Delete</button>
          <button type="button" className="btn-chip" disabled={!count} onClick={clearAssistants}>Clear all{count ? ` (${count})` : ''}</button>
          {count >= MAX_ASSISTANTS && <span className="opt-editing">{MAX_ASSISTANTS} is the most; delete one to add another</span>}
          <Hint>{ASSIST_KINDS.find((k) => k.id === kind)!.hint} · Keys 1–9 pick the one to draw with, 0 none</Hint>
        </>
      );
      break;
    }
    case 'area': {
      const a = project.drawArea;
      const poly = (o.areaMode ?? 'free') === 'polygon';
      body = (
        <>
          <div className="seg" role="group" aria-label="How to draw the area">
            <button type="button" className={!poly ? 'on' : ''} aria-pressed={!poly} title="Drag round where the drawing tools may draw" onClick={() => setToolOptions({ areaMode: 'free' })}>Free hand</button>
            <button type="button" className={poly ? 'on' : ''} aria-pressed={poly} title="Click the corners of the area" onClick={() => setToolOptions({ areaMode: 'polygon' })}>Polygon</button>
          </div>
          <label className="opt" title="Protect the area instead: the tools work everywhere except inside it">
            <input type="checkbox" id="area-outside" checked={!!a?.outside} disabled={!a} onChange={(e) => setDrawArea({ outside: e.target.checked })} /> Outside
          </label>
          {a && <button type="button" className={`btn-chip${!a.off ? ' on' : ''}`} aria-pressed={!a.off} title={a.off ? 'Off: the tools work everywhere (the area is kept)' : 'On: the Pencil, Pen, Shapes and Erase only work in the area'} onClick={() => setDrawArea({ off: !a.off })}>{a.off ? 'Off' : 'On'}</button>}
          <button type="button" className="btn-chip" disabled={!a} onClick={() => setDrawArea(null)}>Clear area</button>
          <Hint>{poly
            ? 'Click the corners · click the first one, double-click or press Enter to close · ⌫ removes the last corner · Esc cancels · Shift when you start: add another piece · Alt: cut a piece out'
            : 'Drag round where the tools may draw · Shift: add another piece · Alt: cut a piece out'} · Then the Pencil, Pen, Shapes and Erase only work inside it (never exported)</Hint>
        </>
      );
      break;
    }
    case 'builder':
      body = <><CombineButtons /><Hint>Or by hand: drag across regions to join them into one shape · Alt-drag to remove regions · Click a region to split it off</Hint></>;
      break;
    case 'text':
      body = <Hint>Click on the canvas and type right there · Click (or double-click with Select) a text to change it · Enter or Esc finishes · Font, size and Along a path are in Properties → Text</Hint>;
      break;
    case 'shape':
      body = (
        <>
          <div className="shape-pick" role="group" aria-label="Shape">
            {(Object.keys(SHAPE_LABELS) as ShapeKind[]).map((k) => (
              <button key={k} type="button" className={`tool-btn small${o.shape === k ? ' on' : ''}`} aria-label={SHAPE_LABELS[k]} aria-pressed={o.shape === k} title={SHAPE_LABELS[k]} onClick={() => setToolOptions({ shape: k })}>
                <Icon d={SHAPE_ICONS[k]} size={16} />
              </button>
            ))}
          </div>
          {(o.shape === 'rect' || o.shape === 'polygon' || o.shape === 'star') && (
            <NumberOption label="Corner radius" value={o.cornerRadius} min={0} max={999} onChange={(v) => setToolOptions({ cornerRadius: v })} />
          )}
          {(o.shape === 'line' || o.shape === 'arrow' || (o.shape !== 'logo' && o.shapeLook !== 'fill')) && <LineWidthOption width={o.lineWidth} />}
          {o.shape === 'polygon' && <NumberOption label="Sides" value={o.sides} min={3} max={24} onChange={(v) => setToolOptions({ sides: Math.round(v) })} />}
          {o.shape === 'star' && (
            <>
              <NumberOption label="Points" value={o.starPoints} min={3} max={24} onChange={(v) => setToolOptions({ starPoints: Math.round(v) })} />
              <NumberOption label="Inner" value={Math.round(o.innerRatio * 100)} min={10} max={95} suffix="%" onChange={(v) => setToolOptions({ innerRatio: v / 100 })} />
            </>
          )}
          <MirrorChip />
          <AreaChip />
          <Hint>{o.shape === 'logo' ? 'Drag to draw the menagori logo (a group of layers) · Shift: keep its proportions · Alt: from centre' : 'Drag to draw · Shift: equal sides / 45° · Alt: from centre'}</Hint>
        </>
      );
      break;
  }

  const pt = polishToolById(tool);
  if (pt) body = <PolishToolBar pt={pt} />;
  const own = TOOLS.find((t) => t.id === tool);
  const title = pt ? pt.name : tool === 'shape' ? SHAPE_LABELS[o.shape] : own?.modeOf ? TOOLS.find((t) => t.id === own.modeOf)?.label : own?.label;
  return (
    <div className="tool-options" role="toolbar" aria-label="Tool options">
      <span className="opt-title">{title}</span>
      <span className="opt-divider" aria-hidden="true" />
      {body}
    </div>
  );
}

const SCOPES = [['lasso', 'Lasso', 'What you drag a lasso around'], ['selection', 'Selection', 'The selected layers'], ['all', 'Whole drawing', 'Everything (inside the group you are in)']] as const;

/** The polish lasso: drag it free hand, or click a polygon's corners. */
function LassoModeSeg() {
  const { toolOptions } = useEditor();
  const poly = (toolOptions.polishLassoMode ?? 'free') === 'polygon';
  return (
    <div className="seg" role="group" aria-label="How to draw the lasso">
      <button type="button" className={!poly ? 'on' : ''} aria-pressed={!poly} title="Drag round what to polish" onClick={() => setToolOptions({ polishLassoMode: 'free' })}>Free hand</button>
      <button type="button" id="polish-polygon" className={poly ? 'on' : ''} aria-pressed={poly} title="Click the corners round what to polish (straight sides)" onClick={() => setToolOptions({ polishLassoMode: 'polygon' })}>Polygon</button>
    </div>
  );
}

/** A polish tool's bar: what it works on, its settings (a script's own copy), Run, Edit…. */
function PolishToolBar({ pt }: { pt: PolishTool }) {
  const { polishLasso, toolOptions, selectedIds } = useEditor();
  const polishLassoPoly = (toolOptions.polishLassoMode ?? 'free') === 'polygon';
  const recipe = isRecipeId(pt.item) ? getRecipe(pt.item) : undefined;
  const script = recipe ? undefined : polishScript(pt.item);
  const ready = pt.scope !== 'lasso' || !!polishLasso;
  return (
    <>
      <div className="seg" role="group" aria-label="Polish what">
        {SCOPES.map(([id, label, tip]) => (
          <button key={id} type="button" className={pt.scope === id ? 'on' : ''} aria-pressed={pt.scope === id} disabled={id === 'selection' && !selectedIds.length} title={id === 'selection' && !selectedIds.length ? 'Select some layers first' : tip} onClick={() => updatePolishTool(pt.id, { scope: id })}>{label}</button>
        ))}
      </div>
      {pt.scope === 'lasso' && <LassoModeSeg />}
      {recipe && <span className="opt-note" title={recipe.steps.map((st, i) => `${i + 1}. ${polishScript(st.script)?.name ?? st.script}`).join('\n')}>Recipe, {recipe.steps.length} step{recipe.steps.length === 1 ? '' : 's'}</span>}
      {script && <PolishSettings script={script} />}
      <button type="button" className="btn-chip on" disabled={!ready} title={ready ? 'Run it (Enter)' : 'Drag a lasso round what to polish first'} onClick={() => runPolishItem(pt.item)}>Run</button>
      <button type="button" className="btn-chip" title="Change its name, icon or settings, or remove it (Settings → Polish scripts)" onClick={openPolishSettings}>Edit…</button>
      <Hint>{pt.scope === 'lasso' ? `${polishLassoPoly ? 'Click the corners round what to change (close on the first one, double-click or Enter)' : 'Drag around what to change'}: the preview shows what it would do (red goes, green comes) · Enter or Run does it · Shift adds, Alt takes away · Esc lets go` : 'The preview shows what it would do (red goes, green comes) · Enter or Run does it'}</Hint>
    </>
  );
}

const ALIGN_BUTTONS: { mode: AlignMode; label: string; icon: string }[] = [
  { mode: 'left', label: 'Align left', icon: ICONS.alignLeft },
  { mode: 'hcenter', label: 'Align horizontal centres', icon: ICONS.alignHCenter },
  { mode: 'right', label: 'Align right', icon: ICONS.alignRight },
  { mode: 'top', label: 'Align top', icon: ICONS.alignTop },
  { mode: 'vmiddle', label: 'Align vertical centres', icon: ICONS.alignVMiddle },
  { mode: 'bottom', label: 'Align bottom', icon: ICONS.alignBottom },
];

/** Select tool with something selected: align and distribute, above the canvas. */
function AlignOptions() {
  const { selectedIds } = useEditor();
  const [choice, setChoice] = useState<'auto' | AlignTarget>('auto');
  const target: AlignTarget = choice === 'auto' ? (selectedIds.length > 1 ? 'selection' : 'artboard') : choice;
  const canDistribute = selectedIds.length >= 3;
  return (
    <>
      <span className="opt-label">Align{selectedIds.length > 1 ? ` ${selectedIds.length} layers` : ''}</span>
      <div className="opt-align" role="group" aria-label="Align and distribute">
        {ALIGN_BUTTONS.map((b) => (
          <button key={b.mode} type="button" className="icon-btn small" aria-label={b.label} title={b.label} onClick={() => alignSelection(b.mode, target)}><Icon d={b.icon} size={16} /></button>
        ))}
        <button type="button" className="icon-btn small" aria-label="Distribute horizontally" title={canDistribute ? 'Distribute horizontally' : 'Select 3 or more layers to distribute'} disabled={!canDistribute} onClick={() => distributeSelection('x')}><Icon d={ICONS.distributeH} size={16} /></button>
        <button type="button" className="icon-btn small" aria-label="Distribute vertically" title={canDistribute ? 'Distribute vertically' : 'Select 3 or more layers to distribute'} disabled={!canDistribute} onClick={() => distributeSelection('y')}><Icon d={ICONS.distributeV} size={16} /></button>
      </div>
      <label className="opt" htmlFor="align-target">
        <span className="opt-label">to</span>
        <select id="align-target" value={choice} onChange={(e) => setChoice(e.target.value as 'auto' | AlignTarget)}>
          <option value="auto">Auto ({selectedIds.length > 1 ? 'selection' : 'artboard'})</option>
          <option value="artboard">Artboard</option>
          <option value="selection">Selection</option>
        </select>
      </label>
      <span className="opt-divider" aria-hidden="true" />
      <div className="opt-align opt-turn" role="group" aria-label="Turn and flip">
        <button type="button" className="icon-btn small" aria-label="Turn left 90°" title="Turn left 90° (a quarter turn back)" onClick={() => turnSelection(-90)}><Icon d={ICONS.turnLeft} size={16} /></button>
        <button type="button" className="icon-btn small" aria-label="Turn right 90°" title="Turn right 90° (a quarter turn)" onClick={() => turnSelection(90)}><Icon d={ICONS.turnRight} size={16} /></button>
        <button type="button" className="icon-btn small" aria-label="Flip horizontal" title="Flip horizontal: mirror left and right (⇧H)" onClick={() => flipSelection('h')}><Icon d={ICONS.flipH} size={16} /></button>
        <button type="button" className="icon-btn small" aria-label="Flip vertical" title="Flip vertical: mirror top and bottom (⇧V)" onClick={() => flipSelection('v')}><Icon d={ICONS.flipV} size={16} /></button>
      </div>
    </>
  );
}

const COMBINE_BUTTONS: { op: CombineOp; icon: string; helper?: (typeof COMBINE_HELPERS)[keyof typeof COMBINE_HELPERS] }[] = [
  { op: 'join', icon: ICONS.combineJoin, helper: COMBINE_HELPERS.join },
  { op: 'cut', icon: ICONS.combineCut, helper: COMBINE_HELPERS.cut },
  { op: 'overlap', icon: ICONS.combineOverlap, helper: COMBINE_HELPERS.overlap },
  { op: 'exclude', icon: ICONS.combineExclude },
  { op: 'split', icon: ICONS.combineSplit },
];

/** Shape builder bar: one-click combine of the selected closed or filled shapes; hovering a button previews it on the canvas. */
function CombineButtons() {
  const { selectedIds, project, time } = useEditor();
  const closed = builderLayers(project.nodes, selectedIds, time).shapes.length;
  const ok = closed >= 2;
  return (
    <div className="opt-align opt-combine" role="group" aria-label="Combine shapes" onPointerLeave={() => setUi({ combinePreview: null })}>
      {COMBINE_BUTTONS.map((b) => (
        <button key={b.op} type="button" className="icon-btn small" aria-label={COMBINE_LABELS[b.op].label}
          title={ok ? COMBINE_LABELS[b.op].tip : 'Select two or more filled or closed shapes (Shift-click) to combine them'} disabled={!ok}
          onPointerEnter={() => ok && setUi({ combinePreview: b.op })} onFocus={() => ok && setUi({ combinePreview: b.op })} onBlur={() => setUi({ combinePreview: null })}
          onClick={() => combineSelection(b.op)}>
          <Icon d={b.icon} helper={b.helper} size={16} />
        </button>
      ))}
    </div>
  );
}

/** Assistant tool, Mirror picked: across a line or round a centre (how many copies), on / off, remove. */
function MirrorOptions() {
  const { project } = useEditor();
  const m = project.mirror;
  if (!m) return <span className="opt-editing">Drag on the canvas to place the mirror</span>;
  const round = m.copies >= 2;
  return (
    <>
      <div className="seg" role="group" aria-label="Mirror">
        <button type="button" className={!round ? 'on' : ''} aria-pressed={!round} title="Mirrored across the line, like a reflection" onClick={() => setMirror({ copies: 1 })}>Across a line</button>
        <button type="button" className={round ? 'on' : ''} aria-pressed={round} title="Copies turned round the centre (the first dot), like a flower or a kaleidoscope" onClick={() => setMirror({ copies: round ? m.copies : 6 })}>Round a centre</button>
      </div>
      {round && <NumberOption label="Copies" value={m.copies} min={2} max={12} onChange={(v) => setMirror({ copies: Math.round(v) })} title="How many copies in all, evenly round the centre" />}
      <button type="button" className={`btn-chip${!m.off ? ' on' : ''}`} aria-pressed={!m.off} title={m.off ? 'Mirror off: drawings are not copied (turn on to use it again)' : 'Mirror on: new drawings get mirrored copies'} onClick={() => setMirror({ off: !m.off })}>{m.off ? 'Off' : 'On'}</button>
      <button type="button" className="btn-chip" onClick={() => setMirror(null)}>Remove mirror</button>
    </>
  );
}

/** Pencil, Pen and Shapes: the mirror on / off, when there is one. */
function MirrorChip() {
  const { project, canvasPrefs } = useEditor();
  const m = project.mirror;
  if (!m || canvasPrefs.showAssistants === false) return null;
  return (
    <button type="button" id="mirror-chip" className={`btn-chip icon-chip${!m.off ? ' on' : ''}`} aria-pressed={!m.off} aria-label="Mirror drawing"
      title={`Mirror ${m.off ? 'off' : 'on'}: ${m.copies >= 2 ? `${m.copies} copies round a centre` : 'a mirrored copy across the line'} (place it with the Assistant tool, K)`}
      onClick={() => setMirror({ off: !m.off })}>
      <Icon d={ICONS.flipH} size={16} />
    </button>
  );
}

/** Pencil, Pen and Shapes: the drawing area on / off, when there is one. */
function AreaChip() {
  const { project } = useEditor();
  const a = project.drawArea;
  if (!a) return null;
  return (
    <button type="button" id="area-chip" className={`btn-chip icon-chip${!a.off ? ' on' : ''}`} aria-pressed={!a.off} aria-label="Drawing area"
      title={`Drawing area ${a.off ? 'off' : 'on'}: ${a.outside ? 'the tools work only outside it' : 'the tools work only inside it'} (the Drawing area tool, D, changes it)`}
      onClick={() => setDrawArea({ off: !a.off })}>
      <Icon d={ICONS.toolArea} size={16} />
    </button>
  );
}

/** Point select's two modes: editing points, and Extend / Shorten (A again) for lines' ends. */
function PointMode() {
  const { tool } = useEditor();
  return (
    <div className="seg" role="group" aria-label="Point select does">
      <button type="button" id="mode-points" className={tool === 'direct' ? 'on' : ''} aria-pressed={tool === 'direct'} title="Move points and handles, bend segments (A)" onClick={() => setTool('direct')}>Points</button>
      <button type="button" id="mode-extend" className={tool === 'extend' ? 'on' : ''} aria-pressed={tool === 'extend'} title="Click a line's end: grow it to the next thing it meets, or cut it back to the last crossing (A again)" onClick={() => setTool('extend')}>Extend / Shorten</button>
    </div>
  );
}
