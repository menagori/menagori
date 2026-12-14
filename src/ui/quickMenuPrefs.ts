// The tablet quick menu's settings (Settings → Pen buttons → Quick menu) and the tools used last,
// saved on this device. The rules are in core/quickMenu.ts.

import { useSyncExternalStore } from 'react';
import { DEFAULT_QUICK_MENU, pushRecentTool, readQuickMenu } from '../core/quickMenu';
import type { QuickMenuPrefs } from '../core/quickMenu';

const KEY = 'menagori.ui.quickMenu.v1';
const RECENT_KEY = 'menagori.ui.recentTools.v1';

let prefs: QuickMenuPrefs = structuredClone(DEFAULT_QUICK_MENU);
let recent: string[] = [];
try { prefs = readQuickMenu(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { /* defaults */ }
try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); if (Array.isArray(r)) recent = r.filter((x): x is string => typeof x === 'string'); } catch { /* none */ }

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const emit = () => listeners.forEach((l) => l());
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } };

export const getQuickMenu = (): QuickMenuPrefs => prefs;
export const useQuickMenu = (): QuickMenuPrefs => useSyncExternalStore(subscribe, () => prefs);
export const useRecentTools = (): string[] => useSyncExternalStore(subscribe, () => recent);

export function setQuickMenu(next: QuickMenuPrefs): void {
  prefs = readQuickMenu(next);
  save(KEY, prefs);
  emit();
}

export const resetQuickMenu = (): void => setQuickMenu(structuredClone(DEFAULT_QUICK_MENU));

/** The tool in use changed: remember it (the ring's last used tools). */
export function noteToolUsed(id: string): void {
  if (recent[0] === id) return;
  recent = pushRecentTool(recent, id);
  save(RECENT_KEY, recent);
  emit();
}
