// The custom script editor (polish and motion scripts): name, what it does, and its code
// (JavaScript with line numbers). Test runs it on what the Polish tool has now (lasso, selection or
// whole drawing), or for a motion script on what the Motion tool has (time lasso, selection or the
// whole animation), and says what it would change, or the error and its line. `scriptEditor` is
// a script's id, 'new' (a polish script) or 'new-motion'. An imported script shows its code with a
// warning and can't run until you press Trust.
//
// Opened from Settings → Polish scripts it is drawn inside the Settings window in place of the
// list (SettingsScriptEditor), with a back button to the list; opened from anywhere else (the
// Polish menu, a failed run's toast, an import) it is its own window (ScriptEditor).

import { usedByTool } from './PolishOverlay';
import { useEffect, useRef, useState } from 'react';
import type { PolishScript } from '../core/polish';
import { cleanSettings } from '../core/polish/validate';
import { describeInSandbox } from '../state/scriptSandbox';
import { activeLasso, polishScope, polishTargets, polishValues, runCustom, screenUnit } from '../state/polish';
import { getState, setUi, showToast, useEditor } from '../state/store';
import { MOTION_SCRIPT_TEMPLATE } from '../core/motionScripts/template';
import type { MotionScript } from '../core/motionScripts/types';
import { motionValues } from '../core/motionScripts/index';
import { motionScope, runMotionOn } from '../state/motion';
import { inputView } from '../core/generators';
import { SCRIPT_TEMPLATE, approveCustomScript, deleteCustomScript, exportCustomScript, getStoredScript, saveCustomScript } from './polishPrefs';
import { Icon, ICONS } from './Icon';

type Status = { kind: 'error'; text: string; line?: number } | { kind: 'info'; text: string } | null;

/** The editor as its own window (when Settings is not open). */
export function ScriptEditor() {
  const { scriptEditor, settingsOpen } = useEditor();
  const n = useShownKey(scriptEditor);
  if (!scriptEditor || settingsOpen) return null;
  return <ScriptEditorBody key={n} id={scriptEditor} />;
}

/** The editor inside Settings → Polish scripts, in place of the list. */
export function SettingsScriptEditor({ id }: { id: string }) {
  const n = useShownKey(id);
  return <ScriptEditorBody key={n} id={id} embedded />;
}

/**
 * Asks before leaving an editor with unsaved changes (Settings calls it before it closes or
 * changes tab). True when it is fine to leave.
 */
export function canLeaveScriptEditor(): boolean {
  return leaveCheck ? leaveCheck() : true;
}
let leaveCheck: (() => boolean) | null = null;

function useShownKey(scriptEditor: string | null): number {
  // A new editor each time it opens or shows another script (not when a new script is first saved).
  const shown = useRef<{ id: string | null; n: number }>({ id: null, n: 0 });
  if (scriptEditor !== shown.current.id && !(isNew(shown.current.id) && scriptEditor && getStoredScript(scriptEditor) && savedNew === scriptEditor)) shown.current = { id: scriptEditor, n: shown.current.n + 1 };
  else shown.current.id = scriptEditor;
  return shown.current.n;
}

const isNew = (id: string | null) => id === 'new' || id === 'new-motion';

/** The id a new script got when it was first saved (its editor stays as it is). */
let savedNew: string | null = null;

