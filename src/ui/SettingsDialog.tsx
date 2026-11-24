// Settings window (Velori menu → Settings…): which tools, Properties sections and buttons the Draw
// and Animate views show, with presets. Saved on this device (ui/viewItems.ts).

import { useEffect } from 'react';
import { setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { TOOLS } from './Tools';
import {
  OTHER_ITEMS, PRESETS, SECTION_LABELS, TIME_ONLY_SECTIONS, TIME_ONLY_TOOLS,
  applyPreset, secKey, setItemShown, toolKey, useViewPrefs,
} from './viewItems';
import type { ViewName } from './viewItems';

interface Row { key: string; label: string; needsTime: boolean; locked?: boolean; tip?: string }

const close = () => setUi({ settingsOpen: false });

export function SettingsDialog() {
  const { settingsOpen } = useEditor();
  const prefs = useViewPrefs();
  useEffect(() => {
    if (!settingsOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [settingsOpen]);
  if (!settingsOpen) return null;

  const groups: { title: string; rows: Row[] }[] = [
    { title: 'Tools', rows: TOOLS.filter((t) => !t.modeOf).map((t) => ({ key: toolKey(t.id), label: `${t.label} (${t.key})`, needsTime: TIME_ONLY_TOOLS.has(t.id), locked: t.id === 'select' })) },
    { title: 'Properties sections', rows: Object.entries(SECTION_LABELS).map(([id, label]) => ({ key: secKey(id), label, needsTime: TIME_ONLY_SECTIONS.has(id) })) },
    { title: 'Other', rows: OTHER_ITEMS.map((o) => ({ key: o.key, label: o.label, needsTime: o.needsTime, tip: o.tip })) },
  ];
  const shown = (view: ViewName, key: string) => !prefs.hidden[view].includes(key);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <h2 id="settings-title">Settings</h2>
          <span className="muted">Saved on this computer, for every project</span>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon d={ICONS.close} /></button>
        </div>

        <p className="settings-intro">
          What the two views show. <b>Draw</b> is for drawing (still pictures always use it), <b>Animate</b> for animating.
          Hiding something only hides it: your projects keep it, a hidden tool's key does nothing, and lessons show everything while they run.
        </p>

        <div className="settings-presets" role="group" aria-label="Presets">
          <span className="field-label">Preset</span>
          <div className="seg">
            {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((id) => (
              <button key={id} type="button" className={prefs.preset === id ? 'on' : ''} aria-pressed={prefs.preset === id} title={PRESETS[id].tip} onClick={() => applyPreset(id)}>{PRESETS[id].label}</button>
            ))}
            <button type="button" className={prefs.preset === 'custom' ? 'on' : ''} aria-pressed={prefs.preset === 'custom'} disabled title="Your own choice: change any tick below">Custom</button>
          </div>
        </div>

        <div className="settings-table" role="table" aria-label="What each view shows">
          <div className="settings-row head" role="row">
            <span role="columnheader" />
            <span role="columnheader">Draw</span>
            <span role="columnheader">Animate</span>
          </div>
          {groups.map((g) => (
            <div key={g.title} role="rowgroup">
              <div className="settings-group" role="row"><span role="rowheader">{g.title}</span></div>
              {g.rows.map((r) => (
                <div key={r.key} className="settings-row" role="row" title={r.tip}>
                  <span role="cell">
                    {r.label}
                    {r.needsTime && <span className="settings-tag" title="Never shown in still pictures (they have no timeline)">animations only</span>}
                  </span>
                  {(['draw', 'animate'] as const).map((view) => (
                    <span key={view} role="cell">
                      <input
                        type="checkbox"
                        aria-label={`${r.label} in ${view === 'draw' ? 'Draw' : 'Animate'}`}
                        checked={r.locked || shown(view, r.key)}
                        disabled={r.locked}
                        onChange={(e) => setItemShown(view, r.key, e.target.checked)}
                      />
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
