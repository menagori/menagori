// Projects window: every project autosaved in this browser, newest first.

import { useEffect, useState } from 'react';
import { deleteLibraryProject, duplicateLibraryProject, newProject, switchProject } from '../state/actions';
import type { ProjectMeta } from '../state/library';
import { listLibrary } from '../state/library';
import { getState, saveCurrentToLibrary, setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';

export function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 14 ? `${d} days ago` : new Date(t).toLocaleDateString();
}

export function ProjectsDialog() {
  const { projectsOpen, projectId } = useEditor();
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => setList(await listLibrary().catch(() => []));
  useEffect(() => {
    if (!projectsOpen) { setList(null); return; }
    // Save the open project first so its card is current.
    void saveCurrentToLibrary().then(refresh);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !getState().versionsOf) { e.stopImmediatePropagation(); setUi({ projectsOpen: false }); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [projectsOpen]);

  if (!projectsOpen) return null;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setUi({ projectsOpen: false })}>
      <div className="modal projects-modal" role="dialog" aria-modal="true" aria-labelledby="projects-title">
        <div className="modal-head">
          <h2 id="projects-title">Projects</h2>
          <span className="muted">Saved automatically in this browser</span>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setUi({ projectsOpen: false })}><Icon d={ICONS.close} /></button>
        </div>
        <div className="project-grid" aria-busy={busy || !list}>
          <button type="button" className="project-card new" disabled={busy} onClick={() => { newProject(false); setUi({ projectsOpen: false }); }}>
            <span className="project-thumb new-thumb"><Icon d={ICONS.plus} size={28} /></span>
            <span className="project-name">New project</span>
            <span className="project-meta">Empty artboard</span>
          </button>
          {list?.map((m) => (
            <div key={m.id} className={`project-card${m.id === projectId ? ' current' : ''}`}>
              <button type="button" className="project-open" disabled={busy} aria-label={`Open ${m.name}`} onClick={() => run(() => switchProject(m.id))}>
                <span className="project-thumb">{m.thumb ? <img alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(m.thumb)}`} /> : null}</span>
                <span className="project-name" title={m.name}>{m.name}{m.id === projectId ? <span className="project-badge">open</span> : null}</span>
                <span className="project-meta">{m.width} × {m.height} · {m.mode === 'still' ? 'Still' : m.mode === 'animated' ? `Animated · ${m.duration}s` : `${m.duration}s`} · {ago(m.updated)}</span>
              </button>
              <div className="project-actions">
                <button type="button" className="mini-btn" aria-label={`Versions of ${m.name}`} title="Versions" disabled={busy} onClick={() => setUi({ versionsOf: m.id })}><Icon d={ICONS.clock} size={14} /></button>
                <button type="button" className="mini-btn" aria-label={`Duplicate ${m.name}`} title="Duplicate" disabled={busy} onClick={() => run(() => duplicateLibraryProject(m.id))}><Icon d={ICONS.duplicate} size={14} /></button>
                <button
                  type="button"
                  className="mini-btn"
                  aria-label={`Delete ${m.name}`}
                  title="Delete"
                  disabled={busy}
                  onClick={() => confirm(`Delete “${m.name}” from this browser? Saved project files are not affected.`) && run(async () => { await deleteLibraryProject(m.id); await refresh(); })}
                >
                  <Icon d={ICONS.trash} size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="note">Projects stay in this browser on this computer. Use <strong>Save</strong> to keep a project file as a backup or to share it; <strong>Open…</strong> brings a file back (and adds it here).</p>
      </div>
    </div>
  );
}
