// Turning a project into SVG text: one still frame, or a self-contained animated SVG (pure CSS).
// The still frame mirrors ui/SceneSvg.tsx exactly; PNG, GIF and video exports draw these frames.

import { gradientId, gradientSvg, parseGradient, stopPositions, withStopsAt } from './gradient';
import type { Gradient } from './gradient';
import { lettersAlong } from './textPath';
import type { LettersAlong } from './textPath';
import type { BlendMode, LayerShadow } from './types';
import { layerTransformSvg, stretchCss, stretchScales, stretchSvg } from './stretch';
import { EASING_BEZIERS } from './easing';
import { bakeMotion, resolveProps } from './interpolate';
import { bezierPoint, curvedSegments } from './motion';
import { pointsToD } from './pathPoints';
import type { BaseProps, Keyframe, Project, PropName, PropValue, SceneNode, ShapeValue } from './types';
import { morphDAt, normalizeTrack, cubicsToD } from './morph';
import { MASK_FILTERS_SVG, listMarkup, maskedMarkup, usesMasks } from './masks';
import { expandStrokeAlign, strokeStyleAttrs } from './strokes';
import { expandWidthStroke, hasWidthProfile } from './widthStroke';
import { drawnGeom, geomAtSize, pivotFraction, sizeAnimated, staticBox } from './size';
import { mergedFrom, mergeSiblings } from './mergeShapes';
import { closeSeams } from './joints';
import { drawList, layerDrawItems, pouchSkinD, pouchSkinLoops } from './drawList';
import { cleanItemsMarkup, neverChanges } from './svgClean';
import type { DrawItem, DrawLayer } from './drawList';
import { IdBook, devNameNotes, exportsName, explicitIds, layerName, nameMarkup } from './svgNames';
import type { SvgNames } from './svgNames';
import { ECHO_FADE, echoCount, echoGap, trailFrames, trailSource } from './smear';
import { pathDataMatch } from './pathData';

const n = (v: number) => String(Number(v.toFixed(3)));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (name: string, v: string | number | undefined | null) => (v == null || v === '' ? '' : ` ${name}="${esc(String(v))}"`);

export interface SvgOptions {
  /** Leave out the background colour. */
  transparent?: boolean;
  /** Output size multiplier (the viewBox stays the same). */
  scale?: number;
  /** Layer names in the file (core/svgNames.ts): 'ids' writes the names users gave as id + data-name. Default 'off'. */
  names?: SvgNames;
}

function open(p: Project, o: SvgOptions): string {
  const s = o.scale ?? 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${p.width} ${p.height}" width="${n(p.width * s)}" height="${n(p.height * s)}">`;
}

function background(p: Project, o: SvgOptions): string {
  return o.transparent ? '' : `<rect x="0" y="0" width="${p.width}" height="${p.height}"${attr('fill', p.background)}/>`;
}

export function pathD(node: SceneNode, strokeWidth: number, t = 0, g = node.geom): string {
  const shapeKeys = node.tracks.shape;
  if (shapeKeys?.length) return morphDAt(shapeKeys, t);
  if (node.tracks.pathData?.length) return resolveProps(node, t).pathData ?? g.d ?? '';
  return g.points ? pointsToD(g.points, !!g.closed, g.arrow, strokeWidth) : g.d ?? '';
}

function styleAttrs(node: SceneNode, p: Pick<BaseProps, 'draw' | 'dashOffset'>, drawAnimated = false): string {
  return Object.entries(strokeStyleAttrs(node.strokeStyle, p, drawAnimated)).map(([k, v]) => attr(k, k === 'stroke-dashoffset' ? n(Number(v)) : v)).join('');
}

/** Shape element (no transform) with its paint. `extra` adds attributes (class, dash settings). */
function shapeEl(node: SceneNode, p: BaseProps, extra = '', paintOverride?: string, t = 0, inner = ''): string {
  const g = drawnGeom(node, p);
  const draw = Math.min(1, Math.max(0, p.draw));
  // A gradient fill: its definition goes right before the shape (same gradient, same id).
  const grad = paintOverride ? null : paintGradient(p);
  const defs = grad ? `<defs>${gradientSvg(grad.id, grad.g, n)}</defs>` : '';
  const paint = paintOverride ??
    attr('fill', grad ? `url(#${grad.id})` : p.fill) +
    (p.fillOpacity < 0.999 ? attr('fill-opacity', n(Math.max(0, p.fillOpacity))) : '') +
    attr('stroke', p.stroke) + attr('stroke-width', n(p.strokeWidth)) +
    styleAttrs(node, p) +
    // Drawn on to nothing: hidden (a zero-length dash with round or square ends would show a dot).
    (draw < 0.0005 ? ' stroke-opacity="0"' : draw < 0.9999 ? ` pathLength="1" stroke-dasharray="${n(draw)} 1"` : '');
  switch (node.type) {
    case 'path': return defs + (inner ? `<path d="${pathD(node, p.strokeWidth, t, g)}"${paint}${extra}>${inner}</path>` : `<path d="${pathD(node, p.strokeWidth, t, g)}"${paint}${extra}/>`);
    case 'rect': return `${defs}<rect${attr('x', g.x)}${attr('y', g.y)}${attr('width', g.width)}${attr('height', g.height)}${attr('rx', g.rx)}${attr('ry', g.ry)}${paint}${extra}${inner ? `>${inner}</rect>` : '/>'}`;
    case 'ellipse': return `${defs}<ellipse${attr('cx', g.cx)}${attr('cy', g.cy)}${attr('rx', g.rx)}${attr('ry', g.ry)}${paint}${extra}${inner ? `>${inner}</ellipse>` : '/>'}`;
    default: return '';
  }
}

/** The gradient a shape paints with at this moment (only while its fill is on), with its id. */
export function paintGradient(p: Pick<BaseProps, 'fill' | 'fillGradient'>): { id: string; g: Gradient } | null {
  if (!p.fillGradient || !p.fill || p.fill === 'none' || p.fill === 'transparent') return null;
  const g = parseGradient(p.fillGradient);
  return g ? { id: gradientId(p.fillGradient), g } : null;
}

function textAttrs(node: SceneNode, along?: LettersAlong | null): string {
  const g = node.geom;
  // Along a path: every letter has its own place and turn (the spacing is already in them).
  const place = along
    ? ` x="${along.x.map(n).join(' ')}" y="${along.y.map(n).join(' ')}" rotate="${along.rotate.map(n).join(' ')}"`
    : attr('x', g.x) + attr('y', g.y) + attr('letter-spacing', g.letterSpacing) + attr('text-anchor', g.textAnchor);
  return place + attr('font-size', g.fontSize) + attr('font-family', g.fontFamily) + attr('font-weight', g.fontWeight) + ' style="white-space:pre"';
}

/** Per-letter visibility while "reveal" animates (same rule as the editor). */
export function letterAlpha(node: SceneNode, reveal: number, i: number): number {
  const count = Array.from(node.geom.text ?? '').length;
  if (node.geom.revealMode === 'fade') return Math.min(1, Math.max(0, reveal * (count + 1.5) - i));
  return i < Math.floor(reveal * count + 1e-6) ? 1 : 0;
}

/** A layer with its echoes behind it (fading copies at earlier moments). */
/** A draw list (the scene at one moment) as SVG markup. */
export function drawItemsSvg(items: DrawItem[]): string {
  return items.map(drawItemSvg).join('');
}

/** While `staticSvg` writes layer names: the ids handed out so far (null: names off). */
let nameBook: IdBook | null = null;
let nameMode: SvgNames = 'off';

/** A fresh id book for a file: null with names off; developer names keep the ids they ask for. */
function newBook(nodes: SceneNode[], mode: SvgNames | undefined): IdBook | null {
  return mode === 'ids' ? new IdBook() : mode === 'dev' ? new IdBook(explicitIds(nodes)) : null;
}

/** A layer's markup with its name on it (names on and the layer named), else unchanged. */
function named(markup: string, label: DrawLayer['label']): string {
  const a = nameBook && label ? layerName(label, nameBook, nameMode) : null;
  return a ? nameMarkup(markup, a, label!.group) : markup;
}

