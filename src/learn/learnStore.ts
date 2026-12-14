// State of the guided lessons: which lesson runs, which step, progress, and lesson offers.
// Watches the editor store and moves a lesson on when its current step is done.

import { useSyncExternalStore } from 'react';
import { getState, subscribe as subscribeEditor } from '../state/store';
import type { EditorState } from '../state/store';
import { TIPS, lessonById } from './lessons';
import type { StepCtx } from './lessons';

const STORE_KEY = 'menagori.learn.v1';

interface Saved {
  done: string[];
  tipsSeen: string[];
  tipsOff: boolean;
  welcomed: boolean;
  /** The first-run question (what do you want to make?) has been answered or skipped. */
  asked: boolean;
}

export interface LearnState extends Saved {
  /** Running lesson. */
  active: { lessonId: string; step: number; ctx: StepCtx; celebrating: boolean } | null;
  /** Lesson finished: show the wrap-up card. */
  finished: string | null;
  /** A lesson offered at the right moment. */
  offer: { lessonId: string; text: string } | null;
  menuOpen: boolean;
  /** First visit: the welcome card asks what the user wants to make. */
  welcome: boolean;
}

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    return { done: raw.done ?? [], tipsSeen: raw.tipsSeen ?? [], tipsOff: !!raw.tipsOff, welcomed: !!raw.welcomed, asked: !!raw.asked };
  } catch {
    return { done: [], tipsSeen: [], tipsOff: false, welcomed: false, asked: false };
  }
}

let state: LearnState = { ...load(), active: null, finished: null, offer: null, menuOpen: false, welcome: false };
const listeners = new Set<() => void>();

function set(patch: Partial<LearnState>) {
  state = { ...state, ...patch };
  if ('done' in patch || 'tipsSeen' in patch || 'tipsOff' in patch || 'welcomed' in patch || 'asked' in patch) {
    try {
      const { done, tipsSeen, tipsOff, welcomed, asked } = state;
      localStorage.setItem(STORE_KEY, JSON.stringify({ done, tipsSeen, tipsOff, welcomed, asked }));
    } catch { /* storage unavailable */ }
  }
  for (const l of listeners) l();
}

export const getLearn = () => state;
export function useLearn(): LearnState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getLearn, getLearn);
}

// ---------- lesson flow ----------

/** Enters step `i`; steps that are already done when they start are passed silently. */
function enterStep(lessonId: string, i: number, lessonStart: EditorState) {
  const lesson = lessonById(lessonId)!;
  const s = getState();
  let step = i;
  while (step < lesson.steps.length) {
    const st = lesson.steps[step];
    const ctx = { start: s, lessonStart };
    if (st.done && st.done(s, ctx)) { step++; continue; }
    set({ active: { lessonId, step, ctx, celebrating: false }, finished: null, offer: null });
    return;
  }
  finishLesson(lessonId);
}

function finishLesson(lessonId: string) {
  set({ active: null, finished: lessonId, done: state.done.includes(lessonId) ? state.done : [...state.done, lessonId] });
}

export function startLesson(lessonId: string) {
  if (!lessonById(lessonId)) return;
  set({ menuOpen: false, offer: null, welcomed: true, welcome: false, asked: true });
  enterStep(lessonId, 0, getState());
}

export function nextStep() {
  const a = state.active;
  if (!a) return;
  enterStep(a.lessonId, a.step + 1, a.ctx.lessonStart);
}

export function prevStep() {
  const a = state.active;
  if (!a || a.step === 0) return;
  // Going back shows the earlier step again, even if it is already done.
  set({ active: { ...a, step: a.step - 1, ctx: { start: getState(), lessonStart: a.ctx.lessonStart }, celebrating: false } });
}

export function exitLesson() {
  set({ active: null, finished: null });
}

export function closeFinished() { set({ finished: null }); }
export function setMenuOpen(open: boolean) { set({ menuOpen: open, offer: open ? null : state.offer }); }
export function dismissOffer() { set({ offer: null, welcomed: true }); }
export function setTipsOff(off: boolean) { set({ tipsOff: off, offer: off ? null : state.offer }); }
export function resetProgress() { set({ done: [], tipsSeen: [] }); }
/** The welcome card was answered (or skipped): offer the basics lesson next. */
export function finishWelcome(offerText: string | null) {
  set({ welcome: false, asked: true, offer: offerText ? { lessonId: 'basics', text: offerText } : null, welcomed: !offerText });
}

let celebrateTimer: ReturnType<typeof setTimeout> | undefined;
let prevEditor: EditorState = getState();

/** Checks the running step (and lesson offers) whenever the editor changes. Call once. */
export function startLearnEngine(): () => void {
  if (!state.welcomed && !state.done.length) {
    // First visit: ask what they want to make (it picks the view preset), then offer the basics.
    setTimeout(() => {
      if (state.active || state.welcomed) return;
      if (!state.asked) set({ welcome: true });
      else set({ offer: { lessonId: 'basics', text: 'New to menagori? Learn the basics by doing them.' } });
    }, 800);
  }
  return subscribeEditor(() => {
    const s = getState();
    const prev = prevEditor;
    prevEditor = s;
    const a = state.active;
    if (a) {
      if (a.celebrating) return;
      const step = lessonById(a.lessonId)!.steps[a.step];
      if (step.done && step.done(s, a.ctx)) {
        set({ active: { ...a, celebrating: true } });
        clearTimeout(celebrateTimer);
        celebrateTimer = setTimeout(() => {
          if (state.active?.lessonId === a.lessonId && state.active.step === a.step) nextStep();
        }, 900);
      }
      return;
    }
    if (state.tipsOff || state.menuOpen) return;
    for (const tip of TIPS) {
      if (state.tipsSeen.includes(tip.id) || state.done.includes(tip.lesson)) continue;
      if (!tip.when(s, prev)) continue;
      set({ offer: { lessonId: tip.lesson, text: tip.text }, tipsSeen: [...state.tipsSeen, tip.id] });
      break;
    }
  });
}

