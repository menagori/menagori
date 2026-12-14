// The Motion tool (⇧Q): its menu of motion scripts (opened by letting go of a time lasso in the
// timeline, or with Scripts… in the bar) and the preview of a hovered script: green ghosts of the
// changed layers at a few moments in the range, drawn under the scene.
// Groups, Recent and search work like the Polish menu (same look, core/polish/recipes.ts helpers).

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motionGroups, motionScript } from '../core/motionScripts/index';
import { READY_MADE, isMotionRecipeId } from '../core/motionRecipes';
import type { MotionRecipe } from '../core/motionRecipes';
import { stepNames } from './recipeNames';
import { RecipePicture } from './RecipePicture';
import { RECIPES_NEED_LAYERS, runMotionRecipe } from '../state/motionRecipes';
import { toggleMotionRecording } from '../state/motionRecording';
import { addMyRecipe, useMyMotionRecipes } from './motionRecipePrefs';
import { showToast } from '../state/store';
import { matchesSearch, openGroupIds } from '../core/polish/recipes';
import { fixFinding, motionRecent, motionScopeText, motionValuesNow, previewMotion, runMotion, setMotionValue, showFinding } from '../state/motion';
import { setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';
import { NodeList } from './SceneSvg';
import { SettingInputs } from './SettingInputs';
import { keepLive } from '../state/liveScripts';

/** The groups the user opened (this device); null until they open or close one: then like the Polish menu. */
const OPEN_KEY = 'menagori.ui.motionOpenGroups.v1';
let openStored: string[] | null = null;
try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null'); if (Array.isArray(v)) openStored = v.filter((x): x is string => typeof x === 'string'); } catch { /* none */ }
function storeOpen(ids: string[]) { openStored = ids; try { localStorage.setItem(OPEN_KEY, JSON.stringify(ids)); } catch { /* storage unavailable */ } }

/** The recipes' groups in the menu: ready-made, and your own. */
const READY_ID = 'ready';
const READY_NAME = 'Ready-made';
const MINE_ID = 'mine';
const MINE_NAME = 'My recipes';

/** Record: the motion scripts, polish scripts and physics used next become a recipe (named on Stop). */
function MotionRecordButton() {
  const { motionRecording } = useEditor();
  const onClick = () => {
    const steps = toggleMotionRecording();
    if (!steps) return;
    if (!steps.length) { showToast('Nothing was recorded: run motion scripts, polish scripts or physics while Record is on.'); return; }
    const name = window.prompt(`Name the recipe (${steps.length} step${steps.length === 1 ? '' : 's'}):`, 'My recipe');
    if (name === null) return;
    const r = addMyRecipe(name, steps);
    showToast(`Recipe “${r.name}” is in the Motion menu under My recipes.`);
  };
  const n = motionRecording?.steps.length ?? 0;
  return (
    <button type="button" className={`btn-chip small polish-rec${motionRecording ? ' on' : ''}`} aria-pressed={!!motionRecording}
      title={motionRecording ? 'Stop recording and save the steps as a recipe' : 'Record: the motion scripts, polish scripts and physics you use next become a recipe you can run in one click'} onClick={onClick}>
      {motionRecording ? `■ Stop (${n})` : '● Record'}
    </button>
  );
}



/** A preview that takes longer than this is not shown while hovering (Run to see). */
const PREVIEW_MS = 80;

/** The settings of one motion script (the menu's rows and the tool's bar). */
export function MotionSettings({ id }: { id: string }) {
  useEditor(); // re-render when the values change
  const sc = motionScript(id);
  if (!sc || !sc.settings.length) return null;
  const values = motionValuesNow(id);
  return <SettingInputs settings={sc.settings} get={(key) => values[key]} set={(key, v) => setMotionValue(id, key, v)} />;
}

export function MotionMenu() {
  const { motionMenu, tool, toolOptions, motionLasso, motionPreview } = useEditor();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const slow = useRef(new Set<string>());
  const shown = tool === 'motiontool' && !!motionMenu;

  // Hovering a script previews it (again when its settings or the range change), unless that was slow.
  useEffect(() => {
    // Recipes have no preview (running one is as quick as previewing it; ⌘Z undoes it).
    if (!shown || !hover || slow.current.has(hover) || isMotionRecipeId(hover)) { previewMotion(null); return; }
    const t = performance.now();
    previewMotion(hover);
    if (performance.now() - t > PREVIEW_MS) { slow.current.add(hover); previewMotion(null); }
  }, [shown, hover, toolOptions.motionValues, toolOptions.motionScope, motionLasso]);
  useEffect(() => () => previewMotion(null), []);
  // A hook: before the early return below, so every render calls the same hooks.
  const mineAll = useMyMotionRecipes();

  if (!shown) return null;
  const searching = query.trim() !== '';
  const groups = motionGroups().map((g) => ({ g, items: g.items.filter((id) => !!motionScript(id) && (!searching || matchesSearch(query, motionScript(id)!.name, g.name))) }));
  const ready = READY_MADE.filter((r) => !searching || matchesSearch(query, r.name, READY_NAME));
  const mine = mineAll.filter((r) => !searching || matchesSearch(query, r.name, MINE_NAME));
  const firstMatch = searching ? groups.find((x) => x.items.length)?.items[0] ?? ready[0]?.id ?? mine[0]?.id ?? null : null;
  const recent = searching ? [] : motionRecent().slice(0, 5);
  // Open groups: the ones opened before, else none when Recent shows, else the first.
  const openSet = openGroupIds(openStored, [...groups.filter((x) => x.items.length).map((x) => x.g.id), ...(ready.length ? [READY_ID] : []), ...(mine.length ? [MINE_ID] : [])], recent.length > 0);
  const toggleGroup = (id: string) => { storeOpen(openSet.has(id) ? [...openSet].filter((x) => x !== id) : [...openSet, id]); redraw((n) => n + 1); };
  const run = (id: string) => { setUi({ motionMenu: null }); if (isMotionRecipeId(id)) void runMotionRecipe(id); else runMotion(id); };

  const recipeRow = (r: MotionRecipe) => {
    const opened = open === `recipe:${r.id}`;
    return (
      <div key={r.id} className={`polish-row${opened ? ' open' : ''}${hover === r.id ? ' on' : ''}`} onMouseEnter={() => setHover(r.id)} role="menuitem">
        <div className="polish-row-head">
          <button type="button" className="polish-name" aria-expanded={opened} title={opened ? 'Hide what it does' : 'Show what it does and its steps'} onClick={() => setOpen(opened ? null : `recipe:${r.id}`)}>
            <span className="polish-caret" aria-hidden="true">{opened ? '▾' : '▸'}</span>
            {r.name}
          </button>
          <button type="button" className="btn-chip small on" title="Runs every step in a row, as one undo step" onClick={() => run(r.id)}>Run</button>
        </div>
        {opened && (
          <div className="polish-row-body">
            <RecipePicture recipe={r} />
            {r.tip && <p>{r.tip}</p>}
            <p className="recipe-steps">{stepNames(r)}</p>
            <button type="button" className="btn-chip small" title="Settings → Motion scripts: change its steps, make a copy, share it" onClick={() => setUi({ motionMenu: null, settingsOpen: true, settingsTab: 'motion' })}>Edit in Settings…</button>
          </div>
        )}
      </div>
    );
  };

  const row = (id: string, where: string) => {
    const sc = motionScript(id)!;
    const opened = open === `${where}:${id}`;
    return (
      <div key={`${where}:${id}`} className={`polish-row${opened ? ' open' : ''}${hover === id ? ' on' : ''}`} onMouseEnter={() => setHover(id)} role="menuitem">
        <div className="polish-row-head">
          <button type="button" className="polish-name" aria-expanded={opened} title={opened ? 'Hide the settings' : 'Show what it does and its settings'} onClick={() => setOpen(opened ? null : `${where}:${id}`)}>
            <span className="polish-caret" aria-hidden="true">{opened ? '▾' : '▸'}</span>
            {sc.name}
          </button>
          {hover === id && slow.current.has(id) && <span className="polish-slow">Run to see</span>}
          {sc.custom && !sc.custom.approved && <span className="polish-slow" title="Someone else's script: Run opens it to read and Trust">not trusted</span>}
          <button type="button" className="btn-chip small on" onClick={() => run(id)}>Run</button>
        </div>
        {opened && (
          <div className="polish-row-body">
            {sc.tip && <p>{sc.tip}</p>}
            {sc.settings.length > 0 && <div className="polish-row-settings"><MotionSettings id={id} /></div>}
            <div className="ph-actions">
              <button type="button" className="btn-chip small" title="Runs it now and keeps it on these layers: change their keys later and it runs again by itself. Your own keys stay underneath (Properties → Live scripts)" onClick={() => { setUi({ motionMenu: null }); void keepLive(id); }}>Keep live</button>
              {sc.custom && <button type="button" className="btn-chip small" title="Open it in the script editor" onClick={() => setUi({ motionMenu: null, scriptEditor: id })}>Edit script</button>}
            </div>
          </div>
        )}
      </div>
    );
  };

  const note = hover && motionPreview?.note && !motionPreview.nodes.length ? motionPreview.note : null;
  return createPortal(
    <div className="polish-menu motion-menu" style={motionMenu} role="menu" aria-label="Motion scripts" onPointerDown={(e) => e.stopPropagation()} onMouseLeave={() => setHover(null)}>
      <div className="polish-menu-head">
        <b>Change the motion</b>
        <span className="spacer" />
        <MotionRecordButton />
        <button type="button" className="icon-btn small" aria-label="Close" onClick={() => setUi({ motionMenu: null })}><Icon d={ICONS.close} size={14} /></button>
      </div>
      <p className="polish-left-out">{motionScopeText()}</p>
      <input
        className="polish-search"
        type="search"
        placeholder="Find a script…"
        aria-label="Find a motion script"
        title="Type part of a name; Enter runs the first one"
        value={query}
        onChange={(e) => { setQuery(e.target.value); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && firstMatch) { e.preventDefault(); run(firstMatch); }
          else if (e.key === 'Escape') { e.preventDefault(); if (query) setQuery(''); else setUi({ motionMenu: null }); }
        }}
        onFocus={() => { if (firstMatch) setHover(firstMatch); }}
      />
      {searching && !firstMatch && <p className="polish-empty">Nothing called “{query.trim()}”.</p>}
      {recent.length > 0 && (
        <div className="polish-group polish-recent">
          <div className="polish-section" title="The last motion scripts you ran">Recent</div>
          {recent.map((id) => row(id, 'recent'))}
        </div>
      )}
      {groups.map(({ g, items }) => {
        if (!items.length) return null;
        const groupOpen = searching || openSet.has(g.id);
        return (
          <div key={g.id} className={`polish-group${groupOpen ? '' : ' closed'}`}>
            <button type="button" className="polish-section polish-group-head" aria-expanded={groupOpen} disabled={searching} onClick={() => toggleGroup(g.id)}>
              <span className="polish-caret" aria-hidden="true">{groupOpen ? '▾' : '▸'}</span>
              {g.name}
              {!groupOpen && <span className="polish-count">{items.length}</span>}
            </button>
            {groupOpen && items.map((id) => row(id, g.id))}
          </div>
        );
      })}
      {([[READY_ID, READY_NAME, ready, 'Several steps in a row (polish, motion, physics), as one undo step'], [MINE_ID, MINE_NAME, mine, 'Your own recipes: Record in this menu, Make recipe in History, or a copy of a ready-made one']] as const).map(([gid, gname, list, tip]) => {
        if (!list.length) return null;
        const groupOpen = searching || openSet.has(gid);
        return (
          <div key={gid} className={`polish-group${groupOpen ? '' : ' closed'}`}>
            <button type="button" className="polish-section polish-group-head" aria-expanded={groupOpen} disabled={searching} title={tip} onClick={() => toggleGroup(gid)}>
              <span className="polish-caret" aria-hidden="true">{groupOpen ? '▾' : '▸'}</span>
              {gname}
              {!groupOpen && <span className="polish-count">{list.length}</span>}
            </button>
            {groupOpen && (toolOptions.motionScope ?? 'range') === 'all' && <p className="polish-empty">{RECIPES_NEED_LAYERS}</p>}
            {groupOpen && list.map(recipeRow)}
          </div>
        );
      })}
      {note && <p className="polish-empty">{note}</p>}
    </div>,
    document.body,
  );
}