function drawItemSvg(it: DrawItem): string {
  switch (it.kind) {
    case 'fade': return `<g opacity="${n(it.opacity)}">${drawItemsSvg(it.body)}</g>`;
    case 'masked': {
      // A named masked layer: its name goes round the mask and what it masks, so #name is all of it.
      const only = it.body.length === 1 && it.body[0].kind === 'layer' ? it.body[0] : null;
      if (!nameBook || !only?.label) return maskedMarkup(it.id, it.invert, drawItemsSvg(it.body), drawItemsSvg(it.mask));
      const a = layerName(only.label, nameBook, nameMode);
      const markup = maskedMarkup(it.id, it.invert, drawItemsSvg([{ ...only, label: undefined }]), drawItemsSvg(it.mask));
      return a ? nameMarkup(markup, a, only.label.group) : markup;
    }
    // Tint is FoxPack's own (fog): drawn plain in SVG.
    case 'tint': return drawItemsSvg(it.body);
    case 'blur': {
      const id = gradientId(`blur${n(it.radius)}`, 'kfb-');
      return `<defs>${blurFilterSvg(id, it.radius)}</defs><g filter="url(#${id})">${drawItemsSvg(it.body)}</g>`;
    }
    case 'shape': return shapeEl(it.node, it.props, '', undefined, it.t);
    case 'text': {
      const { node, props: p } = it;
      const reveal = Math.min(1, Math.max(0, p.reveal ?? 1));
      const chars = Array.from(node.geom.text ?? '');
      const body = reveal >= 0.999
        ? esc(node.geom.text ?? '')
        : chars.map((c, i) => `<tspan fill-opacity="${n(letterAlpha(node, reveal, i) * (p.fillOpacity ?? 1))}" stroke-opacity="${n(letterAlpha(node, reveal, i))}">${esc(c)}</tspan>`).join('');
      const fo = reveal >= 0.999 && p.fillOpacity < 0.999 ? attr('fill-opacity', n(p.fillOpacity)) : '';
      return `<text${textAttrs(node, it.along)}${attr('fill', p.fill)}${fo}${attr('stroke', p.stroke)}${attr('stroke-width', n(p.strokeWidth))}>${body}</text>`;
    }
    case 'layer': {
      const a = it.anchor;
      const transform = layerTransformSvg(it.x, it.y, a, it.rotation, it.scale, it.stretch, it.stretchAngle, n, it.skew);
      const inner = drawItemsSvg(it.body);
      const wrapped = it.geomTransform ? `<g transform="${esc(it.geomTransform)}">${inner}</g>` : inner;
      return named(layerExtras(`<g transform="${transform}"${it.opacity < 0.9999 ? attr('opacity', n(it.opacity)) : ''}>${wrapped}</g>`, it.shadow, it.blend), it.label);
    }
  }
}

// ---------- Blur, shadows, blend modes ----------

/** Filters cover a big area in the user space they are used in (a line's box has no height). */
const FILTER_AREA = 'filterUnits="userSpaceOnUse" x="-20000" y="-20000" width="40000" height="40000" color-interpolation-filters="sRGB"';

/** A blur filter: the layer softened by `radius` (its spread is radius / 2, as FoxPack's). `anim`: SMIL inside it. */
export function blurFilterSvg(id: string, radius: number, anim = ''): string {
  return `<filter id="${id}" ${FILTER_AREA}><feGaussianBlur stdDeviation="${n(Math.max(0, radius) / 2)}">${anim}</feGaussianBlur></filter>`;
}

/** A drop shadow filter (offset in the user space it is used in). */
export function shadowFilterSvg(id: string, s: LayerShadow): string {
  return `<filter id="${id}" ${FILTER_AREA}><feDropShadow dx="${n(s.x)}" dy="${n(s.y)}" stdDeviation="${n(Math.max(0, s.blur) / 2)}" flood-color="${esc(s.color)}" flood-opacity="${n(Math.max(0, Math.min(1, s.opacity)))}"/></filter>`;
}

/** A layer's markup with its shadow (a wrapper outside its transform) and blend mode around it. */
export function layerExtras(markup: string, shadow?: LayerShadow, blend?: BlendMode, ns = ''): string {
  let out = markup;
  if (shadow && shadow.opacity > 0) {
    const id = gradientId(`shadow${JSON.stringify(shadow)}`, `${ns}kfs-`);
    out = `<defs>${shadowFilterSvg(id, shadow)}</defs><g filter="url(#${id})">${out}</g>`;
  }
  if (blend) out = `<g style="mix-blend-mode:${blend}">${out}</g>`;
  return out;
}

/** One frame of the animation as a standalone SVG document. */
export function staticSvg(project: Project, t: number, o: SvgOptions = {}): string {
  const defs = usesMasks(project.nodes) ? `<defs>${MASK_FILTERS_SVG}</defs>` : '';
  nameBook = newBook(project.nodes, o.names);
  nameMode = o.names ?? 'off';
  try {
    return `${open(project, o)}${defs}${background(project, o)}${drawItemsSvg(drawList(project, t).items)}</svg>`;
  } finally { nameBook = null; nameMode = 'off'; }
}

// ---------------------------------------------------------------------------
// Animated SVG with CSS keyframes

export interface AnimatedSvgOptions extends SvgOptions {
  loop?: boolean;
  /**
   * Decimals in path data. 'auto' (default) picks them from the artboard size so rounding stays
   * far below a pixel even at 4× (1 decimal from 200 px up); 'high' keeps everything (3).
   */
  precision?: 'auto' | 'high';
  /** Write neighbouring same-painted layers as one path (default on). */
  merge?: boolean;
  /** Prefix for generated names (animations, classes, mask ids), so several animations can share one file. */
  ns?: string;
  /**
   * Clean file: layers that never change are written with their transforms worked into the
   * coordinates and nothing unused (core/svgClean.ts); moving layers keep their transforms.
   */
  clean?: boolean;
}

/** Decimals for path coordinates on this artboard. */
export function pathDecimals(p: Project, precision: 'auto' | 'high' = 'auto'): number {
  if (precision === 'high') return 3;
  const size = Math.max(p.width, p.height);
  return size >= 200 ? 1 : size >= 20 ? 2 : 3;
}

