// Sections of the Properties panel: they fold (showing a one-line summary when folded) and can
// be dragged into another order. Both are remembered on this computer.

import { secKey, useShown } from './viewItems';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Icon, ICONS } from './Icon';

const KEY = 'velori.ui.panel.v1';
/** The order sections come in until you change it (most used first). */
export const DEFAULT_ORDER = ['text', 'transform', 'shape', 'fill', 'stroke', 'appearance', 'opacity', 'shadow', 'timing', 'motion', 'mask', 'morph', 'smear', 'physics', 'force', 'joint', 'bend', 'heights', 'pouch', 'effects', 'colors', 'p-animation', 'p-clips', 'p-artboard', 'p-style', 'p-shortcuts'];
/** Sections that start folded. */
const DEFAULT_FOLDED = new Set(['timing', 'motion', 'mask', 'morph', 'smear', 'physics', 'effects', 'p-shortcuts', 'shadow']);

interface Prefs { folded: Record<string, boolean>; order: string[] }
let prefs: Prefs = { folded: {}, order: [] };
try { const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (raw && typeof raw === 'object') prefs = { folded: raw.folded ?? {}, order: Array.isArray(raw.order) ? raw.order : [] }; } catch { /* defaults */ }
const listeners = new Set<() => void>();
function setPrefs(next: Prefs) {
  prefs = next;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const usePrefs = () => useSyncExternalStore(subscribe, () => prefs);

/** Every known section in the current order. */
function fullOrder(p: Prefs): string[] {
  const out = p.order.filter((id, i) => p.order.indexOf(id) === i);
  DEFAULT_ORDER.forEach((id, i) => {
    if (out.includes(id)) return;
    // Put a section you haven't moved after the nearest earlier default one.
    let at = 0;
    for (let k = i - 1; k >= 0; k--) { const j = out.indexOf(DEFAULT_ORDER[k]); if (j >= 0) { at = j + 1; break; } }
    out.splice(at, 0, id);
  });
  return out;
}

/** Moves a section so it sits just before `before` (or at the end). */
function move(id: string, before: string | null) {
  const list = fullOrder(prefs).filter((x) => x !== id);
  const at = before ? list.indexOf(before) : -1;
  if (at < 0) list.push(id); else list.splice(at, 0, id);
  setPrefs({ ...prefs, order: list });
}

export function resetPanelLayout() { setPrefs({ folded: {}, order: [] }); }
export const panelLayoutChanged = () => prefs.order.length > 0 || Object.keys(prefs.folded).length > 0;

interface SecProps {
  id: string;
  title: string;
  /** Shown next to the title while the section is folded. */
  summary?: ReactNode;
  /** Buttons at the right of the header (shown while open). */
  actions?: ReactNode;
  /** Help, shown as a tooltip on a small ⓘ. */
  info?: string;
  /** Start open even if this section normally starts folded (until you fold it yourself). */
  defaultOpen?: boolean;
  children: ReactNode;
}

export function Sec(props: SecProps) {
  // Not in a still when it needs a timeline, and not when Settings hide it in this view.
  if (!useShown(secKey(props.id))) return null;
  return <SecBody {...props} />;
}

function SecBody({ id, title, summary, actions, info, defaultOpen, children }: SecProps) {
  const p = usePrefs();
  const open = !(p.folded[id] ?? (defaultOpen ? false : DEFAULT_FOLDED.has(id)));
  // A section not in the list goes after the known ones (not before them all).
  const known = fullOrder(p).indexOf(id);
  const order = known >= 0 ? known : 500;
  const toggle = () => setPrefs({ ...prefs, folded: { ...prefs.folded, [id]: open } });

  /** Shown sections of this panel, top to bottom. */
  const shown = (el: Element) => Array.from(el.closest('.panel')?.querySelectorAll<HTMLElement>('[data-sec]') ?? []).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

  const onGrip = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    const grip = e.currentTarget;
    const self = grip.closest<HTMLElement>('[data-sec]')!;
    grip.setPointerCapture(e.pointerId);
    self.classList.add('dragging');
    const onMove = (ev: PointerEvent) => {
      const others = shown(self).filter((s) => s !== self);
      // The first section whose middle is below the pointer: go before it.
      const target = others.find((s) => { const r = s.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      const before = target?.dataset.sec ?? null;
      const list = shown(self).map((s) => s.dataset.sec);
      const next = list[list.indexOf(id) + 1] ?? null;
      if (before !== next) move(id, before);
    };
    const onUp = () => { self.classList.remove('dragging'); grip.removeEventListener('pointermove', onMove); grip.removeEventListener('pointerup', onUp); grip.removeEventListener('pointercancel', onUp); };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onUp);
  };

  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const list = shown(e.currentTarget).map((s) => s.dataset.sec!);
    const i = list.indexOf(id);
    if (e.key === 'ArrowUp' && i > 0) move(id, list[i - 1]);
    if (e.key === 'ArrowDown' && i < list.length - 1) move(id, list[i + 2] ?? null);
  };

  return (
    <section className={`section sec${open ? '' : ' folded'}`} data-sec={id} style={{ order }}>
      <div className="sec-head">
        <span className="sec-grip" title="Drag to reorder (or Alt + ↑ / ↓ on the title)" aria-hidden="true" onPointerDown={onGrip}>⋮⋮</span>
        <button type="button" className="sec-toggle" aria-expanded={open} aria-controls={`sec-${id}`} onClick={toggle} onKeyDown={onKey}>
          <Icon d={open ? ICONS.chevronDown : ICONS.chevronRight} size={13} />
          <h2>{title}</h2>
          {!open && summary != null && summary !== '' && <span className="sec-summary">{summary}</span>}
        </button>
        {info && <span className="sec-info" title={info} aria-label={info} role="img">ⓘ</span>}
        {open && actions ? <span className="sec-actions">{actions}</span> : null}
      </div>
      {open && <div id={`sec-${id}`} className="sec-body">{children}</div>}
    </section>
  );
}

/** "Reset layout", shown at the bottom of the panel once you have changed it. */
export function PanelLayoutReset() {
  usePrefs();
  if (!panelLayoutChanged()) return null;
  return <div className="sec-reset" style={{ order: 9999 }}><button type="button" className="link-btn" onClick={resetPanelLayout}>Reset panel layout</button></div>;
}
