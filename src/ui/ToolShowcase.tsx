// The tool showcase: every tool with a short demo of it at work, and Keep / Hide for each view.
// Kept tools get a button of their own in the top bar; hidden ones wait under More tools and
// their keys still work (ui/viewItems.ts: toolKept). Shown in Settings → What the views show
// and as the second step of the first-run welcome (learn/LearnLayer.tsx).

import { TOOLS } from './Tools';
import { ToolGlyph } from './Tools';
import { ToolDemo } from './ToolDemo';
import { TIME_ONLY_TOOLS, setItemShown, toolKey, useViewPrefs } from './viewItems';
import type { ViewName } from './viewItems';
import { TOOLBAR_ORDER } from '../core/toolbarItems';

const VIEWS: { view: ViewName; label: string }[] = [{ view: 'draw', label: 'Draw' }, { view: 'animate', label: 'Animate' }];

/** Built-in tools in toolbar order (modes such as Extend / Shorten belong to their tool). */
const SHOWCASE_TOOLS = TOOLS.filter((t) => !t.modeOf).sort((a, b) => TOOLBAR_ORDER.indexOf(a.id) - TOOLBAR_ORDER.indexOf(b.id));

export function ToolShowcase() {
  const prefs = useViewPrefs();
  const kept = (view: ViewName, id: string) => !prefs.hidden[view].includes(toolKey(id as never));
  return (
    <div className="tool-showcase" role="list" aria-label="Tools">
      {SHOWCASE_TOOLS.map((t) => {
        const locked = t.id === 'select';
        return (
          <div key={t.id} className="tool-card" role="listitem" data-tool={t.id}>
            <ToolDemo id={t.id} />
            <div className="tool-card-head">
              <ToolGlyph t={t} size={16} />
              <b>{t.label}</b>
              <kbd>{t.key}</kbd>
            </div>
            <p>{t.tip}</p>
            <div className="tool-card-keep">
              {VIEWS.map(({ view, label }) => {
                const animOnly = view === 'draw' && TIME_ONLY_TOOLS.has(t.id);
                const on = kept(view, t.id);
                return (
                  <div key={view} className="tool-card-view">
                    <span>{label}</span>
                    {animOnly
                      ? <span className="tool-card-na" title="This tool works on animations, in the Animate view">animations only</span>
                      : (
                        <div className="seg" role="group" aria-label={`${t.label} in ${label}`}>
                          <button type="button" className={on || locked ? 'on' : ''} aria-pressed={on || locked} disabled={locked}
                            title={`${t.label} gets a button of its own in ${label}`} onClick={() => setItemShown(view, toolKey(t.id), true)}>Keep</button>
                          <button type="button" className={!on && !locked ? 'on' : ''} aria-pressed={!on && !locked} disabled={locked}
                            title={locked ? 'Select is always there' : `${t.label} waits under More tools in ${label}; its key still works`} onClick={() => setItemShown(view, toolKey(t.id), false)}>Hide</button>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
