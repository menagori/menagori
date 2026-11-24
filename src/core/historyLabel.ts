// Names for undo steps that were not given one: what changed between two versions of a project,
// in a few plain words ("Moved Box", "Recoloured 3 layers", "Deleted Star"). Used by the History
// panel; the comparison is only run for the rows it shows (and cached there).

import type { Project, SceneNode } from './types';

type Kind = 'move' | 'turn' | 'resize' | 'slant' | 'outline' | 'colour' | 'look' | 'keys' | 'pivot' | 'name' | 'hide' | 'show' | 'lock' | 'unlock' | 'effects' | 'other';

const BASE_KIND: Record<string, Kind> = {
  x: 'move', y: 'move', rotation: 'turn', scale: 'resize', width: 'resize', height: 'resize', stretch: 'resize', stretchAngle: 'resize', skew: 'slant',
  fill: 'colour', stroke: 'colour', fillGradient: 'colour',
  shape: 'outline', pathData: 'outline',
};

const VERB: Record<Kind, string> = {
  move: 'Moved', turn: 'Turned', resize: 'Resized', slant: 'Slanted', outline: 'Edited the outline of', colour: 'Recoloured',
  look: 'Changed the look of', keys: 'Changed keyframes of', pivot: 'Moved the pivot of', name: 'Renamed', hide: 'Hid', show: 'Showed',
  lock: 'Locked', unlock: 'Unlocked', effects: 'Changed effects on', other: 'Changed',
};

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

interface Placed { node: SceneNode; parent: string | null; index: number }

function index(nodes: SceneNode[]): Map<string, Placed> {
  const m = new Map<string, Placed>();
  const go = (list: SceneNode[], parent: string | null) => list.forEach((n, i) => { m.set(n.id, { node: n, parent, index: i }); if (n.children) go(n.children, n.id); });
  go(nodes, null);
  return m;
}

/** What changed on one layer itself (not inside it). */
function kindsOf(a: SceneNode, b: SceneNode): Set<Kind> {
  const k = new Set<Kind>();
  for (const key of new Set([...Object.keys(a.base), ...Object.keys(b.base)])) {
    const va = (a.base as unknown as Record<string, unknown>)[key], vb = (b.base as unknown as Record<string, unknown>)[key];
    if (!same(va, vb)) k.add(BASE_KIND[key] ?? 'look');
  }
  for (const prop of new Set([...Object.keys(a.tracks), ...Object.keys(b.tracks)])) {
    const ta = (a.tracks as Record<string, { time: number; value: unknown }[] | undefined>)[prop] ?? [];
    const tb = (b.tracks as Record<string, { time: number; value: unknown }[] | undefined>)[prop] ?? [];
    if (same(ta, tb)) continue;
    // Keys added, removed or retimed: keyframes; the same keys with other values: what they hold.
    if (ta.length !== tb.length || ta.some((x, i) => x.time !== tb[i].time)) k.add('keys');
    else k.add(BASE_KIND[prop] ?? 'look');
  }
  if (!same(a.geom, b.geom)) k.add('outline');
  if (!same(a.anchor, b.anchor)) k.add('pivot');
  if (a.name !== b.name) k.add('name');
  if (!!a.hidden !== !!b.hidden) k.add(b.hidden ? 'hide' : 'show');
  if (!!a.locked !== !!b.locked) k.add(b.locked ? 'lock' : 'unlock');
  if (!same(a.effects, b.effects)) k.add('effects');
  const rest = (n: SceneNode) => {
    const { id: _id, name: _n, type: _t, base: _b, anchor: _a, geom: _g, tracks: _tr, children: _c, hidden: _h, locked: _l, effects: _e, strokeStyle, widthProfile, widthDraw, blend, shadow, ...other } = n;
    return { look: [strokeStyle, widthProfile, widthDraw, blend, shadow], other };
  };
  const ra = rest(a), rb = rest(b);
  if (!same(ra.look, rb.look)) k.add('look');
  if (!same(ra.other, rb.other)) k.add('other');
  return k;
}

const PROJECT_FIELDS: [keyof Project, string][] = [
  ['name', 'Renamed the project'],
  ['references', 'Changed reference images'],
  ['guides', 'Changed guides'],
  ['assistants', 'Changed drawing assistants'],
  ['mirror', 'Changed the mirror'],
  ['drawArea', 'Changed the drawing area'],
  ['clips', 'Changed clips'],
  ['generators', 'Changed physics and rigs'],
];

/** A short name for the change from `before` to `after`. */
export function describeChange(before: Project, after: Project): string {
  const A = index(before.nodes), B = index(after.nodes);
  const added = [...B.keys()].filter((id) => !A.has(id));
  const removed = [...A.keys()].filter((id) => !B.has(id));
  // Only the outermost added / removed layers count (a deleted group is one thing, not all inside it).
  const top = (ids: string[], m: Map<string, Placed>) => { const set = new Set(ids); return ids.filter((id) => !set.has(m.get(id)!.parent ?? '')); };
  const addedTop = top(added, B), removedTop = top(removed, A);
  const changed: { node: SceneNode; kinds: Set<Kind> }[] = [];
  let moved = false;
  for (const [id, b] of B) {
    const a = A.get(id);
    if (!a) continue;
    if (a.parent !== b.parent) moved = true;
    const kinds = kindsOf(a.node, b.node);
    if (kinds.size) changed.push({ node: b.node, kinds });
  }
  // Order within each parent, among the layers in both versions.
  if (!moved) {
    const lists = (nodes: SceneNode[]) => {
      const o = new Map<string | null, string[]>();
      const go = (list: SceneNode[], parent: string | null) => { o.set(parent, list.map((n) => n.id)); list.forEach((n) => n.children && go(n.children, n.id)); };
      go(nodes, null);
      return o;
    };
    const la = lists(before.nodes), lb = lists(after.nodes);
    for (const [parent, ids] of lb) {
      const ib = ids.filter((id) => A.has(id));
      const ia = (la.get(parent) ?? []).filter((id) => B.has(id));
      if (!same(ia, ib)) { moved = true; break; }
    }
  }

  const what = (ids: string[], m: Map<string, Placed>) => (ids.length === 1 ? m.get(ids[0])!.node.name || 'a layer' : `${ids.length} layers`);
  const parts: string[] = [];
  if (addedTop.length) parts.push(`${addedTop.length && removedTop.length ? 'added' : 'Added'} ${what(addedTop, B)}`);
  if (removedTop.length) parts.unshift(`Deleted ${what(removedTop, A)}`);
  if (parts.length) {
    const s = parts.join(', ');
    return s[0].toUpperCase() + s.slice(1);
  }
  if (changed.length) {
    const kinds = new Set(changed.flatMap((c) => [...c.kinds]));
    // Moving and turning or resizing together (handles, Repeat): a transform.
    const transform = [...kinds].every((k) => k === 'move' || k === 'turn' || k === 'resize' || k === 'pivot');
    const verb = kinds.size === 1 ? VERB[[...kinds][0]] : transform ? 'Transformed' : 'Changed';
    const target = changed.length === 1 ? changed[0].node.name || 'a layer' : `${changed.length} layers`;
    return `${verb} ${target}`;
  }
  if (moved) return 'Rearranged layers';
  for (const [key, label] of PROJECT_FIELDS) if (!same(before[key], after[key])) return label;
  if (!same({ ...before, nodes: null }, { ...after, nodes: null })) return 'Changed project settings';
  return 'No visible change';
}