/** Rounds the numbers in path data (d attributes and morph values) to `dec` decimals. */
export function roundPathData(svg: string, dec: number): string {
  const num = (m: string, at: number, all: string) => {
    const v = Number(Number(m).toFixed(dec));
    let out = Object.is(v, -0) ? '0' : String(v);
    // Compact data (the clean writer's `.5` and `6.3.3`) stays compact and stays readable.
    if (/^-?\./.test(m)) out = out.replace(/^(-?)0\./, '$1.');
    if ((m[0] === '-' || m[0] === '.') && out[0] !== '-' && out[0] !== '.' && /[\d.]/.test(all[at - 1] ?? '')) out = ` ${out}`;
    return out;
  };
  const fix = (d: string) => d.replace(/-?\d*\.\d+(?:e-?\d+)?/g, num);
  return svg
    .replace(/ d="([^"]*)"/g, (_, d) => ` d="${fix(d)}"`)
    .replace(/(<animate attributeName="d"[^>]*? values=")([^"]*)"/g, (_, a, v) => `${a}${fix(v)}"`);
}

function timing(k: Keyframe): string {
  if (k.easing === 'linear') return 'linear';
  if (k.easing === 'hold') return 'steps(1, end)';
  const b = k.easing === 'custom' ? k.bezier ?? [0.25, 0.1, 0.25, 1] : EASING_BEZIERS[k.easing];
  return `cubic-bezier(${b.map(n).join(',')})`;
}

const pct = (t: number, d: number) => `${Number(((t / d) * 100).toFixed(4))}%`;

/** CSS declaration for one property value. */
function decl(prop: PropName, v: PropValue): string {
  if (typeof v === 'object') return '';
  const x = typeof v === 'number' ? v : 0;
  switch (prop) {
    case 'x': return `transform:translateX(${n(x)}px)`;
    case 'y': return `transform:translateY(${n(x)}px)`;
    case 'rotation': return `transform:rotate(${n(x)}deg)`;
    case 'scale': return `transform:scale(${n(x)})`;
    case 'opacity': return `opacity:${n(x)}`;
    case 'fill': return `fill:${v}`;
    case 'stroke': return `stroke:${v}`;
    case 'strokeWidth': return `stroke-width:${n(x)}px`;
    case 'fillOpacity': return `fill-opacity:${n(x)}`;
    case 'draw': return `stroke-dashoffset:${n(1 - Math.min(1, Math.max(0, x)))}`;
    case 'dashOffset': return `stroke-dashoffset:${n(x)}px`;
    default: return '';
  }
}

/** Same keyframe times and easing: such tracks can share one @keyframes block. */
function sameTiming(a: Keyframe[], b: Keyframe[]): boolean {
  return a.length === b.length && a.every((k, i) => Math.abs(k.time - b[i].time) < 1e-6 && timing(k) === timing(b[i]));
}

/**
 * The body of an @keyframes block for tracks that share their timing (the first one's keys set it):
 * holds before the first and after the last key; each segment keeps its own easing (linear is the
 * default set on the element, so it is not written).
 */
function keyframesBody(keys: Keyframe[], declAt: (i: number) => string, duration: number): string {
  const blocks: string[] = [];
  const tf = (k: Keyframe) => { const t = timing(k); return t === 'linear' ? '' : `;animation-timing-function:${t}`; };
  if (keys[0].time > 0) blocks.push(`0%{${declAt(0)}}`);
  keys.forEach((k, i) => {
    const last = i === keys.length - 1;
    blocks.push(`${pct(k.time, duration)}{${declAt(i)}${last ? '' : tf(k)}}`);
  });
  if (keys[keys.length - 1].time < duration) blocks.push(`100%{${declAt(keys.length - 1)}}`);
  return blocks.join('');
}

interface Ctx {
  css: string[];
  counter: number;
  duration: number;
  iter: string;
  fps: number;
  /** @keyframes body → its name (identical animations are written once). */
  kf: Map<string, string>;
  /** class rule body → class name (identical rules are written once). */
  rules: Map<string, string>;
  /** Decimals in path data. */
  dec: number;
  merge: boolean;
  /** Echoes: everything inside plays this many seconds late. */
  delay: number;
  /** Keeps mask ids of echo copies apart. */
  idp: string;
  /** Prefix for generated animation and class names. */
  ns: string;
  /** The whole layer tree (text along a path looks its path up in it). */
  root: SceneNode[];
  /** Layer names on (core/svgNames.ts): the ids handed out so far in this file. */
  names: IdBook | null;
  nameMode: SvgNames;
  /** Clean file: layers that never change are written by core/svgClean.ts. */
  clean: boolean;
}

/** Siblings for a list: named layers stay apart while names are on (a merged path has no name to keep). */
function mergedList(ctx: Ctx, list: SceneNode[]): SceneNode[] {
  if (!ctx.merge) return list;
  return ctx.names ? mergeSiblings(list, (nd) => exportsName(nd, ctx.nameMode)) : mergeSiblings(list);
}

/** Puts a list entry's name on its markup (the layer with its echoes, or with its mask). */
function nameEntry(ctx: Ctx): ((nd: SceneNode, markup: string) => string) | undefined {
  const book = ctx.names;
  if (!book) return undefined;
  return (nd, markup) => {
    const a = layerName(nd, book, ctx.nameMode);
    return a ? nameMarkup(markup, a, nd.type === 'group') : markup;
  };
}

/** Name of an @keyframes block with this body, writing it on first use. */
function keyframesName(ctx: Ctx, body: string): string {
  let name = ctx.kf.get(body);
  if (!name) {
    name = `${ctx.ns}a${ctx.kf.size.toString(36)}`;
    ctx.kf.set(body, name);
    ctx.css.push(`@keyframes ${name}{${body}}`);
  }
  return name;
}

/** A class that runs these @keyframes together (plus extra declarations), shared when identical. */
function animClass(ctx: Ctx, names: string[], extra = ''): string {
  const body = `animation:${names.map((nm) => `${nm} ${n(ctx.duration)}s linear ${ctx.delay ? `${n(ctx.delay)}s ` : ''}${ctx.iter} both`).join(',')}${extra}`;
  let cls = ctx.rules.get(body);
  if (!cls) {
    cls = `${ctx.ns}c${ctx.rules.size.toString(36)}`;
    ctx.rules.set(body, cls);
    ctx.css.push(`.${cls}{${body}}`);
  }
  return cls;
}

/** Tracks on one element: grouped by timing, one @keyframes per group. Returns the @keyframes names. */
function trackAnimations(ctx: Ctx, tracks: { prop: PropName; keys: Keyframe[] }[]): string[] {
  const groups: { prop: PropName; keys: Keyframe[] }[][] = [];
  for (const t of tracks) {
    const g = groups.find((gr) => sameTiming(gr[0].keys, t.keys));
    if (g) g.push(t); else groups.push([t]);
  }
  return groups.map((g) => keyframesName(ctx, keyframesBody(g[0].keys, (i) => g.map((t) => decl(t.prop, t.keys[i].value)).filter(Boolean).join(';'), ctx.duration)));
}

/**
 * Animated stretch as CSS stops. CSS blends rotate(θ) scale(sx, sy) rotate(−θ) function by
 * function, in straight lines, while 1 / (1 + s) is curved: so the stretch is sampled at the
 * frames, keeping only the stops where a straight blend from the last kept one would be off by
 * more than 0.002 in either scale (0.2 px on 100 px) or 0.1°. Holds and straight stretches keep
 * just their ends. Both tracks come back with the same times and linear easing.
 */
function stretchStops(node: SceneNode, fps: number, duration: number): { prop: PropName; keys: Keyframe[] }[] {
  const frames = Math.max(1, Math.round(duration * fps));
  const ts: number[] = [], sx: number[] = [], sy: number[] = [], an: number[] = [];
  for (let f = 0; f <= frames; f++) {
    const t = Math.min(duration, f / fps);
    const p = resolveProps(node, t);
    const [a, b] = stretchScales(p.stretch);
    ts.push(t); sx.push(a); sy.push(b); an.push(p.stretchAngle ?? 0);
  }
  const fits = (i: number, j: number) => {
    for (let m = i + 1; m < j; m++) {
      const u = (ts[m] - ts[i]) / (ts[j] - ts[i] || 1);
      if (Math.abs(sx[i] + (sx[j] - sx[i]) * u - sx[m]) > 0.002 || Math.abs(sy[i] + (sy[j] - sy[i]) * u - sy[m]) > 0.002 || Math.abs(an[i] + (an[j] - an[i]) * u - an[m]) > 0.1) return false;
    }
    return true;
  };
  const kept = [0];
  for (let i = 0; i < frames;) {
    let j = i + 1;
    while (j < frames && fits(i, j + 1)) j++;
    kept.push(j);
    i = j;
  }
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  const key = (i: number, value: number, id: string): Keyframe => ({ id, time: r4(ts[i]), value: r4(value), easing: 'linear' });
  return [
    { prop: 'stretch', keys: kept.map((i) => key(i, sx[i] - 1, `bs${i}`)) },
    { prop: 'stretchAngle', keys: kept.map((i) => key(i, an[i], `bsa${i}`)) },
  ];
}

/** CSS transform functions for one moment of a combined transform. */
function transformAt(parts: { prop: PropName; keys: Keyframe[] }[], i: number): string {
  const v = (p: PropName) => parts.find((x) => x.prop === p)?.keys[i].value as number | undefined;
  const x = v('x'), y = v('y'), r = v('rotation'), sc = v('scale'), st = v('stretch');
  const out: string[] = [];
  if (x != null && y != null) out.push(`translate(${n(x)}px,${n(y)}px)`);
  else if (x != null) out.push(`translateX(${n(x)}px)`);
  else if (y != null) out.push(`translateY(${n(y)}px)`);
  if (st != null) out.push(stretchCss(st, v('stretchAngle') ?? 0, n));
  if (r != null) out.push(`rotate(${n(r)}deg)`);
  const sk = v('skew');
  if (sk != null) out.push(`skewX(${n(Math.max(-80, Math.min(80, sk)))}deg)`);
  if (sc != null) out.push(`scale(${n(sc)})`);
  return `transform:${out.join(' ')}`;
}

/**
 * Curved motion paths (and turning along them) as one SVG <animateMotion>, instead of a move per
 * frame: the path through the X / Y keyframes, with keyPoints at each keyframe (the share of
 * the length travelled) and each stretch's easing as a key spline, which is exactly how menagori
 * moves along a curve (speed measured along the length). Null when the motion can't be written
 * that way (X and Y keyed at different times, different easings on straight stretches, easings
 * that overshoot or hold): then it is written per frame as before.
 */
function motionSmil(node: SceneNode, ctx: Ctx, shift: { x: number; y: number }): string | null {
  const X = node.tracks.x, Y = node.tracks.y;
  if (!X || !Y || X.length < 2 || X.length !== Y.length) return null;
  if (X.some((k, i) => Math.abs(k.time - Y[i].time) > 1e-6)) return null;
  const curved = new Map(curvedSegments(node).map((sg) => [sg.k0.id, sg]));
  const splineOf = (k: Keyframe): string | null => {
    if (k.easing === 'hold') return null;
    const bz = k.easing === 'custom' ? k.bezier ?? [0.25, 0.1, 0.25, 1] : EASING_BEZIERS[k.easing];
    if (bz.some((v) => v < 0 || v > 1)) return null;
    return bz.map(n).join(' ');
  };
  const pt = (x: number, y: number) => `${n(x + shift.x)} ${n(y + shift.y)}`;
  let d = `M${pt(X[0].value as number, Y[0].value as number)}`;
  const lens: number[] = [];
  const splines: string[] = [];
  for (let i = 0; i < X.length - 1; i++) {
    const sp = splineOf(X[i]);
    if (!sp) return null;
    const sg = curved.get(X[i].id);
    const p0 = { x: X[i].value as number, y: Y[i].value as number }, p3 = { x: X[i + 1].value as number, y: Y[i + 1].value as number };
    if (sg) {
      d += `C${pt(sg.c1.x, sg.c1.y)} ${pt(sg.c2.x, sg.c2.y)} ${pt(p3.x, p3.y)}`;
      let L = 0, prev = sg.p0;
      for (let k = 1; k <= 64; k++) { const q = bezierPoint(sg, k / 64); L += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; }
      lens.push(L);
    } else {
      // Straight: X and Y must ease alike to move along the line.
      if (X[i].easing !== Y[i].easing || JSON.stringify(X[i].bezier ?? null) !== JSON.stringify(Y[i].bezier ?? null)) return null;
      d += `L${pt(p3.x, p3.y)}`;
      lens.push(Math.hypot(p3.x - p0.x, p3.y - p0.y));
    }
    splines.push(sp);
  }
  const total = lens.reduce((a, b) => a + b, 0);
  if (total < 1e-6) return null;
  const D = ctx.duration;
  const times: number[] = [], points: number[] = [], spl: string[] = [];
  let acc = 0;
  if (X[0].time > 0) { times.push(0); points.push(0); spl.push('0 0 1 1'); }
  X.forEach((k, i) => {
    times.push(k.time / D);
    points.push(acc / total);
    if (i < lens.length) { acc += lens[i]; spl.push(splines[i]); }
  });
  if (X[X.length - 1].time < D) { times.push(1); points.push(1); spl.push('0 0 1 1'); }
  const repeat = ctx.iter === 'infinite' ? ' repeatCount="indefinite"' : ' fill="freeze"';
  const rotate = node.autoOrient ? ' rotate="auto"' : '';
  return `<animateMotion dur="${n(D)}s" begin="${n(ctx.delay)}s"${repeat}${rotate} calcMode="spline" path="${d}" keyTimes="${times.map((t) => n(Math.min(1, Math.max(0, t)))).join(';')}" keyPoints="${points.map((v) => n(Math.min(1, v))).join(';')}" keySplines="${spl.join(';')}"/>`;
}

/**
 * A merged path is kept only when it is clearly smaller than its layers written one by one
 * (an ellipse, for one, takes more characters as path data than as an <ellipse>).
 */
/** A group with nothing of its own to draw or work in: no transform, opacity, effects or skin. */
function plainGroup(nd: SceneNode): boolean {
  const b = nd.base;
  return nd.type === 'group' && !nd.pouch && !nd.blend && !nd.shadow && !nd.geom.transform && !b.blur &&
    b.x === 0 && b.y === 0 && b.rotation === 0 && b.scale === 1 && !b.stretch && !b.skew && b.opacity >= 0.9999;
}

/** A layer that never changes, written clean (its own transform worked into its coordinates). */
function cleanStill(nd: SceneNode, ctx: Ctx): string {
  const items = layerDrawItems(ctx.root, nd, 0, ctx.fps).map((it) => (it.kind === 'layer' ? { ...it, label: undefined } : it));
  // At the file's own precision, so the final rounding (roundPathData) leaves it as it is.
  const c = cleanItemsMarkup(items, { dec: ctx.dec, book: ctx.names, names: ctx.nameMode });
  return c.markup ? `${c.defs ? `<defs>${c.defs}</defs>` : ''}${c.markup}` : '';
}

function renderMaybeMerged(nd: SceneNode, ctx: Ctx): string {
  const parts = mergedFrom.get(nd);
  // Clean file: a layer that never changes (not an echo copy, whose ids must stay apart).
  // A group that doesn't move, turn or fade goes the usual way, so its children can still merge.
  if (!parts && ctx.clean && !ctx.delay && ctx.idp === ctx.ns && !nd.hidden && neverChanges(nd) && !plainGroup(nd)) return cleanStill(nd, ctx);
  if (!parts) {
    // Echoes: the same layer again, playing a little late and fading (its keyframes are shared).
    const count = nd.hidden ? 0 : echoCount(nd);
    if (!count) return animatedNode(nd, ctx);
    const src = trailSource.get(nd) ?? nd;
    let out = '';
    for (let k = count; k >= 1; k--) {
      const g = animatedNode(src, { ...ctx, delay: ctx.delay + (k * echoGap(nd)) / ctx.fps, idp: `${ctx.idp}e${k}-` });
      if (g) out += `<g opacity="${n(ECHO_FADE ** k)}">${g}</g>`;
    }
    return out + animatedNode(nd, ctx);
  }
  const merged = animatedNode(nd, ctx);
  const separate = parts.map((p) => animatedNode(p, ctx)).join('');
  const rounded = (x: string) => roundPathData(x, ctx.dec).length;
  return rounded(merged) <= rounded(separate) * 0.85 ? merged : separate;
}

function animatedNode(original: SceneNode, ctx: Ctx): string {
  if (original.hidden) return '';
  const expanded = hasWidthProfile(original) ? expandWidthStroke(original, 0, { fps: ctx.fps, duration: ctx.duration }) : expandStrokeAlign(original);
  // Curves and turning along the path: one <animateMotion> when possible, else a move per frame.
  // With auto-orient the motion path runs through the pivot (the layer turns around it).
  const wantsPath = !!curvedSegments(expanded).length || (!!expanded.autoOrient && !!(expanded.tracks.x?.length || expanded.tracks.y?.length));
  const motion = wantsPath && !ctx.delay ? motionSmil(expanded, ctx, expanded.autoOrient ? expanded.anchor : { x: 0, y: 0 }) : null;
  const node = motion ? { ...expanded, tracks: { ...expanded.tracks, x: undefined, y: undefined }, autoOrient: false } as SceneNode : bakeMotion(expanded, ctx.fps, ctx.duration);
  if (motion) { delete node.tracks.x; delete node.tracks.y; node.base = { ...node.base, x: 0, y: 0 }; }
  const has = (p: PropName) => (node.tracks[p]?.length ?? 0) > 0;
  const b = resolveProps(node, 0);
  const a = node.anchor;
  const track = (p: PropName) => node.tracks[p]!;

  // Content (shape, text or children)
  let inner: string;
  if (node.type === 'group') {
    inner = listMarkup(mergedList(ctx, node.children ?? []), (c) => renderMaybeMerged(c, ctx), `kfm-${ctx.idp}`, nameEntry(ctx));
    if (node.pouch) inner = pouchMarkup(node, inner, ctx);
  } else if (node.type === 'text') inner = animatedText(node, ctx);
  else {
    const dashed = !!node.strokeStyle?.dash?.length && !has('draw') && node.base.draw >= 0.9999;
    // A gradient fill replaces the fill colour (and its animation): a <linearGradient> / <radialGradient> with SMIL.
    const gradDef = animatedGradient(node, ctx);
    const paintTracks = (['fill', 'stroke', 'strokeWidth', 'fillOpacity', 'draw', ...(dashed ? ['dashOffset'] : [])] as PropName[]).filter((p) => has(p) && !(gradDef && p === 'fill')).map((p) => ({ prop: p, keys: track(p) }));
    // Animated paint lives in CSS; static values stay as attributes. Draw uses a dash pattern on a unit-length path.
    const drawAnimated = has('draw');
    const staticDraw = Math.min(1, Math.max(0, node.base.draw));
    const paint =
      (gradDef ? attr('fill', `url(#${gradDef.id})`) : has('fill') ? '' : attr('fill', node.base.fill)) +
      (has('fillOpacity') || node.base.fillOpacity >= 0.999 ? '' : attr('fill-opacity', n(node.base.fillOpacity))) +
      (has('stroke') ? '' : attr('stroke', node.base.stroke)) +
      (has('strokeWidth') || node.base.stroke === 'none' && !has('stroke') ? '' : attr('stroke-width', n(node.base.strokeWidth))) +
      styleAttrs(node, node.base, drawAnimated) +
      (drawAnimated ? ' pathLength="1" stroke-dasharray="1 1"' : staticDraw < 0.0005 ? ' stroke-opacity="0"' : staticDraw < 0.9999 ? ` pathLength="1" stroke-dasharray="${n(staticDraw)} 1"` : '');
    const css0 = paintTracks.length ? attr('class', animClass(ctx, trackAnimations(ctx, paintTracks))) : '';
    const smil = node.geom.dFrames ? framesSmil(node.geom.dFrames, ctx)
      : node.type === 'path' && has('shape') ? morphSmil(node.tracks.shape!, ctx)
      : node.type === 'path' && has('pathData') ? pathDataSmil(node.tracks.pathData!, ctx)
      : sizeSmil(node, ctx);
    inner = (gradDef ? `<defs>${gradDef.markup}</defs>` : '') + shapeEl(node, b, css0, paint, 0, smil);
  }
  if (node.geom.transform) inner = `<g transform="${esc(node.geom.transform)}">${inner}</g>`;
  // Blur: the content softened (SMIL on the filter when it is keyed).
  if (has('blur') ? track('blur').some((k) => Number(k.value) > 0.01) : (b.blur ?? 0) > 0.01) {
    const id = `${ctx.ns}${ctx.idp}b-${node.id}`;
    const anim = has('blur') ? splineSmil('stdDeviation', track('blur'), (i) => n(Math.max(0, Number(track('blur')[i].value)) / 2), ctx) : '';
    inner = `<defs>${blurFilterSvg(id, has('blur') ? Number(track('blur')[0].value) : b.blur ?? 0, anim)}</defs><g filter="url(#${id})">${inner}</g>`;
  }
  const extras = (markup: string) => layerExtras(markup, node.shadow, node.blend, `${ctx.ns}${ctx.idp}`);

  // Transform, outermost first: X · Y · rotation · scale. Animated parts that follow each other
  // and share their timing become one wrapper with one @keyframes block; static parts are plain
  // transform attributes; default values are left out.
  type Part = { kind: 'anim'; parts: { prop: PropName; keys: Keyframe[] }[] } | { kind: 'static'; transform: string };
  const items: Part[] = [];
  const order: PropName[] = ['x', 'y', 'stretch', 'rotation', 'skew', 'scale'];
  // Stretch (with its direction) is one part, sampled when either is animated.
  const stretchParts = has('stretch') || has('stretchAngle') ? stretchStops(node, ctx.fps, ctx.duration) : null;
  const staticOf = (p: PropName): string | null => {
    if (p === 'x') return b.x !== 0 ? `translate(${n(b.x)} 0)` : null;
    if (p === 'y') return b.y !== 0 ? `translate(0 ${n(b.y)})` : null;
    if (p === 'stretch') { const st = stretchSvg(b.stretch, b.stretchAngle, n); return st ? `translate(${n(a.x)} ${n(a.y)}) ${st} translate(${n(-a.x)} ${n(-a.y)})` : null; }
    if (p === 'rotation') return b.rotation !== 0 ? `rotate(${n(b.rotation)} ${n(a.x)} ${n(a.y)})` : null;
    if (p === 'skew') return b.skew ? `translate(${n(a.x)} ${n(a.y)}) skewX(${n(Math.max(-80, Math.min(80, b.skew)))}) translate(${n(-a.x)} ${n(-a.y)})` : null;
    return b.scale !== 1 ? `translate(${n(a.x)} ${n(a.y)}) scale(${n(b.scale)}) translate(${n(-a.x)} ${n(-a.y)})` : null;
  };
  for (const p of order) {
    if (p === 'stretch' && stretchParts) {
      const last = items[items.length - 1];
      if (last?.kind === 'anim' && sameTiming(last.parts[0].keys, stretchParts[0].keys)) last.parts.push(...stretchParts);
      else items.push({ kind: 'anim', parts: [...stretchParts] });
    } else if (p !== 'stretch' && has(p)) {
      const last = items[items.length - 1];
      if (last?.kind === 'anim' && sameTiming(last.parts[0].keys, track(p))) last.parts.push({ prop: p, keys: track(p) });
      else items.push({ kind: 'anim', parts: [{ prop: p, keys: track(p) }] });
    } else {
      const st = staticOf(p);
      if (st) items.push({ kind: 'static', transform: st });
    }
  }
  // Opacity goes on the outermost wrapper (or the shape itself when there is none).
  const opacityAnim = has('opacity') ? trackAnimations(ctx, [{ prop: 'opacity', keys: track('opacity') }]) : [];
  const staticOpacity = !has('opacity') && b.opacity < 0.9999 ? attr('opacity', n(b.opacity)) : '';
  let out = inner;
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k];
    const outermost = k === 0;
    const extraAnims = outermost ? opacityAnim : [];
    const op = outermost ? staticOpacity : '';
    if (it.kind === 'static') {
      out = `<g transform="${it.transform}"${extraAnims.length ? attr('class', animClass(ctx, extraAnims)) : ''}${op}>${out}</g>`;
    } else {
      const turns = it.parts.some((q) => q.prop === 'rotation' || q.prop === 'scale' || q.prop === 'stretch' || q.prop === 'skew');
      const origin = turns ? `;transform-box:view-box;transform-origin:${n(a.x)}px ${n(a.y)}px` : '';
      const name = keyframesName(ctx, keyframesBody(it.parts[0].keys, (i) => transformAt(it.parts, i), ctx.duration));
      out = `<g class="${animClass(ctx, [name, ...extraAnims], origin)}"${op}>${out}</g>`;
    }
  }
  if (motion) {
    // The motion goes outside everything else (it moves in the parent's space); opacity rides along.
    if (expanded.autoOrient) out = `<g transform="translate(${n(-a.x)} ${n(-a.y)})">${out}</g>`;
    const op = items.length ? '' : staticOpacity;
    const cls = !items.length && opacityAnim.length ? attr('class', animClass(ctx, opacityAnim)) : '';
    return extras(`<g${cls}${op}>${motion}${out}</g>`);
  }
  if (!items.length && (opacityAnim.length || staticOpacity)) {
    out = `<g${opacityAnim.length ? attr('class', animClass(ctx, opacityAnim)) : ''}${staticOpacity}>${out}</g>`;
  }
  return extras(out);
}

