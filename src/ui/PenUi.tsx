// Tablet mode: pen side buttons, the round quick menu and the floating pen bar.
//   What the side buttons and the eraser end do is set per tool in Settings → Pen buttons
//   (core/penButtons.ts; ui/penButtonPrefs.ts). By default:
//   Lower side button (sent as a right-click)  -> quick menu
//   Upper side button (sent as a middle-click) -> click: undo (pen tool mid-path: remove the last point;
//                                                 Extend: switch Extend / Shorten); drag over the canvas: pan
//   Pencil mid-stroke (its own row in Settings): lower places a point, upper removes the last placed point, never pans

import { IS_MAC } from './platformKeys';
import { isStill } from '../core/projectMode';
import { toolUsable, useStill } from './viewItems';
import { useEffect, useState } from 'react';
import { copySelection, deleteSelectedKeys, deleteSelectedNode, duplicateSelection, editShape, nextAssistant, pasteLast, previousAssistant, selectNode, setPenBarOpen, setTool, setToolOptions, toggleLowPolyMode, toggleFullscreen, toggleTimelineCollapsed, togglePlay } from '../state/actions';
import { lookupNode } from '../core/tree';
import { shapeAt } from '../core/keyframes';
import { canRedo, canUndo, getState, redo, setUi, showToast, undo, useEditor } from '../state/store';
import { canvasCommands } from './canvasCommands';
import { modifierOf, penAction } from '../core/penButtons';
import type { PenAction, PenSlot } from '../core/penButtons';
import { getPenButtons } from './penButtonPrefs';
import { startModifierHold, usePenModifier } from './penModifiers';
import { runPolish } from '../state/polish';
import { Icon, ICONS, SvgIcon } from './Icon';
import { SHAPE_ICONS, useAllTools } from './Tools';
import { currentPolishTool } from '../state/polishTools';
import { runPolishItem } from './polishPrefs';
import { QUICK_ACTIONS, quickMenuIds } from '../core/quickMenu';
import type { QuickAction } from '../core/quickMenu';
import { noteToolUsed, useQuickMenu, useRecentTools } from './quickMenuPrefs';

/** Undo, or take back the last pen point while a path is being drawn. */
function penUndo() {
  if (getState().tool === 'pen' && canvasCommands.penRemoveLast?.()) return;
  undo();
}

/** The tool's own switch: Extend ⇄ Shorten, Pencil ⇄ Erase, Low-poly: Connect ⇄ Move, Pen: finish the path, Polish: run again, a polish tool: run it. */
function toolSwitch() {
  const s = getState();
  const pt = currentPolishTool();
  if (pt) { runPolishItem(pt.item); return; }
  switch (s.tool) {
    case 'extend': {
      const next = (s.toolOptions.extendMode ?? 'extend') === 'extend' ? 'shorten' : 'extend';
      setToolOptions({ extendMode: next });
      showToast(next === 'extend' ? 'Extend' : 'Shorten');
      return;
    }
    case 'lowpoly': toggleLowPolyMode(); return;
    case 'pencil': setTool('erase'); return;
    case 'erase': setTool('pencil'); return;
    case 'pen': canvasCommands.penFinish?.(); return;
    case 'polish': if (s.polishLast) runPolish(s.polishLast); return;
    default: showToast('This tool has no switch of its own (Settings → Pen buttons).');
  }
}

/** Delete whatever is selected: points (Point select), else keyframes, else the layer. */
function deleteSelection() {
  if (canvasCommands.deletePoints?.()) return;
  if (!deleteSelectedKeys()) deleteSelectedNode();
}

/** What a pen button does with the current tool (Settings → Pen buttons). */
export const penButton = (slot: PenSlot): PenAction => penAction(getPenButtons(), getState().tool, slot);

/** Runs a pen button's click action (a side button, or the eraser end when it is not set to erase). */
export function runPenAction(a: PenAction, at: { x: number; y: number }): void {
  const s = getState();
  if (a !== 'quickMenu' && s.quickMenu) setUi({ quickMenu: null });
  switch (a) {
    case 'undo': penUndo(); return;
    case 'redo': redo(); return;
    case 'toolSwitch': toolSwitch(); return;
    case 'quickMenu': setUi({ quickMenu: s.quickMenu ? null : at }); return;
    case 'previousTool': if (s.prevTool) setTool(s.prevTool); return;
    case 'nextAssistant': nextAssistant(); return;
    case 'previousAssistant': previousAssistant(); return;
    case 'delete': deleteSelection(); return;
    case 'fit': canvasCommands.fit?.(); return;
    case 'play': togglePlay(); return;
    default: // pan, zoom, erase and nothing are not clicks
  }
}

