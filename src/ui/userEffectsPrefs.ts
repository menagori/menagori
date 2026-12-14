// My effects and my curves, saved in this browser for every project (core/userEffects.ts has
// the rules): save the selected layer's animation as an effect, rename, delete, share as a file;
// save an easing curve, apply it, delete it, share it.

import { useSyncExternalStore } from 'react';
import { newId } from '../core/ids';
import { lookupNode } from '../core/tree';
import { curvesFromFile, curvesToFile, effectFromNode, effectsFromFile, effectsToFile, readCurves } from '../core/userEffects';
import type { UserCurve, UserEffect, UserEffectSettings } from '../core/userEffects';
import type { Bezier } from '../core/types';
import { getState, showToast } from '../state/store';
import { downloadBlob } from './exporter';

const FX_KEY = 'menagori.myEffects.v1';
const SET_KEY = 'menagori.ui.myEffectSettings.v1';
const CURVES_KEY = 'menagori.myCurves.v1';

const load = <T>(key: string, read: (v: string) => T, fallback: T): T => {
  try { const v = localStorage.getItem(key); return v ? read(v) : fallback; } catch { return fallback; }
};
const save = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* storage unavailable */ } };

let effects: UserEffect[] = load(FX_KEY, (v) => effectsFromFile(v), []);
let settings: UserEffectSettings = load(SET_KEY, (v) => JSON.parse(v) as UserEffectSettings, {});
let curves: UserCurve[] = load(CURVES_KEY, (v) => readCurves(JSON.parse(v)), []);

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const emit = () => listeners.forEach((l) => l());

export const useMyEffects = () => useSyncExternalStore(subscribe, () => effects);
export const useMyEffectSettings = () => useSyncExternalStore(subscribe, () => settings);
export const useMyCurves = () => useSyncExternalStore(subscribe, () => curves);

function setEffects(next: UserEffect[]) { effects = next; save(FX_KEY, effectsToFile(effects)); emit(); }
function setCurves(next: UserCurve[]) { curves = next; save(CURVES_KEY, JSON.stringify(curves)); emit(); }

export function setMyEffectSettings(patch: UserEffectSettings): void {
  settings = { ...settings, ...patch };
  save(SET_KEY, JSON.stringify(settings));
  emit();
}

const fileName = (name: string, ext: string) => `${name.replace(/[^\w\- ]+/g, '').trim() || 'my'}.${ext}`;

// ---------- Effects ----------

/** What Save as effect would take now: the selected layer (and its selected keys, if any), or why not. */
export function effectSource(): { ok: true } | { ok: false; why: string } {
  const s = getState();
  const node = s.selectedId ? lookupNode(s.project.nodes, s.selectedId) : null;
  if (!node || s.selectedIds.length !== 1) return { ok: false, why: 'Select one animated layer to save its animation' };
  if (!Object.values(node.tracks).some((k) => k?.length)) return { ok: false, why: 'This layer has no animation to save' };
  return { ok: true };
}

/** Saves the selected layer's animation (only its selected keys, when some are selected) as an effect. */
export function saveSelectionAsEffect(): void {
  const s = getState();
  const src = effectSource();
  if (!src.ok) { showToast(src.why); return; }
  const node = lookupNode(s.project.nodes, s.selectedId!)!;
  const keys = s.selectedKeys.filter((r) => r.nodeId === node.id);
  const name = window.prompt('Name of your effect:', `${node.name} move`);
  if (name === null) return;
  const fx = effectFromNode(node, name, newId('fx'), keys.length ? keys : undefined);
  if (!fx) { showToast('Nothing here can be saved as an effect (outlines and gradients can’t be)'); return; }
  setEffects([...effects, fx]);
  showToast(`Saved “${fx.name}”: it is in Effects → Mine`);
}

export function renameEffect(id: string): void {
  const fx = effects.find((e) => e.id === id);
  if (!fx) return;
  const name = window.prompt('New name:', fx.name);
  if (name?.trim()) setEffects(effects.map((e) => (e.id === id ? { ...e, name: name.trim().slice(0, 60) } : e)));
}

export function deleteEffect(id: string): void {
  const fx = effects.find((e) => e.id === id);
  if (fx && window.confirm(`Delete your effect “${fx.name}”? Layers that use it keep their keys.`)) setEffects(effects.filter((e) => e.id !== id));
}

export function exportEffects(list: UserEffect[] = effects): void {
  if (!list.length) return;
  downloadBlob(new Blob([effectsToFile(list)], { type: 'application/json' }), fileName(list.length === 1 ? list[0].name : 'my effects', 'menagori-effect.json'));
}

/** Adds the effects in a file (new ids, so nothing is replaced). */
export async function importEffectsFile(file: File): Promise<void> {
  try {
    const got = effectsFromFile(await file.text()).map((e) => ({ ...e, id: newId('fx') }));
    if (!got.length) { showToast('No effects in that file', 'error'); return; }
    setEffects([...effects, ...got]);
    showToast(`Added ${got.length} effect${got.length === 1 ? '' : 's'} to Mine`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'That file could not be read', 'error');
  }
}

// ---------- Curves ----------

export function saveCurve(bezier: Bezier): void {
  const name = window.prompt('Name of this curve:', `Curve ${curves.length + 1}`);
  if (name === null) return;
  setCurves([...curves, { id: newId('cv'), name: name.trim().slice(0, 40) || `Curve ${curves.length + 1}`, bezier: [...bezier] as Bezier }]);
}

export function deleteCurve(id: string): void { setCurves(curves.filter((c) => c.id !== id)); }

export function exportCurves(): void {
  if (curves.length) downloadBlob(new Blob([curvesToFile(curves)], { type: 'application/json' }), 'my curves.menagori-curves.json');
}

export async function importCurvesFile(file: File): Promise<void> {
  try {
    const got = curvesFromFile(await file.text()).map((c) => ({ ...c, id: newId('cv') }));
    if (!got.length) { showToast('No curves in that file', 'error'); return; }
    setCurves([...curves, ...got]);
    showToast(`Added ${got.length} curve${got.length === 1 ? '' : 's'}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'That file could not be read', 'error');
  }
}
