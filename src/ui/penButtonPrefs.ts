// What the pen's buttons do (Settings → Pen buttons), saved on this device: pens and their
// drivers differ from one computer to the next. The map itself is core/penButtons.ts.

import { useSyncExternalStore } from 'react';
import { DEFAULT_PEN_BUTTONS, readPenButtons } from '../core/penButtons';
import type { PenButtonMap } from '../core/penButtons';

const KEY = 'menagori.ui.penButtons.v1';
let map: PenButtonMap = structuredClone(DEFAULT_PEN_BUTTONS);
try { map = readPenButtons(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { /* defaults */ }

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const getPenButtons = (): PenButtonMap => map;
export const usePenButtons = (): PenButtonMap => useSyncExternalStore(subscribe, () => map);

export function setPenButtons(next: PenButtonMap): void {
  map = next;
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

export const resetPenButtons = (): void => setPenButtons(structuredClone(DEFAULT_PEN_BUTTONS));
