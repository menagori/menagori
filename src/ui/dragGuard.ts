// Safety net for drags: if the browser loses a pointer's "up" (pen tablets sometimes do, or the
// browser cancels the pointer), every open drag would keep following the pen while it only
// hovers. This finishes such a drag by sending the missing "up" to where it started.

let active: { id: number; target: EventTarget } | null = null;

function finish(e: PointerEvent): void {
  if (!active || active.id !== e.pointerId) return;
  const target = active.target;
  active = null;
  target.dispatchEvent(new PointerEvent('pointerup', {
    bubbles: true, cancelable: true, composed: true,
    pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
    clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 0,
  }));
}

/** Installs the safety net once, on the window. */
export function installDragGuard(): void {
  if ((window as unknown as { __kfDragGuard?: boolean }).__kfDragGuard) return;
  (window as unknown as { __kfDragGuard?: boolean }).__kfDragGuard = true;
  window.addEventListener('pointerdown', (e) => { active = { id: e.pointerId, target: e.target ?? window }; }, true);
  window.addEventListener('pointerup', (e) => { if (active?.id === e.pointerId && e.isTrusted) active = null; }, true);
  // No button held any more, but no "up" came: the drag is over.
  window.addEventListener('pointermove', (e) => { if (active?.id === e.pointerId && e.buttons === 0) finish(e); }, true);
  window.addEventListener('pointercancel', finish, true);
  window.addEventListener('lostpointercapture', (e) => { if (active?.id === e.pointerId && (e as PointerEvent).buttons === 0) finish(e as PointerEvent); }, true);
}

/** How far the pointer must move before a press becomes a drag: more for a pen, whose tip wobbles when tapping. */
export const dragThreshold = (e: { pointerType?: string }): number => (e.pointerType === 'pen' ? 6 : 3);