/** Text: colours animate on the <text>; a reveal animates each letter's visibility. */
function animatedText(node: SceneNode, ctx: Ctx): string {
  const has = (p: PropName) => (node.tracks[p]?.length ?? 0) > 0;
  const tracks = (['fill', 'stroke', 'strokeWidth', 'fillOpacity'] as PropName[]).filter(has).map((p) => ({ prop: p, keys: node.tracks[p]! }));
  const cls = tracks.length ? animClass(ctx, trackAnimations(ctx, tracks)) : '';
  const paint = (has('fill') ? '' : attr('fill', node.base.fill)) +
    (has('stroke') ? '' : attr('stroke', node.base.stroke)) +
    (has('strokeWidth') || node.base.stroke === 'none' && !has('stroke') ? '' : attr('stroke-width', n(node.base.strokeWidth))) +
    (has('fillOpacity') || node.base.fillOpacity >= 0.999 ? '' : attr('fill-opacity', n(node.base.fillOpacity)));
  const text = node.geom.text ?? '';
  let body = esc(text);
  if (has('reveal') || (node.base.reveal ?? 1) < 0.999) {
    // Sample the reveal once per frame and write each letter's visibility as stepped keyframes
    // (only the frames where it changes).
    const chars = Array.from(text);
    const frames = Math.max(1, Math.round(ctx.duration * ctx.fps));
    const stepped = node.geom.revealMode !== 'fade';
    body = chars.map((c, i) => {
      const blocks: string[] = [];
      let prev: number | null = null;
      let prevWritten = -1;
      const block = (f: number, a: number) => `${pct((f / frames) * ctx.duration, ctx.duration)}{fill-opacity:${a};stroke-opacity:${a}}`;
      for (let f = 0; f <= frames; f++) {
        const t = (f / frames) * ctx.duration;
        const alpha = Number(letterAlpha(node, resolveProps(node, t).reveal ?? 1, i).toFixed(3));
        if (alpha !== prev || f === frames) {
          // Fading: the value held until the frame before, so the blend starts at the right moment.
          if (!stepped && prev !== null && prevWritten !== f - 1) blocks.push(block(f - 1, prev));
          blocks.push(block(f, alpha));
          prevWritten = f;
        }
        prev = alpha;
      }
      const name = keyframesName(ctx, blocks.join(''));
      const body2 = `animation:${name} ${n(ctx.duration)}s ${stepped ? 'steps(1,end)' : 'linear'} ${ctx.delay ? `${n(ctx.delay)}s ` : ''}${ctx.iter} both`;
      let lc = ctx.rules.get(body2);
      if (!lc) { lc = `c${ctx.rules.size.toString(36)}`; ctx.rules.set(body2, lc); ctx.css.push(`.${lc}{${body2}}`); }
      return `<tspan class="${lc}">${esc(c)}</tspan>`;
    }).join('');
  }
  // Along a path: the letters' places, still or (when they move) a SMIL animation of them.
  const along = node.geom.onPath ? alongSmil(node, ctx) : null;
  return `<text${textAttrs(node, along?.first)}${paint}${cls ? attr('class', cls) : ''}>${along?.smil ?? ''}${body}</text>`;
}

