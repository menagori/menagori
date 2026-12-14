// ⌘K: one search box for everything menagori can do: tools, actions, effects, view switches,
// layer and project settings, Settings pages and lessons. Things that can't be done right now
// stay in the list, greyed, with the reason ("Select a layer first"), so the search also
// teaches what each needs. See docs/editor-ui.md → Search (⌘K).

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { searchItems } from '../core/commandSearch';
import { PRESETS as EFFECTS } from '../core/presets';
import { isStill } from '../core/projectMode';
import type { EditorState } from '../state/store';
import { canRedo, canUndo, getState, phaseOf, redo, setCanvasPrefs, setPhase, setUi, showToast, undo } from '../state/store';
import {
  addAnimation, applyPresetToSelection, arrangeSelection, copyStyle, deleteSelectedNode, duplicateSelection, groupSelection, importSvgFile, invertSelection,
  newGroup, newProject, openProjectFile, pasteStyle, saveProjectFile, selectAllLayers, setTool, swapFillStroke, toggleFullscreen, toggleLockSelection,
  togglePlay, toggleTabletMode, toggleTimelineCollapsed, ungroupSelection,
} from '../state/actions';
import { saveNamedVersion } from '../state/versions';
import { flipSelection, joinSelectedPaths, turnSelection } from './measure';
import { openRepeat } from './RepeatPanel';
import { canvasCommands } from './canvasCommands';
import { useAllTools } from './Tools';
import { applyPreset as applyViewPreset, getViewPrefs, itemShown, secKey, toolKept, toolUsable, PRESETS as VIEW_PRESETS } from './viewItems';
import { isPolishTool } from '../state/polishTools';
import { OPTIONAL_SECTIONS, addSection } from './PanelSection';
import { LESSONS } from '../learn/lessons';
import { getLearn, setMenuOpen as openLessons, startLesson } from '../learn/learnStore';
import { confirmMakeStill } from './TopBar';
import { Icon, ICONS } from './Icon';

// ---------- open / close ----------

let open = false;
const listeners = new Set<() => void>();
export function setPaletteOpen(next: boolean) { if (open === next) return; open = next; listeners.forEach((l) => l()); }
export const isPaletteOpen = () => open;
const usePaletteOpen = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => open);

// ---------- what can be found ----------

interface Command {
  id: string;
  label: string;
  group: string;
  keywords?: string;
  /** Shortcut, as written in the UI (⌘ ⌥ ⇧). */
  keys?: string;
  /** A line under the name. */
  hint?: string;
  /** Why it can't run now (greyed with this line). */
  why?: string;
  run: () => void;
}

/** Other words people use for a tool. */
const TOOL_WORDS: Record<string, string> = {
  select: 'move resize rotate arrow pick', direct: 'points nodes anchors handles edit path extend shorten', pen: 'bezier path curves lines',
  pencil: 'draw freehand sketch brush line', erase: 'eraser rubber remove cut', fill: 'bucket paint colour color in flood fill area', width: 'thickness stroke taper variable',
  shape: 'rectangle square circle ellipse oval star polygon line arrow', text: 'type words letters font', builder: 'boolean union subtract intersect combine merge',
  style: 'eyedropper copy look colour color', lowpoly: 'triangles mesh polygon', pose: 'rig skeleton bones ik puppet character',
  motion: 'path move animate draw motion', motiontool: 'scripts timing overshoot stagger anticipation smooth recipes', assistant: 'ruler perspective guide mirror symmetry circle vanishing',
  polish: 'clean tidy scripts join smooth straighten', area: 'clip limit mask region lasso inside',
};

