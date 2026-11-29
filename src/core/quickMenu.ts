// The tablet quick menu (the round menu at the pen tip): a few items that are always there
// (chosen in Settings → Pen buttons → Quick menu: tools or actions), then the tools you used
// last, so the ring stays small. Pure: the editor keeps the settings and the recent tools
// (ui/quickMenuPrefs.ts) and says which items exist right now.

/** Actions that can be fixed in the ring besides tools. */
export const QUICK_ACTIONS = ['play', 'undo', 'redo', 'duplicate', 'delete', 'fit'] as const;
export type QuickAction = typeof QUICK_ACTIONS[number];

export interface QuickMenuPrefs {
  /** Always in the ring, in this order: tool ids or QuickAction ids. */
  fixed: string[];
  /** How many of the last used tools follow them. */
  recent: number;
}

export const MAX_FIXED = 6;
export const MAX_RECENT = 8;
/** How many tools are remembered as recently used (more than the ring shows, so fixed ones can be skipped). */
export const RECENT_TOOLS_KEPT = MAX_FIXED + MAX_RECENT;

export const DEFAULT_QUICK_MENU: QuickMenuPrefs = { fixed: ['select', 'play', 'redo', 'fit'], recent: 5 };

/** Stored settings made safe (unknown shapes fall back to the defaults). */
export function readQuickMenu(v: unknown): QuickMenuPrefs {
  if (!v || typeof v !== 'object') return structuredClone(DEFAULT_QUICK_MENU);
  const o = v as Partial<QuickMenuPrefs>;
  const fixed = Array.isArray(o.fixed) ? [...new Set(o.fixed.filter((x): x is string => typeof x === 'string'))].slice(0, MAX_FIXED) : [...DEFAULT_QUICK_MENU.fixed];
  const recent = typeof o.recent === 'number' && Number.isFinite(o.recent) ? Math.max(0, Math.min(MAX_RECENT, Math.round(o.recent))) : DEFAULT_QUICK_MENU.recent;
  return { fixed, recent };
}

/** Fixes or unfixes an item; no more than MAX_FIXED (then nothing changes). */
export function toggleFixed(p: QuickMenuPrefs, id: string): QuickMenuPrefs {
  if (p.fixed.includes(id)) return { ...p, fixed: p.fixed.filter((x) => x !== id) };
  if (p.fixed.length >= MAX_FIXED) return p;
  return { ...p, fixed: [...p.fixed, id] };
}

/** A tool was picked: it goes to the front of the recent tools. */
export function pushRecentTool(recent: string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, RECENT_TOOLS_KEPT);
}

/**
 * The ring, in order: the fixed items that exist now, then up to `recent` tools that are not
 * fixed, most recently used first. Until enough tools have been used, the toolbar's order
 * (`tools`, the ones shown) fills the rest. `exists` says which ids can be shown now.
 */
export function quickMenuIds(p: QuickMenuPrefs, recentTools: string[], tools: string[], exists: (id: string) => boolean): string[] {
  const out = p.fixed.filter(exists);
  const shown = new Set(tools);
  const fill = [...recentTools, ...tools].filter((id, i, all) => all.indexOf(id) === i && shown.has(id) && !out.includes(id));
  return [...out, ...fill.slice(0, p.recent)];
}
