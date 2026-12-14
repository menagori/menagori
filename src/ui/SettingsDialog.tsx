// Settings window (menagori menu → Settings…): which tools, Properties sections and buttons the Draw
// and Animate views show, with presets (ui/viewItems.ts), what the pen's buttons do per tool
// (ui/penButtonPrefs.ts), motion recipes (ui/MotionRecipeSettings.tsx) and the Polish menu's list, recipes and own scripts (ui/polishPrefs.ts,
// drawn by PolishListSettings in ui/PolishOverlay.tsx; a script opened from there is edited in
// this window, in place of the list: ui/ScriptEditor.tsx). All are saved on this device.

import { useEffect } from 'react';
import { PEN_ACTIONS, PEN_SLOTS, SLOT_ACTIONS, STROKE_ACTIONS, STROKE_ACTION_LIST, STROKE_SLOTS, penAction, withPenAction, withStrokeAction } from '../core/penButtons';
import type { PenAction, StrokeAction } from '../core/penButtons';
import type { ToolId } from '../state/store';
import { resetPenButtons, setPenButtons, usePenButtons } from './penButtonPrefs';
import { MAX_FIXED, MAX_RECENT, QUICK_ACTIONS, toggleFixed } from '../core/quickMenu';
import { resetQuickMenu, setQuickMenu, useQuickMenu } from './quickMenuPrefs';
import { QUICK_ACTION_ITEMS } from './PenUi';
import { getState, setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { useAllTools } from './Tools';
import { ToolShowcase } from './ToolShowcase';
import { PolishListSettings } from './PolishOverlay';
import { MotionRecipeSettings } from './MotionRecipeSettings';
import { SettingsScriptEditor, canLeaveScriptEditor } from './ScriptEditor';
import {
  OTHER_ITEMS, PRESETS, SECTION_LABELS, TIME_ONLY_SECTIONS,
  applyPreset, secKey, setItemShown, useViewPrefs,
} from './viewItems';
import type { ViewName } from './viewItems';

interface Row { key: string; label: string; needsTime: boolean; locked?: boolean; tip?: string }

/** Closes Settings (and a script being edited in it, asking first if it has unsaved changes). */
const close = () => { if (getState().scriptEditor && !canLeaveScriptEditor()) return; setUi({ settingsOpen: false, scriptEditor: null }); };

export function SettingsDialog() {
  const { settingsOpen, settingsTab: tab, scriptEditor } = useEditor();
  const prefs = useViewPrefs();
  const setTab = (t: typeof tab) => {
    if (t === tab) { if (t === 'polish' && scriptEditor && canLeaveScriptEditor()) setUi({ scriptEditor: null }); return; }
    if (scriptEditor && !canLeaveScriptEditor()) return;
    setUi({ settingsTab: t, scriptEditor: null });
  };
  // Settings always opens on its lists: a script left open from elsewhere (its own window) is dropped.
  useEffect(() => { if (settingsOpen && getState().scriptEditor) setUi({ scriptEditor: null }); }, [settingsOpen]);
  useEffect(() => {
    if (!settingsOpen) return;
    // Esc while a script is open is the editor's (back to the list), not ours.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !getState().scriptEditor) { e.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [settingsOpen]);
  if (!settingsOpen) return null;

  const groups: { title: string; rows: Row[] }[] = [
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
          <button type="button" role="tab" id="settings-motion-tab" aria-selected={tab === 'motion'} className={tab === 'motion' ? 'on' : ''} onClick={() => setTab('motion')}>Motion scripts</button>
        </div>

        {scriptEditor ? <SettingsScriptEditor id={scriptEditor} /> : tab === 'pen' ? <PenButtonSettings /> : tab === 'polish' ? <PolishListSettings /> : tab === 'motion' ? <MotionRecipeSettings /> : <div className="settings-scroll">
        <p className="settings-intro">
          What the two views show. <b>Draw</b> is for drawing (still pictures always use it), <b>Animate</b> for animating.
          Hiding something only hides it: your projects keep it, and lessons show every section while they run.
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

        <h3 className="settings-sub">Tools</h3>
        <p className="settings-intro">
          <b>Keep</b> gives a tool a button of its own in the top bar. Hidden tools wait under <b>More tools</b> (▾) at the end of the tools, and their keys still work.
        </p>
        <ToolShowcase />

        <h3 className="settings-sub">Sections and buttons</h3>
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
        </div>}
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
  // The whole tab scrolls (the quick menu above would squeeze a table that scrolled alone to nothing).
  return (
    <div className="settings-scroll">
      <QuickMenuSettings />
      <h3 className="settings-h">Buttons</h3>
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
    </div>
  );
}

/** The quick menu's ring: a few items always there, then the tools used last. */
function QuickMenuSettings() {
  const prefs = useQuickMenu();
  const allTools = useAllTools().filter((t) => !t.modeOf);
  const full = prefs.fixed.length >= MAX_FIXED;
  const chip = (id: string, label: string, icon?: string, svg?: string) => {
    const on = prefs.fixed.includes(id);
    return (
      <button key={id} type="button" className={`btn-chip qm-pick${on ? ' on' : ''}`} aria-pressed={on} disabled={!on && full}
        title={on ? `${label}: always in the ring (click to take it out)` : full ? `At most ${MAX_FIXED} items are always in the ring` : `${label}: keep it in the ring`}
        onClick={() => setQuickMenu(toggleFixed(prefs, id))}>
        {svg ? null : icon ? <Icon d={icon} size={14} /> : null}{label}
      </button>
    );
  };
  return (
    <section className="settings-quick" aria-label="Quick menu">
      <h3 className="settings-h">Quick menu</h3>
      <p className="settings-intro">
        The round menu at the pen tip (the lower button, unless you change it below). It shows the items you keep in it, in the order
        you picked them, then the tools you used last. Tools you haven't used yet fill in from the top bar.
      </p>
      <div className="qm-picks" role="group" aria-label={`Always in the ring (${prefs.fixed.length} of ${MAX_FIXED})`}>
        <span className="qm-picks-label">Always in it ({prefs.fixed.length} of {MAX_FIXED})</span>
        {QUICK_ACTIONS.map((a) => chip(a, QUICK_ACTION_ITEMS[a].label, QUICK_ACTION_ITEMS[a].icon))}
        {allTools.map((t) => chip(t.id, t.label, t.icon, t.svg))}
      </div>
      <label className="opt qm-recent" title="How many of the tools you used last come after the items above (0: only those)">
        Last used tools
        <select value={prefs.recent} onChange={(e) => setQuickMenu({ ...prefs, recent: Number(e.target.value) })}>
          {Array.from({ length: MAX_RECENT + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className="settings-foot">
        <button type="button" className="btn small" onClick={resetQuickMenu}>Reset quick menu</button>
      </div>
    </section>
  );
}
