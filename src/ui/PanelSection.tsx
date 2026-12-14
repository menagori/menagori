// Sections of the Properties panel: they fold (showing a one-line summary when folded) and can
// be dragged into another order. Both are remembered on this computer.
// Rarely used sections are *optional*: they show once the layer uses them (a shadow, a mask…),
// and otherwise wait in the More… menu at the foot of the panel (MoreSections), unless
// "Always show every section" is on or a lesson runs.

import { itemShown, secKey, useShown, useViewPrefs } from './viewItems';
import { getState, useEditor } from '../state/store';
import { useLearn } from '../learn/learnStore';
import { useEffect, useRef, useState } from 'react';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Icon, ICONS } from './Icon';

const KEY = 'menagori.ui.panel.v1';
/** The order sections come in until you change it (most used first). */
export const DEFAULT_ORDER = ['text', 'transform', 'shape', 'fill', 'stroke', 'appearance', 'opacity', 'shadow', 'timing', 'motion', 'mask', 'morph', 'smear', 'physics', 'force', 'joint', 'bend', 'heights', 'pouch', 'effects', 'colors', 'p-animation', 'p-clips', 'p-artboard', 'p-style', 'p-shortcuts'];
/** Sections that start folded. */
const DEFAULT_FOLDED = new Set(['timing', 'motion', 'mask', 'morph', 'smear', 'physics', 'effects', 'p-shortcuts', 'shadow']);

interface Prefs { folded: Record<string, boolean>; order: string[]; showAll?: boolean }
let prefs: Prefs = { folded: {}, order: [] };
try { const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (raw && typeof raw === 'object') prefs = { folded: raw.folded ?? {}, order: Array.isArray(raw.order) ? raw.order : [], showAll: !!raw.showAll }; } catch { /* defaults */ }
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

export function resetPanelLayout() { setPrefs({ folded: {}, order: [], showAll: prefs.showAll }); }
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
  /** A rarely used section: shown only while `inUse` (or added from More…). */
  optional?: boolean;
  inUse?: boolean;
  children: ReactNode;
}

// ---------- Optional sections ----------

/** Optional sections, in the More… menu's order, with what each one does. */
export const OPTIONAL_SECTIONS: { id: string; label: string; tip: string }[] = [
  { id: 'shadow', label: 'Shadow and blur', tip: 'A drop shadow or a soft blur' },
  { id: 'mask', label: 'Mask', tip: 'Show this layer only inside (or outside) another' },
  { id: 'smear', label: 'Smear', tip: 'Echoes, trails and motion lines while it moves' },
  { id: 'physics', label: 'Physics', tip: 'Let it fall, bounce and hit other layers' },
  { id: 'pouch', label: 'Pouch', tip: 'One stretchy skin round the shapes in this group' },
];

/** Sections added from More… for the selection they were added for (forgotten when it changes). */
let added: { sel: string; ids: string[] } = { sel: '', ids: [] };
const selKey = () => { const s = getState(); return s.selectedIds.join(',') || (s.selectedId ?? ''); };

/** Shows an optional section for the current selection, open and scrolled into view. */
export function addSection(id: string) {
  const sel = selKey();
  added = { sel, ids: added.sel === sel ? [...new Set([...added.ids, id])] : [id] };
  setPrefs({ ...prefs, folded: { ...prefs.folded, [id]: false } });
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`.panel.right [data-sec="${id}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.classList.add('just-added');
    setTimeout(() => el?.classList.remove('just-added'), 900);
  });
}
export function setShowAllSections(on: boolean) { setPrefs({ ...prefs, showAll: on }); }

/** Whether an optional section that is not in use shows anyway: added from More…, show all, or a lesson. */
function useExtraShown(id: string): boolean {
  const s = useEditor();
  const p = usePrefs();
  const lesson = !!useLearn().active;
  const sel = s.selectedIds.join(',') || (s.selectedId ?? '');
  return lesson || !!p.showAll || (added.sel === sel && added.ids.includes(id));
}

export function Sec(props: SecProps) {
  // Not in a still when it needs a timeline, and not when Settings hide it in this view.
  const shown = useShown(secKey(props.id));
  const extra = useExtraShown(props.id);
  if (!shown) return null;
  if (props.optional && !props.inUse && !extra) return null;
  return <SecBody {...props} />;
}

/**
 * The foot of the Properties panel: More… lists the optional sections this layer can have but
 * doesn't use yet (`ids`: those that apply to it, `inUse`: those it uses).
 */
export function MoreSections({ ids, inUse }: { ids: string[]; inUse: Record<string, boolean> }) {
  const s = useEditor();
  const p = usePrefs();
  const view = useViewPrefs();
  const lesson = !!useLearn().active;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const sel = s.selectedIds.join(',') || (s.selectedId ?? '');
  const list = OPTIONAL_SECTIONS.filter((o) => ids.includes(o.id) && !inUse[o.id] && itemShown(secKey(o.id), s, view, lesson)
    && !(added.sel === sel && added.ids.includes(o.id)));
  if (!list.length && !p.showAll) return null;
  return (
    <div className="sec-more" ref={wrap} style={{ order: 9998 }}>
      {!p.showAll && !lesson && list.length > 0 && (
        <button type="button" className="btn-chip small" id="more-sections" aria-haspopup="menu" aria-expanded={open}
          title={`More settings for this layer: ${list.map((o) => o.label).join(', ')}`} onClick={() => setOpen(!open)}>
          + More… <span className="muted">{list.map((o) => o.label).join(', ')}</span>
        </button>
      )}
      {open && (
        <div className="ctx-menu sec-more-list" role="menu" aria-label="More settings">
          {list.map((o) => (
            <button key={o.id} type="button" role="menuitem" onClick={() => { setOpen(false); addSection(o.id); }}>
              <b>{o.label}</b><span>{o.tip}</span>
            </button>
          ))}
          <hr />
          <label className="check"><input type="checkbox" checked={!!p.showAll} onChange={(e) => { setShowAllSections(e.target.checked); setOpen(false); }} /> Always show every section</label>
        </div>
      )}
      {p.showAll && !lesson && (
        <button type="button" className="link-btn" title="Show rarely used sections (Shadow, Mask, Smear, Physics, Pouch) only when a layer uses them, with the others under More…" onClick={() => setShowAllSections(false)}>Show fewer sections</button>
      )}
    </div>
  );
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