/**
 * Text along a path in the animated SVG: the letters' places at every frame. When they never
 * change, plain x / y / rotate lists; otherwise one SMIL <animate> each, frame by frame (linear,
 * so the in-betweens are smooth; turns are unwrapped so a letter never spins the long way round).
 */
function alongSmil(node: SceneNode, ctx: Ctx): { first: LettersAlong; smil: string } | null {
  const frames = Math.max(1, Math.round(ctx.duration * ctx.fps));
  const all: LettersAlong[] = [];
  for (let f = 0; f <= frames; f++) {
    const la = lettersAlong(ctx.root, node, Math.min(ctx.duration, f / ctx.fps));
    if (!la) return null;
    all.push(la);
  }
  const key = (la: LettersAlong) => `${la.x.join()}|${la.y.join()}|${la.rotate.join()}`;
  if (all.every((la) => key(la) === key(all[0]))) return { first: all[0], smil: '' };
  for (let f = 1; f < all.length; f++) {
    all[f].rotate = all[f].rotate.map((r, i) => { let v = r; const prev = all[f - 1].rotate[i]; while (v - prev > 180) v -= 360; while (v - prev < -180) v += 360; return v; });
  }
  const times = all.map((_, f) => n(Math.min(1, f / ctx.fps / ctx.duration))).join(';');
  const repeat = ctx.iter === 'infinite' ? ' repeatCount="indefinite"' : ' fill="freeze"';
  const anim = (name: 'x' | 'y' | 'rotate') => `<animate attributeName="${name}" dur="${n(ctx.duration)}s" begin="${n(ctx.delay)}s"${repeat} calcMode="linear" keyTimes="${times}" values="${all.map((la) => la[name].map(n).join(' ')).join(';')}"/>`;
  return { first: all[0], smil: anim('x') + anim('y') + anim('rotate') };
}

