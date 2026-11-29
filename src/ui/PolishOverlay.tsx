// Polish tool (Q): drag a lasso around what to tidy, then run a script on it (core/polish).
// Shift-drag adds to the lasso, Alt-drag takes away, a click clears it. With "Ask" a menu of
// scripts opens by the lasso; hovering a script previews what it would do (removed in red, new in
// green), when that is quick enough.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Vec } from '../core/types';
import { pointsToD } from '../core/pathPoints';
import { POLISH_SCRIPTS, getCustomScripts, polishScript } from '../core/polish';
import { addGroup, isRecipeId, matchesSearch, moveGroup, nudgeItem, openGroupIds, removeGroup, renameGroup, setHidden } from '../core/polish/recipes';
import type { PolishRecipe } from '../core/polish/recipes';
import { newId } from '../core/ids';
import type { Lasso, PolishScript } from '../core/polish';
import { getState, setUi, showToast, useEditor } from '../state/store';
import { activeLasso, customPreview, onPolishRun, polishLeftOut, polishPreview, polishScope, polishSetting as polishSettingNow, polishTargets, polishValues, recipePreview, runPolish, runRecipe, setPolishValue, toggleRecording } from '../state/polish';
import { MAX_POLISH_TOOLS, POLISH_TOOL_ICONS, currentPolishTool, getPolishTools, movePolishTool, polishToolById, removePolishTool, updatePolishTool, usePolishTools } from '../state/polishTools';
import type { PolishTool, PolishToolIcon } from '../state/polishTools';
import { settingValue } from '../core/polish';
import type { PolishValues } from '../core/polish/recipes';
import { addRecipe, canMakeTool, deleteRecipe, exportRecipe, getRecipe, importPolishFile, makePolishTool, runPolishItem, resetPolishLayout, setOpenGroups, setPolishLayout, setShowRecent, updateRecipe, usePolishPrefs } from './polishPrefs';
import { artboardEl } from './measure';
import { Icon, ICONS, SvgIcon } from './Icon';
import { svgFileToIcon } from './iconSvg';
import { useFitOnScreen } from './fitOnScreen';
import { IconPad } from './IconPad';

/** How long a preview may take before it is skipped (ms): short for a lasso, longer for the whole drawing. */
const PREVIEW_BUDGET = { lasso: 8, selection: 80, all: 80 };

/**
 * A script's settings as small inputs (the Polish bar and menu; a polish tool's bar edits its own
 * copy). With `values` and `onSet` it edits those instead (Settings → Polish scripts → Tools).
 */
export function PolishSettings({ script, values, onSet }: { script: PolishScript; values?: PolishValues; onSet?(key: string, v: number | boolean | string): void }) {
  useEditor(); // re-render when the values change
  usePolishTools(); // …or a polish tool's own
  const set = onSet ?? ((key: string, v: number | boolean | string) => setPolishValue(script.id, key, v));
  const polishSetting = (id: string, key: string) => (values ? settingValue(script, values, key) : polishSettingNow(id, key));
  return (
    <>
      {script.settings.map((st) => st.kind === 'choice' ? (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          {st.label}
          <select value={polishSetting(script.id, st.key) as string} onChange={(e) => set(st.key, e.target.value)}>
            {st.options.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
          </select>
        </label>
      ) : st.kind === 'number' ? (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          {st.label}
          <input
            type="number"
            min={st.min}
            max={st.max}
            step={st.step ?? 1}
            value={polishSetting(script.id, st.key) as number}
            onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(st.key, Math.min(st.max, Math.max(st.min, v))); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }}
          />
          {st.unit && <span className="opt-unit">{st.unit === 'len' ? 'px' : st.unit}</span>}
        </label>
      ) : (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          <input type="checkbox" checked={polishSetting(script.id, st.key) as boolean} onChange={(e) => set(st.key, e.target.checked)} /> {st.label}
        </label>
      ))}
    </>
  );
}

