// The History tab beside Layers: every undo step by name, newest at the top. Click a row to go
// back (or forward) to just after it; steps that are undone show greyed until something new is
// done. Steps without a name given by their action are named by comparing the two versions
// (core/historyLabel.ts), in idle time and only once per step.

import { useEffect, useState } from 'react';
import { describeChange } from '../core/historyLabel';
import type { Project } from '../core/types';
import { clearHistory, historyRows, jumpToStep, useEditor } from '../state/store';
import type { HistoryRow } from '../state/store';
import { addRecipe } from './polishPrefs';
import { addMyRecipe } from './motionRecipePrefs';
import type { MotionRecipeStep } from '../core/motionRecipes';
import { showToast } from '../state/store';

/** Names worked out so far, by the version before the change (the after version is checked too). */
const named = new WeakMap<Project, { after: Project; text: string }>();
const knownName = (r: HistoryRow): string | null => {
  if (r.label) return r.label;
  const c = named.get(r.before);
  return c && c.after === r.after ? c.text : null;
};

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function HistoryPanel() {
  useEditor(); // every change of the project or the undo steps
  const rows = historyRows();
  const done = rows.filter((r) => r.done).length;
  const [, rerender] = useState(0);
  // Polish and motion rows ticked to become a recipe (by their time and name, which stay put while rows come and go).
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const pickedRows = rows.filter((r) => !!r.meta && picked.has(r.at));
  // With motion or physics steps among them: a motion recipe (polish steps in it too); polish only: a polish recipe.
  const motion = pickedRows.some((r) => r.meta?.kind === 'motion');
  const makeRecipe = () => {
    const steps: MotionRecipeStep[] = pickedRows.flatMap((r) => (r.meta!.kind === 'motion' ? r.meta!.steps : r.meta!.steps.map((st) => ({ kind: 'polish' as const, script: st.script, values: st.values }))));
    const name = window.prompt(`Name the recipe (${steps.length} step${steps.length === 1 ? '' : 's'}, oldest first):`, 'My recipe');
    if (name === null) return;
    setPicked(new Set());
    if (motion) {
      const r = addMyRecipe(name, steps);
      showToast(`Recipe “${r.name}” is in the Motion menu under My recipes. Steps that need other layers than the step before: add a Select step in Settings → Motion scripts.`);
      return;
    }
    const r = addRecipe(name, pickedRows.flatMap((x) => (x.meta!.kind === 'polish' ? x.meta!.steps : [])));
    showToast(`Recipe “${r.name}” is in the Polish menu under My recipes.`);
  };

  // Name the rows that have no name yet, newest first, a few at a time when the browser is idle.
  const missing = rows.filter((r) => !knownName(r)).length;
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    // Safari has no requestIdleCallback: a short timeout instead.
    const idle = (cb: () => void) => { if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(cb, { timeout: 300 }); else setTimeout(cb, 16); };
    const work = () => {
      if (cancelled) return;
      const t0 = performance.now();
      const list = historyRows();
      let changed = false;
      for (let i = list.length - 1; i >= 0 && performance.now() - t0 < 8; i--) {
        const r = list[i];
        if (knownName(r)) continue;
        named.set(r.before, { after: r.after, text: describeChange(r.before, r.after) });
        changed = true;
      }
      if (changed) rerender((n) => n + 1);
      if (list.some((r) => !knownName(r))) idle(work);
    };
    idle(work);
    return () => { cancelled = true; };
  }, [missing, rows.length, done]);

  const clear = () => {
    if (window.confirm('Forget every undo step? The drawing stays as it is, but you can no longer undo what came before.')) clearHistory();
  };

  return (
    <div className="history" aria-label="History">
      <div className="history-bar">
        <span className="history-count">{rows.length ? `${done} of ${rows.length} steps` : 'Nothing done yet'}</span>
        {pickedRows.length > 0 && <button type="button" className="on" title={motion ? 'Save the ticked steps (oldest first) as a recipe in the Motion menu' : 'Save the ticked polish steps (oldest first) as a recipe in the Polish menu'} onClick={makeRecipe}>Make recipe ({pickedRows.length})</button>}
        <button type="button" disabled={!rows.length} title="Forget every undo step (the drawing stays as it is)" onClick={clear}>Clear</button>
      </div>
      <ol className="history-list" reversed>
        {rows.map((r, i) => ({ r, i })).reverse().map(({ r, i }) => {
          const current = i === done - 1;
          return (
            <li key={`${i}:${r.at}`} className={r.meta ? 'with-pick' : ''}>
              {r.meta && (
                <input type="checkbox" className="history-pick" aria-label={`Use ${knownName(r) ?? 'this step'} in a recipe`} title="Tick polish, motion and physics steps to make a recipe of them (with motion or physics: a motion recipe)"
                  checked={picked.has(r.at)} onChange={(e) => { const next = new Set(picked); if (e.target.checked) next.add(r.at); else next.delete(r.at); setPicked(next); }} />
              )}
              <button
                type="button"
                className={`history-row${current ? ' current' : ''}${r.done ? '' : ' undone'}`}
                aria-current={current ? 'step' : undefined}
                title={r.done ? (current ? 'You are here' : 'Go back to just after this step') : 'Undone: click to do it again (and every step below it)'}
                onClick={() => jumpToStep(i + 1)}
              >
                <span className="history-name">{knownName(r) ?? '…'}</span>
                <span className="history-time">{clock(r.at)}</span>
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className={`history-row start${done === 0 ? ' current' : ''}`}
            aria-current={done === 0 ? 'step' : undefined}
            title="Go back to before every step in the list"
            onClick={() => jumpToStep(0)}
          >
            <span className="history-name">Start</span>
          </button>
        </li>
      </ol>
    </div>
  );
}
