// Coach card, highlight ring, lesson offers and the Learn menu.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useEditor } from '../state/store';
import type { EditorState } from '../state/store';
import { LESSONS, lessonById } from './lessons';
import {
  closeFinished, dismissOffer, exitLesson, nextStep, prevStep, resetProgress, setMenuOpen, setTipsOff, startLearnEngine, startLesson, useLearn,
} from './learnStore';
import { Icon, ICONS } from '../ui/Icon';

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
  const text = resolve(step.text, editor);
  const target = step.target ? resolve(step.target, editor) : undefined;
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
        <button type="button" className="link-btn" onClick={() => { dismissOffer(); setTipsOff(true); }}>Don’t suggest lessons</button>
        <span className="spacer" />
        <button type="button" className="btn ghost small" onClick={dismissOffer}>Not now</button>
        <button type="button" className="btn primary small" onClick={() => startLesson(lesson.id)}>Show me</button>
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
          <h2 id="learn-title">Learn Keyfox</h2>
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

/** Everything lesson-related. Mount once in the app. */
export function LearnLayer() {
  const learn = useLearn();
  useLayoutEffect(() => startLearnEngine(), []);
  return (
    <>
      {learn.active ? <CoachCard /> : learn.finished ? <FinishedCard lessonId={learn.finished} /> : learn.offer ? <OfferCard /> : null}
      {learn.menuOpen && <LearnMenu />}
    </>
  );
}

/** Top-bar button. */
export function LearnButton() {
  const learn = useLearn();
  const left = LESSONS.length - learn.done.length;
  return (
    <button type="button" className={`btn ghost learn-btn${learn.active ? ' on' : ''}`} onClick={() => setMenuOpen(true)} title="Hands-on lessons">
      Learn{left > 0 && <span className="learn-count" aria-label={`${left} lessons to go`}>{left}</span>}
    </button>
  );
}
