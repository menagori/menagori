// Versions window: the saved versions of a library project, newest first, with the chosen one
// beside how the project looks now. Restore (the open project, one undo step) or Open as a copy.

import { useEffect, useMemo, useState } from 'react';
import type { VersionMeta } from '../core/versions';
import { listLibrary } from '../state/library';
import { getState, projectThumb, setUi, useEditor } from '../state/store';
import { deleteVersion, listVersions, onVersionsChange, openVersionCopy, renameVersion, restoreVersion, saveNamedVersion, setVersionsInFile, versionLabel, versionsInFile } from '../state/versions';
import { Icon, ICONS } from './Icon';
import { ago } from './ProjectsDialog';

const svgSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const kb = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

export function VersionsDialog() {
  const { versionsOf, projectId, project } = useEditor();
  const [list, setList] = useState<VersionMeta[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [other, setOther] = useState<{ name: string; thumb: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [inFile, setInFile] = useState(versionsInFile);
  const open = versionsOf === projectId;

  useEffect(() => {
    if (!versionsOf) { setList(null); setPick(null); setOther(null); return; }
    const refresh = () => { void listVersions(versionsOf).then((l) => { setList(l); setPick((p) => (p && l.some((v) => v.id === p) ? p : l[0]?.id ?? null)); }); };
    refresh();
    if (versionsOf !== getState().projectId) void listLibrary().then((all) => { const m = all.find((x) => x.id === versionsOf); setOther(m ? { name: m.name, thumb: m.thumb } : null); });
    const off = onVersionsChange(refresh);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setUi({ versionsOf: null }); } };
    window.addEventListener('keydown', esc, true);
    return () => { off(); window.removeEventListener('keydown', esc, true); };
  }, [versionsOf]);

  // How the open project looks now (made when the window opens, not on every edit).
  const nowThumb = useMemo(() => (versionsOf && open ? projectThumb(project) : other?.thumb ?? ''), [versionsOf, open, other]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!versionsOf) return null;
  const name = open ? project.name : other?.name ?? 'Project';
  const v = list?.find((x) => x.id === pick) ?? null;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const close = () => setUi({ versionsOf: null });

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal versions-modal" role="dialog" aria-modal="true" aria-labelledby="versions-title">
        <div className="modal-head">
          <h2 id="versions-title">Versions</h2>
          <span className="muted versions-of" title={name}>{name}</span>
          <span className="spacer" />
          {open && <button type="button" className="btn" id="save-version" disabled={busy} onClick={() => run(() => saveNamedVersion())} title="Save how the project looks now as a named version (⌥⌘S)">Save version…</button>}
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon d={ICONS.close} /></button>
        </div>
        {list && !list.length ? (
          <p className="versions-empty">No versions yet. menagori keeps one when you open the project, every 10 minutes while you edit and before big changes. {open ? <>Or save one now with <strong>Save version…</strong>.</> : null}</p>
        ) : (
          <div className="versions-body">
            <ul className="versions-list" aria-label="Saved versions" aria-busy={!list}>
              {list?.map((x) => (
                <li key={x.id} className={x.id === pick ? 'on' : ''}>
                  <button type="button" className="version-row" aria-pressed={x.id === pick} onClick={() => setPick(x.id)}>
                    <span className="version-thumb">{x.thumb ? <img alt="" src={svgSrc(x.thumb)} /> : null}</span>
                    <span className="version-text">
                      <span className="version-name">{x.name ? <><span className="version-star" aria-hidden="true">★</span>{x.name}</> : versionLabel(x)}</span>
                      <span className="version-meta">{x.name ? `${versionLabel({ at: x.at })} · ` : ''}{x.reason ?? (x.auto ? 'Automatic' : 'Saved by you')} · {ago(x.at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {v && (
              <div className="version-compare">
                <div className="compare-pair">
                  <figure><span className="project-thumb">{v.thumb ? <img alt="This version" src={svgSrc(v.thumb)} /> : null}</span><figcaption>This version</figcaption></figure>
                  <figure><span className="project-thumb">{nowThumb ? <img alt="Now" src={svgSrc(nowThumb)} /> : null}</span><figcaption>Now</figcaption></figure>
                </div>
                <div className="version-title">{v.name ?? versionLabel(v)}</div>
                <div className="muted version-detail">{versionLabel({ at: v.at })} · {v.reason ?? (v.auto ? 'Saved automatically' : 'Saved by you')} · {kb(v.size)}{v.auto ? ' · Automatic versions are thinned out over time; name it to keep it.' : ''}</div>
                <div className="version-actions">
                  {open && <button type="button" className="btn primary" id="version-restore" disabled={busy} onClick={() => run(() => restoreVersion(v))} title="Bring this version back in place of the project (undo goes back; the project as it is now is kept as a version)">Restore</button>}
                  <button type="button" className="btn" id="version-copy" disabled={busy} onClick={() => run(() => openVersionCopy(v))} title="Open this version as a new project beside this one">Open as a copy</button>
                  <span className="spacer" />
                  <button type="button" className="btn" id="version-rename" disabled={busy} onClick={() => { const n = prompt(v.name ? 'Rename this version (empty: no name):' : 'Name this version to keep it:', v.name ?? ''); if (n !== null) void run(() => renameVersion(v, n)); }} title={v.name ? 'Rename' : 'Give it a name: named versions are kept until you delete them'}>{v.name ? 'Rename…' : 'Name it…'}</button>
                  <button type="button" className="icon-btn" aria-label="Delete this version" title="Delete this version" disabled={busy} onClick={() => confirm('Delete this version?') && run(() => deleteVersion(v))}><Icon d={ICONS.trash} size={16} /></button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="versions-foot">
          <label title="Saved project files (.menagori.json) carry the versions, so opening the file elsewhere brings them back. Off: smaller files">
            <input type="checkbox" id="versions-in-file" checked={inFile} onChange={(e) => { setVersionsInFile(e.target.checked); setInFile(e.target.checked); }} />
            Put versions in saved project files
          </label>
          <span className="muted">Automatic versions: all from the last day, then one a day for 30 days. Named ones stay until you delete them.</span>
        </div>
      </div>
    </div>
  );
}
