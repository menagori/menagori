import { useShown, useStill } from './viewItems';
import { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { addAnimation, makeStill, sendToFoxPack, setToolOptions, importSvgFile, newProject, toggleFullscreen, toggleTabletMode, openProjectFile, renameProject, saveProjectFile } from '../state/actions';
import { canRedo, canUndo, getState, phaseOf, redo, setPhase, setUi, showToast, undo, useEditor } from '../state/store';
import { saveNamedVersion, setVersionsInFile, versionsInFile } from '../state/versions';
import { Icon, ICONS } from './Icon';
import { FOXPACK } from '../features';
import { useFitOnScreen } from './fitOnScreen';
import { Toolbar } from './Tools';
import { LESSONS } from '../learn/lessons';
import { setMenuOpen as openLessons, useLearn } from '../learn/learnStore';
import { onTabletSlider } from './TabletSlider';

export function TopBar() {
  const still = useStill();
  const phase = phaseOf(useEditor());
  const foxpackShown = useShown('foxpack');
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const { project, tabletMode } = useEditor();
  const openRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.name]);

  return (
    <header className="topbar">
      <div className="brand">
        <AppMenu onOpen={() => openRef.current?.click()} />
        <span className="muted">/</span>
        <label className="sr-only" htmlFor="project-name">Project name</label>
        <input
          id="project-name"
          className="name-input"
          // As wide as the name (a long one scrolls inside), so the top bar keeps its room for the tools.
          style={{ width: `${Math.min(28, Math.max(6, Array.from(name).length + 1))}ch` }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => (name.trim() ? renameProject(name) : setName(project.name))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {!still && (
          <div className="seg phase-switch" role="group" aria-label="View">
            <button type="button" data-phase="draw" className={phase === 'draw' ? 'on' : ''} aria-pressed={phase === 'draw'} title="Draw: change the drawing; changes to animated layers apply to the whole animation or only this key, as you choose when switching here (click again to change it) (⇧Tab)" onClick={() => (phase === 'draw' ? setUi({ scopeAsk: true }) : setPhase('draw'))}>Draw</button>
            <button type="button" data-phase="animate" className={phase === 'animate' ? 'on' : ''} aria-pressed={phase === 'animate'} title="Animate: changes are keyed at the playhead (⇧Tab)" onClick={() => setPhase('animate')}>Animate</button>
          </div>
        )}
      </div>

      <Toolbar />
      <ScopeQuestion />

      <div className="topbar-actions">
        <button type="button" className="icon-btn" aria-label="Undo" title="Undo (⌘Z)" disabled={!canUndo()} onClick={undo}><Icon d={ICONS.undo} size={18} /></button>
        <button type="button" className="icon-btn" aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!canRedo()} onClick={redo}><Icon d={ICONS.redo} size={18} /></button>
        <button
          type="button"
          className={`icon-btn${tabletMode ? ' active' : ''}`}
          aria-label="Tablet mode"
          aria-pressed={tabletMode}
          title={tabletMode ? 'Tablet mode is on: lower pen button = quick menu, upper = undo' : 'Tablet mode (pen side buttons and pen bar)'}
          onClick={toggleTabletMode}
        >
          <Icon d={ICONS.tablet} size={18} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          aria-pressed={fullscreen}
          title={fullscreen ? 'Exit full screen (F or Esc)' : 'Full screen (F)'}
          onClick={toggleFullscreen}
        >
          <Icon d={fullscreen ? ICONS.minimize : ICONS.maximize} size={18} />
        </button>
        {still && (
          <button type="button" className="btn" data-add-animation style={{ marginLeft: 8 }} onClick={addAnimation} title="This is a still picture. Add a timeline to animate it (keyframes, effects, clips). Undo takes it back.">
            <Icon d={ICONS.play} size={16} /> Add animation
          </button>
        )}
        <button type="button" className="btn" style={{ marginLeft: 8 }} title="Import SVG" aria-label="Import SVG" onClick={() => svgRef.current?.click()}>
          <Icon d={ICONS.upload} size={16} /> <span className="btn-label">Import SVG</span>
        </button>
        {/* Shown in Animate; in Draw (and on stills) only when turned on in Settings. */}
        {FOXPACK && foxpackShown && <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => void sendToFoxPack()} title={`Place this ${still ? 'picture' : 'animation'} in a FoxPack scene (camera, parallax, video). It stays linked: changes here show up there.`}>Use in FoxPack</button>}
        <button type="button" className="btn primary" onClick={() => setUi({ exportOpen: true, playing: false })} title="Export (⌘E)">Export</button>
      </div>

      <input ref={openRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void openProjectFile(f); e.target.value = ''; }} />
      <input ref={svgRef} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importSvgFile(f); e.target.value = ''; }} />
    </header>
  );
}

/**
 * The menagori logo opens the app menu: lessons, projects, new, open and save. The ⋯ next to the
 * logo hints that it is a button. The lesson count shows on the logo while lessons are left.
 */
/**
 * Asked when switching to Draw (and when Draw is clicked again): do changes to animated layers
 * change the whole animation or only the key at the playhead? Esc or a click elsewhere keeps the
 * current answer.
 */
