import type { Project, SceneNode } from './types';

export function walk(nodes: SceneNode[], fn: (node: SceneNode, depth: number, parent: SceneNode | null) => void, depth = 0, parent: SceneNode | null = null): void {
  for (const n of nodes) {
    fn(n, depth, parent);
    if (n.children) walk(n.children, fn, depth + 1, n);
  }
}

const indexes = new WeakMap<SceneNode[], Map<string, SceneNode>>();
/**
 * findNode for layers from the editor state, through an id index made once per layer list.
 * Only for lists nobody changes afterwards (the state's: edits make new lists): a list changed
 * after its first lookup would give stale answers. Inside edit() callbacks use findNode.
 */
export function lookupNode(nodes: SceneNode[], id: string): SceneNode | null {
  let m = indexes.get(nodes);
  if (!m) {
    const idx = new Map<string, SceneNode>();
    walk(nodes, (n) => { if (!idx.has(n.id)) idx.set(n.id, n); });
    indexes.set(nodes, idx);
    m = idx;
  }
  return m.get(id) ?? null;
}

export function findNode(nodes: SceneNode[], id: string): SceneNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const hit = findNode(n.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

/** Removes a node anywhere in the tree. Returns true if found. */
export function removeNode(nodes: SceneNode[], id: string): boolean {
  const i = nodes.findIndex((n) => n.id === id);
  if (i >= 0) {
    nodes.splice(i, 1);
    return true;
  }
  return nodes.some((n) => (n.children ? removeNode(n.children, id) : false));
}

export interface FlatRow {
  node: SceneNode;
  depth: number;
}

/** Top-to-bottom list as shown in the layers panel (front-most first). */
const flatCache = new WeakMap<SceneNode[], { collapsed: Record<string, boolean>; rows: FlatRow[] }>();
/** The rows of the Layers panel and the Timeline. Cached by the layer list and `collapsed` (don't change the result). */
export function flattenForPanel(project: Project, collapsed: Record<string, boolean> = {}): FlatRow[] {
  const hit = flatCache.get(project.nodes);
  if (hit && hit.collapsed === collapsed) return hit.rows;
  const rows = flattenRows(project, collapsed);
  flatCache.set(project.nodes, { collapsed, rows });
  return rows;
}
function flattenRows(project: Project, collapsed: Record<string, boolean>): FlatRow[] {
  const rows: FlatRow[] = [];
  const visit = (nodes: SceneNode[], depth: number) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      rows.push({ node: n, depth });
      if (n.children && !collapsed[n.id]) visit(n.children, depth + 1);
    }
  };
  visit(project.nodes, 0);
  return rows;
}

/** Puts `node` in place of the node with the same id, anywhere in the tree. Returns true if found. */
export function replaceNode(nodes: SceneNode[], node: SceneNode): boolean {
  const i = nodes.findIndex((n) => n.id === node.id);
  if (i >= 0) { nodes[i] = node; return true; }
  return nodes.some((n) => (n.children ? replaceNode(n.children, node) : false));
}

/** Inserts `added` right after (in front of) the node with id `afterId`; at the top if not found. */
export function insertAfter(nodes: SceneNode[], afterId: string | null, added: SceneNode[]): void {
  const go = (list: SceneNode[]): boolean => {
    const i = afterId ? list.findIndex((n) => n.id === afterId) : -1;
    if (i >= 0) { list.splice(i + 1, 0, ...added); return true; }
    return list.some((n) => (n.children ? go(n.children) : false));
  };
  if (!go(nodes)) nodes.push(...added);
}

/**
 * The project with only the given layers: they, everything inside them, the groups around them
 * (so they stay where they are) and the layers they are masked by.
 */
export function onlyLayers(project: Project, ids: string[]): Project {
  const want = new Set(ids);
  const keep = (list: SceneNode[], inside: boolean): SceneNode[] => {
    const masks = new Set<string>();
    const out: SceneNode[] = [];
    const picked = list.map((n) => {
      if (inside || want.has(n.id)) return { ...n, ...(n.children ? { children: keep(n.children, true) } : {}) } as SceneNode;
      if (n.children) {
        const kids = keep(n.children, false);
        if (kids.length) return { ...n, children: kids } as SceneNode;
      }
      return null;
    });
    picked.forEach((n) => { if (n?.mask) masks.add(n.mask.id); });
    list.forEach((n, i) => {
      const p = picked[i];
      if (p) out.push(p);
      else if (masks.has(n.id)) out.push(n); // a mask of a kept layer
    });
    return out;
  };
  return { ...project, nodes: keep(project.nodes, false) };
}
