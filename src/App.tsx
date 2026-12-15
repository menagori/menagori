import { isStill } from './core/projectMode';
import { layersFromClipboardText } from './core/transformGeom';
import { toolUsable, useStill } from './ui/viewItems';
import type { ToolId } from './state/store';
import { currentPolishTool, getPolishTools } from './state/polishTools';
import { runPolishItem } from './ui/polishPrefs';

/** A tool shortcut: any tool that can be used now (a tool without a button is under More tools; time-only tools need an animation). */
const pickTool = (id: ToolId) => { if (toolUsable(id)) setTool(id); };
import { flipSelection, joinSelectedPaths, nudgeSelection, nudgePoints } from './ui/measure';
import { ContextMenu } from './ui/ContextMenu';
import { GrowPanel } from './ui/GrowPanel';
import { RepeatPanel, openRepeat } from './ui/RepeatPanel';
import { useEffect } from 'react';
import { copyStyle, pasteStyle, selectAllLayers, leaveGroup, newGroup, pickAssistant, setPlayRangeEdge, toggleLockSelection, arrangeSelection, cutSelectedLayers, groupSelection, ungroupSelection, swapFillStroke, KEYS_CLIPBOARD_TEXT, copySelectedKeys, copySelectedLayers, duplicateSelection, pasteLayers, pasteInPlace, deleteSelectedKeys, deleteSelectedNode, pasteKeysAtPlayhead, saveProjectFile, selectAllKeys, setTool, stepFrames, toggleFullscreen, toggleTimelineCollapsed, togglePlay } from './state/actions';
import { getState, insideGroupOf, phaseOf, redo, setCanvasPrefs, setPhase, setTime, setUi, undo, useEditor } from './state/store';
import { pinBone } from './state/constraints';
import { Canvas } from './ui/Canvas';
import { LayersPanel } from './ui/LayersPanel';
import { PropertiesPanel } from './ui/PropertiesPanel';
import { Timeline } from './ui/Timeline';
import { PenModifierChip, QuickMenu, useTabletButtons } from './ui/PenUi';
import { TabletSlider } from './ui/TabletSlider';
import { installDragGuard } from './ui/dragGuard';
import { handleFiles, looksLikeSvg, pasteSvgText, useFileDrop } from './ui/fileDrop';
import { LearnLayer } from './learn/LearnLayer';
import { TopBar } from './ui/TopBar';
import { ExportDialog } from './ui/ExportDialog';
import { SettingsDialog } from './ui/SettingsDialog';
import { ProjectsDialog } from './ui/ProjectsDialog';
import { VersionsDialog } from './ui/VersionsDialog';
import { ScriptEditor } from './ui/ScriptEditor';
import { saveNamedVersion } from './state/versions';
import { CommandPalette, isPaletteOpen, setPaletteOpen } from './ui/CommandPalette';

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function App() {
  const editor = useEditor();
  const { playing, toast, tool } = editor;
  const still = useStill();
  // A tool that can't be used here (a time-only tool on a still, a view switch): back to Select.
  const toolOk = toolUsable(tool, editor);
  useEffect(() => { if (!toolOk) setTool('select'); }, [toolOk]);
  useTabletButtons();
  useEffect(() => { installDragGuard(); }, []);

  // Playback: advance the playhead every animation frame.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const s = getState();
      const dt = (now - last) / 1000;
      last = now;
      let t = s.time + dt * (s.playSpeed || 1);
      // A play range limits playback to a part of the timeline.
      const r = s.playRange && s.playRange.to - s.playRange.from > 1e-3 ? s.playRange : null;
      const from = r ? Math.max(0, r.from) : 0, to = r ? Math.min(s.project.duration, r.to) : s.project.duration;
      if (t < from) t = from;
      if (t >= to) {
        if (s.loop) t = from + ((t - from) % (to - from));
        else {
          setUi({ time: to, playing: false });
          return;
        }
      }
      setUi({ time: t });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useFileDrop();
  // Keyboard shortcuts.
  useEffect(() => {
    let pasteInPlaceAt = -Infinity;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘K: search tools, actions, effects, settings and lessons (also while typing in a field).
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(!isPaletteOpen()); return; }
      if (isPaletteOpen()) return;
      // ⌥⌘Z: the History tab (opens it, or goes back to Layers). e.code: ⌥ changes e.key on a Mac.
      if (mod && e.altKey && e.code === 'KeyZ' && !isTyping(e.target)) { e.preventDefault(); setUi({ leftTab: getState().leftTab === 'history' ? 'layers' : 'history' }); return; }
      if (mod && e.key.toLowerCase() === 'z') {
        if (isTyping(e.target)) return;
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      // ⌘G groups the selected layers, ⇧⌘G ungroups.
      if (mod && e.key.toLowerCase() === 'g' && !isTyping(e.target)) { e.preventDefault(); if (e.shiftKey) ungroupSelection(); else if (getState().selectedIds.length) groupSelection(); else newGroup(); return; }
      // ⌘J joins two open paths.
      if (mod && e.key.toLowerCase() === 'j' && !isTyping(e.target)) { e.preventDefault(); joinSelectedPaths(); return; }
      // ⌘L locks / unlocks the selected layers.
      if (mod && e.key.toLowerCase() === 'l' && !isTyping(e.target)) { e.preventDefault(); toggleLockSelection(); return; }
      // ⌘X goes through the browser's cut event (below).
      if (mod && e.key.toLowerCase() === 'x' && !isTyping(e.target)) return;
      // Layer order: ⌘] forward, ⌘[ backward; with Shift to the front / back.
      if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft') && !isTyping(e.target)) {
        e.preventDefault();
        const up = e.code === 'BracketRight';
        arrangeSelection(e.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward');
        return;
      }
      if (mod && e.altKey && e.code === 'KeyS') { e.preventDefault(); void saveNamedVersion(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void saveProjectFile(); return; }
      if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); setUi({ exportOpen: true, playing: false }); return; }
      // ⌘A follows the view: Draw (and stills) selects every layer, Animate every keyframe.
      if (mod && e.key.toLowerCase() === 'a' && !e.altKey && !isTyping(e.target)) { e.preventDefault(); if (phaseOf(getState()) === 'draw') selectAllLayers(); else selectAllKeys(); return; }
      // ⌥⌘C / ⌥⌘V: copy and paste the look of a layer (before ⌘C / ⌘V, which go through the browser's events).
      if (mod && e.altKey && (e.code === 'KeyC' || e.code === 'KeyV') && !isTyping(e.target)) { e.preventDefault(); if (e.code === 'KeyC') copyStyle(); else pasteStyle(); return; }
      // ⇧⌘V pastes in place. Where the browser sends a paste event for it (below), that event
      // pastes; Chrome takes ⇧⌘V as "Paste and match style" and sends none outside a text field,
      // so when none comes, the layers last copied in this tab are pasted in place.
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v' && !isTyping(e.target)) {
        const at = performance.now();
        pasteInPlaceAt = at;
        window.setTimeout(() => { if (pasteInPlaceAt === at) { pasteInPlaceAt = -Infinity; pasteInPlace(); } }, 120);
        return;
      }
      // ⌘C / ⌘V go through the browser's copy and paste events (below), so layers can travel between tabs.
      if (mod && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'v') && !isTyping(e.target)) return;
      if (mod && e.key.toLowerCase() === 'd' && !isTyping(e.target)) { e.preventDefault(); if (e.shiftKey) openRepeat(); else duplicateSelection(); return; }
      if (mod && e.key === "'" && !isTyping(e.target)) { e.preventDefault(); setCanvasPrefs({ grid: !getState().canvasPrefs.grid }); return; }
      if (isTyping(e.target) || mod) return;
      // ⇧Tab switches Draw / Animate (animated projects; on a still it does nothing, not even add animation).
      if (e.key === 'Tab' && e.shiftKey && !e.altKey) {
        const s = getState();
        if (isStill(s.project)) return;
        e.preventDefault();
        setPhase(phaseOf(s) === 'draw' ? 'animate' : 'draw');
        return;
      }
      // ⇧1 … ⇧5: the polish tools, in toolbar order. Enter runs the polish tool in use.
      if (e.shiftKey && !e.altKey && /^Digit[1-5]$/.test(e.code)) {
        const pt = getPolishTools()[Number(e.code.slice(5)) - 1];
        if (pt) { e.preventDefault(); pickTool(pt.id); return; }
      }
      // (Not on a focused button: Enter clicks it already.)
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
        const pt = currentPolishTool();
        if (pt) { e.preventDefault(); runPolishItem(pt.item); return; }
      }
      if (e.shiftKey && (e.key === 'R' || e.key === 'r')) { setCanvasPrefs({ rulers: !getState().canvasPrefs.rulers }); return; }
      if (e.shiftKey && (e.key === 'X' || e.key === 'x')) { e.preventDefault(); swapFillStroke(); return; }
      // ⇧N: the Motion pencil (the Pencil for motion).
      if (e.shiftKey && !mod && !e.altKey && (e.key === 'N' || e.key === 'n')) { e.preventDefault(); pickTool('motion'); return; }
      // ⇧Q: the Motion tool (Polish for motion).
      if (e.shiftKey && !mod && !e.altKey && (e.key === 'Q' || e.key === 'q')) { e.preventDefault(); pickTool('motiontool'); return; }
      if (e.shiftKey && !mod && (e.key === 'H' || e.key === 'h')) { e.preventDefault(); flipSelection('h'); return; }
      if (e.shiftKey && !mod && (e.key === 'V' || e.key === 'v')) { e.preventDefault(); flipSelection('v'); return; }
      // 1–9: draw with that assistant; 0: with none.
      if (/^[0-9]$/.test(e.key) && !e.altKey) { e.preventDefault(); pickAssistant(Number(e.key)); return; }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          togglePlay();
          break;
        // Arrows: with points selected (Point select) they move the points; with layers selected they move the layers (Shift: 10 px); with nothing selected
        // left and right step through the timeline. Comma and full stop always step frames.
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          const n = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0;
          const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0;
          if (nudgePoints(dx, dy)) { e.preventDefault(); break; }
          if (getState().selectedIds.length) { e.preventDefault(); nudgeSelection(dx, dy, e.altKey !== !!getState().toolOptions.moveWhole); break; }
          if (dx) { e.preventDefault(); stepFrames(dx); }
          break;
        }
        case ',': case '<': e.preventDefault(); stepFrames(e.shiftKey ? -10 : -1); break;
        case '.': case '>': e.preventDefault(); stepFrames(e.shiftKey ? 10 : 1); break;
        case 'Home':
          setUi({ playing: false });
          setTime(0);
          break;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          if (!deleteSelectedKeys()) deleteSelectedNode();
          break;
        case 'v': case 'V': pickTool('select'); break;
        // A again switches Point select ⇄ Extend / Shorten (its mode), like L in the Low-poly tool.
        case 'a': case 'A': {
          if (e.repeat) break;
          const t = getState().tool;
          pickTool(t === 'direct' ? 'extend' : 'direct');
          break;
        }
        // In the Pose tool, P pins the selected hand or foot; elsewhere it is the Pen.
        case 'p': case 'P': if (getState().tool === 'pose' && !e.shiftKey) { pinBone(); break; } pickTool('pen'); break;
        case 'e': case 'E': pickTool('erase'); break;
        case 'b': case 'B': pickTool('fill'); break;
        case 'n': case 'N': pickTool('pencil'); break;
        case 'i': case 'I': pickTool('style'); break;
        case 'r': case 'R': pickTool('shape'); break;
        case 'k': case 'K': pickTool('assistant'); break;
        case 't': case 'T': pickTool('text'); break;
        case 'm': case 'M': pickTool('builder'); break;
        case 'w': case 'W': pickTool('width'); break;
        case 'l': case 'L': pickTool('lowpoly'); break;
        case 'j': case 'J': pickTool('pose'); break;
        case 'q': case 'Q': pickTool('polish'); break;
        case 'd': case 'D': pickTool('area'); break;
        case '\\': toggleTimelineCollapsed(); break;
        // [ and ]: start and end of the play range at the playhead.
        case '[': setPlayRangeEdge('from'); break;
        case ']': setPlayRangeEdge('to'); break;
        case 'f': case 'F': toggleFullscreen(); break;
        case 'o': case 'O': setCanvasPrefs({ onion: !getState().canvasPrefs.onion }); break;
        case 'g': case 'G': setUi({ timelineMode: getState().timelineMode === 'curves' ? 'bars' : 'curves' }); break;
        case 'Escape':
          // Polish: Esc lets go of the lasso first.
          if (getState().polishLasso) { setUi({ polishLasso: null, polishMenu: false }); break; }
          // Motion tool: Esc closes its menu, then lets go of the time lasso.
          if (getState().motionMenu) { setUi({ motionMenu: null, motionPreview: null }); break; }
          if (getState().motionLasso) { setUi({ motionLasso: null, motionPreview: null }); break; }
          // Inside a group: the first Esc deselects, the next one leaves the group.
          if (insideGroupOf() && !getState().selectedIds.length) leaveGroup();
          else setUi({ selectedId: null, selectedKeys: [] });
          break;
      }
    };
    // Copy: selected keyframes first, else selected layers. The clipboard text tells paste which it was.
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement) || getState().exportOpen) return;
      if (copySelectedKeys()) { e.clipboardData?.setData('text/plain', KEYS_CLIPBOARD_TEXT); e.preventDefault(); return; }
      const text = copySelectedLayers();
      if (text) { e.clipboardData?.setData('text/plain', text); e.preventDefault(); }
    };
    const onCut = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement) || getState().exportOpen) return;
      const text = cutSelectedLayers();
      if (text) { e.clipboardData?.setData('text/plain', text); e.preventDefault(); }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement) || getState().exportOpen) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const inPlace = performance.now() - pasteInPlaceAt < 1000;
      pasteInPlaceAt = -Infinity;
      e.preventDefault();
      if (text === KEYS_CLIPBOARD_TEXT) { pasteKeysAtPlayhead(); return; }
      // Layers copied in menagori (this tab or another).
      if (layersFromClipboardText(text) && pasteLayers(text, { inPlace })) return;
      // From other apps: a picture or SVG file (a screenshot, a copied file), or SVG markup. These
      // come before the layers last copied in this tab: what was copied last elsewhere wins.
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) { void handleFiles(files); return; }
      if (looksLikeSvg(text)) { pasteSvgText(text); return; }
      if (pasteLayers(undefined, { inPlace })) return;
      pasteKeysAtPlayhead();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCut);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCut);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  return (
    <div className="app">
      <TopBar />
      <div className="middle">
        <LayersPanel />
        <Canvas />
        <PropertiesPanel />
      </div>
      {!still && <Timeline />}
      <ExportDialog />
      <ProjectsDialog />
      <VersionsDialog />
      <ScriptEditor />
      <SettingsDialog />
      <QuickMenu />
      <PenModifierChip />
      <TabletSlider />
      <ContextMenu />
      <GrowPanel />
      <RepeatPanel />
      <LearnLayer />
      <CommandPalette />
      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.text}
          {toast.action && <button type="button" className="toast-action" onClick={() => { const run = toast.action!.run; setUi({ toast: null }); run(); }}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  );
}
