import { useShown } from './viewItems';
import { useState } from 'react';
import { animatedProps } from '../core/interpolate';
import { walk, flattenForPanel } from '../core/tree';
import { enterGroup, leaveGroup, newGroup, toggleLocked, arrangeSelection, groupSelection, ungroupSelection, moveLayers, renameNode, selectNode, toggleHidden } from '../state/actions';
import { EffectsPanel } from './EffectsPanel';
import { HistoryPanel } from './HistoryPanel';
import { insideGroupOf, setUi, useEditor } from '../state/store';
import { chainTo } from '../core/groups';
import { Icon, ICONS } from './Icon';

const TYPE_ICON = { group: ICONS.group, path: ICONS.path, ellipse: ICONS.ellipse, text: ICONS.text, rect: ICONS.rect };

export function LayersPanel() {
  const editor = useEditor();
  const { project, selectedIds, collapsed, leftTab } = editor;
  const insideId = insideGroupOf(editor);
  const insideChain = insideId ? chainTo(project.nodes, insideId) : [];
  /** Rows outside the entered group (and not one of the groups around it) are dimmed. */
  const outside = (id: string) => !!insideId && !insideChain.includes(id) && !chainTo(project.nodes, id).includes(insideId);
  const effectsShown = useShown('effectsPanel');
  const rows = flattenForPanel(project, collapsed);
  const maskIds = new Set<string>();
  const names = new Map<string, string>();
  walk(project.nodes, (n) => { names.set(n.id, n.name); if (n.mask) maskIds.add(n.mask.id); });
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
    <aside className="panel left" aria-label="Layers and effects">
      <div className="panel-head">
        <div className="panel-tabs" role="tablist" aria-label="Left panel">
          <button type="button" role="tab" id="tab-layers" aria-selected={leftTab === 'layers'} className={leftTab === 'layers' ? 'on' : ''} onClick={() => setUi({ leftTab: 'layers' })}>Layers</button>
          <button type="button" role="tab" id="tab-history" aria-selected={leftTab === 'history'} className={leftTab === 'history' ? 'on' : ''} title="Every change you made, by name: click one to go back to it (⌥⌘Z)" onClick={() => setUi({ leftTab: 'history' })}>History</button>
        </div>
        {leftTab === 'layers' && <div className="layer-order" role="group" aria-label="Layer order">
          <button type="button" className="mini-btn" title="New empty group, to draw into (⌘G with nothing selected)" aria-label="New group" onClick={newGroup}><Icon d="M3 7h6l2 2h10v10H3zM12 12v5M9.5 14.5h5" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!hasSel} title="Group the selected layers (⌘G)" aria-label="Group" onClick={groupSelection}><Icon d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8h8v8H8z" size={15} /></button>
          <button type="button" className="mini-btn" disabled={!selectedIds.some((id) => rows.find((r) => r.node.id === id)?.node.type === 'group')} title="Ungroup (⇧⌘G)" aria-label="Ungroup" onClick={ungroupSelection}><Icon d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 9l6 6M15 9l-6 6" size={15} /></button>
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
        <ul className="layer-list" role="tree" aria-label="Layers">
          {rows.map(({ node, depth }) => {
            const sel = selectedIds.includes(node.id);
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
                <Icon d={TYPE_ICON[node.type]} size={15} />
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
        </ul>
      )}

      {effectsShown && leftTab === 'layers' && <EffectsPanel />}
    </aside>
  );
}
