// Coach card, highlight ring, lesson offers and the Learn menu.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useEditor } from '../state/store';
import type { EditorState, ToolId } from '../state/store';
import { LESSONS, lessonById } from './lessons';
import {
  closeFinished, dismissOffer, exitLesson, finishWelcome, nextStep, prevStep, resetProgress, setMenuOpen, setTipsOff, startLearnEngine, startLesson, useLearn,
} from './learnStore';
import { Icon, ICONS } from '../ui/Icon';
import { applyPreset, toolKept, toolUsable } from '../ui/viewItems';
import { ToolShowcase } from '../ui/ToolShowcase';
import type { PresetId } from '../ui/viewItems';
import { addAnimation } from '../state/actions';
import { getState } from '../state/store';
import { isStill } from '../core/projectMode';

/** Renders **bold** in lesson text. */
function rich(text: string): ReactNode {
  return text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

const resolve = <T,>(v: T | ((s: EditorState) => T), s: EditorState): T => (typeof v === 'function' ? (v as (s: EditorState) => T)(s) : v);

/** Pulsing ring around the element the current step is about. Never blocks clicks. */
function Spotlight({ selector }: { selector: string | undefined }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const scrolled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!selector) { setRect(null); return; }
    const find = () => {
      let el: Element | null = null;
      try { el = Array.from(document.querySelectorAll(selector)).find((e) => (e as HTMLElement).offsetParent !== null || e instanceof SVGElement) ?? null; } catch { el = null; }
      if (el && scrolled.current !== selector) {
        scrolled.current = selector;
        (el as HTMLElement).scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
      const r = el?.getBoundingClientRect();
      setRect((old) => (!r || r.width === 0 ? null : old && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
    };
    find();
    const t = setInterval(find, 200);
    return () => clearInterval(t);
  }, [selector]);
  if (!rect) return null;
  const pad = 4;
  return (
    <div
      className="learn-spot"
      aria-hidden="true"
      style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
    />
  );
}

/** Card that can be dragged by its header; remembers where it was put during this session. */
function useDrag() {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const start = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button')) return;
    const card = (e.currentTarget.closest('.learn-card') as HTMLElement).getBoundingClientRect();
    const dx = e.clientX - card.left, dy = e.clientY - card.top;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setPos({
      x: Math.min(window.innerWidth - 80, Math.max(0, ev.clientX - dx)),
      y: Math.min(window.innerHeight - 40, Math.max(0, ev.clientY - dy)),
    });
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return { style: pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined, start };
}

function CoachCard() {
  const editor = useEditor();
  const learn = useLearn();
  const drag = useDrag();
  const [small, setSmall] = useState(false);
  const a = learn.active!;
  const lesson = lessonById(a.lessonId)!;
  const step = lesson.steps[a.step];
  const target = step.target ? resolve(step.target, editor) : undefined;
  // A step about a tool that has no button of its own here: say where it is.
  const toolId = target?.match(/data-tools~="([\w-]+)"/)?.[1] as ToolId | undefined;
  const text = resolve(step.text, editor) + (toolId && toolUsable(toolId, editor) && !toolKept(toolId, editor) ? ' It is under **More tools** (▾) at the end of the tools.' : '');
  return (
    <>
      {!small && !a.celebrating && <Spotlight selector={target} />}
      <section className={`learn-card coach${a.celebrating ? ' celebrate' : ''}${small ? ' small' : ''}`} style={drag.style} role="dialog" aria-label={`Lesson: ${lesson.title}`} aria-live="polite">
        <header onPointerDown={drag.start}>
          <span className="learn-badge">Learn</span>
          <span className="learn-title">{lesson.title}</span>
          <button type="button" className="learn-x" aria-label={small ? 'Expand lesson' : 'Minimise lesson'} title={small ? 'Expand' : 'Minimise'} onClick={() => setSmall(!small)}>
            <Icon d={small ? ICONS.chevronDown : ICONS.chevronUp} size={14} />
          </button>
          <button type="button" className="learn-x" aria-label="Exit lesson" title="Exit lesson" onClick={exitLesson}><Icon d={ICONS.close} size={14} /></button>
        </header>
        {!small && (
          <>
            <div className="learn-dots" aria-label={`Step ${a.step + 1} of ${lesson.steps.length}`}>
              {lesson.steps.map((_, i) => <span key={i} className={i < a.step || (i === a.step && a.celebrating) ? 'done' : i === a.step ? 'now' : ''} />)}
            </div>
            <p className="learn-text">{a.celebrating ? <span className="learn-nice">✓ Nice!</span> : rich(text)}</p>
            <div className="learn-actions">
              <button type="button" className="btn ghost small" disabled={a.step === 0} onClick={prevStep}>Back</button>
              <span className="spacer" />
              {step.done
                ? <button type="button" className={`btn small${step.optional ? '' : ' ghost'}`} onClick={nextStep}>Skip</button>
                : <button type="button" className="btn primary small" onClick={nextStep}>{a.step === lesson.steps.length - 1 ? 'Finish' : 'Next'}</button>}
            </div>
            {step.done && !a.celebrating && <p className="learn-wait">Do it in the editor; this moves on by itself.</p>}
          </>
        )}
      </section>
    </>
  );
}

function FinishedCard({ lessonId }: { lessonId: string }) {
  const learn = useLearn();
  const lesson = lessonById(lessonId)!;
  const next = lesson.next ? lessonById(lesson.next) : LESSONS.find((l) => !learn.done.includes(l.id));
  const drag = useDrag();
  return (
    <section className="learn-card" style={drag.style} role="dialog" aria-label="Lesson finished">
      <header onPointerDown={drag.start}>
        <span className="learn-badge done">✓ Done</span>
        <span className="learn-title">{lesson.title}</span>
        <button type="button" className="learn-x" aria-label="Close" onClick={closeFinished}><Icon d={ICONS.close} size={14} /></button>
      </header>
      <p className="learn-text">{learn.done.length} of {LESSONS.length} lessons done.{next ? <> Next up: <strong>{next.title}</strong> ({next.minutes} min).</> : ' That was the last one!'}</p>
      <div className="learn-actions">
        <button type="button" className="btn ghost small" onClick={() => { closeFinished(); setMenuOpen(true); }}>All lessons</button>
        <span className="spacer" />
        {next && <button type="button" className="btn primary small" onClick={() => startLesson(next.id)}>Start</button>}
      </div>
    </section>
  );
}

function OfferCard() {
  const learn = useLearn();
  const offer = learn.offer!;
  const lesson = lessonById(offer.lessonId)!;
  const drag = useDrag();
  return (
    <section className="learn-card offer" style={drag.style} role="dialog" aria-label="Lesson suggestion">
      <header onPointerDown={drag.start}>
        <span className="learn-badge">Learn</span>
        <span className="learn-title">{lesson.title}</span>
        <button type="button" className="learn-x" aria-label="Not now" onClick={dismissOffer}><Icon d={ICONS.close} size={14} /></button>
      </header>
      <p className="learn-text">{offer.text} <span className="muted">Hands-on, about {lesson.minutes} min.</span></p>
      <div className="learn-actions">
        <span className="spacer" />
        <button type="button" className="btn ghost small" onClick={dismissOffer}>Not now</button>
        <button type="button" className="btn primary small" onClick={() => startLesson(lesson.id)}>Show me</button>
      </div>
      <div className="learn-foot">
        <button type="button" className="link-btn" onClick={() => { dismissOffer(); setTipsOff(true); }}>Don’t suggest lessons</button>
      </div>
    </section>
  );
}

function LearnMenu() {
  const learn = useLearn();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setMenuOpen(false); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, []);
  return (
    <div className="modal-backdrop learn-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setMenuOpen(false)}>
      <div className="modal learn-menu" role="dialog" aria-modal="true" aria-labelledby="learn-title">
        <div className="modal-head">
          <h2 id="learn-title">Learn menagori</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setMenuOpen(false)}><Icon d={ICONS.close} /></button>
        </div>
        <p className="note">Short hands-on lessons: you do each step in the real editor and the lesson moves on when you have done it. They work on your current project (undo takes anything back).</p>
        <ol className="lesson-list">
          {LESSONS.map((l) => {
            const done = learn.done.includes(l.id);
            return (
              <li key={l.id} className={done ? 'done' : ''}>
                <span className="lesson-check" aria-label={done ? 'Done' : 'Not done yet'}>{done ? '✓' : ''}</span>
                <div className="lesson-info">
                  <strong>{l.title}</strong>
                  <span>{l.summary} · {l.minutes} min</span>
                </div>
                <button type="button" className={`btn small${done ? ' ghost' : ' primary'}`} onClick={() => startLesson(l.id)}>{done ? 'Again' : 'Start'}</button>
              </li>
            );
          })}
        </ol>
        <div className="learn-menu-foot">
          <label className="check">
            <input type="checkbox" checked={!learn.tipsOff} onChange={(e) => setTipsOff(!e.target.checked)} />
            Suggest a lesson when I try something new
          </label>
          <span className="spacer" />
          <button type="button" className="link-btn" onClick={() => confirm('Mark all lessons as not done and show suggestions again?') && resetProgress()}>Reset progress</button>
        </div>
      </div>
    </div>
  );
}