/** Upper button: a click runs its click action; a drag that starts over the canvas pans or zooms (as set). */
function startUpperButton(e: PointerEvent) {
  setUi({ quickMenu: null });
  const overCanvas = !!(e.target as Element | null)?.closest?.('.canvas');
  const drag = penButton('upperDrag');
  const z0 = canvasCommands.zoomLevel?.() ?? 1;
  let lx = e.clientX, ly = e.clientY;
  let dragged = false;
  const move = (ev: PointerEvent) => {
    if (!overCanvas || drag === 'nothing') return;
    if (!dragged && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
    dragged = true;
    // Zoom: up zooms in, down out (doubling every 150 px), round the point where the drag began.
    if (drag === 'zoom') canvasCommands.zoomAround?.(z0 * 2 ** ((e.clientY - ev.clientY) / 150), e.clientX, e.clientY);
    else canvasCommands.panBy?.(ev.clientX - lx, ev.clientY - ly);
    lx = ev.clientX; ly = ev.clientY;
  };
  const end = (ev: PointerEvent) => {
    if (ev.type === 'pointerup' && ev.button !== 1 && ev.buttons & 4) return;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    if (!dragged && ev.type === 'pointerup') runPenAction(penButton('upperClick'), { x: e.clientX, y: e.clientY });
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

/** Window-wide side-button handling while tablet mode is on. Mount once. */
export function useTabletButtons() {
  const { tabletMode } = useEditor();
  useEffect(() => {
    if (!tabletMode) return;
    const inMenu = (e: Event) => !!(e.target as Element | null)?.closest?.('.quick-menu');
    const onDown = (e: PointerEvent) => {
      if (e.button !== 1 && e.button !== 2) return;
      if (getState().exportOpen) return;
      e.preventDefault();
      e.stopPropagation();
      // Mid pencil stroke the buttons do their mid-stroke actions (Settings → Pen buttons).
      if (canvasCommands.strokeButton?.(e.button === 2 ? 'lower' : 'upper')) return;
      // Held as a key (Shift, Alt, ⌘): every press until it is let go has that key.
      const mod = modifierOf(penButton(e.button === 2 ? 'lowerClick' : 'upperClick'));
      if (mod) { setUi({ quickMenu: null }); startModifierHold(e, mod); return; }
      if (e.button === 1) { startUpperButton(e); return; }
      if (inMenu(e)) return;
      runPenAction(penButton('lowerClick'), { x: e.clientX, y: e.clientY });
    };
    // Middle-click would start the browser's auto-scroll; right-click its context menu.
    const onMouseDown = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    const onContext = (e: MouseEvent) => { if (!getState().exportOpen) e.preventDefault(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('contextmenu', onContext, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('contextmenu', onContext, true);
    };
  }, [tabletMode]);
}

interface MenuItem { id: string; label: string; icon: string; svg?: string; on?: boolean; run: () => void }

const RADIUS = 96;

const MOD_NAMES = { shift: 'Shift', alt: 'Alt', mod: IS_MAC ? '⌘' : 'Ctrl' } as const;
/** A chip while a pen button is held as a key (Settings → Pen buttons: Hold as …). */
export function PenModifierChip() {
  const mod = usePenModifier();
  if (!mod) return null;
  return <div className="pen-mod-chip" role="status">{MOD_NAMES[mod]} held by the pen</div>;
}

/** Actions that can be fixed in the quick menu (Settings → Pen buttons → Quick menu). */
export const QUICK_ACTION_ITEMS: Record<QuickAction, { label: string; icon: string; run: () => void }> = {
  play: { label: 'Play / pause', icon: ICONS.play, run: togglePlay },
  undo: { label: 'Undo', icon: ICONS.undo, run: penUndo },
  redo: { label: 'Redo', icon: ICONS.redo, run: () => canRedo() && redo() },
  duplicate: { label: 'Duplicate', icon: ICONS.duplicate, run: duplicateSelection },
  delete: { label: 'Delete', icon: ICONS.trash, run: deleteSelection },
  fit: { label: 'Fit to screen', icon: ICONS.maximize, run: () => canvasCommands.fit?.() },
};

/**
 * Round menu at the pen tip: the items fixed in Settings, then the tools used last
 * (core/quickMenu.ts), so the ring stays small.
 */
export function QuickMenu() {
  const { quickMenu, tool, toolOptions, playing, tabletMode } = useEditor();
  const [hover, setHover] = useState<string | null>(null);
  const allTools = useAllTools();
  const prefs = useQuickMenu();
  const recentTools = useRecentTools();

  // Every tool picked counts as used (a mode counts as its tool: Extend → Point select).
  useEffect(() => {
    const own = allTools.find((t) => t.id === tool);
    noteToolUsed(own?.modeOf ?? tool);
  }, [tool, allTools]);

  useEffect(() => {
    if (!quickMenu) return;
    const close = (e: PointerEvent) => {
      if (e.button !== 0) return; // side buttons are handled by useTabletButtons
      if (!(e.target as Element | null)?.closest?.('.quick-menu')) setUi({ quickMenu: null });
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setUi({ quickMenu: null }); } };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc, true); };
  }, [quickMenu]);

  if (!quickMenu || !tabletMode) return null;

  const still = isStill(getState().project);
  const tools = allTools.filter((t) => !t.modeOf && toolUsable(t.id));
  const byId = new Map<string, MenuItem>();
  for (const t of tools) {
    byId.set(t.id, {
      id: t.id,
      label: t.label,
      icon: t.id === 'shape' ? SHAPE_ICONS[toolOptions.shape] : t.icon || ICONS.toolPolish,
      svg: t.svg,
      on: tool === t.id || allTools.some((m) => m.modeOf === t.id && m.id === tool),
      run: () => setTool(t.id),
    });
  }
  for (const a of QUICK_ACTIONS) {
    if (a === 'play' && still) continue;
    const it = QUICK_ACTION_ITEMS[a];
    byId.set(a, a === 'play' ? { id: a, label: playing ? 'Pause' : 'Play', icon: playing ? ICONS.pause : ICONS.play, run: it.run } : { id: a, label: it.label, icon: it.icon, run: it.run });
  }
  const items = quickMenuIds(prefs, recentTools, tools.map((t) => t.id), (id) => byId.has(id)).map((id) => byId.get(id)!);

  // Keep the whole ring on screen.
  const m = RADIUS + 30;
  const cx = Math.min(window.innerWidth - m, Math.max(m, quickMenu.x));
  const cy = Math.min(window.innerHeight - m, Math.max(m, quickMenu.y));
  const centerLabel = hover ? items.find((i) => i.id === hover)?.label : 'Close';

  return (
    <div className="quick-menu" role="menu" aria-label="Quick menu" style={{ left: cx, top: cy }}>
      <div className="qm-ring" aria-hidden="true" />
      <button type="button" className="qm-center" role="menuitem" aria-label="Close quick menu" onClick={() => setUi({ quickMenu: null })}>
        {centerLabel}
      </button>
      {items.map((it, i) => {
        const a = -Math.PI / 2 + (i / items.length) * Math.PI * 2;
        return (
          <button
            key={it.id}
            type="button"
            role="menuitem"
            className={`qm-item${it.on ? ' on' : ''}`}
            aria-label={it.label}
            title={it.label}
            style={{ left: Math.cos(a) * RADIUS, top: Math.sin(a) * RADIUS }}
            onPointerEnter={() => setHover(it.id)}
            onPointerLeave={() => setHover((h) => (h === it.id ? null : h))}
            onClick={() => { setUi({ quickMenu: null }); it.run(); }}
          >
            {it.svg ? <SvgIcon svg={it.svg} size={20} /> : <Icon d={it.icon} size={20} fill={it.id === 'play' && !playing ? 'currentColor' : undefined} />}
          </button>
        );
      })}
    </div>
  );
}

function BarBtn({ label, icon, onClick, disabled, pressed, text }: { label: string; icon?: string; onClick: () => void; disabled?: boolean; pressed?: boolean; text?: string }) {
  return (
    <button type="button" className={`pb-btn${text ? ' wide' : ''}${pressed ? ' on' : ''}`} aria-label={label} title={label} disabled={disabled} aria-pressed={pressed} onClick={onClick}>
      {icon && <Icon d={icon} size={20} />}
      {text && <span>{text}</span>}
    </button>
  );
}

/** Floating bar of big buttons for working without a keyboard. Lives inside the canvas. */
const Z_MIN = -4.32; // about 5%
const Z_MAX = 5; // 3200%

/** Rotation slider value, pulled onto 0 and the 45° steps when close. */
function snapAngle(v: number): number {
  const near = Math.round(v / 45) * 45;
  if (Math.abs(v - near) <= (near === 0 ? 4 : 2)) return near === -180 ? 180 : near;
  return v;
}

export function PenBar({ scale }: { scale: number }) {
  const { tabletMode, penBarOpen, tool, playing, timelineCollapsed, viewRotation, pivotBig } = useEditor();
  const rot = viewRotation || 0;
  const still = useStill();
  if (!tabletMode) return null;
  if (!penBarOpen) {
    return (
      <button type="button" className="pen-bar-open" aria-label="Show pen bar" title="Show pen bar" onClick={() => setPenBarOpen(true)}>
        <Icon d={ICONS.tablet} size={18} />
      </button>
    );
  }
  return (
    <div className="pen-bar" role="toolbar" aria-label="Pen bar">
      <BarBtn label="Undo" icon={ICONS.undo} disabled={!canUndo()} onClick={undo} />
      <BarBtn label="Redo" icon={ICONS.redo} disabled={!canRedo()} onClick={redo} />
      <BarBtn label="Delete" icon={ICONS.trash} onClick={deleteSelection} />
      <BarBtn label="Duplicate" icon={ICONS.duplicate} onClick={duplicateSelection} />
      <BarBtn label="Copy" text="Copy" onClick={copySelection} />
      <BarBtn label="Paste" text="Paste" onClick={pasteLast} />
      <BarBtn label="Bigger pivot marker, easier to grab with the pen" text="Pivot" pressed={pivotBig} onClick={() => setUi({ pivotBig: !pivotBig })} />
      {/* A still has no timeline: no play, no timeline toggle. */}
      {!still && <span className="pb-sep" />}
      {!still && <BarBtn label={playing ? 'Pause' : 'Play'} icon={playing ? ICONS.pause : ICONS.play} onClick={togglePlay} />}
      <span className="pb-sep" />
      <div className="pb-slider" title="Zoom">
        <Icon d={ICONS.zoomView} size={18} />
        <input
          type="range"
          aria-label="Zoom"
          min={Z_MIN}
          max={Z_MAX}
          step={0.01}
          value={Math.log2(scale)}
          onChange={(e) => { const z = 2 ** Number(e.target.value); canvasCommands.zoomTo?.(Math.abs(z - 1) < 0.04 ? 1 : z); }}
        />
        <span className="pb-val">{Math.round(scale * 100)}%</span>
        <BarBtn label="Fit to screen" text="Fit" onClick={() => canvasCommands.fit?.()} />
      </div>
      <span className="pb-sep" />
      <div className="pb-slider" title="Rotate the canvas (view only, not exported)">
        <Icon d={ICONS.rotateView} size={18} />
        <input
          type="range"
          aria-label="Rotate canvas"
          min={-180}
          max={180}
          step={1}
          value={rot}
          onChange={(e) => setUi({ viewRotation: snapAngle(Number(e.target.value)) })}
        />
        <span className="pb-val">{rot}°</span>
        <BarBtn label="Reset rotation" text="Reset" disabled={!rot} onClick={() => setUi({ viewRotation: 0 })} />
      </div>
      <span className="pb-sep" />
      {!still && <BarBtn label={timelineCollapsed ? 'Expand timeline' : 'Collapse timeline'} icon={timelineCollapsed ? ICONS.chevronUp : ICONS.chevronDown} onClick={toggleTimelineCollapsed} />}
      <BarBtn label="Full screen" icon={ICONS.maximize} onClick={toggleFullscreen} />
      {tool === 'pen' && (
        <>
          <span className="pb-sep" />
          <BarBtn label="Remove last point" text="Remove last" onClick={() => canvasCommands.penRemoveLast?.()} />
          <BarBtn label="Finish path" text="Finish" onClick={() => canvasCommands.penFinish?.()} />
        </>
      )}
      {tool === 'pencil' && (
        <>
          <span className="pb-sep" />
          <span className="pb-hint">While drawing: lower button adds a point, upper removes the last. Press harder for a wider line.</span>
          <PencilEditButtons />
        </>
      )}
      <span className="pb-sep" />
      <BarBtn label="Hide pen bar" icon={ICONS.close} onClick={() => setPenBarOpen(false)} />
    </div>
  );
}

/** Pencil, while a drawing is being edited: close it, or finish it. */
function PencilEditButtons() {
  const { selectedId, project, time } = useEditor();
  const node = selectedId ? lookupNode(project.nodes, selectedId) : null;
  const shape = node && node.type !== 'group' && node.type !== 'text' ? shapeAt(node, time) : null;
  if (!node || !shape) return null;
  return (
    <>
      <BarBtn label="Close path" text="Close" disabled={shape.closed} onClick={() => editShape(node.id, (sh) => { sh.closed = true; })} />
      <BarBtn label="Done: the next stroke starts a new drawing" text="Done" onClick={() => selectNode(null)} />
    </>
  );
}
