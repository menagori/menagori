// Right-click menu for the selected layers (canvas and Layers panel).

import { makeRig } from '../state/pose';
import { addHold, addLookAt, addLookAtPoint, pinBone } from '../state/constraints';
import { addBonesTo, bindToBones, canBindSelection } from '../state/skin';
import { canSkin } from '../core/skin';
import { bonesOf } from '../core/rig';
import { addForcePoint, bodyOf, makePhysical, physicsOf, removePhysical } from '../state/physics';
import { useEffect, useRef } from 'react';
import { walk, lookupNode } from '../core/tree';
import { maskWithFront, releaseMask, setMask, siblingsOf, outlineStrokeSelection, separatePartsSelection, simplifySelection, arrangeSelection, copySelection, cutSelection, deleteSelectedNode, duplicateSelection, groupSelection, pasteLast, pasteInPlace, toggleHideSelection, toggleLockSelection, ungroupSelection, makePouch, copyStyle, pasteStyle, hasCopiedStyle, invertSelection, selectAllLayers, selectSame } from '../state/actions';
import { setUi, useEditor } from '../state/store';
import { flipSelection, joinSelectedPaths, turnSelection } from './measure';
import { Icon, ICONS } from './Icon';
import { openGrow } from './GrowPanel';
import { openRepeat } from './RepeatPanel';
import { useFitOnScreen } from './fitOnScreen';

type Btn = { label: string; text?: string; icon?: string; run: () => void; off?: boolean };
/** A menu line, a separator, or a compact row of small buttons (keeps the menu short). */
type Item = { label: string; keys?: string; run: () => void; off?: boolean } | { row: string; buttons: Btn[] } | 'sep';

