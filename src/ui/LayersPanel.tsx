import type { SceneNode } from '../core/types';
import { useShown } from './viewItems';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animatedProps } from '../core/interpolate';
import { walk, flattenForPanel } from '../core/tree';
import { enterGroup, leaveGroup, newGroup, toggleLocked, arrangeSelection, groupSelection, ungroupSelection, moveLayers, renameNode, selectNode, toggleHidden } from '../state/actions';
import { EffectsPanel } from './EffectsPanel';
import { HistoryPanel } from './HistoryPanel';
import { insideGroupOf, setUi, useEditorPick } from '../state/store';
import { chainTo } from '../core/groups';
import { physicsOf, physicsSettings } from '../core/physics/settings';
import { Icon, ICONS } from './Icon';

const namesCache = new WeakMap<SceneNode[], { maskIds: Set<string>; names: Map<string, string> }>();
/** Every layer's name and the layers used as masks, once per layer list. */
function namesOf(nodes: SceneNode[]) {
  let v = namesCache.get(nodes);
  if (!v) {
    const maskIds = new Set<string>();
    const names = new Map<string, string>();
    walk(nodes, (n) => { names.set(n.id, n.name); if (n.mask) maskIds.add(n.mask.id); });
    v = { maskIds, names };
    namesCache.set(nodes, v);
  }
  return v;
}

/** Rows are this tall (styles.css .layer-row); long lists draw only the rows in view. */
const ROW_H = 30;
/** Lists longer than this are windowed: the rows in view and a margin, with spacers for the rest. */
const WINDOW_FROM = 150;
const MARGIN_ROWS = 15;

/** A force point (an empty group that pushes or pulls): a target with arrows out. */
const FORCE_ICON = 'M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M12 2v4M12 18v4M2 12h4M18 12h4M9.5 4.5 12 2l2.5 2.5M9.5 19.5 12 22l2.5-2.5M4.5 9.5 2 12l2.5 2.5M19.5 9.5 22 12l-2.5 2.5';
/** A bone-only group (it bends a shape bound to it): a bone. */
const BONE_ICON = 'M7 4.5a2 2 0 1 0-2.8 2.8 2 2 0 1 0 2.8 2.8L14 17a2 2 0 1 0 2.8 2.8 2 2 0 1 0 2.8-2.8 2 2 0 1 0-2.8-2.8L9.8 7.3A2 2 0 1 0 7 4.5z';
const TYPE_ICON = { group: ICONS.group, path: ICONS.path, ellipse: ICONS.ellipse, text: ICONS.text, rect: ICONS.rect };