function ScopeQuestion() {
  const { scopeAsk, toolOptions } = useEditor();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFitOnScreen(boxRef, scopeAsk && at);
  useLayoutEffect(() => {
    if (!scopeAsk) { setAt(null); return; }
    const r = document.querySelector('.phase-switch')?.getBoundingClientRect();
    setAt(r ? { x: r.left, y: r.bottom + 8 } : { x: 16, y: 64 });
    const close = () => setUi({ scopeAsk: false });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    const down = (e: PointerEvent) => { if (onTabletSlider(e)) return; if (!(e.target as Element).closest?.('.scope-ask, .phase-switch')) close(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true); };
  }, [scopeAsk]);
  if (!scopeAsk || !at) return null;
  const now = toolOptions.drawScope ?? 'whole';
  const pick = (drawScope: 'whole' | 'key') => { setToolOptions({ drawScope }); setUi({ scopeAsk: false }); };
  return (
    <div ref={boxRef} className="scope-ask" role="dialog" aria-label="How drawing changes animated layers" style={{ left: at.x, top: at.y }}>
      <p>When you change an animated layer while drawing, change…</p>
      <button type="button" className={`choice${now === 'whole' ? ' on' : ''}`} autoFocus={now === 'whole'} onClick={() => pick('whole')}>
        <b>The whole animation</b>Every keyframe changes alike; no keyframes are added.
      </button>
      <button type="button" className={`choice${now === 'key' ? ' on' : ''}`} autoFocus={now === 'key'} onClick={() => pick('key')}>
        <b>Only this moment</b>The key at the playhead changes (or is added), as in Animate.
      </button>
    </div>
  );
}

/** The items the arrow keys move between in the app menu. */
const MENU_ITEMS = '[role="menuitem"], [role="menuitemcheckbox"]';

/** Make still asks first: it removes every key, effect and clip (undo brings them back). */
export function confirmMakeStill() {
  const ok = confirm('Make this a still picture?\n\nThe picture at the playhead stays. Keyframes, effects, clips, physics and motion paths are removed. Undo (⌘Z) brings them back.');
  if (ok) makeStill();
}

function AppMenu({ onOpen }: { onOpen: () => void }) {
  const learn = useLearn();
  const still = useStill();
  const left = LESSONS.length - learn.done.length;
  const [open, setOpen] = useState(false);
  const [withVersions, setWithVersions] = useState(versionsInFile);
  const wrap = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useFitOnScreen(listRef, open);
  // The Versions window has the same switch: read it again each time the menu opens.
  useEffect(() => { if (open) setWithVersions(versionsInFile()); }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (onTabletSlider(e)) return; if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    // Focus the first item so the menu works from the keyboard.
    wrap.current?.querySelector<HTMLButtonElement>(MENU_ITEMS)?.focus();
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>(MENU_ITEMS) ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return (
    <div className="app-menu" ref={wrap}>
      <button
        type="button"
        className={`app-menu-btn${open ? ' on' : ''}${learn.active ? ' learning' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Menu: lessons, projects, new, open, save"
        onClick={() => setOpen(!open)}
      >
        <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
          <rect width="28" height="28" rx="7" fill="var(--accent)" />
          <path d={ICONS.logoFox} fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        <span className="brand-name">menagori</span>
        <span className="app-menu-dots" aria-hidden="true">⋯</span>
        {left > 0 && <span className="learn-count app-menu-count" aria-label={`${left} lessons to go`}>{left}</span>}
      </button>
      {open && (
        <div ref={listRef} className="ctx-menu app-menu-list" role="menu" aria-label="menagori menu" onKeyDown={arrows}>
          <button type="button" role="menuitem" className="learn-btn" onClick={pick(() => openLessons(true))} title="Hands-on lessons">
            <span>Learn</span>{left > 0 && <span className="learn-count">{left}</span>}
          </button>
          <button type="button" role="menuitem" onClick={pick(() => setUi({ projectsOpen: true }))} title="All projects saved in this browser">Projects</button>
          <button type="button" role="menuitem" id="menu-versions" onClick={pick(() => setUi({ versionsOf: getState().projectId }))} title="Earlier versions of this project: compare, restore or open as a copy">Versions…</button>
          <button type="button" role="menuitem" onClick={pick(() => setUi({ settingsOpen: true }))} title="What the Draw and Animate views show, pen buttons, the Polish scripts list">Settings…</button>
          <hr />
          <button type="button" role="menuitem" onClick={pick(() => { newProject(false); showToast('New project. The previous one is in Projects.'); })} title="New project (the current one stays in Projects)">New</button>
          <button type="button" role="menuitem" onClick={pick(onOpen)} title="Open a project file">Open…</button>
          <button type="button" role="menuitem" onClick={pick(() => void saveProjectFile())} title="Save project file">Save <kbd>⌘S</kbd></button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={withVersions}
            className="menu-check"
            id="menu-save-versions"
            onClick={() => { setVersionsInFile(!withVersions); setWithVersions(!withVersions); }}
            title="Save puts this project's versions in the file, so opening it elsewhere brings them back. Off: a much smaller file with only the project as it is now"
          >
            Include versions <span className="menu-check-box" aria-hidden="true">{withVersions ? '✓' : ''}</span>
          </button>
          <button type="button" role="menuitem" onClick={pick(() => void saveNamedVersion())} title="Save how the project looks now as a named version (kept in this browser)">Save version… <kbd>⌥⌘S</kbd></button>
          <hr />
          {still
            ? <button type="button" role="menuitem" onClick={pick(addAnimation)} title="Add a timeline to animate this picture">Add animation</button>
            : <button type="button" role="menuitem" onClick={pick(confirmMakeStill)} title="Keep the picture at the playhead and remove the animation">Make still…</button>}
        </div>
      )}
    </div>
  );
}