export function ContextMenu() {
  const { contextMenu, selectedIds, project } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  // Keep the whole menu on screen (it scrolls if the window is shorter).
  useFitOnScreen(ref, contextMenu);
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

  const nodes = selectedIds.map((id) => lookupNode(project.nodes, id)).filter(Boolean);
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
  // The artboard point under the click (for Add force point with nothing selected).
  const clicked = () => {
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const m = art?.getScreenCTM()?.inverse();
    return m ? { x: m.a * contextMenu.x + m.c * contextMenu.y + m.e, y: m.b * contextMenu.x + m.d * contextMenu.y + m.f } : undefined;
  };
  const items: Item[] = [
    { label: 'Cut', keys: '⌘X', run: cutSelection, off: none },
    { label: 'Copy', keys: '⌘C', run: copySelection, off: none },
    { label: 'Paste', keys: '⌘V', run: pasteLast },
    { label: 'Paste in place', keys: '⇧⌘V', run: pasteInPlace },
    { row: 'Style', buttons: [
      { label: 'Copy style (⌥⌘C): its colours, stroke and opacity', text: 'Copy', run: copyStyle, off: none },
      { label: 'Paste style (⌥⌘V) on the selected layers', text: 'Paste', run: pasteStyle, off: none || !hasCopiedStyle() },
    ] },
    { label: 'Duplicate', keys: '⌘D', run: duplicateSelection, off: none },
    { label: 'Repeat…', keys: '⇧⌘D', run: () => openRepeat(), off: none },
    { label: 'Delete', keys: '⌫', run: deleteSelectedNode, off: none },
    'sep',
    { label: 'Group', keys: '⌘G', run: groupSelection, off: none },
    { label: 'Ungroup', keys: '⇧⌘G', run: ungroupSelection, off: !hasGroup },
    { label: 'Wrap in a pouch', run: makePouch, off: none },
    { label: 'Make rig', run: () => makeRig(selectedIds), off: nodes.length < 2 },
    ...(one && bonesOf(project.nodes).get(one.id) && bonesOf(project.nodes).get(one.id)!.children.length < 2 ? [{ label: 'Pin (stays on the spot)', run: () => pinBone(one.id) }] : []),
    ...(one && canSkin(one) ? [{ label: 'Add bones (bend it smoothly)', run: () => addBonesTo(one.id) }] : []),
    ...(nodes.length >= 2 && canBindSelection(selectedIds) ? [{ label: 'Bind to bones', run: () => bindToBones(selectedIds) }] : []),
    { label: 'Look at…', run: () => void addLookAt(one!.id), off: !one },
    { label: 'Look at a spot…', run: () => void addLookAtPoint(one!.id), off: !one },
    { label: 'Hold…', run: () => void addHold(one!.id), off: !one },
    ...(physical
      ? [{ label: 'Remove physics', run: () => removePhysical(selectedIds) }]
      : [{ label: 'Make physical', run: () => void makePhysical(selectedIds), off: none }]),
    { label: 'Add force point', run: () => void addForcePoint() },
    'sep',
    { label: 'Bring to front', keys: '⇧⌘]', run: () => arrangeSelection('front'), off: none },
    { label: 'Bring forward', keys: '⌘]', run: () => arrangeSelection('forward'), off: none },
    { label: 'Send backward', keys: '⌘[', run: () => arrangeSelection('backward'), off: none },
    { label: 'Send to back', keys: '⇧⌘[', run: () => arrangeSelection('back'), off: none },
    'sep',
    { row: 'Turn, flip', buttons: [
      { label: 'Turn left 90°', icon: ICONS.turnLeft, run: () => turnSelection(-90), off: none },
      { label: 'Turn right 90°', icon: ICONS.turnRight, run: () => turnSelection(90), off: none },
      { label: 'Flip horizontal (⇧H)', icon: ICONS.flipH, run: () => flipSelection('h'), off: none },
      { label: 'Flip vertical (⇧V)', icon: ICONS.flipV, run: () => flipSelection('v'), off: none },
    ] },
    'sep',
    { label: 'Join paths', keys: '⌘J', run: joinSelectedPaths, off: nodes.length !== 2 },
    { label: 'Outline stroke', run: outlineStrokeSelection, off: none },
    { label: 'Separate parts', run: separatePartsSelection, off: !nodes.some((n) => n?.type === 'path' && !n.geom.points && !!n.geom.d) },
    { label: 'Simplify to lines & arcs', run: simplifySelection, off: none },
    { label: 'Grow / shrink…', run: () => openGrow({ x: contextMenu.x, y: contextMenu.y }), off: none },
    'sep',
    ...maskItems,
    'sep',
    { label: allLocked ? 'Unlock' : 'Lock', keys: '⌘L', run: toggleLockSelection, off: none },
    { label: allHidden ? 'Show' : 'Hide', run: toggleHideSelection, off: none },
    'sep',
    { row: 'Select', buttons: [
      { label: 'Select every layer with the same fill colour', text: 'Same fill', run: () => selectSame('fill'), off: none },
      { label: 'Select every layer with the same stroke colour and width', text: 'Same stroke', run: () => selectSame('stroke'), off: none },
      { label: 'Invert selection: select the other layers', text: 'Invert', run: invertSelection, off: none },
    ] },
  ];
  // Nothing selected (right-click on empty canvas): only what makes sense then.
  const shown: Item[] = none
    ? [{ label: 'Paste', keys: '⌘V', run: pasteLast }, { label: 'Paste in place', keys: '⇧⌘V', run: pasteInPlace }, { label: 'Select all', keys: '⌘A', run: selectAllLayers }, 'sep', { label: 'Add force point here', run: () => void addForcePoint(clicked()) }]
    : items;
  // Keep the menu on screen.
  const W = 270;
  const x = Math.min(contextMenu.x, window.innerWidth - W - 8), y = contextMenu.y;
  return (
    <div ref={ref} className="ctx-menu" role="menu" aria-label={none ? 'Canvas menu' : 'Layer menu'} style={{ left: x, top: y, width: W }} onContextMenu={(e) => e.preventDefault()}>
      {shown.map((it, i) => it === 'sep' ? <div key={i} className="ctx-sep" role="separator" /> : 'row' in it ? (
        <div key={i} className="ctx-row" role="group" aria-label={it.row}>
          <span>{it.row}</span>
          <span className="ctx-row-btns">
            {it.buttons.map((b) => (
              <button key={b.label} type="button" role="menuitem" aria-label={b.label} title={b.label} disabled={b.off} onClick={() => { setUi({ contextMenu: null }); b.run(); }}>
                {b.icon ? <Icon d={b.icon} size={15} /> : b.text}
              </button>
            ))}
          </span>
        </div>
      ) : (
        <button key={i} type="button" role="menuitem" disabled={it.off} onClick={() => { setUi({ contextMenu: null }); it.run(); }}>
          <span>{it.label}</span>
          {it.keys && <kbd>{it.keys}</kbd>}
        </button>
      ))}
    </div>
  );
}
