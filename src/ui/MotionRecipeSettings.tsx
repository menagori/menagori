// Settings → Motion scripts: your own motion scripts, the ready-made recipes (Duplicate to change one) and your own (name,
// tip, steps: move, remove, change, add; Share… and Import…). Steps are edited in place and saved
// as you go (ui/motionRecipePrefs.ts, checked by core/motionRecipeFiles.ts `cleanMotionRecipe`).

import { useRef, useState } from 'react';
import { READY_MADE } from '../core/motionRecipes';
import type { MotionRecipe, MotionRecipeStep, RecipePart, StepValues } from '../core/motionRecipes';
import { MOTION_SCRIPTS, getCustomMotionScripts, motionScript } from '../core/motionScripts/index';
import { POLISH_SCRIPTS, getCustomScripts, polishScript } from '../core/polish';
import { knownRecipes } from '../core/polish/recipes';
import { FORCES } from '../core/physics/presets';
import type { SettingSpec } from '../core/polish/types';
import { setUi, showToast } from '../state/store';
import { deleteCustomScript, exportCustomScript, importScriptFile, usePolishPrefs } from './polishPrefs';
import { SettingInputs } from './SettingInputs';
import { stepName, stepNames } from './recipeNames';
import { deleteMyRecipe, duplicateRecipe, exportMyRecipe, importMyRecipeFile, updateMyRecipe, useMyMotionRecipes } from './motionRecipePrefs';
import { RecipePicture, readyMadePictureUrl } from './RecipePicture';
import { makeRecipePreview } from '../state/motionRecipes';
import { PREVIEW_MAX, cleanPreviewSvg } from '../core/recipePreview';

const PARTS: RecipePart[] = ['upper', 'lower', 'left', 'right', 'lowest', 'highest', 'largest', 'smallest'];

/** The steps a new step can be. */
const NEW_STEPS: { label: string; make: () => MotionRecipeStep }[] = [
  { label: 'Motion script', make: () => ({ script: 'burst' }) },
  { label: 'Polish script', make: () => ({ kind: 'polish', script: 'shatter' }) },
  { label: 'Select layers', make: () => ({ kind: 'select', what: 'made' }) },
  { label: 'Make physical', make: () => ({ kind: 'physics', op: 'body' }) },
  { label: 'Force point', make: () => ({ kind: 'physics', op: 'force', preset: 'burst', where: 'middle' }) },
  { label: 'Physics world', make: () => ({ kind: 'physics', op: 'world', values: { floor: true } }) },
  { label: 'Ask: settings', make: () => ({ kind: 'ask', ask: 'settings', fields: [] }) },
  { label: 'Ask: a point', make: () => ({ kind: 'ask', ask: 'point', text: 'Click where it comes from.' }) },
  { label: 'Ask: lines', make: () => ({ kind: 'ask', ask: 'line', many: true, text: 'Drag where to cut; drag again for more.' }) },
  { label: 'Ask: layers', make: () => ({ kind: 'ask', ask: 'layers', text: 'Click the layers to use, then press Continue.' }) },
];