export function LayersPanel() {
  // Not on every change: a long list costs something even when only the rows in view are drawn.
  const editor = useEditorPick(['project', 'selectedIds', 'selectedId', 'collapsed', 'leftTab', 'insideGroup'] as const);
  const { project, selectedIds, collapsed, leftTab } = editor;
  const insideId = insideGroupOf(editor);
  const insideChain = new Set(insideId ? chainTo(project.nodes, insideId) : []);
  const effectsShown = useShown('effectsPanel');
  const rows = flattenForPanel(project, collapsed);
  const world = physicsOf(project);
  const forces = new Set(world ? physicsSettings(world).forces.map((f) => f.id) : []);
  // Rows outside the entered group (and not one of the groups around it) are dimmed: the rows
  // under it are the ones after it that are deeper.
  const insideRows = new Set<string>();
  if (insideId) {
    const at = rows.findIndex((r) => r.node.id === insideId);
    for (let i = at + 1; at >= 0 && i < rows.length && rows[i].depth > rows[at].depth; i++) insideRows.add(rows[i].node.id);
  }
  const outside = (id: string) => !!insideId && !insideChain.has(id) && !insideRows.has(id);
  const selSet = new Set(selectedIds);
  // Long lists: only the rows in view (and a margin) are drawn.
  const panelRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const windowed = rows.length > WINDOW_FROM && leftTab === 'layers';
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !windowed) return;
    const read = () => {
      const list = listRef.current;
      const top = panel.scrollTop - (list ? list.offsetTop : 0);
      setView((v) => (Math.abs(v.top - top) < ROW_H / 2 && v.height === panel.clientHeight ? v : { top, height: panel.clientHeight }));
    };
    read();
    panel.addEventListener('scroll', read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(panel);
    return () => { panel.removeEventListener('scroll', read); ro.disconnect(); };
  }, [windowed]);
  const first = windowed ? Math.max(0, Math.floor(view.top / ROW_H) - MARGIN_ROWS) : 0;
  const last = windowed ? Math.min(rows.length, Math.ceil((view.top + view.height) / ROW_H) + MARGIN_ROWS) : rows.length;
  // Something selected on the canvas: its row scrolls into view (long lists only draw what is in view).
  const selectedId = editor.selectedId;
  useEffect(() => {
    const panel = panelRef.current, list = listRef.current;
    if (!windowed || !selectedId || !panel || !list) return;
    const i = rows.findIndex((r) => r.node.id === selectedId);
    if (i < 0) return;
    const y = list.offsetTop + i * ROW_H;
    if (y < panel.scrollTop + 40 || y + ROW_H > panel.scrollTop + panel.clientHeight) panel.scrollTop = y - panel.clientHeight / 3;
    // Only when the selection changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, windowed]);
  const { maskIds, names } = namesOf(project.nodes);
  const isMaskSource = (id: string) => maskIds.has(id);
  const nameOf = (id: string) => names.get(id) ?? 'a missing layer';
  const [renaming, setRenaming] = useState<string | null>(null);
  // Drag and drop to reorder: the rows being dragged, and where they would land.
  const [dragIds, setDragIds] = useState<string[] | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; where: 'above' | 'below' | 'into' } | null>(null);
  const dropZone = (e: React.DragEvent, isGroup: boolean): 'above' | 'below' | 'into' => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = (e.clientY - r.top) / r.height;
    if (isGroup && f > 0.3 && f < 0.7) return 'into';
    return f < 0.5 ? 'above' : 'below';
  };
  const hasSel = selectedIds.length > 0;

  return (
    <aside ref={panelRef} className="panel left" aria-label="Layers and effects">
      <div className="panel-head">
        <div className="panel-tabs" role="tablist" aria-label="Left panel">
          <button type="button" role="tab" id="tab-layers" aria-selected={leftTab === 'layers'} className={leftTab === 'layers' ? 'on' : ''} onClick={() => setUi({ leftTab: 'layers' })}>Layers</button>
          <button type="button" role="tab" id="tab-history" aria-selected={leftTab === 'history'} className={leftTab === 'history' ? 'on' : ''} title="Every change you made, by name: click one to go back to it (⌥⌘Z)" onClick={() => setUi({ leftTab: 'history' })}>History</button>
        </div>
        {leftTab === 'layers' && <div className="layer-order" role="group" aria-label="Layer order">
          <button type="button" className="mini-btn" title="New empty group, to draw into (⌘G with nothing selected)" aria-label="New group" onClick={newGroup}><Icon d="M3 7h6l2 2h10v10H3zM12 12v5M9.5 14.5h5" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!hasSel} title="Group the selected layers (⌘G)" aria-label="Group" onClick={groupSelection}><Icon d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8h8v8H8z" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!rows.some((r) => r.node.type === 'group' && selSet.has(r.node.id))} title="Ungroup (⇧⌘G)" aria-label="Ungroup" onClick={ungroupSelection}><Icon d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 9l6 6M15 9l-6 6" size={15} /></button>
          <span className="lo-sep" aria-hidden="true" />
          <button type="button" className="mini-btn" disabled={!hasSel} title="Bring to front (⇧⌘])" aria-label="Bring to front" onClick={() => arrangeSelection('front')}><Icon d="M6 4h12M12 20V9M7 13l5-5 5 5" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!hasSel} title="Bring forward (⌘])" aria-label="Bring forward" onClick={() => arrangeSelection('forward')}><Icon d="M12 19V6M7 11l5-5 5 5" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!hasSel} title="Send backward (⌘[)" aria-label="Send backward" onClick={() => arrangeSelection('backward')}><Icon d="M12 5v13M7 13l5 5 5-5" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!hasSel} title="Send to back (⇧⌘[)" aria-label="Send to back" onClick={() => arrangeSelection('back')}><Icon d="M6 20h12M12 4v11M7 11l5 5 5-5" size={15} /></button>
        </div>}
      </div>
      {leftTab === 'history' ? <HistoryPanel /> : rows.length === 0 ? (
        <p className="empty-note">No layers yet. Use <strong>Import SVG</strong> to bring in artwork.</p>
      ) : (
        <ul ref={listRef} className="layer-list" role="tree" aria-label="Layers">
          {first > 0 && <li className="layer-spacer" aria-hidden="true" style={{ height: first * ROW_H }} />}
          {rows.slice(first, last).map(({ node, depth }) => {
            const sel = selSet.has(node.id);
            const animated = animatedProps(node).length > 0;
            const isGroup = node.type === 'group';
            return (
              <li
                key={node.id}
                role="treeitem"
                aria-selected={sel}
                className={`layer-row${sel ? ' selected' : ''}${node.id === insideId ? ' entered' : ''}${outside(node.id) ? ' outside' : ''}${node.hidden ? ' is-hidden' : ''}${dropAt?.id === node.id ? ` drop-${dropAt.where}` : ''}${dragIds?.includes(node.id) ? ' dragging' : ''}`}
                draggable={renaming !== node.id}
                onDragStart={(e) => {
                  // Dragging a selected row takes the whole selection; another row goes alone.
                  const ids = sel ? selectedIds : [node.id];
                  setDragIds(ids);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', node.name);
                }}
                onDragOver={(e) => {
                  if (!dragIds || dragIds.includes(node.id)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const where = dropZone(e, isGroup);
                  if (dropAt?.id !== node.id || dropAt.where !== where) setDropAt({ id: node.id, where });
                }}
                onDragLeave={() => { if (dropAt?.id === node.id) setDropAt(null); }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIds && !dragIds.includes(node.id)) moveLayers(dragIds, node.id, dropZone(e, isGroup));
                  setDragIds(null);
                  setDropAt(null);
                }}
                onDragEnd={() => { setDragIds(null); setDropAt(null); }}
                style={{ paddingLeft: 6 + depth * 16 }}
                onClick={(e) => selectNode(node.id, e.shiftKey || e.metaKey || e.ctrlKey)}
                onDoubleClick={() => setRenaming(node.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!sel) selectNode(node.id);
                  setUi({ contextMenu: { x: e.clientX, y: e.clientY } });
                }}
              >
                {isGroup ? (
                  <button
                    type="button"
                    className="mini-btn"
                    aria-label={collapsed[node.id] ? 'Expand group' : 'Collapse group'}
                    onClick={(e) => { e.stopPropagation(); setUi({ collapsed: { ...collapsed, [node.id]: !collapsed[node.id] } }); }}
                  >
                    <Icon d={collapsed[node.id] ? ICONS.chevronRight : ICONS.chevronDown} size={12} width={2.2} />
                  </button>
                ) : (
                  <span className="mini-spacer" />
                )}
                <Icon d={forces.has(node.id) ? FORCE_ICON : node.bone ? BONE_ICON : TYPE_ICON[node.type]} size={15} />
                {renaming === node.id ? (
                  <input
                    className="rename-input"
                    autoFocus
                    defaultValue={node.name}
                    aria-label="Layer name"
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => { renameNode(node.id, e.target.value); setRenaming(null); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="layer-name">{node.name}</span>
                )}
                {isGroup && !node.children?.length && <span className="layer-tag" title="Nothing in it yet: go inside (⤵) and draw">empty</span>}
                {isGroup && (
                  <button
                    type="button"
                    className={`mini-btn enter${node.id === insideId ? ' is-on' : ''}`}
                    aria-label={node.id === insideId ? `Leave ${node.name}` : `Go inside ${node.name}`}
                    title={node.id === insideId ? 'Leave this group (Esc)' : 'Go inside: the rest fades, and new layers go into this group (or double-click the group on the canvas)'}
                    onClick={(e) => { e.stopPropagation(); if (node.id === insideId) leaveGroup(); else enterGroup(node.id); }}
                  >
                    <Icon d={node.id === insideId ? 'M9 15l-5-5 5-5M4 10h10a6 6 0 0 1 0 12h-2' : 'M15 9l5 5-5 5M20 14H10a6 6 0 0 1 0-12h2'} size={13} />
                  </button>
                )}
                {isMaskSource(node.id) && <span className="layer-tag" title="Used as a mask (not drawn itself)">mask</span>}
                {node.mask && <span className="layer-tag masked" title={`Masked by ${nameOf(node.mask.id)}${node.mask.invert ? ' (inverted)' : ''}`} aria-label="Masked"><Icon d={ICONS.maskIcon} size={12} /></span>}
                {animated && <span className="anim-dot" aria-label="Animated" />}
                <button
                  type="button"
                  className={`mini-btn eye lock${node.locked ? ' is-on' : ''}`}
                  aria-label={node.locked ? `Unlock ${node.name}` : `Lock ${node.name}`}
                  title={node.locked ? 'Locked: cannot be clicked or moved on the canvas. Click to unlock.' : 'Lock'}
                  onClick={(e) => { e.stopPropagation(); toggleLocked(node.id); }}
                >
                  <Icon d={node.locked ? ICONS.lock : ICONS.unlock} size={13} />
                </button>
                <button
                  type="button"
                  className="mini-btn eye"
                  aria-label={node.hidden ? `Show ${node.name}` : `Hide ${node.name}`}
                  onClick={(e) => { e.stopPropagation(); toggleHidden(node.id); }}
                >
                  <Icon d={node.hidden ? ICONS.eyeOff : ICONS.eye} size={14} />
                </button>
              </li>
            );
          })}
          {last < rows.length && <li className="layer-spacer" aria-hidden="true" style={{ height: (rows.length - last) * ROW_H }} />}
        </ul>
      )}

      {effectsShown && leftTab === 'layers' && <EffectsPanel />}
    </aside>
  );
}