/**
 * The whole animation as one self-contained SVG file, animated with CSS only.
 * Works in browsers, also inside an <img> tag, with no scripts.
 */
export function animatedSvg(project: Project, o: AnimatedSvgOptions = {}): string {
  const parts = animatedParts(project, o);
  const style = parts.css.length
    ? `<style>${parts.css.join('')}${REDUCED_MOTION}</style>`
    : '';
  const defs = parts.masks ? `<defs>${MASK_FILTERS_SVG}</defs>` : '';
  const svg = `${open(project, o)}<title>${esc(project.name)}</title>${defs}${style}${background(project, o)}${parts.body}</svg>`;
  return roundPathData(svg, pathDecimals(project, o.precision));
}

const REDUCED_MOTION = '@media (prefers-reduced-motion:reduce){*{animation-play-state:paused!important}}';

/** The pieces of an animated SVG: its CSS rules, its markup, and whether it needs the mask filters. */
export function animatedParts(project: Project, o: AnimatedSvgOptions = {}, book: IdBook | null = newBook(project.nodes, o.names)): { css: string[]; body: string; masks: boolean } {
  // Developer names: menagori's own classes and animations get a `kf` prefix, so they can't meet the user's classes.
  const ns = o.ns ?? (o.names === 'dev' ? 'kf' : '');
  // Neighbouring layers painted the same way are written as one path (the project is unchanged).
  const nodes = trailFrames(project.seams ? closeSeams(project.nodes) : project.nodes, project.fps, project.duration);
  const ctx: Ctx = { css: [], counter: 0, duration: project.duration, iter: o.loop === false ? '1' : 'infinite', fps: project.fps, kf: new Map(), rules: new Map(), dec: pathDecimals(project, o.precision), merge: o.merge !== false, delay: 0, idp: ns, ns, root: nodes, names: book, nameMode: book ? o.names ?? 'off' : 'off', clean: !!o.clean };
  const body = listMarkup(mergedList(ctx, nodes), (nd) => renderMaybeMerged(nd, ctx), `kfm-${ns}`, nameEntry(ctx));
  return { css: ctx.css, body, masks: usesMasks(project.nodes) };
}

/** One clip of a multi-clip SVG. */
export interface SvgClip { name: string; project: Project; loop: boolean }

/**
 * Several animations (clips) in one SVG file. The first plays unless the <svg> says otherwise:
 * set data-clip="name" on it (or call svg.kfPlay("name")) to switch. CSS animations start over
 * when their clip is shown; SMIL ones (morphs, motion paths) are restarted by a tiny script,
 * which is only included when the file uses them.
 */