export function PolishOverlay() {
  const editor = useEditor();
  const { tool, polishLasso, polishMenu, toolOptions } = editor;
  // A polish tool: its own script or recipe and scope, a preview and a Run chip instead of the menu.
  const pt = polishToolById(tool);
  usePolishTools();
  const scope = pt?.scope ?? toolOptions.polishScope ?? 'lasso';
  // After a polish tool runs, its preview waits for a new lasso (or selection, scope, tool): it
  // would show the script running again on the result.
  const [ranHide, setRanHide] = useState(false);
  useEffect(() => onPolishRun(() => setRanHide(true)), []);
  useEffect(() => setRanHide(false), [polishLasso, editor.selectedIds, scope, tool]);
  const layerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Vec[] | null>(null);
  // Polygon lasso: the corners clicked so far, what the lasso becomes (Shift adds, Alt takes away), and the pointer.
  const [poly, setPoly] = useState<{ pts: Vec[]; op: 'add' | 'sub' | 'new' } | null>(null);
  const polyRef = useRef(poly);
  polyRef.current = poly;
  const [polyHover, setPolyHover] = useState<Vec | null>(null);
  const polygonMode = (toolOptions.polishLassoMode ?? 'free') === 'polygon';
  // Leaving polygon mode, the tool or the lasso scope drops the corners.
  useEffect(() => { setPoly(null); setPolyHover(null); }, [polygonMode, tool, scope]);
  // Hover only previews (rows never change size under the pointer); a click opens a row's
  // settings, and it stays open until another row is clicked.
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Only while the menu is open: after a run it closes, and the hovered row is forgotten (or the
  // preview would show the script running again on the result).
  const shown = pt ? (ranHide ? null : pt.item) : polishMenu ? hover ?? open : null;
  const slow = useRef(new Set<string>());
  const menuRef = useRef<HTMLDivElement>(null);
  useFitOnScreen(menuRef, polishMenu);
  useEffect(() => { if (!polishMenu) setHover(null); }, [polishMenu]);

  // Preview of the hovered (else the open) script, only when it is quick; slow ones are
  // remembered for this lasso.
  const shownScript = shown && !isRecipeId(shown) ? polishScript(shown) : undefined;
  const isCustom = !!shownScript?.custom;
  const syncPreview = useMemo(() => {
    if (!shown || isCustom || !activeLasso() || slow.current.has(shown)) return null;
    const recipe = isRecipeId(shown) ? getRecipe(shown) : undefined;
    const p = recipe ? recipePreview(recipe) : polishPreview(shown);
    if (!p) return null;
    if (p.ms > PREVIEW_BUDGET[polishScope()]) { slow.current.add(shown); return null; }
    return p;
    // The project, time, scope, selection and settings change the preview too.
  }, [shown, isCustom, polishLasso, editor.project, editor.time, toolOptions.polishValues, pt?.values, scope, editor.selectedIds]);
  // Custom scripts run in their sandbox, so their preview comes a moment later (and is dropped when anything changed meanwhile).
  const [asyncPreview, setAsyncPreview] = useState<{ id: string; p: NonNullable<Awaited<ReturnType<typeof customPreview>>> } | null>(null);
  useEffect(() => {
    setAsyncPreview(null);
    if (!shown || !isCustom || !activeLasso()) return;
    let live = true;
    const t = setTimeout(() => { void customPreview(shown).then((p) => { if (live && p) setAsyncPreview({ id: shown, p }); }); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [shown, isCustom, polishLasso, editor.project, editor.time, toolOptions.polishValues, pt?.values, scope, editor.selectedIds]);
  const preview = isCustom ? (asyncPreview?.id === shown ? asyncPreview.p : null) : syncPreview;

  // Polygon lasso: Enter closes it, ⌫ takes the last corner back, Esc drops it (before the editor's own keys).
  const finishRef = useRef<(pts: Vec[], op: 'add' | 'sub' | 'new') => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = polyRef.current;
      if (!d) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finishRef.current(d.pts, d.op); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setPoly(null); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); setPoly(d.pts.length > 1 ? { ...d, pts: d.pts.slice(0, -1) } : null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (tool !== 'polish' && !pt) return null;

  const ab = artboardEl();
  const ctm = ab?.getScreenCTM();
  const box = layerRef.current?.getBoundingClientRect();
  const toArt = (cx: number, cy: number): Vec => {
    if (!ctm) return { x: cx, y: cy };
    const q = new DOMPoint(cx, cy).matrixTransform(ctm.inverse());
    return { x: q.x, y: q.y };
  };
  // Artboard → this layer's pixels, as an SVG transform.
  const M = ctm && box ? `matrix(${ctm.a} ${ctm.b} ${ctm.c} ${ctm.d} ${ctm.e - box.left} ${ctm.f - box.top})` : undefined;

  // A finished lasso ring: replaces the lasso, or (Shift / Alt) adds to it or takes away from it.
  const finishLasso = (pts: Vec[], op: 'add' | 'sub' | 'new') => {
    setDraft(null);
    setPoly(null);
    setPolyHover(null);
    const cur = getState().polishLasso;
    const next: Lasso = op === 'sub' && cur ? { add: cur.add, sub: [...cur.sub, pts] }
      : op === 'add' && cur ? { add: [...cur.add, pts], sub: cur.sub }
      : { add: [pts], sub: [] };
    slow.current.clear();
    // A polish tool previews; Enter or its Run chip runs it.
    if (currentPolishTool()) { setUi({ polishLasso: next, polishMenu: false }); polishTargets(next); return; }
    const script = getState().toolOptions.polishScript ?? 'ask';
    setUi({ polishLasso: next, polishMenu: script === 'ask' || !polishScript(script) });
    polishTargets(next); // read the paths now, so previews are quick
    if (script !== 'ask' && polishScript(script)) runPolish(script);
  };
  finishRef.current = (pts, op) => { if (pts.length >= 3) finishLasso(pts, op); else setPoly(null); };
  const unitPx = ctm ? Math.hypot(ctm.a, ctm.b) || 1 : 1;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (polygonMode) {
      // Polygon: each click a corner; a click on the first corner (or a double-click) closes it.
      const p = toArt(e.clientX, e.clientY);
      const d = polyRef.current;
      if (!d) { setPoly({ pts: [p], op: e.altKey ? 'sub' : e.shiftKey ? 'add' : 'new' }); return; }
      const f = d.pts[0];
      if (d.pts.length >= 3 && Math.hypot(p.x - f.x, p.y - f.y) * unitPx < 9) { finishLasso(d.pts, d.op); return; }
      setPoly({ ...d, pts: [...d.pts, p] });
      return;
    }
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const pts: Vec[] = [toArt(e.clientX, e.clientY)];
    const start = { x: e.clientX, y: e.clientY };
    let last = start;
    let travelled = 0;
    const move = (ev: PointerEvent) => {
      const d = Math.hypot(ev.clientX - last.x, ev.clientY - last.y);
      if (d < 2) return;
      travelled += d;
      last = { x: ev.clientX, y: ev.clientY };
      pts.push(toArt(ev.clientX, ev.clientY));
      setDraft([...pts]);
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setDraft(null);
      // A click: let go of the lasso.
      if (travelled < 6 || pts.length < 3) { setUi({ polishLasso: null, polishMenu: false }); return; }
      finishLasso(pts, ev.altKey ? 'sub' : ev.shiftKey ? 'add' : 'new');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const ring = (pts: Vec[]) => `M${pts.map((p) => `${p.x} ${p.y}`).join('L')}Z`;

  // The menu (or a polish tool's Run chip) goes beside the lasso (selection / whole drawing: at the canvas's right).
  let anchor: { left: number; top: number } | null = null;
  if (scope !== 'lasso' && box) anchor = { left: Math.max(8, box.right - 340), top: box.top + 64 };
  else if (polishLasso && ctm) {
    let x1 = -Infinity, y0 = Infinity;
    for (const poly of polishLasso.add) for (const p of poly) { const q = new DOMPoint(p.x, p.y).matrixTransform(ctm); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); }
    anchor = { left: Math.min(window.innerWidth - 336, Math.max(8, x1 + 16)), top: Math.min(window.innerHeight - 420, Math.max(60, y0)) };
  }
  const menuAt = polishMenu && !pt ? anchor : null;
  // Selection / whole drawing: at the canvas's bottom right (the bar is at its top).
  const chipAt = pt && anchor ? (scope === 'lasso' ? anchor : { left: Math.max(8, (box?.right ?? 0) - 240), top: Math.max(60, (box?.bottom ?? 0) - 64) }) : null;
  const chipNote = pt && shown && !preview ? (slow.current.has(shown) ? 'Too slow to preview' : isCustom ? 'Previewing…' : '') : ranHide ? 'Done' : '';

  // Imported paths the scripts can't change here (holes, several parts, animated outlines).
  const leftOut = menuAt ? polishLeftOut() : '';
  const found = preview?.found;
  const shapeOf = (id: string) => found?.find((f) => f.target.id === id)?.target.shape;

  return (
    <div ref={layerRef} className={`polish-layer${scope !== 'lasso' ? ' passive' : ''}${polygonMode && scope === 'lasso' ? ' polygon' : ''}`} onPointerDown={scope === 'lasso' ? onDown : undefined}
      onPointerMove={poly ? (e) => setPolyHover(toArt(e.clientX, e.clientY)) : undefined}
      onDoubleClick={poly ? () => { const d = polyRef.current; if (d) finishRef.current(d.pts.slice(0, -1), d.op); } : undefined}>
      <svg className="polish-svg" aria-hidden="true">
        <g transform={M}>
          {scope === 'lasso' && polishLasso?.add.map((poly, i) => <path key={`a${i}`} className="polish-lasso" d={ring(poly)} />)}
          {scope === 'lasso' && polishLasso?.sub.map((poly, i) => <path key={`s${i}`} className="polish-lasso sub" d={ring(poly)} />)}
          {draft && <path className="polish-lasso drawing" d={`M${draft.map((p) => `${p.x} ${p.y}`).join('L')}`} />}
          {poly && (
            <g className="polish-poly">
              <path className="polish-lasso drawing" d={`M${poly.pts.map((p) => `${p.x} ${p.y}`).join('L')}${polyHover ? `L${polyHover.x} ${polyHover.y}` : ''}`} />
              {poly.pts.map((p, i) => <circle key={i} className={i === 0 ? 'first' : undefined} cx={p.x} cy={p.y} r={(i === 0 ? 5 : 3.5) / unitPx} strokeWidth={1.2 / unitPx} />)}
            </g>
          )}
          {preview && (
            <g className="polish-preview">
              {[...preview.result.removed, ...preview.result.changed.map((c) => c.id)].map((id) => {
                const s = shapeOf(id);
                return s ? <path key={`o${id}`} className="was" d={pointsToD(s.points, s.closed)} /> : null;
              })}
              {[...preview.result.changed, ...preview.result.added].map((c, i) => <path key={`n${i}`} className="now" d={pointsToD(c.shape.points, c.shape.closed)} />)}
              {preview.result.travel?.map(([a, b], i) => <path key={`t${i}`} className="travel" d={`M${a.x} ${a.y}L${b.x} ${b.y}`} />)}
            </g>
          )}
        </g>
      </svg>
      {menuAt && createPortal(
        <div ref={menuRef} className="polish-menu" style={menuAt} role="menu" aria-label="Polish scripts" onPointerDown={(e) => e.stopPropagation()} onMouseLeave={() => setHover(null)}>
          <div className="polish-menu-head">
            <b>{scope === 'lasso' ? 'Polish what’s inside' : scope === 'selection' ? 'Polish the selection' : 'Polish the whole drawing'}</b>
            <span className="spacer" />
            <RecordButton />
            <button type="button" className="icon-btn small" aria-label="Close" onClick={() => setUi({ polishMenu: false })}><Icon d={ICONS.close} size={14} /></button>
          </div>
          {leftOut && <p className="polish-left-out" id="polish-left-out">{leftOut}</p>}
          <PolishMenuList open={open} setOpen={setOpen} hover={hover} setHover={setHover} shown={shown} slow={slow.current} />
        </div>,
        document.body,
      )}
      {chipAt && pt && createPortal(
        <div className="polish-tool-chip" style={chipAt} onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="btn-chip small on" title="Run it (Enter)" onClick={() => runPolishItem(pt.item)}>Run {pt.name}</button>
          {chipNote && <span className="polish-slow">{chipNote}</span>}
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Added to a delete question when a polish tool runs it. */
export const usedByTool = (id: string): string => { const t = getPolishTools().find((x) => x.item === id); return t ? ` The tool “${t.name}” goes too.` : ''; };

/** *Make a tool*: the script or recipe gets a button of its own in the toolbar (or says it has one). */
function MakeToolButton({ id }: { id: string }) {
  const tools = usePolishTools();
  const has = tools.find((t) => t.item === id);
  if (has) return <p className="polish-hint">A tool of its own: {has.name} ({`⇧${tools.indexOf(has) + 1}`}).</p>;
  return (
    <div className="recipe-edit">
      <button type="button" className="btn-chip small" disabled={tools.length >= MAX_POLISH_TOOLS}
        title={tools.length >= MAX_POLISH_TOOLS ? `${MAX_POLISH_TOOLS} tools already: remove one in Settings → Polish scripts` : 'A button of its own in the toolbar (after Polish), with these settings: drag a lasso, see the preview, press Enter'}
        onClick={() => makePolishTool(id)}>Make a tool</button>
    </div>
  );
}

/** Settings → Polish scripts → Tools: the polish tools' name, icon, scope, settings, order; remove. */
function PolishToolsSettings() {
  const tools = usePolishTools();
  return (
    <div className="polish-tools-settings">
      <div className="settings-group">Tools ({tools.length} of {MAX_POLISH_TOOLS})</div>
      {!tools.length && <p className="settings-intro">A script or recipe you use often can be a tool of its own, after Polish in the toolbar (⇧1 … ⇧5): open its row below and press <b>Make a tool</b>.</p>}
      {tools.map((t, i) => <PolishToolRow key={t.id} t={t} i={i} last={i === tools.length - 1} />)}
    </div>
  );
}

function PolishToolRow({ t, i, last }: { t: PolishTool; i: number; last: boolean }) {
  const recipe = isRecipeId(t.item) ? getRecipe(t.item) : undefined;
  const script = recipe ? undefined : polishScript(t.item);
  const glyph = (ic: PolishToolIcon) => (ic === 'letter' ? (t.name.trim()[0] ?? '?').toUpperCase() : null);
  const [drawing, setDrawing] = useState(false);
  const svgInput = useRef<HTMLInputElement>(null);
  return (
    <div className="polish-tool-row">
      <div className="polish-tool-head">
        <span className="polish-tool-key">{`⇧${i + 1}`}</span>
        <input className="polish-group-name" aria-label={`Name of the tool ${t.name}`} defaultValue={t.name} onBlur={(e) => updatePolishTool(t.id, { name: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span className="polish-tool-icons" role="radiogroup" aria-label={`Icon of ${t.name}`}>
          {POLISH_TOOL_ICONS.map((ic) => (
            <button key={ic} type="button" role="radio" aria-checked={t.icon === ic} className={`mini-btn${t.icon === ic ? ' on' : ''}`} title={ic === 'letter' ? 'Its first letter' : undefined} onClick={() => updatePolishTool(t.id, { icon: ic })}>
              {glyph(ic) ? <span className="tool-letter" style={{ width: 14, height: 14, fontSize: 9 }}>{glyph(ic)}</span> : <Icon d={ICONS[ic as Exclude<PolishToolIcon, 'letter' | 'drawn' | 'svg'>]} size={14} />}
            </button>
          ))}
          {t.drawn && (
            <button type="button" role="radio" aria-checked={t.icon === 'drawn'} className={`mini-btn${t.icon === 'drawn' ? ' on' : ''}`} title="Your drawing" onClick={() => updatePolishTool(t.id, { icon: 'drawn' })}>
              <Icon d={t.drawn} size={14} />
            </button>
          )}
          {t.svg && (
            <button type="button" role="radio" aria-checked={t.icon === 'svg'} className={`mini-btn${t.icon === 'svg' ? ' on' : ''}`} title="Your SVG" onClick={() => updatePolishTool(t.id, { icon: 'svg' })}>
              <SvgIcon svg={t.svg} size={14} />
            </button>
          )}
          <button type="button" className={`mini-btn icon-draw-btn${drawing ? ' on' : ''}`} aria-expanded={drawing} title={t.drawn ? 'Change your drawing' : 'Draw an icon of your own'} onClick={() => setDrawing(!drawing)}>Draw…</button>
          <button type="button" className="mini-btn icon-draw-btn" title={t.svg ? 'Use another SVG file as its icon' : 'Use an SVG file as its icon (best: a square, one-colour icon; it takes the toolbar’s colour)'} onClick={() => svgInput.current?.click()}>SVG…</button>
          <input ref={svgInput} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadSvgIcon(t, f); }} />
        </span>
        <button type="button" className="mini-btn" aria-label={`Move ${t.name} left in the toolbar`} title="Earlier in the toolbar" disabled={i === 0} onClick={() => movePolishTool(t.id, -1)}>▲</button>
        <button type="button" className="mini-btn" aria-label={`Move ${t.name} right in the toolbar`} title="Later in the toolbar" disabled={last} onClick={() => movePolishTool(t.id, 1)}>▼</button>
        <button type="button" className="mini-btn" aria-label={`Remove the tool ${t.name}`} title="Remove the tool (the script or recipe stays in the menu)" onClick={() => removePolishTool(t.id)}>×</button>
      </div>
      <div className="polish-tool-body">
        <span className="polish-foot-note">Runs {recipe ? `the recipe “${recipe.name}”` : `“${script?.name ?? t.item}”`} on</span>
        <select aria-label={`What ${t.name} works on`} value={t.scope} onChange={(e) => updatePolishTool(t.id, { scope: e.target.value as PolishTool['scope'] })}>
          <option value="lasso">a lasso</option>
          <option value="selection">the selection</option>
          <option value="all">the whole drawing</option>
        </select>
        {script && script.settings.length > 0 && <PolishSettings script={script} values={t.values} onSet={(key, v) => updatePolishTool(t.id, { values: { ...t.values, [key]: v } })} />}
      </div>
      {drawing && <IconPad initial={t.drawn} onCancel={() => setDrawing(false)} onDone={(d) => { updatePolishTool(t.id, { drawn: d, icon: 'drawn' }); setDrawing(false); }} />}
    </div>
  );
}

/** An SVG file as a polish tool's icon (ui/iconSvg.ts); a toast says why when it can't be one. */
async function loadSvgIcon(t: PolishTool, file: File): Promise<void> {
  if (file.size > 2_000_000) { showToast('This SVG is too big for an icon.'); return; }
  const r = svgFileToIcon(await file.text());
  if ('error' in r) { showToast(r.error); return; }
  updatePolishTool(t.id, { svg: r.svg, icon: 'svg' });
}

/** ● Record / ■ Stop: scripts run while recording become the steps of a new recipe. */
function RecordButton() {
  const { polishRecording } = useEditor();
  const onClick = () => {
    const steps = toggleRecording();
    if (!steps) return;
    if (!steps.length) { showToast('Nothing was recorded: run some scripts while Record is on.'); return; }
    const name = window.prompt(`Name the recipe (${steps.length} step${steps.length === 1 ? '' : 's'}):`, 'My recipe');
    if (name === null) return;
    const r = addRecipe(name, steps);
    showToast(`Recipe “${r.name}” is in the Polish menu under My recipes.`);
  };
  return (
    <button type="button" className={`btn-chip small polish-rec${polishRecording ? ' on' : ''}`} aria-pressed={!!polishRecording}
      title={polishRecording ? 'Stop recording and save the steps as a recipe' : 'Record: the scripts you run next become a recipe you can run in one click'} onClick={onClick}>
      {polishRecording ? `■ Stop (${polishRecording.length})` : '● Record'}
    </button>
  );
}

interface ListProps { open: string | null; setOpen(id: string | null): void; hover: string | null; setHover(id: string | null): void; shown: string | null; slow: Set<string>; editing?: boolean }

/** Opens Settings → Polish scripts (and closes the Polish menu, which would float over it). */
export const openPolishSettings = () => setUi({ polishMenu: false, settingsOpen: true, settingsTab: 'polish' });
/** Opens the script editor: inside Settings when opened from there (back goes to the list), else as its own window. */
const openScriptEditor = (id: string) => setUi({ scriptEditor: id, polishMenu: false });

/** Settings → Polish scripts: the Polish menu's list to rearrange, hide and rename; recipes; own scripts. */
export function PolishListSettings() {
  const [open, setOpen] = useState<string | null>(null);
  const { recent } = usePolishPrefs();
  // One scroll for the whole tab: with several tools the list would otherwise be squeezed to nothing.
  return (
    <div className="polish-settings-scroll">
      <label className="settings-check" title="A Recent group at the top of the Polish menu with the last 5 scripts and recipes you ran (they stay in their own groups too)">
        <input type="checkbox" checked={recent.on} onChange={(e) => setShowRecent(e.target.checked)} /> Show the last 5 used on top of the menu
      </label>
      <p className="settings-intro">
        The <b>Polish</b> menu (key <b>Q</b>, then a lasso): ▲ ▼ move a script or recipe, the eye hides it (it still works in recipes),
        and group names can be typed over. Click a name for its settings, a recipe's steps, or to change your own script.
      </p>
      <PolishToolsSettings />
      <div className="settings-table polish-settings">
        <PolishMenuList editing open={open} setOpen={setOpen} hover={null} setHover={() => {}} shown={null} slow={new Set()} />
      </div>
    </div>
  );
}

/**
 * The menu's groups of scripts and recipes; in Settings (`editing`) they are rearranged, hidden and
 * renamed. In the menu groups open and close on a click of their name (never on hover, so rows
 * don't move under the pointer), and the search box filters every group, open or not.
 */
function PolishMenuList({ open, setOpen, hover, setHover, shown, slow, editing = false }: ListProps) {
  const { layout, recipes, recent, openGroups } = usePolishPrefs();
  const [query, setQuery] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const hidden = new Set(layout.hidden);
  // A row can be in Recent and in its own group: only the one clicked opens (null: wherever it is).
  const [openIn, setOpenIn] = useState<string | null>(null);
  const isOpen = (id: string, gid: string) => open === id && (openIn === null || openIn === gid);
  const recentIds = !editing && recent.on ? recent.ids.filter((id) => (isRecipeId(id) ? recipes.some((r) => r.id === id) : !!polishScript(id))) : [];
  const nameOf = (id: string) => (isRecipeId(id) ? recipes.find((r) => r.id === id)?.name : polishScript(id)?.name);
  const searching = !editing && query.trim() !== '';
  // Each group's rows as listed: hidden ones only in Settings, only matches while searching.
  const groups = layout.groups.map((g) => ({
    g,
    items: g.items.filter((id) => editing || (!hidden.has(id) && (!searching || matchesSearch(query, nameOf(id) ?? '', g.name)))),
  }));
  const openSet = openGroupIds(openGroups, groups.filter((x) => x.items.length).map((x) => x.g.id), recentIds.length > 0);
  const toggleGroup = (id: string) => setOpenGroups(openSet.has(id) ? [...openSet].filter((x) => x !== id) : [...openSet, id]);
  const firstMatch = searching ? groups.find((x) => x.items.length)?.items[0] ?? null : null;
  // While searching, the first match is previewed: it is what Enter runs.
  useEffect(() => { if (searching) setHover(firstMatch); }, [searching, firstMatch]);
  const runItem = (id: string) => { const r = isRecipeId(id) ? recipes.find((x) => x.id === id) : undefined; if (r) runRecipe(r); else runPolish(id); };

  const row = (id: string, gid: string) => {
    const recipe = isRecipeId(id) ? recipes.find((r) => r.id === id) : undefined;
    const script = recipe ? undefined : polishScript(id);
    if (!recipe && !script) return null;
    const off = hidden.has(id);
    const name = recipe ? recipe.name : script!.name;
    const opened = isOpen(id, gid);
    return (
      <div key={id} className={`polish-row${opened ? ' open' : ''}${hover === id ? ' on' : ''}${off ? ' hidden-row' : ''}`} onMouseEnter={() => setHover(id)} role="menuitem">
        <div className="polish-row-head">
          <button type="button" className="polish-name" aria-expanded={opened} title={opened ? 'Hide the settings' : 'Show what it does and its settings'} onClick={() => { setOpen(opened ? null : id); setOpenIn(gid); }}>
            <span className="polish-caret" aria-hidden="true">{opened ? '▾' : '▸'}</span>
            {name}
            {recipe && <span className="polish-tag">{recipe.steps.length} step{recipe.steps.length === 1 ? '' : 's'}</span>}
            {script?.custom && <span className="polish-tag">{!script.custom.approved ? 'not trusted' : script.custom.imported ? 'imported' : 'mine'}</span>}
          </button>
          {editing ? (
            <span className="polish-edit-btns">
              <button type="button" className="mini-btn" aria-label={`Move ${name} up`} title="Move up" onClick={() => setPolishLayout(nudgeItem(layout, id, -1))}>▲</button>
              <button type="button" className="mini-btn" aria-label={`Move ${name} down`} title="Move down" onClick={() => setPolishLayout(nudgeItem(layout, id, 1))}>▼</button>
              <button type="button" className="mini-btn" aria-label={off ? `Show ${name}` : `Hide ${name}`} title={off ? 'Hidden from the menu: show it again' : 'Hide it from the menu (it still works in recipes)'} onClick={() => setPolishLayout(setHidden(layout, id, !off))}>
                <Icon d={off ? ICONS.eyeOff : ICONS.eye} size={13} />
              </button>
            </span>
          ) : (
            <>
              {shown === id && slow.has(id) && <span className="polish-slow">Run to see</span>}
              <button type="button" className="btn-chip small on" onClick={() => (recipe ? runRecipe(recipe) : runPolish(id))}>Run</button>
            </>
          )}
        </div>
        {opened && (
          <div className="polish-row-body">
            {script && script.tip && <p>{script.tip}</p>}
            {script && script.settings.length > 0 && <div className="polish-row-settings"><PolishSettings script={script} /></div>}
            {script?.custom && (
              <div className="recipe-edit">
                {!script.custom.approved && <span className="polish-foot-note">Imported: read it and press Trust before it runs.</span>}
                <button type="button" className="btn-chip small" onClick={() => openScriptEditor(script.id)}>{script.custom.approved ? 'Edit…' : 'Read…'}</button>
              </div>
            )}
            {recipe && <RecipeBody recipe={recipe} editing={editing} />}
            {canMakeTool(id) && <MakeToolButton id={id} />}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {!editing && (
        <input
          className="polish-search"
          type="search"
          placeholder="Find a script…"
          aria-label="Find a script or recipe"
          title="Type part of a name (or a group's name); Enter runs the first one"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && firstMatch) { e.preventDefault(); runItem(firstMatch); }
            else if (e.key === 'Escape') { e.preventDefault(); if (query) setQuery(''); else { (e.target as HTMLInputElement).blur(); setUi({ polishMenu: false }); } }
          }}
        />
      )}
      {searching && !firstMatch && <p className="polish-empty">Nothing called “{query.trim()}”.</p>}
      {!searching && recentIds.length > 0 && (
        <div className="polish-group polish-recent">
          <div className="polish-section" title="The last scripts and recipes you ran (Settings → Polish scripts turns this off)">Recent</div>
          {recentIds.map((id) => row(id, 'recent'))}
        </div>
      )}
      {groups.map(({ g, items }, gi) => {
        if (!editing && !items.length) return null;
        const groupOpen = editing || searching || openSet.has(g.id);
        return (
          <div key={g.id} className={`polish-group${groupOpen ? '' : ' closed'}`}>
            {editing ? (
              <div className="polish-section editing">
                <input className="polish-group-name" aria-label={`Name of the group ${g.name}`} defaultValue={g.name} onBlur={(e) => setPolishLayout(renameGroup(layout, g.id, e.target.value))} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                <button type="button" className="mini-btn" aria-label={`Move the group ${g.name} up`} disabled={gi === 0} onClick={() => setPolishLayout(moveGroup(layout, g.id, -1))}>▲</button>
                <button type="button" className="mini-btn" aria-label={`Move the group ${g.name} down`} disabled={gi === layout.groups.length - 1} onClick={() => setPolishLayout(moveGroup(layout, g.id, 1))}>▼</button>
                <button type="button" className="mini-btn" aria-label={`Remove the group ${g.name}`} title="Remove the group (what is in it moves to the group above)" disabled={layout.groups.length < 2} onClick={() => setPolishLayout(removeGroup(layout, g.id))}>×</button>
              </div>
            ) : (
              <button type="button" className="polish-section polish-group-head" aria-expanded={groupOpen} disabled={searching} onClick={() => toggleGroup(g.id)}>
                <span className="polish-caret" aria-hidden="true">{groupOpen ? '▾' : '▸'}</span>
                {g.name}
                {!groupOpen && <span className="polish-count">{items.length}</span>}
              </button>
            )}
            {groupOpen && items.map((id) => row(id, g.id))}
            {editing && !items.length && <p className="polish-empty">Empty: move scripts here with ▲ ▼</p>}
          </div>
        );
      })}
      <div className="polish-menu-foot">
        {editing ? (
          <>
            <button type="button" className="btn-chip small" onClick={() => { const name = window.prompt('Name of the new group:', 'My scripts'); if (name) setPolishLayout(addGroup(layout, name.trim() || 'My scripts', newId('g'))); }}>+ Group</button>
            <button type="button" className="btn-chip small" onClick={() => { const name = window.prompt('Name of the new recipe (add its steps below it):', 'My recipe'); if (name !== null) { setOpen(addRecipe(name, []).id); setOpenIn(null); } }}>+ Recipe</button>
            <button type="button" className="btn-chip small" id="polish-new-script" title="Write your own polish script (JavaScript)" onClick={() => openScriptEditor('new')}>+ Script</button>
            <button type="button" className="btn-chip small" title="Add a recipe (.velori-recipe.json) or a script (.velori-script.json) from a file" onClick={() => fileRef.current?.click()}>Import…</button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importPolishFile(f); e.target.value = ''; }} />
            <button type="button" className="btn-chip small" title="Put every script back in its first place, show them all (recipes stay, in My recipes)" onClick={() => window.confirm('Put the list back as it came? Your recipes stay.') && resetPolishLayout()}>Reset</button>
          </>
        ) : (
          <>
            <span className="polish-foot-note">{layout.hidden.length ? `${layout.hidden.length} hidden (Settings shows them)` : ''}</span>
            <span className="spacer" />
            <button type="button" className="btn-chip small" id="polish-settings" title="Settings → Polish scripts: rearrange, hide and rename scripts and groups; make, change and share recipes; write your own scripts" onClick={openPolishSettings}>Settings…</button>
          </>
        )}
      </div>
    </>
  );
}

/** A recipe's steps (in Settings: remove steps, add one with a script's current settings, rename, share, delete). */
function RecipeBody({ recipe, editing }: { recipe: PolishRecipe; editing: boolean }) {
  const steps = recipe.steps;
  const name = (id: string) => polishScript(id)?.name ?? `${id} (not in this Velori)`;
  return (
    <>
      <ol className="recipe-steps">
        {steps.map((st, i) => (
          <li key={i}>
            {name(st.script)}
            {editing && <button type="button" className="mini-btn" aria-label={`Remove step ${i + 1}`} title="Remove this step" onClick={() => updateRecipe(recipe.id, { steps: steps.filter((_, j) => j !== i) })}>×</button>}
          </li>
        ))}
        {!steps.length && <li className="polish-empty">No steps yet.</li>}
      </ol>
      {editing && (
        <div className="recipe-edit">
          <select aria-label="Add a step" value="" onChange={(e) => { const id = e.target.value; if (id) updateRecipe(recipe.id, { steps: [...steps, { script: id, values: { ...polishValues(id) } }] }); }}>
            <option value="">+ Add a step…</option>
            {[...POLISH_SCRIPTS, ...getCustomScripts()].map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
          </select>
          <button type="button" className="btn-chip small" onClick={() => { const n = window.prompt('Rename the recipe:', recipe.name); if (n) updateRecipe(recipe.id, { name: n }); }}>Rename</button>
          <button type="button" className="btn-chip small" title="Download it as a file to share (script names and settings only)" onClick={() => exportRecipe(recipe)}>Share…</button>
          <button type="button" className="btn-chip small" onClick={() => window.confirm(`Delete the recipe “${recipe.name}”?${usedByTool(recipe.id)}`) && deleteRecipe(recipe.id)}>Delete</button>
        </div>
      )}
      {editing && <p className="polish-hint">A new step takes the script's settings as they are now (set them in its row first).</p>}
    </>
  );
}
