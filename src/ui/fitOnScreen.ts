// Keeps popups (menus, pickers, panels) inside what can be seen: the window and any panel around
// them that cuts off what sticks out. A popup that would stick out is moved in; one that is still
// too tall gets a smaller height and scrolls. Used by every menu and popover in both apps.

import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import type React from 'react';

interface Bounds { left: number; top: number; right: number; bottom: number }

/** The visible area for an element: the window, cut down by every ancestor that clips (overflow not visible). */
export function visibleBounds(el: Element, margin = 8): Bounds {
  const b: Bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  // A fixed element is only clipped by the window (unless an ancestor has a transform; rare here).
  if (getComputedStyle(el).position !== 'fixed') {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const r = p.getBoundingClientRect();
        b.left = Math.max(b.left, r.left); b.top = Math.max(b.top, r.top);
        b.right = Math.min(b.right, r.right); b.bottom = Math.min(b.bottom, r.bottom);
      }
      if (cs.position === 'fixed') break;
    }
  }
  return { left: b.left + margin, top: b.top + margin, right: b.right - margin, bottom: b.bottom - margin };
}

/** Moves and, if needed, shortens `el` so it fits inside visibleBounds. Undoes its own earlier changes first. */
export function fitOnScreen(el: HTMLElement, margin = 8): void {
  el.style.translate = '';
  el.style.maxHeight = '';
  const b = visibleBounds(el, margin);
  let r = el.getBoundingClientRect();
  const room = Math.max(60, b.bottom - b.top);
  if (r.height > room) {
    el.style.maxHeight = `${room}px`;
    el.style.overflowY = 'auto';
    r = el.getBoundingClientRect();
  }
  let dx = 0, dy = 0;
  if (r.right > b.right) dx = b.right - r.right;
  if (r.left + dx < b.left) dx = b.left - r.left;
  if (r.bottom > b.bottom) dy = b.bottom - r.bottom;
  if (r.top + dy < b.top) dy = b.top - r.top;
  if (dx || dy) el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
}

/**
 * Keeps the popup in `ref` on screen while `open` is true: after every render and when the
 * window is resized.
 */
export function useFitOnScreen(ref: RefObject<HTMLElement | null>, open: unknown, margin = 8): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !open) return;
    fitOnScreen(el, margin);
    const onResize = () => { if (ref.current) fitOnScreen(ref.current, margin); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
}

const fitted = new Set<HTMLElement>();
let listening = false;
/**
 * A ref callback for popups whose content and place do not change while they are open (tool
 * hints): fits once when shown, and again when the window is resized.
 */
export function keepOnScreen(el: HTMLElement | null): void {
  if (!el) return;
  fitOnScreen(el);
  fitted.add(el);
  if (!listening) {
    listening = true;
    window.addEventListener('resize', () => { for (const e of fitted) { if (e.isConnected) fitOnScreen(e); else fitted.delete(e); } });
  }
}

/**
 * Where a popup that opens upward from a button goes, in window coordinates (for popups put on
 * the page itself, so the panel around the button can't cut them off): right-aligned with it.
 */
export function aboveButton(btn: Element | null, gap = 8): React.CSSProperties {
  const r = btn?.getBoundingClientRect();
  if (!r) return {};
  return { position: 'fixed', right: Math.round(window.innerWidth - r.right), bottom: Math.round(window.innerHeight - r.top + gap), top: 'auto', left: 'auto' };
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
/**
 * For popups put on the page with createPortal: React still passes their events to the
 * components around where they are written (the canvas would start a drag and take the
 * pointer, so the click never arrives). Spread these on the popup's outer element.
 */
export const portalEvents = { onPointerDown: stop, onMouseDown: stop, onClick: stop, onDoubleClick: stop, onContextMenu: stop, onWheel: stop, onKeyDown: stop } as const;
