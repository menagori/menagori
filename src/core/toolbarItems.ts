// The top bar's tool buttons. Each person keeps the tools they use as buttons of their own (the
// tool showcase in Settings and on first run, per view); every other tool waits in one
// More tools button, whose list names it, its key and what it does. Keys work either way.
// See docs/editor-ui.md → Tools you keep.

/** Top bar order of the built-in tools; `polish-tools` is where your own polish tools go (⇧1–⇧5). */
export const TOOLBAR_ORDER = [
  'select', 'direct', 'pen', 'pencil', 'shape', 'text', 'erase', 'fill',
  'builder', 'width', 'style', 'lowpoly', 'assistant', 'area', 'polish', 'polish-tools',
  'motion', 'motiontool', 'pose',
];

export type ToolbarItem = { kind: 'tool'; id: string } | { kind: 'more'; tools: string[] };

/**
 * Buttons for the tools: `kept` get their own (in TOOLBAR_ORDER, unknown ones after), `polish`
 * (your polish tools, in ⇧ order) always do, and `hidden` (usable but not kept) go into one More
 * tools button at the end, in the same order. No More button when nothing is hidden.
 */
export function toolbarItems(kept: string[], polish: string[], hidden: string[]): ToolbarItem[] {
  const keep = new Set(kept);
  const rank = (id: string) => { const i = TOOLBAR_ORDER.indexOf(id); return i < 0 ? TOOLBAR_ORDER.length : i; };
  const out: ToolbarItem[] = [];
  for (const entry of TOOLBAR_ORDER) {
    if (entry === 'polish-tools') { for (const id of polish) out.push({ kind: 'tool', id }); continue; }
    if (keep.has(entry)) out.push({ kind: 'tool', id: entry });
  }
  for (const id of kept) if (!TOOLBAR_ORDER.includes(id) && !polish.includes(id)) out.push({ kind: 'tool', id });
  const more = hidden.filter((id) => !keep.has(id) && !polish.includes(id)).sort((a, b) => rank(a) - rank(b));
  if (more.length) out.push({ kind: 'more', tools: more });
  return out;
}