export function MotionRecipeSettings() {
  const mine = useMyMotionRecipes();
  const [open, setOpen] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const copy = (r: MotionRecipe) => {
    const c = duplicateRecipe(r);
    setOpen(c.id);
    showToast(`“${c.name}” is under My recipes: change it there.`);
    // A ready-made recipe's picture is a file: it comes along too.
    const url = readyMadePictureUrl(r.id);
    if (url) void fetch(url).then((res) => (res.ok ? res.text() : null)).then((svg) => { if (svg) updateMyRecipe(c.id, { preview: svg }); }).catch(() => { /* no picture: fine */ });
  };
  return (
    <div className="settings-table motion-recipe-settings">
      <p className="settings-intro">
        A recipe runs several steps in a row as one undo step: motion scripts, polish scripts, physics, and steps that choose layers or ask you something.
        Run them from the Motion tool’s menu (<b>⇧Q</b>, then <b>Scripts…</b>), on the <b>Selection</b> from the playhead or a <b>Range</b> dragged in the timeline.
        Make your own with <b>● Record</b> in that menu, <b>Make recipe</b> in History, or <b>Duplicate</b> below.
      </p>
      <div className="settings-presets">
        <button type="button" className="btn-chip" title="Add a recipe someone shared (.menagori-motion-recipe.json)" onClick={() => file.current?.click()}>Import…</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importMyRecipeFile(f); }} />
      </div>
      <MyMotionScripts />
      <div className="settings-group">Ready-made</div>
      {READY_MADE.map((r) => (
        <div key={r.id} className="recipe-set-row">
          <div className="recipe-set-head"><b>{r.name}</b><span className="spacer" /><button type="button" className="btn-chip small" title="A copy under My recipes, to change (its picture comes along)" onClick={() => copy(r)}>Duplicate</button></div>
          <div className="recipe-set-body"><RecipePicture recipe={r} small /><p className="recipe-set-steps">{stepNames(r)}</p></div>
        </div>
      ))}
      <div className="settings-group">My recipes</div>
      {!mine.length && <p className="settings-intro">None yet.</p>}
      {mine.map((r) => (
        <div key={r.id} className="recipe-set-row">
          <div className="recipe-set-head">
            <button type="button" className="polish-name" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="polish-caret" aria-hidden="true">{open === r.id ? '▾' : '▸'}</span>{r.name}
            </button>
            <span className="spacer" />
            <button type="button" className="btn-chip small" title="Download it as a file to share (your own polish scripts it uses come along)" onClick={() => exportMyRecipe(r)}>Share…</button>
            <button type="button" className="btn-chip small" title="Another copy" onClick={() => copy(r)}>Duplicate</button>
            <button type="button" className="btn-chip small" title="Delete this recipe" onClick={() => { if (window.confirm(`Delete the recipe “${r.name}”?`)) deleteMyRecipe(r.id); }}>Delete</button>
          </div>
          {open === r.id ? <RecipeEditor r={r} /> : <p className="recipe-set-steps">{stepNames(r) || 'No steps yet.'}</p>}
        </div>
      ))}
    </div>
  );
}

/** Your own motion scripts: + Script, Import…, and each with Edit, Share… and Delete. */
function MyMotionScripts() {
  const mine = usePolishPrefs().scripts.filter((s) => s.kind === 'motion');
  const file = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="settings-group">My scripts</div>
      <p className="settings-intro">Motion scripts of your own, in JavaScript: they get the layers’ keys in the time lasso and give back new keys. They run in a sandbox and show in the Motion menu under My scripts.</p>
      <div className="settings-presets">
        <button type="button" className="btn-chip" id="motion-new-script" title="Write your own motion script (JavaScript), starting from a working example" onClick={() => setUi({ scriptEditor: 'new-motion' })}>+ Script</button>
        <button type="button" className="btn-chip" title="Add a script someone shared (.menagori-script.json): you read it and Trust it before it runs" onClick={() => file.current?.click()}>Import script…</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importScriptFile(f); }} />
      </div>
      {mine.map((s) => (
        <div key={s.id} className="recipe-set-row">
          <div className="recipe-set-head">
            <b>{s.name}</b>{!s.approved && <span className="polish-slow">not trusted</span>}
            <span className="spacer" />
            <button type="button" className="btn-chip small" onClick={() => setUi({ scriptEditor: s.id })}>{s.approved ? 'Edit' : 'Read…'}</button>
            {s.approved && <button type="button" className="btn-chip small" title="Download it as a .menagori-script.json to share" onClick={() => exportCustomScript(s)}>Share…</button>}
            <button type="button" className="btn-chip small" title="Delete this script" onClick={() => { if (window.confirm(`Delete “${s.name}”? Recipes that use it stop at that step.`)) deleteCustomScript(s.id); }}>Delete</button>
          </div>
          {s.tip && <p className="recipe-set-steps">{s.tip}</p>}
        </div>
      ))}
    </>
  );
}