export function clipsSvg(base: Project, clips: SvgClip[], o: AnimatedSvgOptions = {}): string {
  const css: string[] = [];
  let body = '', masks = false;
  const q = (s: string) => s.replace(/["\\]/g, '\\$&');
  // One id book for the file: the same layer in the second clip gets `arm_2`.
  const book = newBook(base.nodes, o.names);
  clips.forEach((c, i) => {
    const parts = animatedParts(c.project, { ...o, loop: c.loop, ns: `k${i}` }, book);
    css.push(...parts.css);
    masks ||= parts.masks;
    body += `<g class="kfc kfc${i}" data-name="${esc(c.name)}">${parts.body}</g>`;
  });
  const show = clips.map((c, i) => `svg[data-clip="${q(c.name)}"] .kfc${i}`);
  css.push(`.kfc{display:none}svg:not([data-clip]) .kfc0,${show.join(',')}{display:inline}`);
  const smil = /<animate|<set /.test(body);
  const script = smil
    ? '<script><![CDATA[(function(s){if(!s)return;s.kfPlay=function(n){s.setAttribute("data-clip",n)};new MutationObserver(function(){if(s.setCurrentTime)s.setCurrentTime(0)}).observe(s,{attributes:true,attributeFilter:["data-clip"]})})(document.currentScript&&document.currentScript.closest("svg"))]]></script>'
    : '';
  const defs = masks ? `<defs>${MASK_FILTERS_SVG}</defs>` : '';
  const svg = `${open(base, o)}<title>${esc(base.name)}</title>${defs}<style>${css.join('')}${REDUCED_MOTION}</style>${background(base, o)}${body}${script}</svg>`;
  return roundPathData(svg, pathDecimals(base, o.precision));
}

/**
 * A Shape Pouch in an animated SVG, behind the children, as their clip path, or both.
 * Blob: the skin morphs smoothly between keys a few frames apart (each piece resampled to the same
 * number of points, start points kept aligned); where pieces split or join it switches at that
 * frame, unseen since the neck is already at zero width. Polygon: a value per frame (stepped).
 * A skin that never changes is written once.
 */
function pouchMarkup(node: SceneNode, children: string, ctx: Ctx): string {
  const o = node.pouch!;
  const count = Math.max(1, Math.round(ctx.duration * ctx.fps));
  const at = (f: number) => Math.min(ctx.duration, f / ctx.fps);
  const frames: string[] = [];
  for (let f = 0; f <= count; f++) frames.push(pouchSkinD(node, at(f), ctx.fps, 1.3));
  const still = frames.every((d) => d === frames[0]);
  const smil = still ? '' : o.mode === 'blob' ? pouchMorphSmil(node, frames, ctx) : framesSmil(frames, ctx);
  const path = (paint: string) => (smil ? `<path d="${frames[0] || 'M0 0'}"${paint}>${smil}</path>` : `<path d="${frames[0] || 'M0 0'}"${paint}/>`);
  const skin = o.use !== 'clip' ? path(attr('fill', o.fill) + (o.strokeWidth > 0 && o.stroke !== 'none' ? attr('stroke', o.stroke) + attr('stroke-width', n(o.strokeWidth)) : '')) : '';
  if (o.use === 'skin') return skin + children;
  const id = `kfp-${ctx.idp}${node.id}`;
  return `${skin}<clipPath id="${id}">${path('')}</clipPath><g clip-path="url(#${id})">${children}</g>`;
}

type P2 = { x: number; y: number };

/** A closed loop as n points evenly spaced along it, starting nearest `near` (or its top). */
function resampleLoop(l: P2[], count: number, near?: P2): P2[] {
  const len: number[] = [0];
  for (let i = 1; i <= l.length; i++) len.push(len[i - 1] + Math.hypot(l[i % l.length].x - l[i - 1].x, l[i % l.length].y - l[i - 1].y));
  const total = len[l.length] || 1e-9;
  const pts: P2[] = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / count;
    while (seg < l.length - 1 && len[seg + 1] < target) seg++;
    const a = l[seg], b = l[(seg + 1) % l.length], u = (target - len[seg]) / ((len[seg + 1] - len[seg]) || 1e-9);
    pts.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
  }
  let start = 0, best = Infinity;
  pts.forEach((p, i) => { const d = near ? Math.hypot(p.x - near.x, p.y - near.y) : p.y * 1e6 + p.x; if (d < best) { best = d; start = i; } });
  return [...pts.slice(start), ...pts.slice(0, start)];
}

/** Smooth closed curve through points (Catmull–Rom as cubics): the same commands for the same count. */
function smoothLoopD(p: P2[]): string {
  const m = p.length, f = (v: number) => n(Math.round(v * 100) / 100);
  let d = `M${f(p[0].x)} ${f(p[0].y)}`;
  for (let i = 0; i < m; i++) {
    const a = p[(i - 1 + m) % m], b = p[i], c = p[(i + 1) % m], e = p[(i + 2) % m];
    d += `C${f(b.x + (c.x - a.x) / 6)} ${f(b.y + (c.y - a.y) / 6)} ${f(c.x - (e.x - b.x) / 6)} ${f(c.y - (e.y - b.y) / 6)} ${f(c.x)} ${f(c.y)}`;
  }
  return d + 'Z';
}

function pouchMorphSmil(node: SceneNode, frames: string[], ctx: Ctx): string {
  const D = ctx.duration, fps = ctx.fps, last = frames.length - 1;
  const loopsAt = (f: number) => pouchSkinLoops(node, Math.min(D, f / fps), fps, 1.3).filter((l) => l.length >= 3);
  // Keys every few frames (about ten a second), plus the frames where the pieces change.
  const step = Math.max(1, Math.round(fps / 10));
  const pieceCount = frames.map((d) => (d.match(/M/g) ?? []).length);
  const keyFrames = new Set<number>([0, last]);
  for (let f = 0; f <= last; f += step) keyFrames.add(f);
  for (let f = 1; f <= last; f++) if (pieceCount[f] !== pieceCount[f - 1]) { keyFrames.add(f - 1); keyFrames.add(f); }
  const keys = [...keyFrames].sort((a, b) => a - b);
  const times: string[] = [], values: string[] = [];
  let prev: { c: P2; area: number; pts: P2[] }[] | null = null;
  let prevCount = -1;
  for (const f of keys) {
    const loops = loopsAt(f).map((l) => {
      const area = l.reduce((s, a, i) => { const b = l[(i + 1) % l.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
      const c = { x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length };
      return { l, area, c };
    }).filter((x) => Math.abs(x.area) > 1);
    const same: boolean = !!prev && loops.length === prevCount;
    // Within a run, each piece follows the nearest piece of the key before (same winding).
    const order: typeof loops = [];
    if (same && prev) {
      const left = [...loops];
      for (const pp of prev) {
        let bi = 0, bd = Infinity;
        left.forEach((x, i) => { const d = Math.hypot(x.c.x - pp.c.x, x.c.y - pp.c.y) + (Math.sign(x.area) !== Math.sign(pp.area) ? 1e9 : 0); if (d < bd) { bd = d; bi = i; } });
        order.push(left.splice(bi, 1)[0]);
      }
    } else order.push(...loops);
    const cur: { c: P2; area: number; pts: P2[] }[] = order.map((x, i) => {
      const perim = x.l.reduce((s, p, k) => s + Math.hypot(x.l[(k + 1) % x.l.length].x - p.x, x.l[(k + 1) % x.l.length].y - p.y), 0);
      const nPts: number = same && prev ? prev[i].pts.length : Math.max(12, Math.min(48, Math.round(perim / 12)));
      return { c: x.c, area: x.area, pts: resampleLoop(x.l, nPts, same && prev ? prev[i].pts[0] : undefined) };
    });
    const d = cur.map((x) => smoothLoopD(x.pts)).join('') || 'M0 0';
    const t = n(Math.min(1, f / fps / D));
    // Pieces changed: jump (two values at the same moment).
    if (!same && values.length) { times.push(t); values.push(values[values.length - 1]); }
    times.push(t); values.push(d);
    prev = cur; prevCount = loops.length;
  }
  if (values.length === 1) { times.push('1'); values.push(values[0]); }
  const fix = (d: string) => roundPathData(` d="${d}"`, ctx.dec).slice(4, -1);
  const repeat = ctx.iter === 'infinite' ? ' repeatCount="indefinite"' : ' fill="freeze"';
  return `<animate attributeName="d" dur="${n(D)}s" begin="${n(ctx.delay)}s"${repeat} calcMode="linear" keyTimes="${times.join(';')}" values="${values.map(fix).join(';')}"/>`;
}

/** Outlines that change every frame (variable-width strokes that animate): one path per frame. */
function framesSmil(frames: string[], ctx: Ctx): string {
  const D = ctx.duration;
  // Discrete: a value holds until the next one, so only frames that change are written.
  const fix = (d: string) => roundPathData(` d="${d || 'M0 0'}"`, ctx.dec).slice(4, -1);
  const times: string[] = [];
  const values: string[] = [];
  frames.forEach((d, f) => {
    const v = fix(d);
    if (values.length && values[values.length - 1] === v) return;
    times.push(n(Math.min(1, f / ctx.fps / D)));
    values.push(v);
  });
  if (values.length === 1) { times.push('1'); values.push(values[0]); }
  const repeat = ctx.iter === 'infinite' ? ' repeatCount="indefinite"' : ' fill="freeze"';
  return `<animate attributeName="d" dur="${n(D)}s" begin="${n(ctx.delay)}s"${repeat} calcMode="discrete" keyTimes="${times.join(';')}" values="${values.join(';')}"/>`;
}

/**
 * Morphs use SMIL <animate> on the path data: every keyframe has the same number of segments,
 * so browsers blend them exactly like the editor does. Works without scripts, also in <img>.
 */
function morphSmil(keys: Keyframe[], ctx: Ctx): string {
  // Only steps (frame-by-frame outlines, such as an extracted smear): each outline as it is, no blending.
  if (keys.length > 1 && keys.slice(0, -1).every((k) => k.easing === 'hold')) {
    const d = (i: number) => { const v = keys[i].value as ShapeValue; return pointsToD(v.points, v.closed); };
    return splineSmil('d', keys, d, ctx).replace('calcMode="spline"', 'calcMode="discrete"').replace(/ keySplines="[^"]*"/, '');
  }
  const norm = normalizeTrack(keys);
  return splineSmil('d', keys, (i) => cubicsToD(norm.lists[i], norm.closed), ctx);
}

/**
 * Imported path data keyframes: blended where neighbouring keys match (spline timing), or
 * stepped when any don't (menagori holds those, and SVG can only step them).
 */
function pathDataSmil(keys: Keyframe[], ctx: Ctx): string {
  const blend = keys.every((k, i) => i === 0 || pathDataMatch(keys[i - 1].value as string, k.value as string));
  if (blend) return splineSmil('d', keys, (i) => keys[i].value as string, ctx);
  return splineSmil('d', keys.map((k) => ({ ...k, easing: 'hold' as const })), (i) => keys[i].value as string, ctx).replace('calcMode="spline"', 'calcMode="discrete"').replace(/ keySplines="[^"]*"/, '');
}

/**
 * Width / Height of rectangles and ellipses: SMIL <animate> on the geometry attributes, sized
 * around the pivot (the position attribute moves with the size on the same timing, so the pivot
 * stays put). Corner radius and stroke width are untouched.
 */
function sizeSmil(node: SceneNode, ctx: Ctx): string {
  const box = staticBox(node);
  if (!box || !sizeAnimated(node)) return '';
  if (node.type === 'path') return pathSizeSmil(node, box, ctx);
  const { fx, fy } = pivotFraction(node, box);
  const a = node.anchor;
  const el = node.type === 'ellipse';
  const out: string[] = [];
  const axis = (keys: Keyframe[] | undefined, pos: string, size: string, frac: number, piv: number) => {
    if (!keys?.length) return;
    const v = (i: number) => Math.max(0, keys[i].value as number);
    out.push(splineSmil(pos, keys, (i) => String(n(piv - frac * v(i) + (el ? v(i) / 2 : 0))), ctx));
    out.push(splineSmil(size, keys, (i) => String(n(el ? v(i) / 2 : v(i))), ctx));
  };
  axis(node.tracks.width, el ? 'cx' : 'x', el ? 'rx' : 'width', fx, a.x);
  axis(node.tracks.height, el ? 'cy' : 'y', el ? 'ry' : 'height', fy, a.y);
  return out.join('');
}

/**
 * Paths with animated size: the path data animates. Points move in proportion to the size, so
 * interpolating the data between keys matches the editor exactly when Width and Height share
 * their keyframe times and easing (or only one is animated); otherwise it is written per frame.
 */
function pathSizeSmil(node: SceneNode, box: { w: number; h: number }, ctx: Ctx): string {
  const g = node.geom;
  const W = node.tracks.width, H = node.tracks.height;
  const sw = node.base.strokeWidth;
  const dAt = (w: number, h: number) => pointsToD(geomAtSize(node, w, h).points!, !!g.closed, g.arrow, sw);
  const same = !W?.length || !H?.length || (W.length === H.length && W.every((k, i) => Math.abs(k.time - H[i].time) < 1e-6 && k.easing === H[i].easing && JSON.stringify(k.bezier) === JSON.stringify(H[i].bezier)));
  if (same) {
    const keys = (W?.length ? W : H)!;
    return splineSmil('d', keys, (i) => {
      const p = resolveProps(node, keys[i].time);
      return dAt(p.width ?? box.w, p.height ?? box.h);
    }, ctx);
  }
  const frames = Math.max(1, Math.round(ctx.duration * ctx.fps));
  const ds: string[] = [];
  for (let f = 0; f <= frames; f++) { const p = resolveProps(node, (f / frames) * ctx.duration); ds.push(dAt(p.width ?? box.w, p.height ?? box.h)); }
  return framesSmil(ds, ctx);
}

/**
 * A shape's gradient fill for the animated SVG, or null when it has none (or its fill is off).
 * Keyed gradients are written with the same stops in every key (added where a key lacks them,
 * which does not change how it looks) and a SMIL <animate> per changing attribute.
 */
function animatedGradient(node: SceneNode, ctx: Ctx): { id: string; markup: string } | null {
  const keys = node.tracks.fillGradient?.length ? node.tracks.fillGradient : null;
  const fillOn = (c: string) => !!c && c !== 'none' && c !== 'transparent';
  if (!fillOn(node.base.fill) && !node.tracks.fill?.some((k) => fillOn(String(k.value)))) return null;
  const id = `${ctx.ns}${ctx.idp}g-${node.id}`;
  if (!keys) {
    const g = parseGradient(node.base.fillGradient);
    return g ? { id, markup: gradientSvg(id, g, n) } : null;
  }
  const parsed = keys.map((k) => parseGradient(String(k.value)));
  const first = parsed.find((g): g is Gradient => !!g);
  if (!first) return null;
  // Keys that are not a usable gradient of the same kind hold the first one's look.
  const list = parsed.map((g) => (g && g.kind === first.kind ? g : first));
  const at = stopPositions(list);
  const all = list.map((g) => withStopsAt(g, at));
  const anim = (attrName: string, val: (g: Gradient) => string) => {
    const vals = all.map(val);
    return vals.every((v) => v === vals[0]) ? '' : splineSmil(attrName, keys, (i) => vals[i], ctx);
  };
  const radius = (g: Gradient) => Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
  const geo = first.kind === 'radial'
    ? anim('cx', (g) => n(g.a.x)) + anim('cy', (g) => n(g.a.y)) + anim('r', (g) => n(radius(g)))
    : anim('x1', (g) => n(g.a.x)) + anim('y1', (g) => n(g.a.y)) + anim('x2', (g) => n(g.b.x)) + anim('y2', (g) => n(g.b.y));
  const stopAnim = (i: number) => anim('stop-color', (g) => g.stops[i].color) + anim('stop-opacity', (g) => n(g.stops[i].opacity));
  const markup = gradientSvg(id, all[0], n, stopAnim);
  // The geometry animations go right inside the gradient element, before its stops.
  return { id, markup: geo ? markup.replace(/^(<(?:linear|radial)Gradient[^>]*>)/, `$1${geo}`) : markup };
}

/** One SMIL <animate> over a track's keyframes, each segment with its own easing (holds before and after). */
function splineSmil(attrName: string, keys: Keyframe[], valueOf: (i: number) => string, ctx: Ctx): string {
  const D = ctx.duration;
  const times: number[] = [];
  const values: string[] = [];
  const splines: string[] = [];
  const spline = (k: Keyframe) => {
    if (k.easing === 'linear') return '0 0 1 1';
    if (k.easing === 'hold') return '1 0 1 0';
    const bz = k.easing === 'custom' ? k.bezier ?? [0.25, 0.1, 0.25, 1] : EASING_BEZIERS[k.easing];
    return bz.map((v) => n(Math.min(1, Math.max(0, v)))).join(' ');
  };
  if (keys[0].time > 0) { times.push(0); values.push(valueOf(0)); splines.push('0 0 1 1'); }
  keys.forEach((k, i) => {
    times.push(k.time / D);
    values.push(valueOf(i));
    if (i < keys.length - 1) splines.push(spline(k));
  });
  if (keys[keys.length - 1].time < D) { splines.push('0 0 1 1'); times.push(1); values.push(valueOf(keys.length - 1)); }
  const keyTimes = times.map((t) => n(Math.min(1, Math.max(0, t)))).join(';');
  const repeat = ctx.iter === 'infinite' ? ' repeatCount="indefinite"' : ' fill="freeze"';
  return `<animate attributeName="${attrName}" dur="${n(D)}s" begin="${n(ctx.delay)}s"${repeat} calcMode="spline" keyTimes="${keyTimes}" keySplines="${splines.join(';')}" values="${values.join(';')}"/>`;
}

// ---------------------------------------------------------------------------

/** 'svg' is the animated SVG; 'svg-still' a plain SVG picture of one moment. */
export type ExportFormat = 'svg' | 'svg-still' | 'lottie' | 'plot' | 'mp4' | 'webm' | 'gif' | 'webp' | 'apng' | 'png' | 'png-seq' | 'sprite';

/** Things that will not come out as expected in a format. */
export function exportCheck(project: Project, format: ExportFormat, names: SvgNames = 'off'): string[] {
  const notes: string[] = [];
  if (names === 'dev' && (format === 'svg' || format === 'svg-still' || format === 'lottie')) notes.push(...devNameNotes(project.nodes));
  const fonts = new Set<string>();
  let hasText = false;
  const visit = (nodes: SceneNode[]) => nodes.forEach((nd) => {
    if (nd.type === 'text' && !nd.hidden) { hasText = true; if (nd.geom.fontFamily) fonts.add(nd.geom.fontFamily.split(',')[0].replace(/"/g, '').trim()); }
    if (nd.children) visit(nd.children);
  });
  visit(project.nodes);
  if (hasText) {
    const custom = [...fonts].filter((f) => !['system-ui', 'Arial', 'Georgia', 'Courier New'].includes(f));
    const vector = format === 'svg' || format === 'svg-still' || format === 'lottie';
    if (vector && custom.length) notes.push(`Text uses ${custom.join(', ')}. People without that font installed will see a similar fallback font.`);
    if (format === 'lottie') notes.push('Lottie players set text themselves, so letters may sit slightly differently. Turn text into shapes first if it must match exactly.');
    if (!vector && custom.length) notes.push(`Text is drawn with ${custom.join(', ')} if it is installed on this computer, otherwise a fallback font.`);
  }
  if (format === 'lottie') {
    let fx = false;
    const look = (nodes: SceneNode[]) => nodes.forEach((nd) => { if (nd.blend || nd.shadow || nd.base.blur || nd.tracks.blur?.length) fx = true; if (nd.children) look(nd.children); });
    look(project.nodes);
    if (fx) notes.push('Blur, shadows and blend modes are left out of Lottie (players draw those differently or not at all). They are in every other format.');
  }
  if (format === 'gif') notes.push('GIF has at most 256 colours and no partial transparency; soft gradients may band slightly.');
  if (format === 'webp') notes.push('Animated WebP plays in all current browsers and most apps; a few older ones show only the first frame.');
  if (format === 'apng') notes.push('APNG keeps full quality and transparency but files are big. Browsers play it; some apps show only the first frame.');
  if (format === 'mp4' || format === 'webm' || format === 'gif' || format === 'webp' || format === 'apng' || format === 'sprite') {
    const frames = Math.round(project.duration * project.fps);
    if (frames > 1800) notes.push(`That is ${frames} frames; this may take a while.`);
  }
  if ((format === 'mp4') && (project.width % 2 || project.height % 2)) notes.push('MP4 needs even sizes; the video is 1 pixel smaller.');
  return notes;
}
