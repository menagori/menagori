import { useRef, useState, useEffect } from 'react';
import { sendToFoxPack, importSvgFile, newProject, toggleFullscreen, toggleTabletMode, openProjectFile, renameProject, saveProjectFile } from '../state/actions';
import { canRedo, canUndo, redo, setUi, showToast, undo, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { Toolbar } from './Tools';
import { LearnButton } from '../learn/LearnLayer';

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
        <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
          <rect width="28" height="28" rx="7" fill="var(--accent)" />
          <path d={ICONS.logoFox} fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        <span className="brand-name">Keyfox</span>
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
        <LearnButton />
        <button type="button" className="btn ghost" onClick={() => setUi({ projectsOpen: true })} title="All projects saved in this browser">Projects</button>
        <button type="button" className="btn ghost" onClick={() => { newProject(false); showToast('New project. The previous one is in Projects.'); }} title="New project (the current one stays in Projects)">New</button>
        <button type="button" className="btn ghost" onClick={() => openRef.current?.click()}>Open…</button>
        <button type="button" className="btn ghost" onClick={saveProjectFile} title="Save project file (⌘S)">Save</button>
        <span className="divider" />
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