/** One recipe of your own: its name, tip and steps. */
function RecipeEditor({ r }: { r: MotionRecipe }) {
  const [step, setStep] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const svgFile = useRef<HTMLInputElement>(null);
  const makePicture = async () => {
    setMaking(true);
    try {
      const got = await makeRecipePreview(r);
      if ('error' in got) showToast(`${r.name}: ${got.error}`, 'error');
      else { updateMyRecipe(r.id, { preview: got.svg }); showToast(`${r.name}: picture made (${Math.round(got.svg.length / 1024)} KB).`); }
    } finally { setMaking(false); }
  };
  const loadPicture = async (f: File) => {
    const text = await f.text().catch(() => '');
    const svg = cleanPreviewSvg(text);
    if (!svg) { showToast(`${f.name}: not a picture menagori can use (an SVG under ${Math.round(PREVIEW_MAX / 1000)} KB with no scripts or outside files).`, 'error'); return; }
    updateMyRecipe(r.id, { preview: svg });
  };
  const setSteps = (steps: MotionRecipeStep[]) => updateMyRecipe(r.id, { steps });
  const move = (i: number, d: number) => { const s = r.steps.slice(); const [x] = s.splice(i, 1); s.splice(i + d, 0, x); setSteps(s); setStep(null); };
  return (
    <div className="recipe-editor">
      <label className="opt">Name <input type="text" value={r.name} maxLength={60} onChange={(e) => updateMyRecipe(r.id, { name: e.target.value })} /></label>
      <label className="opt">What it does <input type="text" value={r.tip ?? ''} maxLength={200} placeholder="One sentence for the menu" onChange={(e) => updateMyRecipe(r.id, { tip: e.target.value })} /></label>
      <div className="recipe-picture-row">
        <RecipePicture recipe={r} />
        <div className="recipe-picture-btns">
          <button type="button" className="btn-chip small" disabled={making} title="Runs the recipe on a copy of the selected layers (or a sample logo when nothing is selected) and keeps a small looping picture of it; your drawing doesn't change" onClick={() => void makePicture()}>{making ? 'Making…' : r.preview ? 'Make it again' : 'Make preview picture'}</button>
          <button type="button" className="btn-chip small" title="Use an animated SVG file as its picture" onClick={() => svgFile.current?.click()}>SVG…</button>
          {r.preview && <button type="button" className="btn-chip small" onClick={() => updateMyRecipe(r.id, { preview: undefined })}>Remove picture</button>}
          <input ref={svgFile} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadPicture(f); }} />
        </div>
      </div>
      <ol className="recipe-step-list">
        {r.steps.map((st, i) => (
          <li key={i} className={step === i ? 'open' : ''}>
            <div className="recipe-step-head">
              <button type="button" className="polish-name" aria-expanded={step === i} title="Change this step" onClick={() => setStep(step === i ? null : i)}>
                <span className="polish-caret" aria-hidden="true">{step === i ? '▾' : '▸'}</span>{stepName(st)}
              </button>
              <span className="spacer" />
              <button type="button" className="mini-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="mini-btn" aria-label="Move down" disabled={i === r.steps.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="mini-btn" aria-label="Remove this step" onClick={() => { setSteps(r.steps.filter((_, k) => k !== i)); setStep(null); }}>✕</button>
            </div>
            {step === i && <StepEditor st={st} index={i} all={r.steps} set={(next) => setSteps(r.steps.map((x, k) => (k === i ? next : x)))} />}
          </li>
        ))}
      </ol>
      <label className="opt">Add a step
        <select value="" onChange={(e) => { const k = NEW_STEPS.find((x) => x.label === e.target.value); if (k) { setSteps([...r.steps, k.make()]); setStep(r.steps.length); } }}>
          <option value="">Choose…</option>
          {NEW_STEPS.map((k) => <option key={k.label} value={k.label}>{k.label}</option>)}
        </select>
      </label>
    </div>
  );
}