function ScriptEditorBody({ id, embedded = false }: { id: string; embedded?: boolean }) {
  const stored = isNew(id) ? undefined : getStoredScript(id);
  const motion = id === 'new-motion' || stored?.kind === 'motion';
  const where = motion ? 'Motion menu' : 'Polish menu';
  const [name, setName] = useState(stored?.name ?? (motion ? 'My motion script' : 'My script'));
  const [tip, setTip] = useState(stored?.tip ?? '');
  const [code, setCode] = useState(stored?.code ?? (motion ? MOTION_SCRIPT_TEMPLATE : SCRIPT_TEMPLATE));
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  const [trusted, setTrusted] = useState(stored ? stored.approved : true);
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const dirty = !stored || name !== stored.name || tip !== stored.tip || code !== stored.code;
  const lines = code.split('\n').length;

  const okToLeave = () => !(dirty && trusted) || confirm(embedded ? 'Leave without saving your changes?' : 'Close without saving your changes?');
  const close = () => { if (okToLeave()) setUi({ scriptEditor: null }); };

  useEffect(() => {
    leaveCheck = okToLeave;
    return () => { if (leaveCheck === okToLeave) leaveCheck = null; };
  });

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  });

  const save = async () => {
    setBusy(true);
    const r = await saveCustomScript({ id: stored?.id, name, tip, code, ...(motion ? { kind: 'motion' as const } : {}) });
    setBusy(false);
    if (!r.ok) { setStatus({ kind: 'error', text: r.error, line: r.line }); return; }
    setStatus({ kind: 'info', text: `Saved. It is in the ${where} under My scripts.` });
    if (!stored) { savedNew = r.id; setUi({ scriptEditor: r.id }); }
  };

  const testMotion = async () => {
    const scope = motionScope();
    if ('none' in scope) { setStatus({ kind: 'info', text: `${scope.none} with the Motion tool (⇧Q), or choose Selection or Whole animation in its bar, then Test.` }); return; }
    setBusy(true);
    const key = stored?.id ?? 'custom:draft-motion';
    const d = await describeInSandbox(key, code, 1500, 'motion');
    if (!d.ok) { setBusy(false); setStatus({ kind: 'error', text: d.error, line: d.line }); return; }
    const script: MotionScript = { id: key, name, tip, settings: cleanSettings(d.value.settings), run: () => ({ set: [] }), custom: { code, approved: true } };
    const t0 = performance.now();
    const r = await runMotionOn(inputView(getState().project), script, scope.ids, { start: scope.start, end: scope.end }, motionValues(script, getState().toolOptions.motionValues?.[key]));
    setBusy(false);
    if (!r.ok) { setStatus({ kind: 'error', text: r.error, line: r.line }); return; }
    const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
    setStatus({ kind: 'info', text: `Of ${n(scope.ids.length, 'layer')} (${scope.start.toFixed(2)}–${scope.end.toFixed(2)} s) it would change ${n(r.changed.length, 'layer')}, ${n(r.result.set.length, 'track')} (${Math.round(performance.now() - t0)} ms).${r.result.note ? ` “${r.result.note}”` : ''} Nothing was changed: Save, then run it from the Motion menu.` });
  };

  const test = async () => {
    if (motion) { await testMotion(); return; }
    const lasso = activeLasso();
    if (!lasso) { setStatus({ kind: 'info', text: 'Draw a lasso with the Polish tool first (or choose Selection or Whole drawing in its bar), then Test.' }); return; }
    setBusy(true);
    const key = stored?.id ?? 'custom:draft';
    const d = await describeInSandbox(key, code);
    if (!d.ok) { setBusy(false); setStatus({ kind: 'error', text: d.error, line: d.line }); return; }
    const script: PolishScript = { id: key, name, tip, settings: cleanSettings(d.value.settings), run: () => ({ changed: [], removed: [], added: [] }), custom: { code, approved: true } };
    const found = polishTargets(lasso);
    const t0 = performance.now();
    const r = await runCustom(script, { lasso, targets: found.map((f) => f.target), values: polishValues(key), unit: screenUnit(), size: 1, background: getState().project.background });
    setBusy(false);
    if (!r.ok) { setStatus({ kind: 'error', text: r.error, line: r.line }); return; }
    const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
    const where = polishScope() === 'lasso' ? 'in the lasso' : polishScope() === 'selection' ? 'in the selection' : 'in the drawing';
    setStatus({ kind: 'info', text: `Of ${n(found.length, 'layer')} ${where} it would change ${r.result.changed.length}, remove ${r.result.removed.length} and add ${r.result.added.length} (${Math.round(performance.now() - t0)} ms).${r.result.note ? ` “${r.result.note}”` : ''} Nothing was changed: Save, then run it from the menu.` });
  };

  const trust = async () => {
    if (!stored) return;
    setBusy(true);
    const r = await approveCustomScript(stored.id);
    setBusy(false);
    if (!r.ok) { setStatus({ kind: 'error', text: r.error, line: r.line }); return; }
    setTrusted(true);
    setStatus({ kind: 'info', text: `Trusted: it runs from the ${where} under My scripts.` });
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (trusted) void save(); return; }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget, a = el.selectionStart, b = el.selectionEnd;
      const next = code.slice(0, a) + '  ' + code.slice(b);
      setCode(next);
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2; });
    }
  };

  const errLine = status?.kind === 'error' ? status.line : undefined;
  const goToLine = (line: number) => {
    const el = area.current;
    if (!el) return;
    const at = code.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.selectionStart = el.selectionEnd = at;
    el.scrollTop = Math.max(0, (line - 4) * 18);
  };

  const title = stored ? (embedded ? stored.name : motion ? 'Custom motion script' : 'Custom script') : motion ? 'New motion script' : 'New custom script';
  const body = (
    <>
        {embedded ? (
          <div className="script-head">
            <button type="button" className="btn small" id="script-back" title={motion ? 'Back to Motion scripts (Esc)' : 'Back to the list of polish scripts (Esc)'} onClick={close}>{motion ? '‹ Motion scripts' : '‹ Polish scripts'}</button>
            <h3 id="script-title">{title}</h3>
          </div>
        ) : (
          <div className="modal-head">
            <h2 id="script-title">{title}</h2>
            <span className="spacer" />
            <button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon d={ICONS.close} /></button>
          </div>
        )}
        {!trusted && (
          <div className="script-warning" role="alert">
            <b>This script came from someone else.</b> It runs in a sandbox: it can’t see your other projects, your files or the internet, and it is stopped after 3 seconds. But it can change the {motion ? 'animation' : 'drawing'} you run it on. Read it, and press <b>Trust</b> only if it looks right.
          </div>
        )}
        <div className="script-fields">
          <label>Name <input id="script-name" value={name} maxLength={60} readOnly={!trusted} onChange={(e) => setName(e.target.value)} /></label>
          <label>What it does <input id="script-tip" value={tip} maxLength={200} placeholder={`One sentence, shown in the ${where}`} readOnly={!trusted} onChange={(e) => setTip(e.target.value)} /></label>
        </div>
        <div className="script-code">
          <div className="script-gutter" ref={gutter} aria-hidden="true">
            {Array.from({ length: lines }, (_, i) => <div key={i} className={errLine === i + 1 ? 'err' : ''}>{i + 1}</div>)}
          </div>
          <textarea
            ref={area}
            id="script-code"
            aria-label="Script code (JavaScript)"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            readOnly={!trusted}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={onKey}
            onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
          />
        </div>
        <div className={`script-status${status?.kind === 'error' ? ' error' : ''}`} aria-live="polite">
          {status ? (
            <>
              {status.kind === 'error' && status.line ? <button type="button" className="link-btn" onClick={() => goToLine(status.line!)}>Line {status.line}:</button> : null} {status.text}
            </>
          ) : trusted ? 'Runs in a sandbox: no access to your projects, files or the internet; stopped after 3 seconds.' : ''}
        </div>
        <div className="script-actions">
          {trusted ? (
            <>
              <button type="button" className="btn" id="script-test" disabled={busy} onClick={() => void test()} title={motion ? 'Run it on what the Motion tool has now (its time lasso, the selection or the whole animation) and say what it would do (nothing changes)' : 'Run it on what the Polish tool has now and say what it would do (nothing changes)'}>Test</button>
              <button type="button" className="btn primary" id="script-save" disabled={busy || !dirty} onClick={() => void save()} title="Save (⌘S)">Save</button>
            </>
          ) : (
            <button type="button" className="btn primary" id="script-trust" disabled={busy} onClick={() => void trust()}>Trust</button>
          )}
          <span className="spacer" />
          {stored && trusted && <button type="button" className="btn" onClick={() => exportCustomScript(stored)} title="Download it as a .menagori-script.json to share">Share…</button>}
          {stored && (
            <button type="button" className="icon-btn" aria-label="Delete this script" title="Delete this script" onClick={() => { if (confirm(`Delete “${stored.name}”? Recipes that use it skip it.${usedByTool(stored.id)}`)) { deleteCustomScript(stored.id); setUi({ scriptEditor: null }); showToast(`Deleted ${stored.name}.`); } }}>
              <Icon d={ICONS.trash} size={16} />
            </button>
          )}
        </div>
    </>
  );
  if (embedded) return <div className="script-embedded" role="region" aria-labelledby="script-title" onKeyDown={(e) => e.stopPropagation()}>{body}</div>;
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal script-modal" role="dialog" aria-modal="true" aria-labelledby="script-title" onKeyDown={(e) => e.stopPropagation()}>{body}</div>
    </div>
  );
}
