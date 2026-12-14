// The scene at one moment, as a list of things to draw: what menagori's renderers have in common.
// Every animation feature (keyframes, morphs, motion paths, smears, masks, variable-width and
// inside / outside strokes, seams) is already worked out here; a renderer only has to draw
// layers (a transform and an opacity around their contents), shapes, text, faded echo copies
// and masks. menagori writes it as SVG; FoxPack will draw it with WebGL.

import { resolveProps } from './interpolate';
import { closeSeams } from './joints';
import { maskPlan } from './masks';
import { parseTransformList } from './importAnim';
import { ECHO_FADE, echoCount, echoTime, trailNodesAt, trailSource } from './smear';
import { expandStrokeAlign } from './strokes';
import { expandWidthStroke, hasWidthProfile } from './widthStroke';
import type { BaseProps, BlendMode, LayerShadow, Project, SceneNode, Vec } from './types';
import { pouchField, pouchSkin } from './pouch';
import type { PouchShape } from './pouch';
import { shapeOutline } from './drawGeometry';
import { flatten } from './flatten';
import { layerAffine, maxAxisScale } from './stretch';
import { lettersAlong } from './textPath';
import type { LettersAlong } from './textPath';

/** A layer: its own transform and opacity around what it draws. */
export interface DrawLayer {
  kind: 'layer';
  id: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  /** Squash and stretch (core/stretch.ts); missing = none. */
  stretch?: number;
  stretchAngle?: number;
  /** Slant, degrees; missing = none. */
  skew?: number;
  /** How it mixes with what is behind it; missing = normal. */
  blend?: BlendMode;
  /** A drop shadow under it (offset in the parent's coordinates). */
  shadow?: LayerShadow;
  anchor: Vec;
  /** Static transform kept from an imported SVG, applied inside the animated one. */
  geomTransform?: string;
  opacity: number;
  body: DrawItem[];
  /** The user's name for the layer (only `named` layers; echo copies have none). SVG export writes it as an id. */
  label?: { name: string; named?: true; group: boolean };
}
/** A filled / stroked outline (path, rectangle or ellipse) with its values at this moment. */
export interface DrawShape { kind: 'shape'; node: SceneNode; props: BaseProps; t: number }
/** Text; `along`: its letters placed one by one along a path (core/textPath.ts). */
export interface DrawText { kind: 'text'; node: SceneNode; props: BaseProps; along?: LettersAlong }
/** Echoes: an earlier moment of a layer, faded. */
export interface DrawFade { kind: 'fade'; opacity: number; body: DrawItem[] }
/** Content shown only inside (or, inverted, outside) the mask's content. */
export interface DrawMasked { kind: 'masked'; id: string; invert: boolean; body: DrawItem[]; mask: DrawItem[] }

/** Colours inside mixed towards a colour (fog: far things fade into the sky). amount 0..1. */
export interface DrawTint { kind: 'tint'; color: string; amount: number; body: DrawItem[] }
/** Contents blurred (depth of field). radius in the list's units. */
export interface DrawBlur { kind: 'blur'; radius: number; body: DrawItem[] }

export type DrawItem = DrawLayer | DrawShape | DrawText | DrawFade | DrawMasked | DrawTint | DrawBlur;

export interface DrawList {
  width: number;
  height: number;
  background: string;
  items: DrawItem[];
}

/** Everything drawn at time t, in drawing order (back to front). */
export function drawList(project: Project, t: number): DrawList {
  const nodes = trailNodesAt(project.seams ? closeSeams(project.nodes) : project.nodes, t, project.fps);
  drawRoot = nodes;
  return { width: project.width, height: project.height, background: project.background, items: listItems(nodes, (n) => nodeItems(n, t, project.fps)) };
}