/** A number field that can be left empty (then the setting is left as it is). */
function NumField({ label, value, set, tip, step = 0.1 }: { label: string; value: number | undefined; set: (v: number | undefined) => void; tip: string; step?: number }) {
  return (
    <label className="opt" title={tip}>{label}
      <input type="number" step={step} value={value ?? ''} placeholder="as it is" onChange={(e) => { const v = e.target.value === '' ? undefined : Number(e.target.value); set(v !== undefined && Number.isFinite(v) ? v : undefined); }} />
    </label>
  );
}

/** The names of answers kept by ask steps before step `index`, of one kind. */
function answerKeys(all: MotionRecipeStep[], index: number, kind: 'point' | 'line' | 'layers'): string[] {
  return all.slice(0, index).flatMap((s) => (s.kind === 'ask' && s.ask === kind && s.key ? [s.key] : []));
}

/** Without the keys set to undefined. */
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** The settings of one step. */
function StepEditor({ st, index, all, set }: { st: MotionRecipeStep; index: number; all: MotionRecipeStep[]; set: (s: MotionRecipeStep) => void }) {
  if (st.kind === 'select') {
    return (
      <div className="recipe-step-body">
        <label className="opt">Layers
          <select value={st.what} onChange={(e) => set({ ...st, what: e.target.value as 'made' })}>
            <option value="made">What the last step that made layers made</option>
            <option value="changed">What the step before changed</option>
            <option value="start">The layers you started with</option>
          </select>
        </label>
        <label className="opt">Part
          <select value={st.part ?? ''} onChange={(e) => set(tidy({ ...st, part: (e.target.value || undefined) as RecipePart | undefined, invert: e.target.value ? st.invert : undefined }))}>
            <option value="">All of them</option>
            {PARTS.map((p) => <option key={p} value={p}>{p === 'lowest' || p === 'highest' || p === 'largest' || p === 'smallest' ? `The ${p} one` : `The ${p} half`}</option>)}
          </select>
        </label>
        {st.part && <label className="opt"><input type="checkbox" checked={!!st.invert} onChange={(e) => set(tidy({ ...st, invert: e.target.checked || undefined }))} /> All but that part</label>}
      </div>
    );
  }
  if (st.kind === 'ask') {
    if (st.ask === 'settings') {
      // Every setting of a later polish or motion step can be asked.
      const offered = all.flatMap((s, k) => {
        if (k <= index || !(s.kind === undefined || s.kind === 'motion' || s.kind === 'polish')) return [];
        const specs = (s.kind === 'polish' ? polishScript(s.script)?.settings : motionScript(s.script)?.settings) ?? [];
        return specs.map((spec) => ({ step: k, spec }));
      });
      const has = (k: number, key: string) => st.fields.some((f) => f.step === k && f.key === key);
      return (
        <div className="recipe-step-body">
          <label className="opt">Question <input type="text" value={st.text ?? ''} maxLength={300} placeholder="Set these, then press Continue." onChange={(e) => set(tidy({ ...st, text: e.target.value || undefined }))} /></label>
          {!offered.length && <p className="note">Add the steps whose settings it should ask about after this one.</p>}
          {offered.map(({ step: k, spec }) => (
            <label key={`${k}:${spec.key}`} className="opt"><input type="checkbox" checked={has(k, spec.key)}
              onChange={(e) => set({ ...st, fields: e.target.checked ? [...st.fields, { step: k, key: spec.key }] : st.fields.filter((f) => !(f.step === k && f.key === spec.key)) })} /> Step {k + 1} ({stepName(all[k])}): {spec.label}</label>
          ))}
        </div>
      );
    }
    return (
      <div className="recipe-step-body">
        <label className="opt">Question <input type="text" value={st.text} maxLength={300} onChange={(e) => set({ ...st, text: e.target.value })} /></label>
        {st.ask === 'line' && <label className="opt"><input type="checkbox" checked={!!st.many} onChange={(e) => set(tidy({ ...st, many: e.target.checked || undefined }))} /> One or more lines</label>}
        {st.ask === 'point' && <label className="opt"><input type="checkbox" checked={!!st.many} onChange={(e) => set(tidy({ ...st, many: e.target.checked || undefined }))} /> One or more points</label>}
        <label className="opt" title="A name for the answer, so later steps can use it: a script's ask of the same kind, or a force point (letters, digits, _)">Keep the answer as
          <input type="text" value={st.key ?? ''} maxLength={30} placeholder="no name" onChange={(e) => set(tidy({ ...st, key: e.target.value.replace(/[^A-Za-z0-9_]/g, '') || undefined }))} />
        </label>
        <p className="note">{st.ask === 'point' ? 'A force point set to “At your point” goes where you click.' : st.ask === 'line' ? 'A polish step set to “Along your lines” (Slice) cuts along them; a motion step set to “Along your line” gets the first one.' : 'The next step works on the layers you click.'}</p>
      </div>
    );
  }
  if (st.kind === 'physics') {
    if (st.op === 'world') {
      const w = st.values;
      return (
        <div className="recipe-step-body">
          <NumField label="Gravity" value={w.gravity} step={10} tip="px/s²: 980 is Earth, 0 is space; empty leaves it as it is" set={(v) => set({ ...st, values: tidy({ ...w, gravity: v }) })} />
          <NumField label="Runs for (s)" value={w.length} tip="How long physics runs from the start; the animation gets that long" set={(v) => set({ ...st, values: tidy({ ...w, length: v }) })} />
          <label className="opt"><input type="checkbox" checked={!!w.backwards} onChange={(e) => set({ ...st, values: tidy({ ...w, backwards: e.target.checked || undefined }) })} /> Backwards (pieces come together)</label>
          <label className="opt"><input type="checkbox" checked={!!w.floor} onChange={(e) => set({ ...st, values: tidy({ ...w, floor: e.target.checked || undefined }) })} /> A floor</label>
          <label className="opt"><input type="checkbox" checked={!!w.walls} onChange={(e) => set({ ...st, values: tidy({ ...w, walls: e.target.checked || undefined }) })} /> Walls</label>
        </div>
      );
    }
    if (st.op === 'force') {
      const v = st.values ?? {};
      return (
        <div className="recipe-step-body">
          <label className="opt">Kind <select value={st.preset} onChange={(e) => set({ ...st, preset: e.target.value })}>{FORCES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
          <label className="opt">Where
            <select value={st.where === 'asked' ? 'asked' : st.where && typeof st.where === 'object' && 'asked' in st.where ? `key:${st.where.asked}` : 'middle'}
              onChange={(e) => set({ ...st, where: e.target.value.startsWith('key:') ? { asked: e.target.value.slice(4) } : (e.target.value as 'middle') })}>
              <option value="middle">The middle of the layers</option>
              <option value="asked">At the last point asked</option>
              {answerKeys(all, index, 'point').map((k) => <option key={k} value={`key:${k}`}>At “{k}”</option>)}
            </select>
          </label>
          <NumField label="Starts at (s)" value={v.at} tip="Seconds from the recipe's start" set={(x) => set(tidy({ ...st, values: tidy({ ...v, at: x }) }))} />
          <NumField label="Strength" value={v.strength} step={10} tip="Empty: the kind's own" set={(x) => set(tidy({ ...st, values: tidy({ ...v, strength: x }) }))} />
        </div>
      );
    }
    const v = st.values ?? {};
    return (
      <div className="recipe-step-body">
        <label className="opt">Starts
          <select value={v.start ?? 'time'} onChange={(e) => set({ ...st, values: tidy({ ...v, start: e.target.value === 'time' ? undefined : (e.target.value as 'never') }) })}>
            <option value="time">At its time</option><option value="hit">When something hits it</option><option value="never">Never (solid: others bump into it)</option>
          </select>
        </label>
        <NumField label="Starts at (s)" value={v.at} tip="Seconds from the recipe's start" set={(x) => set({ ...st, values: tidy({ ...v, at: x }) })} />
        <NumField label="Bounciness" value={v.bounciness} tip="0 lands dead … 1 bounces back as high" set={(x) => set({ ...st, values: tidy({ ...v, bounciness: x }) })} />
        <NumField label="Friction" value={v.friction} tip="0 ice … 1 rubber" set={(x) => set({ ...st, values: tidy({ ...v, friction: x }) })} />
        <label className="opt">One after another
          <select value={st.stagger?.by ?? ''} onChange={(e) => set(tidy({ ...st, stagger: e.target.value ? { by: e.target.value as 'top', over: st.stagger?.over ?? 1 } : undefined }))}>
            <option value="">No, all at once</option><option value="top">From the top</option><option value="bottom">From the bottom</option><option value="middle">From the middle out</option><option value="random">At random</option>
          </select>
        </label>
        {st.stagger && <NumField label="Over (s)" value={st.stagger.over} tip="From the first to the last" set={(x) => set({ ...st, stagger: { ...st.stagger!, over: x ?? 1 } })} />}
      </div>
    );
  }
  // Motion and polish scripts: which one, and its settings.
  const polish = st.kind === 'polish';
  const scripts = polish ? [...POLISH_SCRIPTS, ...getCustomScripts()] : [...MOTION_SCRIPTS, ...getCustomMotionScripts()];
  const specs: SettingSpec[] = (polish ? polishScript(st.script)?.settings : motionScript(st.script)?.settings) ?? [];
  const values: StepValues = st.values ?? {};
  return (
    <div className="recipe-step-body">
      <label className="opt">Script
        <select value={st.script} onChange={(e) => set(polish ? { kind: 'polish', script: e.target.value, ...(st.line ? { line: st.line } : {}) } : { script: e.target.value })}>
          {scripts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          {polish && knownRecipes().map((x) => <option key={x.id} value={x.id}>Recipe: {x.name}</option>)}
        </select>
      </label>
      {specs.length > 0 && <SettingInputs settings={specs} get={(k) => values[k] ?? specs.find((s) => s.key === k)!.default} set={(k, v) => set({ ...st, values: { ...values, [k]: v } })} />}
      {polish && st.kind === 'polish' && <label className="opt"><input type="checkbox" checked={st.line === 'asked'} onChange={(e) => set(tidy({ ...st, line: e.target.checked ? ('asked' as const) : undefined }))} /> Along your lines (the line dragged in an earlier step)</label>}
      {!polish && (st.kind === 'motion' || st.kind === undefined) && <label className="opt" title="The script gets the first line you dragged as values ax, ay, bx, by (your own scripts can move things along it)"><input type="checkbox" checked={st.line === 'asked'} onChange={(e) => set(tidy({ ...st, line: e.target.checked ? ('asked' as const) : undefined }))} /> Along your line (the line dragged in an earlier step)</label>}
      {polish && st.kind === 'polish' && (polishScript(st.script)?.asks ?? []).map((spec) => (
        <label key={spec.key} className="opt" title={spec.text}>It asks “{spec.label ?? spec.key}”
          <select value={st.asked?.[spec.key] ?? ''} onChange={(e) => { const asked = { ...(st.asked ?? {}) }; if (e.target.value) asked[spec.key] = e.target.value; else delete asked[spec.key]; set(tidy({ ...st, asked: Object.keys(asked).length ? asked : undefined })); }}>
            <option value="">Ask at this step</option>
            {answerKeys(all, index, spec.ask).map((k) => <option key={k} value={k}>Use “{k}”</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}
