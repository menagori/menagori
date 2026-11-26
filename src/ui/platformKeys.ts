// Key names on screen for the platform. UI text is written with the Mac symbols (⌘ ⌥ ⇧); on
// Windows and Linux this rewrites them where they are shown (text, tooltips, aria labels,
// placeholders) with core/keyNames.pcKeys: ⇧⌘D → Ctrl+Shift+D. One place, so new text needs
// nothing. What people make or type is left alone: the artboard and every other SVG (except
// <title> tooltips), inputs, text areas, editable text and anything under [data-keep-keys].

import { hasMacKeys, pcKeys } from '../core/keyNames';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const ATTRS = ['title', 'aria-label', 'placeholder'];

/** Text in this element is someone's own (or code): keep it as it is. */
function keep(el: Element | null): boolean {
  if (!el) return true;
  if (el.closest('[data-keep-keys], textarea, input, [contenteditable=""], [contenteditable="true"]')) return true;
  // SVG: drawings and their text. Only tooltips (<title>) are UI.
  return el.closest('svg') !== null && el.tagName.toLowerCase() !== 'title';
}

function fixText(n: Text): void {
  const v = n.nodeValue;
  if (!v || !hasMacKeys(v) || keep(n.parentElement)) return;
  const pc = pcKeys(v);
  if (pc !== v) n.nodeValue = pc;
}

function fixAttrs(el: Element): void {
  // Tooltips, labels and placeholders are UI, even on inputs and SVG parts.
  if (el.closest('[data-keep-keys]')) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v || !hasMacKeys(v)) continue;
    const pc = pcKeys(v);
    if (pc !== v) el.setAttribute(a, pc);
  }
}

function fixTree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) { fixText(root as Text); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  fixAttrs(root as Element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) fixText(n as Text);
    else fixAttrs(n as Element);
  }
}

/**
 * Starts showing PC key names under `root` (Windows and Linux only; a Mac keeps the symbols).
 * React writes text again when it updates; the observer fixes it again right after, before paint.
 */
export function showPlatformKeyNames(root: HTMLElement = document.body): void {
  if (IS_MAC || typeof MutationObserver === 'undefined') return;
  fixTree(root);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') fixText(r.target as Text);
      else if (r.type === 'attributes') fixAttrs(r.target as Element);
      else r.addedNodes.forEach(fixTree);
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