/** Sibling layers with their masks (a mask layer itself is not drawn). */
export function listItems(nodes: SceneNode[], render: (n: SceneNode) => DrawItem[], idPrefix = 'kfm-'): DrawItem[] {
  const plan = maskPlan(nodes);
  const out: DrawItem[] = [];
  for (const n of nodes) {
    if (plan.sources.has(n.id)) continue;
    const body = render(n);
    const m = plan.targets.get(n.id);
    if (!m || !body.length) { out.push(...body); continue; }
    out.push({ kind: 'masked', id: `${idPrefix}${n.id}`, invert: !!n.mask!.invert, body, mask: render(m) });
  }
  return out;
}

/** The whole layer tree of the list being made (text along a path looks its path up in it). */
let drawRoot: SceneNode[] = [];

/** One layer's draw items at time t, inside the tree `root` (the clean animated SVG draws layers that never change this way). */
export function layerDrawItems(root: SceneNode[], nd: SceneNode, t: number, fps: number): DrawItem[] {
  const keep = drawRoot;
  drawRoot = root;
  try { return nodeItems(nd, t, fps); } finally { drawRoot = keep; }
}

/** A layer with its echoes behind it. */
function nodeItems(nd: SceneNode, t: number, fps: number): DrawItem[] {
  const count = nd.hidden ? 0 : echoCount(nd);
  const own = layerItem(nd, t, fps);
  if (!count) return own ? [own] : [];
  const src = trailSource.get(nd) ?? nd;
  const out: DrawItem[] = [];
  for (let k = count; k >= 1; k--) {
    const g = layerItem(src, echoTime(nd, t, k, fps), fps);
    if (g) delete g.label; // an echo is a copy: the name stays on the layer itself
    if (g) out.push({ kind: 'fade', opacity: ECHO_FADE ** k, body: [g] });
  }
  if (own) out.push(own);
  return out;
}

