import { useRef, useState, useEffect } from 'react';
import { sendToFoxPack, importSvgFile, newProject, toggleFullscreen, toggleTabletMode, openProjectFile, renameProject, saveProjectFile } from '../state/actions';
import { canRedo, canUndo, redo, setUi, showToast, undo, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { Toolbar } from './Tools';
import { LESSONS } from '../learn/lessons';
import { setMenuOpen as openLessons, useLearn } from '../learn/learnStore';

export function TopBar() {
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
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => (name.trim() ? renameProject(name) : setName(project.name))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </div>

      <Toolbar />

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
        <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => svgRef.current?.click()}>
          <Icon d={ICONS.upload} size={16} /> Import SVG
        </button>
        <button type="button" className="btn" style={{ marginLeft: 8 }} onClick={() => void sendToFoxPack()} title="Place this animation in a FoxPack scene (camera, parallax, video). It stays linked: changes here show up there.">Use in FoxPack</button>
        <button type="button" className="btn primary" onClick={() => setUi({ exportOpen: true, playing: false })} title="Export (⌘E)">Export</button>
      </div>

      <input ref={openRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void openProjectFile(f); e.target.value = ''; }} />
      <input ref={svgRef} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importSvgFile(f); e.target.value = ''; }} />
    </header>
  );
}

/**
 * The Keyfox logo opens the app menu: lessons, projects, new, open and save. The ⋯ next to the
 * logo hints that it is a button. The lesson count shows on the logo while lessons are left.
 */
function AppMenu({ onOpen }: { onOpen: () => void }) {
  const learn = useLearn();
  const left = LESSONS.length - learn.done.length;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    // Focus the first item so the menu works from the keyboard.
    wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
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
        <span className="brand-name">Keyfox</span>
        <span className="app-menu-dots" aria-hidden="true">⋯</span>
        {left > 0 && <span className="learn-count app-menu-count" aria-label={`${left} lessons to go`}>{left}</span>}
      </button>
      {open && (
        <div className="ctx-menu app-menu-list" role="menu" aria-label="Keyfox menu" onKeyDown={arrows}>
          <button type="button" role="menuitem" className="learn-btn" onClick={pick(() => openLessons(true))} title="Hands-on lessons">
            <span>Learn</span>{left > 0 && <span className="learn-count">{left}</span>}
          </button>
          <button type="button" role="menuitem" onClick={pick(() => setUi({ projectsOpen: true }))} title="All projects saved in this browser">Projects</button>
          <hr />
          <button type="button" role="menuitem" onClick={pick(() => { newProject(false); showToast('New project. The previous one is in Projects.'); })} title="New project (the current one stays in Projects)">New</button>
          <button type="button" role="menuitem" onClick={pick(onOpen)} title="Open a project file">Open…</button>
          <button type="button" role="menuitem" onClick={pick(saveProjectFile)} title="Save project file">Save <kbd>⌘S</kbd></button>
        </div>
      )}
    </div>
  );
}