/** The first-run choices: what they want to make picks the view preset (Settings → What the views show). */
const WELCOME_CHOICES: { preset: Exclude<PresetId, 'custom'>; title: string; text: string; icon: string; animate?: boolean }[] = [
  { preset: 'simple', title: 'Drawings', text: 'Pictures, icons and logos. The basic drawing tools; you can add animation later.', icon: ICONS.toolPencil },
  { preset: 'starter', title: 'Animations', text: 'Drawings that move: one-click effects, keyframes and motion paths. Specialist tools stay out of the way.', icon: ICONS.play, animate: true },
  { preset: 'everything', title: 'Everything', text: 'Every tool and setting at once, for when you know your way around tools like this.', icon: ICONS.grid },
];

/**
 * First visit, two steps: what would you like to make? (picks a preset), then the tool showcase
 * with Keep / Hide filled in from that preset. Then it offers the basics lesson.
 */
function WelcomeCard() {
  const [step, setStep] = useState<'what' | 'tools'>('what');
  const [picked, setPicked] = useState<string | null>(null);
  const choose = (c: (typeof WELCOME_CHOICES)[number]) => {
    applyPreset(c.preset);
    // Animations start with a timeline, so the effects and keyframes are there straight away.
    if (c.animate && isStill(getState().project)) addAnimation();
    setPicked(c.title);
    setStep('tools');
  };
  const done = () => finishWelcome('Want a two-minute start? Draw a shape, move it and play, step by step.');
  const skip = () => finishWelcome('New to menagori? Learn the basics by doing them.');
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); if (stepRef.current === 'tools') done(); else skip(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, []);
  if (step === 'tools') {
    return (
      <div className="modal-backdrop learn-backdrop">
        <div className="modal welcome welcome-tools" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
          <h2 id="welcome-title">Your tools</h2>
          <p className="note">
            {picked ? <>Picked for <b>{picked}</b>. </> : null}
            <b>Keep</b> the tools you'll use: each gets a button in the top bar. The ones you <b>hide</b> wait under <b>More tools</b> (▾), and their keys still work.
            Choose for each view: <b>Draw</b> (drawing) and <b>Animate</b> (making it move). Change it any time in <b>Settings</b>.
          </p>
          <div className="welcome-scroll"><ToolShowcase /></div>
          <div className="welcome-foot">
            <button type="button" className="btn ghost small" onClick={() => setStep('what')}>Back</button>
            <span className="spacer" />
            <button type="button" className="btn primary" autoFocus onClick={done}>Done</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="modal-backdrop learn-backdrop">
      <div className="modal welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
        <h2 id="welcome-title">Welcome to menagori</h2>
        <p className="note">What would you like to make? This picks the tools you start with; next you can keep or hide each one. Nothing is locked away: <b>⌘K</b> finds any tool by name.</p>
        <div className="welcome-choices">
          {WELCOME_CHOICES.map((c, i) => (
            <button key={c.preset} type="button" className="welcome-choice" data-preset={c.preset} autoFocus={i === 0} onClick={() => choose(c)}>
              <Icon d={c.icon} size={26} />
              <b>{c.title}</b>
              <span>{c.text}</span>
            </button>
          ))}
        </div>
        <div className="welcome-foot"><span className="spacer" /><button type="button" className="link-btn" onClick={skip}>Skip for now</button></div>
      </div>
    </div>
  );
}

/** Everything lesson-related. Mount once in the app. */
export function LearnLayer() {
  const learn = useLearn();
  useLayoutEffect(() => startLearnEngine(), []);
  return (
    <>
      {learn.active ? <CoachCard /> : learn.finished ? <FinishedCard lessonId={learn.finished} /> : learn.welcome ? <WelcomeCard /> : learn.offer ? <OfferCard /> : null}
      {learn.menuOpen && <LearnMenu />}
    </>
  );
}