function layerItem(original: SceneNode, t: number, fps: number): DrawLayer | null {
  if (original.hidden) return null;
  // Variable-width strokes become filled outlines; inside / outside strokes a small masked group.
  const node = hasWidthProfile(original) ? expandWidthStroke(original, t) : expandStrokeAlign(original);
  const p = resolveProps(node, t);
  let body: DrawItem[];
  if (node.type === 'group') {
    body = listItems(node.children ?? [], (c) => nodeItems(c, t, fps));
    if (node.pouch) body = pouchItems(node, body, t, fps);
  }
  else if (node.type === 'text') {
    const along = node.geom.onPath ? lettersAlong(drawRoot, node, t) : null;
    body = [{ kind: 'text', node, props: p, ...(along ? { along } : {}) }];
  }
  else body = [{ kind: 'shape', node, props: p, t }];
  // Blur: the whole layer softened (radius in its own units; renderers use radius / 2 as the spread).
  if ((p.blur ?? 0) > 0.01) body = [{ kind: 'blur', radius: p.blur!, body }];
  return {
    kind: 'layer', id: node.id, x: p.x, y: p.y, rotation: p.rotation, scale: p.scale, anchor: node.anchor,
    ...(p.stretch ? { stretch: p.stretch, stretchAngle: p.stretchAngle ?? 0 } : {}),
    ...(p.skew ? { skew: p.skew } : {}),
    ...(node.blend ? { blend: node.blend } : {}),
    ...(node.shadow && node.shadow.opacity > 0 ? { shadow: node.shadow } : {}),
    ...(node.geom.transform ? { geomTransform: node.geom.transform } : {}),
    opacity: p.opacity, body,
    // Names (only read by the SVG export): the user's, or one that may hold developer `#id` / `.class`.
    ...(original.named || /[#.]/.test(original.name) ? { label: { name: original.name, ...(original.named ? { named: true as const } : {}), group: original.type === 'group' } } : {}),
  };
}

// ---------- Matrices (for renderers that need them, like WebGL) ----------

/** 2D affine matrix [a, b, c, d, e, f], as in SVG's matrix(). */
export type Mat2D = [number, number, number, number, number, number];
export const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
export const mulMat = (m: Mat2D, k: Mat2D): Mat2D => [m[0] * k[0] + m[2] * k[1], m[1] * k[0] + m[3] * k[1], m[0] * k[2] + m[2] * k[3], m[1] * k[2] + m[3] * k[3], m[0] * k[4] + m[2] * k[5] + m[4], m[1] * k[4] + m[3] * k[5] + m[5]];

/** A transform attribute (translate, scale, rotate, matrix, skewX/Y) as a matrix. */
export function transformAttrMatrix(s: string): Mat2D {
  let m: Mat2D = IDENTITY;
  for (const f of parseTransformList(s) ?? []) {
    const a = f.args.map(parseFloat), nm = f.name.toLowerCase();
    let k: Mat2D = IDENTITY;
    if (nm === 'translate') k = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (nm === 'scale') k = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (nm === 'rotate') { const r = (a[0] * Math.PI) / 180, c = Math.cos(r), si = Math.sin(r), cx = a[1] || 0, cy = a[2] || 0; k = [c, si, -si, c, cx - c * cx + si * cy, cy - si * cx - c * cy]; }
    else if (nm === 'skewx') k = [1, 0, Math.tan((a[0] * Math.PI) / 180), 1, 0, 0];
    else if (nm === 'skewy') k = [1, Math.tan((a[0] * Math.PI) / 180), 0, 1, 0, 0];
    else if (nm === 'matrix' && a.length === 6) k = a as Mat2D;
    m = mulMat(m, k);
  }
  return m;
}

/** A layer's transform as a matrix (its contents' coordinates → its parent's). */
export function layerMatrix(l: DrawLayer): Mat2D {
  const m: Mat2D = layerAffine(l.x, l.y, l.anchor, l.rotation, l.scale, l.stretch, l.stretchAngle, l.skew);
  return l.geomTransform ? mulMat(m, transformAttrMatrix(l.geomTransform)) : m;
}

// ---------- Shape Pouch ----------

/** Grid fineness for pouch skins (1 = normal): editors lower it while things move, exports raise it. */
let pouchQuality = 1;
export function setPouchQuality(q: number): void { pouchQuality = q; }

/** The wrapped children's outlines at time t, in the group's coordinates (see core/pouch.ts). */
export function pouchShapes(group: SceneNode, t: number, fps: number): PouchShape[] {
  const out: PouchShape[] = [];
  for (const c of group.children ?? []) {
    if (c.hidden || c.pouchContent) continue;
    const shape: PouchShape = { id: c.id, loops: [], lines: [], grow: 0 };
    const collect = (items: DrawItem[], m: Mat2D) => {
      for (const it of items) {
        if (it.kind === 'layer') collect(it.body, mulMat(m, layerMatrix(it)));
        else if (it.kind === 'masked') collect(it.body, m);
        else if (it.kind === 'shape') {
          const p = it.props;
          const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
          const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
          const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
          if (!filled && !stroked) continue;
          for (const pl of flatten(shapeOutline(it), 0.5 / maxAxisScale(m))) {
            const pts = pl.points.map((q) => ({ x: m[0] * q.x + m[2] * q.y + m[4], y: m[1] * q.x + m[3] * q.y + m[5] }));
            if (filled && pl.closed && pts.length >= 3) shape.loops.push(pts); else shape.lines!.push(pts);
          }
          if (stroked) shape.grow = Math.max(shape.grow ?? 0, (p.strokeWidth * scale) / 2);
        }
      }
    };
    collect(nodeItems(c, t, fps).filter((x) => x.kind !== 'fade'), IDENTITY);
    if (shape.loops.length || shape.lines!.length) out.push(shape);
  }
  return out;
}

/** Skins already made, by pouch and outlines (many: echoes and exports revisit earlier frames). */
const pouchCache = new Map<string, { d: string; loops: { x: number; y: number }[][] }>();

function pouchSkinCached(group: SceneNode, t: number, fps: number, quality: number): { d: string; loops: { x: number; y: number }[][] } {
  const shapes = pouchShapes(group, t, fps);
  // Same outlines and settings: the same skin.
  let h = 0;
  for (const s of shapes) for (const l of [...s.loops, ...(s.lines ?? [])]) for (const p of l) h = (h * 31 + Math.round(p.x * 100) * 7 + Math.round(p.y * 100)) | 0;
  const ck = `${group.id}|${h}|${shapes.map((s) => `${s.id}:${s.grow}`).join(',')}|${JSON.stringify(group.pouch)}|${quality}`;
  const hit = pouchCache.get(ck);
  if (hit) { pouchCache.delete(ck); pouchCache.set(ck, hit); return hit; }
  const r = pouchSkin(shapes, group.pouch!, quality);
  const v = { d: r?.d ?? '', loops: r?.loops ?? [] };
  pouchCache.set(ck, v);
  if (pouchCache.size > 1500) pouchCache.delete(pouchCache.keys().next().value!);
  return v;
}

/**
 * The skins an animated export of this project will need, one step each (whole frames, at this
 * quality). Running them first, a few at a time, keeps the app responsive; the export then finds
 * them all made.
 */
export function pouchWarmSteps(project: Project, quality: number): (() => void)[] {
  const steps: (() => void)[] = [];
  const count = Math.max(1, Math.round(project.duration * project.fps));
  const visit = (ns: SceneNode[]) => {
    for (const n of ns) {
      if (n.pouch && !n.hidden) for (let f = 0; f <= count; f++) { const t = Math.min(project.duration, f / project.fps); steps.push(() => { pouchSkinCached(n, t, project.fps, quality); }); }
      if (n.children) visit(n.children);
    }
  };
  visit(project.nodes);
  return steps;
}

/** A pouch group's skin at time t as outline loops (for animated export). */
export function pouchSkinLoops(group: SceneNode, t: number, fps: number, quality = pouchQuality): { x: number; y: number }[][] {
  return group.pouch ? pouchSkinCached(group, t, fps, quality).loops : [];
}

/** A pouch group's skin at time t (path data in the group's coordinates); '' when there is none. */
export function pouchSkinD(group: SceneNode, t: number, fps: number, quality = pouchQuality): string {
  return group.pouch ? pouchSkinCached(group, t, fps, quality).d : '';
}

export function pouchSkinNode(group: SceneNode, d: string): SceneNode {
  const o = group.pouch!;
  const base = { ...group.base, x: 0, y: 0, rotation: 0, scale: 1, opacity: 1, fill: o.fill, fillOpacity: 1, stroke: o.stroke, strokeWidth: o.strokeWidth, draw: 1 };
  return { id: `${group.id}-pouch`, name: 'Pouch skin', type: 'path', base, anchor: { x: 0, y: 0 }, geom: { d, closed: true }, tracks: {} };
}

/** A pouch group's contents: the skin behind its children, the children clipped to it, or both. */
function pouchItems(node: SceneNode, children: DrawItem[], t: number, fps: number): DrawItem[] {
  const d = pouchSkinD(node, t, fps);
  if (!d) return node.pouch!.use === 'skin' ? children : [];
  const skin = pouchSkinNode(node, d);
  const skinItem: DrawShape = { kind: 'shape', node: skin, props: resolveProps(skin, t), t };
  const use = node.pouch!.use;
  if (use === 'skin') return [skinItem, ...children];
  const clipped: DrawMasked = { kind: 'masked', id: `kfp-${node.id}`, invert: false, body: children, mask: [{ ...skinItem, props: { ...skinItem.props, fill: '#ffffff', stroke: 'none', strokeWidth: 0 } }] };
  return use === 'clip' ? [clipped] : [skinItem, clipped];
}

/** Where a pouch group's anchor is at time t (the group's coordinates), or null. */
export function pouchAnchorAt(group: SceneNode, t: number, fps: number): Vec | null {
  if (!group.pouch) return null;
  return pouchField(pouchShapes(group, t, fps), group.pouch)?.anchor ?? null;
}