/** Green ghosts of what the hovered script makes, at a few moments in the range (under the scene, so the current frame stays on top). */
export function MotionPreviewGhosts() {
  const { motionPreview, tool } = useEditor();
  if (tool !== 'motiontool' || !motionPreview?.nodes.length) return null;
  return (
    <g className="motion-preview" pointerEvents="none" aria-hidden="true">
      <defs>
        <filter id="kf-motion-ghost" colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values="0.1 0.2 0.05 0 0.05  0.1 0.2 0.05 0 0.55  0.1 0.2 0.05 0 0.25  0 0 0 1 0" />
        </filter>
      </defs>
      {motionPreview.times.map((t, i) => (
        <g key={i} filter="url(#kf-motion-ghost)" opacity={0.18 + (0.4 * (i + 1)) / motionPreview.times.length}>
          <NodeList nodes={motionPreview.nodes} time={t} ghost prefix={`mp${i}-`} />
        </g>
      ))}
    </g>
  );
}

/** The Motion check's findings: what was found, Show (select and mark it) and Fix (run its script there). */
export function MotionCheckPanel() {
  const { motionCheck, tool } = useEditor();
  if (tool !== 'motiontool' || !motionCheck) return null;
  const { findings, left, top } = motionCheck;
  return createPortal(
    <div className="polish-menu motion-check" style={{ left, top }} role="dialog" aria-label="Motion check" onPointerDown={(e) => e.stopPropagation()}>
      <div className="polish-menu-head">
        <b>Motion check</b>
        <span className="spacer" />
        <button type="button" className="icon-btn small" aria-label="Close" onClick={() => setUi({ motionCheck: null })}><Icon d={ICONS.close} size={14} /></button>
      </div>
      {!findings.length && <p className="polish-empty">Nothing to fix: no pops, flashing, keys between frames, lockstep moves or jumps at the loop.</p>}
      {findings.map((f, i) => (
        <div key={`${f.kind}-${i}`} className={`check-row${f.level === 'warn' ? ' warn' : ''}`}>
          <span className="check-icon" aria-hidden="true">{f.level === 'warn' ? '⚠' : '•'}</span>
          <span className="check-text">{f.text}</span>
          <span className="check-btns">
            <button type="button" className="btn-chip small" title="Select it and mark the stretch of time in the timeline" onClick={() => showFinding(f)}>Show</button>
            {f.fix && <button type="button" className="btn-chip small on" title={`${f.fix.label}: just these layers and this stretch of time (⌘Z undoes it)`} onClick={() => fixFinding(f)}>{f.fix.label}</button>}
          </span>
        </div>
      ))}
    </div>,
    document.body,
  );
}
