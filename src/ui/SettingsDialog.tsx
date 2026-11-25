// Settings window (Velori menu → Settings…): which tools, Properties sections and buttons the Draw
// and Animate views show, with presets (ui/viewItems.ts), what the pen's buttons do per tool
// (ui/penButtonPrefs.ts) and the Polish menu's list, recipes and own scripts (ui/polishPrefs.ts,
// drawn by PolishListSettings in ui/PolishOverlay.tsx). All are saved on this device.

import { useEffect } from 'react';
import { PEN_ACTIONS, PEN_SLOTS, SLOT_ACTIONS, STROKE_ACTIONS, STROKE_ACTION_LIST, STROKE_SLOTS, penAction, withPenAction, withStrokeAction } from '../core/penButtons';
import type { PenAction, StrokeAction } from '../core/penButtons';
import type { ToolId } from '../state/store';
import { resetPenButtons, setPenButtons, usePenButtons } from './penButtonPrefs';
import { setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { useAllTools } from './Tools';
import { PolishListSettings } from './PolishOverlay';
import {
  OTHER_ITEMS, PRESETS, SECTION_LABELS, TIME_ONLY_SECTIONS, TIME_ONLY_TOOLS,
  applyPreset, secKey, setItemShown, toolKey, useViewPrefs,
} from './viewItems';
import type { ViewName } from './viewItems';

interface Row { key: string; label: string; needsTime: boolean; locked?: boolean; tip?: string }

const close = () => setUi({ settingsOpen: false });

export function SettingsDialog() {
  const { settingsOpen, settingsTab: tab } = useEditor();
  const prefs = useViewPrefs();
  const allTools = useAllTools();
  const setTab = (t: typeof tab) => setUi({ settingsTab: t });
  useEffect(() => {
    if (!settingsOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [settingsOpen]);
  if (!settingsOpen) return null;

  const groups: { title: string; rows: Row[] }[] = [
    { title: 'Tools', rows: allTools.filter((t) => !t.modeOf).map((t) => ({ key: toolKey(t.id), label: `${t.label} (${t.key})`, needsTime: TIME_ONLY_TOOLS.has(t.id), locked: t.id === 'select' })) },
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

        <div className="seg settings-tabs" role="tablist" aria-label="Settings">
          <button type="button" role="tab" aria-selected={tab === 'views'} className={tab === 'views' ? 'on' : ''} onClick={() => setTab('views')}>What the views show</button>
          <button type="button" role="tab" id="settings-pen-tab" aria-selected={tab === 'pen'} className={tab === 'pen' ? 'on' : ''} onClick={() => setTab('pen')}>Pen buttons</button>
          <button type="button" role="tab" id="settings-polish-tab" aria-selected={tab === 'polish'} className={tab === 'polish' ? 'on' : ''} onClick={() => setTab('polish')}>Polish scripts</button>
        </div>

        {tab === 'pen' ? <PenButtonSettings /> : tab === 'polish' ? <PolishListSettings /> : <>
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
        </>}
      </div>
    </div>
  );
}

/** Pen buttons: an All tools row and a row per tool (which can follow All tools), one choice per button. */
function PenButtonSettings() {
  const map = usePenButtons();
  const allTools = useAllTools();
  const rows: { tool: ToolId | null; label: string }[] = [
    { tool: null, label: 'All tools' },
    ...allTools.map((t) => ({ tool: t.id, label: `${t.label} (${t.key})` })),
  ];
  return (
    <>
      <p className="settings-intro">
        What the pen's side buttons and its eraser end do, for every tool or for one tool only. They work in <b>Tablet mode</b>, and only
        when the pen's driver sends them as a middle click (upper) and a right click (lower); drivers such as Wacom's can change that first.
        While you draw a Pencil stroke, the buttons do what the last row says.
      </p>
      <div className="settings-table pen-table" role="table" aria-label="Pen buttons">
        <div className="settings-row pen-row head" role="row">
          <span role="columnheader" />
          {PEN_SLOTS.map((sl) => <span key={sl.id} role="columnheader" title={sl.tip}>{sl.label}</span>)}
        </div>
        {rows.map((r) => (
          <div key={r.label} className={`settings-row pen-row${r.tool ? '' : ' all'}`} role="row">
            <span role="rowheader">{r.label}</span>
            {PEN_SLOTS.map((sl) => {
              const own = r.tool ? map.tools[r.tool]?.[sl.id] : map.all[sl.id];
              const allSays = PEN_ACTIONS[map.all[sl.id]].label;
              return (
                <span key={sl.id} role="cell">
                  <select
                    aria-label={`${sl.label}, ${r.label}`}
                    className={own && r.tool ? 'own' : ''}
                    title={PEN_ACTIONS[penAction(map, r.tool ?? 'select', sl.id)].tip}
                    value={own ?? ''}
                    onChange={(e) => setPenButtons(withPenAction(map, r.tool, sl.id, (e.target.value || null) as PenAction | null))}
                  >
                    {r.tool && <option value="">Same ({allSays})</option>}
                    {SLOT_ACTIONS[sl.id].map((a) => <option key={a} value={a}>{PEN_ACTIONS[a].label}</option>)}
                  </select>
                </span>
              );
            })}
          </div>
        ))}
        <div className="settings-row pen-row stroke head" role="row">
          <span role="columnheader">While drawing a Pencil stroke</span>
          {STROKE_SLOTS.map((sl) => <span key={sl.id} role="columnheader" title={sl.tip}>{sl.label}</span>)}
        </div>
        <div className="settings-row pen-row stroke" role="row">
          <span role="rowheader">Pencil, pen on the canvas</span>
          {STROKE_SLOTS.map((sl) => (
            <span key={sl.id} role="cell">
              <select
                aria-label={`${sl.label}, while drawing a Pencil stroke`}
                className="own"
                title={STROKE_ACTIONS[map.stroke[sl.id]].tip}
                value={map.stroke[sl.id]}
                onChange={(e) => setPenButtons(withStrokeAction(map, sl.id, e.target.value as StrokeAction))}
              >
                {STROKE_ACTION_LIST.map((a) => <option key={a} value={a}>{STROKE_ACTIONS[a].label}</option>)}
              </select>
            </span>
          ))}
        </div>
      </div>
      <div className="settings-foot">
        <button type="button" className="btn small" onClick={resetPenButtons}>Reset to default</button>
      </div>
    </>
  );
}