/** Opens a file picker (Import SVG, Open…). */
function pickFile(accept: string, then: (f: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.onchange = () => { const f = input.files?.[0]; if (f) then(f); };
  input.click();
}

/** Shows a section of the project panel (deselects, then opens and scrolls to it). */
function showProjectSection(id: string) {
  setUi({ selectedId: null, selectedIds: [], selectedKeys: [] });
  setTimeout(() => addSection(id), 30);
}

function buildCommands(s: EditorState, tools: ReturnType<typeof useAllTools>): Command[] {
  const still = isStill(s.project);
  const lesson = !!getLearn().active;
  const view = getViewPrefs();
  const sel = s.selectedIds.length;
  const one = sel ? '' : 'Select a layer first';
  const two = sel >= 2 ? '' : 'Select two or more layers first';
  const anim = still ? 'Needs animation: Add animation first' : '';
  const out: Command[] = [];
  const add = (c: Omit<Command, 'why'> & { why?: string }) => out.push({ ...c, why: c.why || undefined });

  // Tools (those this view shows).
  for (const t of tools) {
    if (t.modeOf || !toolUsable(t.id, s)) continue;
    const more = !isPolishTool(t.id) && !toolKept(t.id, s, view);
    add({ id: `tool:${t.id}`, group: 'Tools', label: t.label, keys: t.key, hint: [t.tip, more ? 'under More tools' : ''].filter(Boolean).join(' · '), keywords: `tool ${TOOL_WORDS[t.id] ?? ''}`, run: () => setTool(t.id) });
  }

  // Everyday actions.
  add({ id: 'undo', group: 'Edit', label: 'Undo', keys: '⌘Z', keywords: 'back revert', why: canUndo() ? '' : 'Nothing to undo', run: undo });
  add({ id: 'redo', group: 'Edit', label: 'Redo', keys: '⇧⌘Z', why: canRedo() ? '' : 'Nothing to redo', run: redo });
  add({ id: 'history', group: 'Edit', label: 'History', keys: '⌥⌘Z', hint: 'Every change by name; click one to go back to it', keywords: 'undo list steps', run: () => setUi({ leftTab: 'history' }) });
  add({ id: 'select-all', group: 'Edit', label: 'Select all layers', keywords: 'everything', run: selectAllLayers });
  add({ id: 'invert', group: 'Edit', label: 'Invert selection', why: one, run: invertSelection });
  add({ id: 'duplicate', group: 'Edit', label: 'Duplicate', keys: '⌘D', keywords: 'copy clone', why: one, run: duplicateSelection });
  add({ id: 'repeat', group: 'Edit', label: 'Repeat…', keys: '⇧⌘D', hint: 'Copies in a row, a grid or a circle', keywords: 'array pattern grid circle copies', why: one, run: openRepeat });
  add({ id: 'delete', group: 'Edit', label: 'Delete layer', keys: '⌫', keywords: 'remove', why: one, run: deleteSelectedNode });
  add({ id: 'group', group: 'Edit', label: 'Group', keys: '⌘G', why: one, run: groupSelection });
  add({ id: 'ungroup', group: 'Edit', label: 'Ungroup', keys: '⇧⌘G', why: one, run: ungroupSelection });
  add({ id: 'new-group', group: 'Edit', label: 'New empty group', hint: 'A group to draw into', keywords: 'folder', run: newGroup });
  add({ id: 'lock', group: 'Edit', label: 'Lock / unlock', keys: '⌘L', why: one, run: toggleLockSelection });
  add({ id: 'front', group: 'Edit', label: 'Bring to front', keys: '⇧⌘]', keywords: 'order arrange top', why: one, run: () => arrangeSelection('front') });
  add({ id: 'back', group: 'Edit', label: 'Send to back', keys: '⇧⌘[', keywords: 'order arrange bottom', why: one, run: () => arrangeSelection('back') });
  add({ id: 'flip-h', group: 'Edit', label: 'Flip horizontal', keys: '⇧H', keywords: 'mirror', why: one, run: () => flipSelection('h') });
  add({ id: 'flip-v', group: 'Edit', label: 'Flip vertical', keys: '⇧V', keywords: 'mirror upside down', why: one, run: () => flipSelection('v') });
  add({ id: 'turn-l', group: 'Edit', label: 'Turn left 90°', keywords: 'rotate', why: one, run: () => turnSelection(-90) });
  add({ id: 'turn-r', group: 'Edit', label: 'Turn right 90°', keywords: 'rotate', why: one, run: () => turnSelection(90) });
  add({ id: 'join', group: 'Edit', label: 'Join paths', keys: '⌘J', hint: 'Two open lines become one', keywords: 'connect merge', why: two, run: joinSelectedPaths });
  add({ id: 'swap', group: 'Edit', label: 'Swap fill and stroke', keys: '⇧X', keywords: 'colour color outline', why: one, run: swapFillStroke });
  add({ id: 'copy-style', group: 'Edit', label: 'Copy style', keys: '⌥⌘C', keywords: 'look colour', why: one, run: copyStyle });
  add({ id: 'paste-style', group: 'Edit', label: 'Paste style', keys: '⌥⌘V', keywords: 'look colour', why: one, run: pasteStyle });

  // Rarely used layer settings (Properties → More…).
  for (const o of OPTIONAL_SECTIONS) {
    if (!itemShown(secKey(o.id), s, view, lesson)) continue;
    const groupOnly = o.id === 'pouch';
    const node = s.selectedId ? s.selectedId : null;
    add({ id: `sec:${o.id}`, group: 'Layer settings', label: o.label, hint: o.tip, keywords: 'properties section add',
      why: !node ? 'Select a layer first' : groupOnly && !s.selectedIds.every((id) => findType(s, id) === 'group') ? 'Select a group first' : '',
      run: () => addSection(o.id) });
  }

  // Effects (one click, at the playhead).
  for (const e of EFFECTS) {
    add({ id: `fx:${e.id}`, group: 'Effects', label: e.label, hint: `${e.category}${e.textOnly ? ', text layers' : ''}`, keywords: `effect animation ${e.category}`,
      why: anim || one, run: () => applyPresetToSelection(e.id) });
  }

  // Animation and playback.
  if (still) add({ id: 'add-anim', group: 'Animation', label: 'Add animation', hint: 'Give this picture a timeline', keywords: 'animate timeline keyframes', run: addAnimation });
  else {
    add({ id: 'play', group: 'Animation', label: s.playing ? 'Pause' : 'Play', keys: 'Space', run: togglePlay });
    add({ id: 'start', group: 'Animation', label: 'Go to start', keys: 'Home', keywords: 'rewind beginning', run: () => setUi({ time: 0, playing: false }) });
    add({ id: 'view-draw', group: 'Animation', label: 'Draw view', keys: '⇧Tab', hint: 'Change the drawing', run: () => setPhase('draw'), why: phaseOf(s) === 'draw' ? 'Already in Draw' : '' });
    add({ id: 'view-animate', group: 'Animation', label: 'Animate view', keys: '⇧Tab', hint: 'Changes are keyed at the playhead', run: () => setPhase('animate'), why: phaseOf(s) === 'animate' ? 'Already in Animate' : '' });
    add({ id: 'timeline', group: 'Animation', label: s.timelineCollapsed ? 'Show the timeline' : 'Fold the timeline', keys: '\\', run: toggleTimelineCollapsed });
    add({ id: 'curves', group: 'Animation', label: s.timelineMode === 'curves' ? 'Timeline bars' : 'Timeline curves', keys: 'G', keywords: 'graph editor easing', run: () => setUi({ timelineMode: s.timelineMode === 'curves' ? 'bars' : 'curves' }) });
    add({ id: 'onion', group: 'Animation', label: 'Onion skin', keys: 'O', hint: 'See the frames before and after', keywords: 'ghost', run: () => setCanvasPrefs({ onion: !s.canvasPrefs.onion }) });
    add({ id: 'make-still', group: 'Animation', label: 'Make still…', hint: 'Keep the picture, remove the animation', run: confirmMakeStill });
  }

  // View.
  add({ id: 'fit', group: 'View', label: 'Zoom to fit', keywords: 'view whole artboard', run: () => canvasCommands.fit?.() });
  add({ id: 'zoom-100', group: 'View', label: 'Zoom to 100%', keywords: 'actual size', run: () => canvasCommands.zoomTo?.(1) });
  add({ id: 'rulers', group: 'View', label: 'Rulers and guides', keys: '⇧R', run: () => setCanvasPrefs({ rulers: !s.canvasPrefs.rulers }) });
  add({ id: 'grid', group: 'View', label: 'Grid', keys: "⌘'", run: () => setCanvasPrefs({ grid: !s.canvasPrefs.grid }) });
  add({ id: 'fullscreen', group: 'View', label: 'Full screen', keys: 'F', run: toggleFullscreen });
  add({ id: 'tablet', group: 'View', label: 'Tablet mode', hint: 'Pen buttons, the pen bar and the quick menu', keywords: 'pen stylus ipad wacom', run: toggleTabletMode });

  // The project.
  add({ id: 'export', group: 'Project', label: 'Export…', keys: '⌘E', keywords: 'save svg png gif video mp4 lottie webp download', run: () => setUi({ exportOpen: true, playing: false }) });
  add({ id: 'import', group: 'Project', label: 'Import SVG…', keywords: 'open file add picture', run: () => pickFile('.svg,image/svg+xml', (f) => void importSvgFile(f)) });
  add({ id: 'save', group: 'Project', label: 'Save project file', keys: '⌘S', keywords: 'download', run: () => void saveProjectFile() });
  add({ id: 'version', group: 'Project', label: 'Save version…', keys: '⌥⌘S', keywords: 'snapshot backup', run: () => void saveNamedVersion() });
  add({ id: 'versions', group: 'Project', label: 'Versions…', hint: 'Earlier versions: compare, restore', keywords: 'history backup', run: () => setUi({ versionsOf: getState().projectId }) });
  add({ id: 'projects', group: 'Project', label: 'Projects', hint: 'Everything saved in this browser', keywords: 'library open', run: () => setUi({ projectsOpen: true }) });
  add({ id: 'new', group: 'Project', label: 'New project', hint: 'The current one stays in Projects', run: () => { newProject(false); showToast('New project. The previous one is in Projects.'); } });
  add({ id: 'open', group: 'Project', label: 'Open project file…', run: () => pickFile('.json,application/json', (f) => void openProjectFile(f)) });
  add({ id: 'p-artboard', group: 'Project', label: 'Artboard size and background', keywords: 'canvas page paper dimensions width height colour', run: () => showProjectSection('p-artboard') });
  add({ id: 'p-style', group: 'Project', label: 'Style defaults', hint: 'Line width and colours for new drawing', keywords: 'stroke fill colour', run: () => showProjectSection('p-style') });
  if (!still) {
    add({ id: 'p-animation', group: 'Project', label: 'Length and frame rate', keywords: 'duration fps seconds animation loop', run: () => showProjectSection('p-animation') });
    add({ id: 'p-clips', group: 'Project', label: 'Clips', hint: 'Named parts of the animation', run: () => showProjectSection('p-clips') });
  }
  add({ id: 'p-shortcuts', group: 'Project', label: 'Keyboard shortcuts', keywords: 'keys hotkeys', run: () => showProjectSection('p-shortcuts') });

  // Settings.
  add({ id: 'settings', group: 'Settings', label: 'Settings: what the views show', keywords: 'hide tools sections preferences', run: () => setUi({ settingsOpen: true, settingsTab: 'views' }) });
  add({ id: 'settings-pen', group: 'Settings', label: 'Settings: pen buttons', keywords: 'tablet stylus', run: () => setUi({ settingsOpen: true, settingsTab: 'pen' }) });
  add({ id: 'settings-polish', group: 'Settings', label: 'Settings: polish scripts', keywords: 'recipes', run: () => setUi({ settingsOpen: true, settingsTab: 'polish' }) });
  add({ id: 'settings-motion', group: 'Settings', label: 'Settings: motion scripts', keywords: 'recipes my scripts custom javascript', run: () => setUi({ settingsOpen: true, settingsTab: 'motion' }) });
  add({ id: 'new-motion-script', group: 'Settings', label: 'New motion script', hint: 'Write your own (JavaScript), starting from a working example', keywords: 'custom code javascript script motion', run: () => setUi({ scriptEditor: 'new-motion' }) });
  for (const [id, p] of Object.entries(VIEW_PRESETS)) {
    add({ id: `preset:${id}`, group: 'Settings', label: `Show: ${p.label}`, hint: p.tip, keywords: 'preset simple tools fewer more', why: view.preset === id ? 'Already chosen' : '', run: () => applyViewPreset(id as keyof typeof VIEW_PRESETS) });
  }

  // Lessons.
  add({ id: 'learn', group: 'Lessons', label: 'All lessons', keywords: 'learn help tutorial', run: () => openLessons(true) });
  for (const l of LESSONS) add({ id: `lesson:${l.id}`, group: 'Lessons', label: l.title, hint: `${l.summary} · ${l.minutes} min`, keywords: 'lesson learn help tutorial how', run: () => startLesson(l.id) });
  return out;
}

function findType(s: EditorState, id: string): string | undefined {
  const stack = [...s.project.nodes];
  while (stack.length) { const n = stack.pop()!; if (n.id === id) return n.type; if (n.children) stack.push(...n.children); }
  return undefined;
}

/** With nothing typed: a short list to start from. */
const STARTERS = ['tool:pencil', 'tool:shape', 'tool:text', 'import', 'export', 'add-anim', 'play', 'undo', 'learn'];

// ---------- the dialog ----------

export function CommandPalette() {
  const isOpen = usePaletteOpen();
  if (!isOpen) return null;
  return <PaletteBody />;
}

function PaletteBody() {
  const tools = useAllTools();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  // Built once per opening: the state when it opened is what the list describes.
  const all = useMemo(() => buildCommands(getState(), tools), []);
  const results = useMemo(() => {
    if (query.trim()) return searchItems(all, query, 60);
    const start = STARTERS.map((id) => all.find((c) => c.id === id)).filter((c): c is Command => !!c && !c.why);
    return start;
  }, [all, query]);
  useEffect(() => setAt(0), [query]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const run = (c: Command | undefined) => {
    if (!c || c.why) return;
    setPaletteOpen(false);
    // After the dialog has gone, so focus and pointer go back to the editor first.
    requestAnimationFrame(() => c.run());
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(results.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPaletteOpen(false); }
  };

  let lastGroup = '';
  return (
    <div className="modal-backdrop palette-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setPaletteOpen(false)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search tools and actions" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon d={ICONS.search} size={18} />
          <input
            autoFocus
            value={query}
            placeholder="What do you want to do? (draw, fade in, export, artboard…)"
            aria-label="Search tools and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[at] ? `pal-${results[at].id}` : undefined}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>esc</kbd>
        </div>
        <ul ref={listRef} id="palette-list" className="palette-list" role="listbox">
          {!query.trim() && <li className="palette-group" role="presentation">Start here</li>}
          {results.map((c, i) => {
            const head = query.trim() && c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return [
              head && <li key={`g-${c.id}`} className="palette-group" role="presentation">{head}</li>,
              <li
                key={c.id}
                id={`pal-${c.id}`}
                role="option"
                aria-selected={i === at}
                aria-disabled={!!c.why}
                className={`palette-item${i === at ? ' on' : ''}${c.why ? ' off' : ''}`}
                onPointerMove={() => setAt(i)}
                onClick={() => run(c)}
              >
                <span className="palette-name">{c.label}<small>{c.why ?? c.hint}</small></span>
                {c.keys && <kbd>{c.keys}</kbd>}
              </li>,
            ];
          })}
          {!results.length && <li className="palette-empty" role="presentation">Nothing found. Try other words, or open <button type="button" className="link-btn" onClick={() => { setPaletteOpen(false); openLessons(true); }}>the lessons</button>.</li>}
        </ul>
        <div className="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>↵</kbd> do it · <kbd>⌘K</kbd> open this any time</div>
      </div>
    </div>
  );
}
