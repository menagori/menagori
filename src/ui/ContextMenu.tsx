// Right-click menu for the selected layers (canvas and Layers panel).

import { makeRig } from '../state/pose';
import { bodyOf, makePhysical, physicsOf, removePhysical } from '../state/physics';
import { useEffect } from 'react';
import { findNode, walk } from '../core/tree';
import { maskWithFront, releaseMask, setMask, siblingsOf, outlineStrokeSelection, simplifySelection, arrangeSelection, copySelection, cutSelection, deleteSelectedNode, duplicateSelection, groupSelection, pasteLast, toggleHideSelection, toggleLockSelection, ungroupSelection, makePouch } from '../state/actions';
import { setUi, useEditor } from '../state/store';
import { flipSelection, joinSelectedPaths } from './measure';

type Item = { label: string; keys?: string; run: () => void; off?: boolean } | 'sep';

export function ContextMenu() {
  const { contextMenu, selectedIds, project } = useEditor();
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setUi({ contextMenu: null });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('.ctx-menu')) close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('blur', close); };
  }, [contextMenu]);
  if (!contextMenu) return null;

  const nodes = selectedIds.map((id) => findNode(project.nodes, id)).filter(Boolean);
  const none = nodes.length === 0;
  const hasGroup = nodes.some((n) => n!.type === 'group');
  const allLocked = !none && nodes.every((n) => n!.locked);
  const allHidden = !none && nodes.every((n) => n!.hidden);
  // Masks: two layers of one group → mask the back one with the front one; a mask (or masked) layer → release.
  const sib = nodes.length === 2 ? siblingsOf(project.nodes, nodes[0]!.id) : null;
  const canMask = !!sib && sib.some((n) => n.id === nodes[1]!.id);
  const one = nodes.length === 1 ? nodes[0]! : null;
  // Physical layers: all selected ones are (then the menu takes them out).
  const world = physicsOf(project);
  const physical = !none && !!world && selectedIds.every((id) => !!bodyOf(world, id));
  let isMask = false;
  if (one) walk(project.nodes, (n) => { if (n.mask?.id === one.id) isMask = true; });
  const maskItems: Item[] = [
    { label: 'Mask with front layer', run: maskWithFront, off: !canMask },
    ...(one && isMask ? [{ label: 'Stop using as mask', run: () => releaseMask(one.id) }] : []),
    ...(one?.mask ? [{ label: 'Remove mask', run: () => setMask(one.id, null) }] : []),
  ];
  const items: Item[] = [
    { label: 'Cut', keys: '⌘X', run: cutSelection, off: none },
    { label: 'Copy', keys: '⌘C', run: copySelection, off: none },
    { label: 'Paste', keys: '⌘V', run: pasteLast },
    { label: 'Duplicate', keys: '⌘D', run: duplicateSelection, off: none },
    { label: 'Delete', keys: '⌫', run: deleteSelectedNode, off: none },
    'sep',
    { label: 'Group', keys: '⌘G', run: groupSelection, off: none },
    { label: 'Ungroup', keys: '⇧⌘G', run: ungroupSelection, off: !hasGroup },
    { label: 'Wrap in a pouch', run: makePouch, off: none },
    { label: 'Make rig', run: () => makeRig(selectedIds), off: nodes.length < 2 },
    ...(physical
      ? [{ label: 'Remove physics', run: () => removePhysical(selectedIds) }]
      : [{ label: 'Make physical', run: () => void makePhysical(selectedIds), off: none }]),
    'sep',
    { label: 'Bring to front', keys: '⇧⌘]', run: () => arrangeSelection('front'), off: none },
    { label: 'Bring forward', keys: '⌘]', run: () => arrangeSelection('forward'), off: none },
    { label: 'Send backward', keys: '⌘[', run: () => arrangeSelection('backward'), off: none },
    { label: 'Send to back', keys: '⇧⌘[', run: () => arrangeSelection('back'), off: none },
    'sep',
    { label: 'Flip horizontal', keys: '⇧H', run: () => flipSelection('h'), off: none },
    { label: 'Flip vertical', keys: '⇧V', run: () => flipSelection('v'), off: none },
    'sep',
    { label: 'Join paths', keys: '⌘J', run: joinSelectedPaths, off: nodes.length !== 2 },
    { label: 'Outline stroke', run: outlineStrokeSelection, off: none },
    { label: 'Simplify to lines & arcs', run: simplifySelection, off: none },
    'sep',
    ...maskItems,
    'sep',
    { label: allLocked ? 'Unlock' : 'Lock', keys: '⌘L', run: toggleLockSelection, off: none },
    { label: allHidden ? 'Show' : 'Hide', run: toggleHideSelection, off: none },
  ];
  // Keep the menu on screen.
  const W = 230, H = 620;
  const x = Math.min(contextMenu.x, window.innerWidth - W - 8), y = Math.max(8, Math.min(contextMenu.y, window.innerHeight - H - 8));
  return (
    <div className="ctx-menu" role="menu" aria-label="Layer menu" style={{ left: x, top: y, width: W }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => it === 'sep' ? <div key={i} className="ctx-sep" role="separator" /> : (
        <button key={i} type="button" role="menuitem" disabled={it.off} onClick={() => { setUi({ contextMenu: null }); it.run(); }}>
          <span>{it.label}</span>
          {it.keys && <kbd>{it.keys}</kbd>}
        </button>
      ))}
    </div>
  );
}
