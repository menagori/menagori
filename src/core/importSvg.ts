// SVG import (browser only: uses the DOM to measure shapes and to read animations).
// Handles g, path, rect, circle, ellipse, line, polyline, polygon, text, and their animations:
// CSS @keyframes and SMIL (<animate>, <animateTransform>, <animateMotion>, <set>).
// Linear and radial gradient fills come in as gradients (still; their animations are not read).
// <use>, images, patterns and clip paths are skipped for now.

import { normalizeColor } from './color';
import { newId } from './ids';
import { animEnd, colorValue, cssEase, expandAnim, length, parseTransformList, poseOf, shapeFromD, smilDesc, toKeys } from './importAnim';
import type { AnimDesc, Ease, Frame, Pose } from './importAnim';
import { parsePathData, segmentCubic } from './pathPoints';
import type { BaseProps, Geometry, Keyframe, NodeType, PropName, PropValue, SceneNode, ShapeValue } from './types';
import { defaultBase } from './types';
import { formatGradient, middleColor } from './gradient';
import { importedName, styledClasses } from './svgNames';
import { evenOddAsNonzero } from './fillRule';
import type { Gradient, GradientStop } from './gradient';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SUPPORTED = new Set(['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text']);

export interface ImportResult {
  node: SceneNode;
  skipped: string[];
  /** Length of the animation found, in seconds (0 when the SVG doesn't move). */
  duration: number;
  /** What was animated but could not be brought in exactly. */
  notes: string[];
}

const SMIL = new Set(['animate', 'animateTransform', 'animateMotion', 'set']);

/** Path data from CSS `path("…")` or a plain attribute value; null when it isn't path data. */
function rawD(v: string): string | null {
  const m = /^path\(\s*["']([^"']*)["']\s*\)$/.exec(v.trim());
  const d = (m ? m[1] : v).trim();
  return /^[mM]/.test(d) ? d : null;
}

function num(el: Element, name: string, fallback = 0): number {
  const v = parseFloat(el.getAttribute(name) ?? '');
  return Number.isFinite(v) ? v : fallback;
}

/** Reads a presentation value from the style attribute first, then the attribute, then the inherited value. */
function styleValue(el: Element, name: string, inherited: string | null): string | null {
  const style = el.getAttribute('style') ?? '';
  const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(style);
  if (m) return m[1].trim();
  const attr = el.getAttribute(name);
  if (attr != null) return attr;
  return inherited;
}

interface Inherited {
  fill: string | null;
  stroke: string | null;
  strokeWidth: string | null;
  cap: string | null;
  join: string | null;
  dash: string | null;
  /** fill-rule: 'evenodd' paths are turned so they look the same with the nonzero rule menagori fills by. */
  fillRule: string | null;
}

function pointsToPath(points: string, close: boolean): string {
  const nums = points.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
  const parts: string[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) parts.push(`${i === 0 ? 'M' : 'L'}${nums[i]} ${nums[i + 1]}`);
  return parts.join(' ') + (close ? ' Z' : '');
}

/**
 * The layer's name: the file's own (label before id, its own id and classes kept as `#id.class`,
 * see core/svgNames.ts) or a made-up one like `path-3`, which is not `named`.
 */
function niceName(el: Element, type: string, index: number, styled: ReadonlySet<string>): { name: string; named?: true } {
  const label = el.getAttribute('data-name') || el.getAttribute('inkscape:label') || el.getAttribute('serif:id');
  const title = Array.from(el.children).find((c) => c.localName === 'title')?.textContent;
  const name = importedName({ id: el.getAttribute('id'), label, title, className: el.getAttribute('class') }, styled);
  return name ? { name, named: true } : { name: `${type}-${index + 1}` };
}

/**
 * Turns SVG text into one group layer that holds the imported shapes,
 * scaled to fit inside the artboard.
 */
export function importSvg(text: string, artW: number, artH: number, projectDuration = 0): ImportResult {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg' || doc.querySelector('parsererror')) throw new Error('This file is not a valid SVG.');

  // Mount a copy in a hidden, script-less frame of its own, so the browser can measure every
  // shape and play its CSS without the file's styles touching the editor.
  // Strip anything active or external before it touches the page (scripts, images, embedded HTML, event handlers).
  // Classes the file styles itself are styling, not names (Illustrator's .st0, animation classes).
  const styled = styledClasses(Array.from(root.querySelectorAll('style'), (st) => st.textContent ?? '').join('\n'));
  const skippedEarly = new Set<string>();
  root.querySelectorAll('script, foreignObject, image, use, iframe, audio, video').forEach((el) => {
    if (el.localName !== 'script') skippedEarly.add(el.localName);
    el.remove();
  });
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  });
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:absolute;left:-10000px;top:0;width:1024px;height:1024px;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const fdoc = frame.contentDocument!;
  fdoc.open();
  fdoc.write('<!doctype html><html><head></head><body style="margin:0"></body></html>');
  fdoc.close();
  const svg = fdoc.importNode(root, true) as unknown as SVGSVGElement;
  fdoc.body.appendChild(svg);
  const host = frame;
  const notes = new Set<string>();
  const pending: Pending[] = [];

  const skipped = skippedEarly;
  try {
    // Size of the source drawing.
    let vb = svg.viewBox?.baseVal;
    let vx = 0, vy = 0, vw = 0, vh = 0;
    if (vb && vb.width > 0 && vb.height > 0) {
      vx = vb.x; vy = vb.y; vw = vb.width; vh = vb.height;
    } else {
      vw = num(svg, 'width', 0);
      vh = num(svg, 'height', 0);
      if (!(vw > 0 && vh > 0)) {
        const bb = svg.getBBox();
        vx = bb.x; vy = bb.y; vw = bb.width || 100; vh = bb.height || 100;
      }
    }
    // Drawings that fit keep their size (an exported animation comes back exactly where it was);
    // bigger ones are scaled down to fit.
    const fit = vw <= artW + 1e-6 && vh <= artH + 1e-6 ? 1 : Math.min((artW * 0.8) / vw, (artH * 0.8) / vh);
    const offX = (artW - vw * fit) / 2;
    const offY = (artH - vh * fit) / 2;

    const convert = (el: Element, inherited: Inherited, index: number): SceneNode | null => {
      const tag = el.localName;
      if (!SUPPORTED.has(tag)) {
        if (!['defs', 'style', 'title', 'desc', 'metadata', 'sodipodi:namedview', 'mpath', 'mask', 'filter'].includes(el.nodeName) && !SMIL.has(tag)) skipped.add(tag);
        return null;
      }
      const inh: Inherited = {
        fill: styleValue(el, 'fill', inherited.fill),
        stroke: styleValue(el, 'stroke', inherited.stroke),
        strokeWidth: styleValue(el, 'stroke-width', inherited.strokeWidth),
        cap: styleValue(el, 'stroke-linecap', inherited.cap),
        join: styleValue(el, 'stroke-linejoin', inherited.join),
        dash: styleValue(el, 'stroke-dasharray', inherited.dash),
        fillRule: styleValue(el, 'fill-rule', inherited.fillRule),
      };
      const opacity = parseFloat(styleValue(el, 'opacity', null) ?? '1');
      const base: BaseProps = defaultBase({
        fill: normalizeColor(inh.fill, '#000000'),
        stroke: normalizeColor(inh.stroke, 'none'),
        strokeWidth: parseFloat(inh.strokeWidth ?? '1') || 1,
        opacity: Number.isFinite(opacity) ? opacity : 1,
      });
      const geom: Geometry = {};
      const transform = el.getAttribute('transform');
      if (transform) geom.transform = transform;
      let type: NodeType;
      let children: SceneNode[] | undefined;

      switch (tag) {
        case 'g':
          type = 'group';
          children = [];
          Array.from(el.children).forEach((c, i) => {
            const child = convert(c, inh, i);
            if (child) children!.push(child);
          });
          if (children.length === 0) return null;
          break;
        case 'path':
          type = 'path';
          geom.d = el.getAttribute('d') ?? '';
          // Holes by even-odd (icon sets, Figma, Illustrator): rings turned so nonzero draws the same.
          if (inh.fillRule?.trim() === 'evenodd') geom.d = evenOddAsNonzero(geom.d);
          break;
        case 'rect':
          type = 'rect';
          Object.assign(geom, { x: num(el, 'x'), y: num(el, 'y'), width: num(el, 'width'), height: num(el, 'height'), rx: num(el, 'rx', num(el, 'ry')), ry: num(el, 'ry', num(el, 'rx')) });
          break;
        case 'circle':
          type = 'ellipse';
          Object.assign(geom, { cx: num(el, 'cx'), cy: num(el, 'cy'), rx: num(el, 'r'), ry: num(el, 'r') });
          break;
        case 'ellipse':
          type = 'ellipse';
          Object.assign(geom, { cx: num(el, 'cx'), cy: num(el, 'cy'), rx: num(el, 'rx'), ry: num(el, 'ry') });
          break;
        case 'line':
          type = 'path';
          geom.d = `M${num(el, 'x1')} ${num(el, 'y1')} L${num(el, 'x2')} ${num(el, 'y2')}`;
          break;
        case 'polyline':
        case 'polygon':
          type = 'path';
          geom.d = pointsToPath(el.getAttribute('points') ?? '', tag === 'polygon');
          break;
        case 'text':
          type = 'text';
          Object.assign(geom, {
            text: el.textContent ?? '',
            x: num(el, 'x'),
            y: num(el, 'y'),
            fontSize: parseFloat(styleValue(el, 'font-size', '16') ?? '16') || 16,
            fontFamily: styleValue(el, 'font-family', null) ?? undefined,
            textAnchor: (styleValue(el, 'text-anchor', null) as Geometry['textAnchor']) ?? undefined,
          });
          {
            const fw = parseFloat(styleValue(el, 'font-weight', null) ?? '');
            if (Number.isFinite(fw) && fw !== 400) geom.fontWeight = fw;
            else if (styleValue(el, 'font-weight', null) === 'bold') geom.fontWeight = 700;
            const ls = parseFloat(styleValue(el, 'letter-spacing', null) ?? '');
            if (Number.isFinite(ls) && ls !== 0) geom.letterSpacing = ls;
          }
          break;
        default:
          return null;
      }

      // Pivot = centre of the shape, in the coordinates its animation applies to.
      const anchor = { x: 0, y: 0 };
      try {
        const g = el as SVGGraphicsElement;
        const bb = g.getBBox();
        const parent = g.parentNode as SVGGraphicsElement;
        const own = g.getCTM();
        const par = parent?.getCTM?.();
        let pt = new DOMPoint(bb.x + bb.width / 2, bb.y + bb.height / 2);
        if (own && par) pt = pt.matrixTransform(par.inverse().multiply(own));
        anchor.x = pt.x;
        anchor.y = pt.y;
      } catch {
        /* measurement failed; pivot stays at 0,0 */
      }

      // A gradient fill (fill="url(#id)"): read as a menagori gradient in the shape's own coordinates.
      if (type !== 'group' && type !== 'text' && inh.fill && /^url\(/.test(inh.fill.trim())) {
        const g = readGradient(el, inh.fill);
        if (g) { base.fillGradient = formatGradient(g); base.fill = middleColor(g); }
      }
      const node: SceneNode = { id: newId(), ...niceName(el, tag === 'g' ? 'group' : tag, index, styled), type, base, anchor, geom, tracks: {}, children };
      // Stroke style (SVG's own defaults are flat ends and sharp corners).
      const dash = inh.dash;
      const unit = el.getAttribute('pathLength') === '1';
      if (type !== 'group') {
        const cap = (inh.cap ?? 'butt') as NonNullable<SceneNode['strokeStyle']>['cap'];
        const join = (inh.join === 'arcs' || inh.join === 'miter-clip' ? 'miter' : inh.join ?? 'miter') as NonNullable<SceneNode['strokeStyle']>['join'];
        node.strokeStyle = { cap, join };
        const dn = dash && dash !== 'none' ? dash.split(/[\s,]+/).filter(Boolean).map(parseFloat) : [];
        if (unit && dn.length === 2 && dn[1] === 1) {
          // Draw, as menagori exports it: a dash pattern on a unit-length path.
          if (dn[0] < 1) node.base.draw = dn[0];
        } else if (dn.length && dn.every((x) => Number.isFinite(x) && x >= 0) && dn.some((x) => x > 0)) {
          node.strokeStyle.dash = dn.length % 2 ? [...dn, ...dn] : dn;
        }
        const off = parseFloat(styleValue(el, 'stroke-dashoffset', null) ?? '');
        if (Number.isFinite(off) && off !== 0 && !unit) node.base.dashOffset = off;
      }
      readAnimations(el, node, { vx, vy, unit, dash, notes, pending });
      if (tag === 'text') readTextReveal(el, node, pending);
      return withMask(el, node, inh);
    };

    /**
     * mask="url(#id)": the mask's content becomes a mask layer next to this one (menagori masks
     * are siblings), both in a group so they stay together. menagori's own export (a colour
     * filter that turns the content white, or black on white for "outside") comes back exactly;
     * other masks are read by their shapes (grey or coloured parts count as solid).
     */
    const withMask = (el: Element, node: SceneNode, inh: Inherited): SceneNode => {
      const ref = el.getAttribute('mask') ?? /(?:^|;)\s*mask\s*:\s*url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(el.getAttribute('style') ?? '')?.[0] ?? null;
      const id = ref ? /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(ref)?.[1] : null;
      if (!id) return node;
      const mel = el.ownerDocument.getElementById(id);
      if (!mel || mel.localName !== 'mask') { skipped.add('mask'); return node; }
      if (mel.getAttribute('maskContentUnits') === 'objectBoundingBox') { notes.add('masks sized to the shape (objectBoundingBox)'); return node; }
      let invert = false;
      let parts = Array.from(mel.children);
      const big = (c: Element) => c.localName === 'rect' && num(c, 'width') >= 10000 && num(c, 'height') >= 10000;
      const white = (c: Element) => { const f = normalizeColor(styleValue(c, 'fill', null), '#000000'); return f === '#fff' || f === '#ffffff'; };
      const filterOf = (c: Element) => /kf-mask-(white|black)/.exec(c.getAttribute('filter') ?? '')?.[1];
      if (parts.length && big(parts[0]) && white(parts[0])) { invert = true; parts = parts.slice(1); }
      // menagori's own colour filter wrapper: its children are the mask layer.
      if (parts.length === 1 && filterOf(parts[0])) { invert = filterOf(parts[0]) === 'black'; parts = Array.from(parts[0].children); }
      else if (parts.some((c) => !white(c) && !(invert && normalizeColor(styleValue(c, 'fill', null), '#000000') === '#000000'))) notes.add('masks with grey or coloured parts (treated as solid)');
      const maskInh: Inherited = { ...inh, fill: invert ? '#000000' : '#ffffff', stroke: null };
      const content = parts.map((c, i) => convert(c, maskInh, i)).filter((n): n is SceneNode => !!n);
      if (!content.length) return node;
      const source: SceneNode = content.length === 1 ? content[0] : { id: newId(), name: 'mask', type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: content };
      // A mask the file didn't name (menagori's own are kfm-…, a made-up id) is just 'mask'.
      if (!source.named) source.name = 'mask';
      node.mask = { id: source.id, ...(invert ? { invert: true } : {}) };
      return { id: newId(), name: `${node.name} (masked)`, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [source, node] };
    };

    const kids: SceneNode[] = [];
    const rootInh: Inherited = {
      fill: styleValue(svg, 'fill', null),
      stroke: styleValue(svg, 'stroke', null),
      strokeWidth: styleValue(svg, 'stroke-width', null),
      cap: styleValue(svg, 'stroke-linecap', null),
      join: styleValue(svg, 'stroke-linejoin', null),
      dash: styleValue(svg, 'stroke-dasharray', null),
      fillRule: styleValue(svg, 'fill-rule', null),
    };
    Array.from(svg.children).forEach((c, i) => {
      const n = convert(c, rootInh, i);
      if (n) kids.push(n);
    });
    if (kids.length === 0) throw new Error('No shapes menagori can use were found in this SVG.');

    // Animations: one length for all (the longest one; loops repeat to fill it).
    let total = projectDuration;
    for (const pd of pending) {
      const end = animEnd(pd.desc);
      total = Math.max(total, Number.isFinite(end) ? end : pd.desc.delay + pd.desc.duration);
    }
    // Loops that go on forever: a length they all fit into whole times loops seamlessly
    // (1 s, 1.5 s and 2 s loops → 6 s), as long as that isn't much longer.
    const periods = pending.filter((pd) => !Number.isFinite(animEnd(pd.desc)) && pd.desc.delay === 0).map((pd) => Math.round(pd.desc.duration * 1000));
    if (periods.length) {
      const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
      const lcm = periods.reduce((a, b) => (a / gcd(a, b)) * b, periods[0]) / 1000;
      let whole = lcm;
      while (whole < total - 1e-6) whole += lcm;
      if (whole <= Math.max(total * 2, 10)) total = whole;
    }
    const animated = pending.length > 0;
    for (const pd of pending) pd.apply(total);
    const flat = kids.map(flatten);

    const group: SceneNode = {
      id: newId(),
      name: 'imported',
      type: 'group',
      base: defaultBase(),
      anchor: { x: artW / 2, y: artH / 2 },
      geom: { transform: `translate(${offX} ${offY}) scale(${fit}) translate(${-vx} ${-vy})` },
      tracks: {},
      children: flat,
    };
    return { node: group, skipped: [...skipped], duration: animated ? total : 0, notes: [...notes] };
  } finally {
    host.remove();
  }
}

export { SVG_NS };

// ---------------------------------------------------------------------------
// Animations

interface Pending { desc: AnimDesc; apply: (total: number) => void }

interface ReadCtx { vx: number; vy: number; unit: boolean; dash: string | null; notes: Set<string>; pending: Pending[] }

const POSE_PROPS: (keyof Pose)[] = ['x', 'y', 'rotation', 'scale'];
const POSE_DEFAULT: Pose = { x: 0, y: 0, rotation: 0, scale: 1 };

/** Queues tracks for a property from an animation description (values already menagori values). */
function queue(ctx: ReadCtx, node: SceneNode, prop: PropName, desc: AnimDesc, after?: (keys: Keyframe[]) => void) {
  ctx.pending.push({
    desc,
    apply: (total) => {
      const keys = toKeys(expandAnim(desc, total, prop));
      if (!keys.length) return;
      // A property that never changes is just a value.
      if (keys.every((k) => JSON.stringify(k.value) === JSON.stringify(keys[0].value))) {
        if (prop === 'shape') node.geom.points = (keys[0].value as ShapeValue).points;
        else if (prop === 'pathData') node.geom.d = keys[0].value as string;
        else (node.base as unknown as Record<string, unknown>)[prop] = keys[0].value;
        return;
      }
      if (prop === 'pathData' && !node.geom.d) {
        // Played as path data: the layer stays a raw path.
        node.geom.d = keys[0].value as string;
        delete node.geom.points; delete node.geom.closed;
      }
      // Imported morphs blend point by point, as SVG plays them.
      if (prop === 'shape') {
        const n0 = (keys[0].value as { points: unknown[] }).points.length;
        if (keys.every((k) => (k.value as { points: unknown[] }).points.length === n0)) keys.forEach((k) => { k.morphByIndex = true; });
      }
      node.tracks[prop] = keys;
      after?.(keys);
    },
  });
}

/** CSS and SMIL animations of one element → tracks on its layer. */
function readAnimations(el: Element, node: SceneNode, ctx: ReadCtx) {
  const isShape = node.type !== 'group';
  // ----- CSS (through the browser's animation API) -----
  const anims = (el as Element & { getAnimations?: () => Animation[] }).getAnimations?.() ?? [];
  for (const an of anims) {
    const eff = an.effect as KeyframeEffect | null;
    if (!eff || (eff as KeyframeEffect).target !== el) continue;
    const tm = eff.getTiming();
    const timing = { delay: (Number(tm.delay) || 0) / 1000, duration: (Number(tm.duration) || 0) / 1000, iterations: tm.iterations == null ? 1 : Number(tm.iterations), direction: (tm.direction ?? 'normal') as AnimDesc['direction'] };
    if (!(timing.duration > 0)) continue;
    if (tm.easing && tm.easing !== 'linear') ctx.notes.add('an easing over a whole animation (each stretch keeps its own)');
    const kfs = eff.getKeyframes() as (ComputedKeyframe & Record<string, unknown>)[];
    const props = new Set<string>();
    kfs.forEach((k) => Object.keys(k).forEach((p) => { if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) props.add(p); }));
    const frameList = (read: (v: string) => PropValue | null, prop: string, underlying: PropValue): Frame[] | null => {
      const fr: Frame[] = [];
      for (const k of kfs) {
        if (k[prop] == null) continue;
        const v = read(String(k[prop]));
        if (v == null) return null;
        const e = cssEase(k.easing);
        if (!e.exact) ctx.notes.add('stepped easing (shown as holds)');
        fr.push({ offset: Number(k.computedOffset ?? k.offset ?? 0), value: v, ease: e.ease });
      }
      if (!fr.length) return null;
      if (fr[0].offset > 0) fr.unshift({ offset: 0, value: underlying, ease: { easing: 'linear' } });
      if (fr[fr.length - 1].offset < 1) fr.push({ offset: 1, value: underlying, ease: { easing: 'linear' } });
      return fr;
    };
    for (const prop of props) {
      if (prop === 'transform' || prop === 'translate' || prop === 'rotate' || prop === 'scale') {
        const toFns = (v: string) => prop === 'transform' ? parseTransformList(v) : prop === 'translate' ? parseTransformList(`translate(${v.split(/\s+/).join(',')})`) : prop === 'rotate' ? parseTransformList(`rotate(${v})`) : parseTransformList(`scale(${v.split(/\s+/).join(',')})`);
        const poses: { offset: number; pose: Pose; ease: Ease }[] = [];
        let ok = true;
        for (const k of kfs) {
          if (k[prop] == null) continue;
          const fns = toFns(String(k[prop]));
          const pose = fns && poseOf(fns);
          if (!pose) { ok = false; break; }
          poses.push({ offset: Number(k.computedOffset ?? k.offset ?? 0), pose, ease: cssEase(k.easing).ease });
        }
        if (!ok || !poses.length) { ctx.notes.add('stretching, skewing or mirroring (not animatable in menagori)'); continue; }
        if (poses[0].offset > 0) poses.unshift({ offset: 0, pose: POSE_DEFAULT, ease: { easing: 'linear' } });
        if (poses[poses.length - 1].offset < 1) poses.push({ offset: 1, pose: POSE_DEFAULT, ease: { easing: 'linear' } });
        // The transform replaces the static one; the pivot is where CSS turns and scales around.
        delete node.geom.transform;
        if (poses.some((q) => q.pose.rotation !== 0 || q.pose.scale !== 1)) node.anchor = cssOrigin(el, ctx);
        for (const pp of POSE_PROPS) {
          queue(ctx, node, pp, { ...timing, frames: poses.map((q) => ({ offset: q.offset, value: q.pose[pp], ease: q.ease })) });
        }
        continue;
      }
      const map: Record<string, { to: PropName; read: (v: string) => PropValue | null; under: PropValue } | undefined> = {
        opacity: { to: 'opacity', read: (v) => parseFloat(v), under: node.base.opacity },
        fill: isShape ? { to: 'fill', read: colorValue, under: node.base.fill } : undefined,
        stroke: isShape ? { to: 'stroke', read: colorValue, under: node.base.stroke } : undefined,
        strokeWidth: isShape ? { to: 'strokeWidth', read: length, under: node.base.strokeWidth } : undefined,
        fillOpacity: isShape ? { to: 'fillOpacity', read: (v) => parseFloat(v), under: node.base.fillOpacity } : undefined,
        strokeDashoffset: isShape ? (drawStyle(ctx) ? { to: 'draw', read: (v) => 1 - length(v), under: node.base.draw } : { to: 'dashOffset', read: length, under: 0 }) : undefined,
        d: node.type === 'path' ? { to: 'shape', read: (v) => shapeFromD(v), under: null as unknown as PropValue } : undefined,
      };
      const m = map[prop];
      if (!m) { ctx.notes.add(isShape ? `animated ${prop}` : `colours animated on a group (${prop})`); continue; }
      const own = m.to === 'shape' && node.geom.d ? shapeFromD(node.geom.d) : null;
      if (m.to === 'shape') m.under = own ?? m.under;
      let fr = frameList(m.read, prop, m.under);
      let to = m.to;
      if (fr && m.to === 'shape' && own) { node.geom.points = own.points; node.geom.closed = own.closed; delete node.geom.d; }
      if (!fr && m.to === 'shape') {
        // Several parts (or anything the point editor can't hold): keep the path data itself.
        fr = frameList((v) => rawD(v), prop, node.geom.d ?? '');
        to = 'pathData';
      }
      if (!fr) { ctx.notes.add(`animated ${prop}`); continue; }
      queue(ctx, node, to, { ...timing, frames: fr });
    }
  }
  // ----- SMIL (animation elements inside this one) -----
  for (const child of Array.from(el.children)) {
    if (!SMIL.has(child.localName)) continue;
    const href = child.getAttribute('href') ?? child.getAttribute('xlink:href');
    if (href) { ctx.notes.add('animations that point at other elements'); continue; }
    readSmil(child, el, node, ctx);
  }
}

/** menagori's draw-on: a unit-length path with a "1 1" dash. */
const drawStyle = (ctx: ReadCtx) => ctx.unit && !!ctx.dash && /^1[\s,]+1$/.test(ctx.dash.trim());

/** Where CSS turns and scales this element around, in its own coordinates. */
function cssOrigin(el: Element, ctx: ReadCtx): { x: number; y: number } {
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const [ox, oy] = cs.transformOrigin.split(/\s+/).map(parseFloat);
  let bx = ctx.vx, by = ctx.vy;
  if (cs.transformBox === 'fill-box') {
    try { const bb = (el as SVGGraphicsElement).getBBox(); bx = bb.x; by = bb.y; } catch { /* keep */ }
  }
  return { x: (ox || 0) + bx, y: (oy || 0) + by };
}

function readSmil(a: Element, el: Element, node: SceneNode, ctx: ReadCtx) {
  const tag = a.localName;
  const attr = (n: string) => a.getAttribute(n);
  const isShape = node.type !== 'group';
  if (tag === 'animateMotion') return readMotion(a, node, ctx);
  const name = attr('attributeName') ?? '';
  const under = (n: string) => styleValueOf(el, n);
  const r = smilDesc(attr, tag === 'set' ? attr('to') : under(name));
  if ('skip' in r) { ctx.notes.add(r.skip); return; }
  let values = r.values;
  let times = r.times, eases = r.eases;
  if (tag === 'set') { values = [attr('to') ?? '', attr('to') ?? '']; times = [0, 1]; eases = [{ easing: 'hold' }, { easing: 'hold' }]; }
  if (attr('additive') === 'sum' && tag !== 'animateTransform') ctx.notes.add('adding animations ("additive")');
  const frames = <T extends PropValue>(read: (v: string) => T | null): Frame[] | null => {
    const out: Frame[] = [];
    for (let i = 0; i < values.length; i++) { const v = read(values[i]); if (v == null) return null; out.push({ offset: times[i], value: v, ease: eases[i] }); }
    return out;
  };
  const desc = (fr: Frame[]): AnimDesc => ({ ...r.desc, frames: fr });
  if (tag === 'animateTransform') {
    const type = attr('type') ?? 'translate';
    if (attr('additive') !== 'sum') delete node.geom.transform;
    else if (node.geom.transform) ctx.notes.add('a transform animation added on top of a fixed one (approximate)');
    const nums = (v: string) => v.split(/[\s,]+/).filter(Boolean).map(Number);
    if (type === 'translate') {
      const fx = frames((v) => nums(v)[0] ?? 0), fy = frames((v) => nums(v)[1] ?? 0);
      if (fx && fy) { queue(ctx, node, 'x', desc(fx)); queue(ctx, node, 'y', desc(fy)); }
    } else if (type === 'rotate') {
      const fr = frames((v) => nums(v)[0] ?? 0);
      const c = nums(values[0]);
      node.anchor = { x: c[1] ?? 0, y: c[2] ?? 0 };
      if (values.some((v) => { const q = nums(v); return (q[1] ?? 0) !== (c[1] ?? 0) || (q[2] ?? 0) !== (c[2] ?? 0); })) ctx.notes.add('turning around a moving point');
      if (fr) queue(ctx, node, 'rotation', desc(fr));
    } else if (type === 'scale') {
      if (values.some((v) => { const q = nums(v); return q[1] != null && q[1] !== q[0]; })) { ctx.notes.add('stretching (uneven scale)'); return; }
      node.anchor = { x: 0, y: 0 };
      const fr = frames((v) => nums(v)[0] ?? 1);
      if (fr) queue(ctx, node, 'scale', desc(fr));
    } else ctx.notes.add(`animated ${type}`);
    return;
  }
  const simple: Record<string, { to: PropName; read: (v: string) => PropValue | null } | undefined> = {
    opacity: { to: 'opacity', read: (v) => parseFloat(v) },
    fill: isShape ? { to: 'fill', read: colorValue } : undefined,
    stroke: isShape ? { to: 'stroke', read: colorValue } : undefined,
    'stroke-width': isShape ? { to: 'strokeWidth', read: length } : undefined,
    'fill-opacity': isShape ? { to: 'fillOpacity', read: (v) => parseFloat(v) } : undefined,
    'stroke-dashoffset': isShape ? (drawStyle(ctx) ? { to: 'draw', read: (v) => 1 - length(v) } : { to: 'dashOffset', read: length }) : undefined,
    d: node.type === 'path' ? { to: 'shape', read: (v) => shapeFromD(v) } : undefined,
  };
  const m = simple[name];
  if (m) {
    const fr = frames(m.read);
    if (fr && m.to === 'shape' && node.geom.d) { const own = shapeFromD(node.geom.d); if (own) { node.geom.points = own.points; node.geom.closed = own.closed; delete node.geom.d; } }
    if (fr) queue(ctx, node, m.to, desc(fr));
    else if (m.to === 'shape') { const raw = frames((v) => rawD(v)); if (raw) queue(ctx, node, 'pathData', desc(raw)); else ctx.notes.add(`animated ${name}`); }
    else ctx.notes.add(`animated ${name}`);
    return;
  }
  // Size of rectangles and ellipses (their position attributes follow; the pivot is fitted to them).
  const size: Record<string, PropName[]> = node.type === 'rect' ? { width: ['width'], height: ['height'] } : node.type === 'ellipse' ? { rx: ['width'], ry: ['height'], r: ['width', 'height'] } : {};
  if (size[name]) {
    const k = node.type === 'ellipse' ? 2 : 1;
    const fr = frames((v) => parseFloat(v) * k);
    if (fr) for (const p of size[name]) queue(ctx, node, p, desc(fr), () => fitSizePivot(node));
    return;
  }
  if (['x', 'y', 'cx', 'cy'].includes(name) && (node.type === 'rect' || node.type === 'ellipse')) {
    // Read together with the size (menagori grows sizes around the pivot); a move on its own is a position.
    const fr = frames((v) => parseFloat(v));
    if (!fr) return;
    const axis: 'x' | 'y' = name === 'x' || name === 'cx' ? 'x' : 'y';
    const sized = Array.from(el.children).some((c) => c.localName === 'animate' && ['width', 'height', 'rx', 'ry', 'r'].includes(c.getAttribute('attributeName') ?? '') && ((axis === 'x') === ['width', 'rx', 'r'].includes(c.getAttribute('attributeName') ?? '')));
    if (sized) { (node as SceneNode & { _posFrames?: Record<string, Frame[]> })._posFrames = { ...((node as SceneNode & { _posFrames?: Record<string, Frame[]> })._posFrames ?? {}), [axis]: fr }; return; }
    const base = axis === 'x' ? (node.type === 'rect' ? node.geom.x ?? 0 : node.geom.cx ?? 0) : (node.type === 'rect' ? node.geom.y ?? 0 : node.geom.cy ?? 0);
    queue(ctx, node, axis, desc(fr.map((f) => ({ ...f, value: (f.value as number) - base }))));
    return;
  }
  ctx.notes.add(`animated ${name || tag}`);
}

/** Rectangles / ellipses whose size animates with their position: put the pivot where they grow from. */
function fitSizePivot(node: SceneNode) {
  const pf = (node as SceneNode & { _posFrames?: Record<string, Frame[]> })._posFrames;
  if (!pf) return;
  for (const axis of ['x', 'y'] as const) {
    const pos = pf[axis];
    const sizes = node.tracks[axis === 'x' ? 'width' : 'height'];
    if (!pos || !sizes || pos.length < 2) continue;
    // Corner (rect) or centre (ellipse) against size: pos = pivot − f·size (+ size/2 for the centre).
    const half = node.type === 'ellipse' ? 0.5 : 0;
    const n = Math.min(pos.length, sizes.length);
    const s0 = sizes[0].value as number, s1 = sizes[n - 1].value as number;
    const p0 = (pos[0].value as number) - half * s0, p1 = (pos[n - 1].value as number) - half * s1;
    if (Math.abs(s1 - s0) < 1e-9) continue;
    const f = -(p1 - p0) / (s1 - s0);
    const pivot = p0 + f * s0;
    node.anchor = { ...node.anchor, [axis]: pivot };
  }
  delete (node as SceneNode & { _posFrames?: unknown })._posFrames;
}

/** <animateMotion>: the path's points become position keys with motion path curves. */
function readMotion(a: Element, node: SceneNode, ctx: ReadCtx) {
  const attr = (n: string) => a.getAttribute(n);
  let d = attr('path');
  const mp = a.querySelector('mpath');
  if (!d && mp) {
    const id = (mp.getAttribute('href') ?? mp.getAttribute('xlink:href') ?? '').replace(/^#/, '');
    d = a.ownerDocument.getElementById(id)?.getAttribute('d') ?? null;
  }
  if (!d) { ctx.notes.add('motion without a path'); return; }
  const parsed = parsePathData(d);
  if (!parsed || parsed.points.length < 2) { ctx.notes.add('motion along paths with several parts'); return; }
  const pts = parsed.points;
  const r = smilDesc((n) => (n === 'values' ? '0;1' : attr(n)), null);
  if ('skip' in r) { ctx.notes.add(r.skip); return; }
  // Length of each stretch, and where each point is along the path (0–1).
  const lens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const c = segmentCubic(pts, i);
    let L = 0, prev = c[0];
    for (let k = 1; k <= 48; k++) {
      const t = k / 48, u = 1 - t;
      const q = { x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x, y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y };
      L += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q;
    }
    lens.push(L);
  }
  const total = lens.reduce((x, y) => x + y, 0) || 1;
  const at: number[] = [0];
  lens.forEach((L) => at.push(at[at.length - 1] + L / total));
  // Times of the points: from keyPoints / keyTimes when they mark the points, otherwise even speed.
  const kp = attr('keyPoints')?.split(';').map(Number) ?? [];
  const kt = attr('keyTimes')?.split(';').map(Number) ?? [];
  const ks = attr('keySplines')?.split(';').map((x) => x.trim()) ?? [];
  const calc = attr('calcMode') ?? 'paced';
  const frames: Frame[] = [];
  if (kp.length && kp.length === kt.length) {
    // Each point's time: where keyPoints passes it (exact when keyPoints marks the points, as menagori exports).
    for (let i = 0; i < at.length; i++) {
      let j = kp.findIndex((v) => Math.abs(v - at[i]) < 1e-3);
      let time: number;
      if (j >= 0) time = kt[j];
      else {
        j = kp.findIndex((v, q) => q < kp.length - 1 && v <= at[i] && kp[q + 1] >= at[i]);
        if (j < 0) continue;
        ctx.notes.add('motion timing between path points (approximate)');
        time = kt[j] + ((at[i] - kp[j]) / ((kp[j + 1] - kp[j]) || 1)) * (kt[j + 1] - kt[j]);
      }
      const e = calc === 'spline' && j >= 0 && ks[j] ? cssEase(ks[j]).ease : { easing: 'linear' as const };
      frames.push({ offset: time, value: i, ease: e });
    }
    // Holds before / after (keyPoints repeating 0 or 1 at the ends).
    frames.sort((p, q) => p.offset - q.offset);
  } else {
    if (calc !== 'paced' && calc !== 'linear') ctx.notes.add('motion timing (read as even speed)');
    at.forEach((f, i) => frames.push({ offset: f, value: i, ease: { easing: 'linear' } }));
  }
  // Turning along the path happens around the element's own origin.
  if (attr('rotate') === 'auto' || attr('rotate') === 'auto-reverse') { node.autoOrient = true; node.anchor = { x: 0, y: 0 }; }
  if (attr('rotate') === 'auto-reverse') ctx.notes.add('turning backwards along the path');
  const desc: AnimDesc = { ...r.desc, frames };
  ctx.pending.push({
    desc,
    apply: (totalT) => {
      const list = expandAnim(desc, totalT, 'opacity').filter((k) => Number.isInteger(k.value as number));
      if (!list.length) return;
      const keys = toKeys(list);
      const xs: Keyframe[] = [], ys: Keyframe[] = [];
      keys.forEach((k) => {
        const i = k.value as number;
        const p = pts[i];
        const xk: Keyframe = { ...k, id: newId(), value: p.x };
        // Motion path curves: handles relative to the point (out towards the next, in from the previous).
        if (p.out && i < pts.length - 1) xk.pathOut = { x: p.out.x - p.x, y: p.out.y - p.y };
        if (p.in && i > 0) xk.pathIn = { x: p.in.x - p.x, y: p.in.y - p.y };
        xs.push(xk);
        ys.push({ ...k, id: newId(), value: p.y });
      });
      // A curve belongs to the stretch between two neighbouring points of the path.
      for (let q = 0; q < xs.length; q++) {
        const i = keys[q].value as number;
        const next = keys[q + 1]?.value as number | undefined;
        if (next !== i + 1) delete xs[q].pathOut;
        const prev = keys[q - 1]?.value as number | undefined;
        if (prev !== i - 1) delete xs[q].pathIn;
      }
      node.tracks.x = xs;
      node.tracks.y = ys;
    },
  });
}

function styleValueOf(el: Element, name: string): string | null {
  return styleValue(el, name, null);
}

// ---------------------------------------------------------------------------
// Tidy up: the exporter (and many tools) wrap a shape in one group per animated part. A group
// with a single layer inside is folded into that layer when that changes nothing.

const isPlain = (n: SceneNode) => !n.geom.transform && !n.tracks.x?.length && !n.tracks.y?.length && !n.tracks.rotation?.length && !n.tracks.scale?.length && !n.autoOrient && n.base.x === 0 && n.base.y === 0 && n.base.rotation === 0 && n.base.scale === 1;
const TRANSFORM_PROPS: PropName[] = ['x', 'y', 'rotation', 'scale'];

function flatten(n: SceneNode): SceneNode {
  if (!n.children) return n;
  n.children = n.children.map(flatten);
  if (n.type !== 'group' || n.children.length !== 1) return n;
  const c = n.children[0];
  // A mask stays on the layer that is folded in (if it has none of its own).
  if (n.mask && c.mask) return n;
  const groupOnlyOpacity = !n.tracks.opacity?.length && n.base.opacity === 1;
  const childOpacityFree = !c.tracks.opacity?.length && c.base.opacity === 1;
  // Opacity: only one of the two may have it.
  if (!groupOnlyOpacity && !childOpacityFree) return n;
  if (isPlain(c)) {
    // The group's move / turn / scale go onto the layer (with the group's pivot).
    for (const p of TRANSFORM_PROPS) {
      if (n.tracks[p]?.length) c.tracks[p] = n.tracks[p];
      (c.base as unknown as Record<string, unknown>)[p] = n.base[p];
    }
    if (n.geom.transform) c.geom = { ...c.geom, transform: n.geom.transform };
    if (n.autoOrient) c.autoOrient = true;
    c.anchor = n.anchor;
  } else if (isPlain(n)) {
    // Nothing on the group but (maybe) opacity: it goes onto the layer.
  } else if (!n.geom.transform && !c.geom.transform && TRANSFORM_PROPS.every((p) => !(n.tracks[p]?.length && c.tracks[p]?.length)) &&
    !n.tracks.rotation?.length && !n.tracks.scale?.length && n.base.rotation === 0 && n.base.scale === 1 && !n.autoOrient &&
    !c.tracks.x?.length && !c.tracks.y?.length && c.base.x === 0 && c.base.y === 0) {
    // Group moves, layer turns / scales around its own pivot: translate · (T(a) R S T(−a)) is one menagori transform.
    if (n.tracks.x?.length) c.tracks.x = n.tracks.x;
    if (n.tracks.y?.length) c.tracks.y = n.tracks.y;
    c.base.x = n.base.x; c.base.y = n.base.y;
  } else return n;
  if (!groupOnlyOpacity) { if (n.tracks.opacity?.length) c.tracks.opacity = n.tracks.opacity; c.base.opacity = n.base.opacity; }
  if (n.mask) c.mask = n.mask;
  // Keep the group's id: a mask may point at it.
  c.id = n.id;
  // The group's name when the layer has none of its own (a named group round one shape:
  // Illustrator, Inkscape; or a group menagori called 'mask'), unless the group's is made up too.
  if (!c.named && (n.named || !/^group-\d+$/.test(n.name))) {
    // A masked pair (mask + masked layer, made on import) inside a named group: menagori's export
    // puts a masked layer's name round both, so the name belongs to the masked layer.
    const body = c.children?.length === 2 && c.children[1].mask?.id === c.children[0].id ? c.children[1] : null;
    if (n.named && body && !body.named) {
      body.name = n.name; body.named = true;
      c.name = `${n.name} (masked)`;
    } else {
      c.name = n.name;
      if (n.named) c.named = true;
    }
  }
  return c;
}

/**
 * Letters that appear one by one (each <tspan> switching its opacity on, as menagori exports a
 * text reveal) → a Text reveal animation.
 */
function readTextReveal(el: Element, node: SceneNode, pending: Pending[]) {
  const spans = Array.from(el.children).filter((c) => c.localName === 'tspan');
  if (spans.length < 2) return;
  const on: number[] = [], start: number[] = [];
  let duration = 0, iterations = 1, fade = false;
  for (const sp of spans) {
    const an = (sp as Element & { getAnimations?: () => Animation[] }).getAnimations?.()[0];
    const eff = an?.effect as KeyframeEffect | undefined;
    if (!eff) return;
    const tm = eff.getTiming();
    duration = (Number(tm.duration) || 0) / 1000;
    iterations = tm.iterations == null ? 1 : Number(tm.iterations);
    if (!(duration > 0)) return;
    const kfs = eff.getKeyframes().map((k) => ({ t: Number(k.computedOffset ?? k.offset ?? 0) * duration, a: parseFloat(String(k.fillOpacity ?? k.opacity ?? '0')) }));
    if (kfs.some((k) => k.a > 0.001 && k.a < 0.999)) fade = true;
    const full = kfs.find((k) => k.a >= 0.999);
    const first = kfs.find((k) => k.a > 0.001);
    if (!full || !first) return;
    on.push(full.t);
    // The last moment it was still hidden (fading starts after it).
    const before = [...kfs].reverse().find((k) => k.t < first.t && k.a <= 0.001);
    start.push(before ? before.t : first.t);
  }
  const n = on.length;
  // Typewriter: letter i shows once reveal reaches (i + 1) / n. Fade: it is fully there at
  // (i + 1) / (n + 1.5) and starts at i / (n + 1.5) (menagori's two reveal styles).
  const D = fade ? n + 1.5 : n;
  // Letters switch on between two frames: put the key a hair before the frame that shows them.
  const frames: Frame[] = [];
  const first = fade ? start[0] : on[0] - 0.001;
  if (first > 0) frames.push({ offset: 0, value: 0, ease: { easing: 'hold' } });
  if (fade) frames.push({ offset: start[0] / duration, value: 0, ease: { easing: 'linear' } });
  on.forEach((t, i) => frames.push({ offset: (fade ? t : t - 0.001) / duration, value: (i + 1) / D, ease: { easing: fade ? 'linear' : 'hold' } }));
  if (fade) frames.push({ offset: Math.min(1, (on[n - 1] + (on[n - 1] - start[n - 1]) * 1.5) / duration), value: 1, ease: { easing: 'linear' } });
  frames.sort((a, b) => a.offset - b.offset);
  node.base.reveal = 0;
  if (fade) node.geom.revealMode = 'fade';
  const desc: AnimDesc = { delay: 0, duration, iterations, direction: 'normal', frames };
  pending.push({ desc, apply: (total) => { const keys = toKeys(expandAnim(desc, total, 'reveal')); if (keys.length) node.tracks.reveal = keys; } });
}

// ---------- Gradients ----------

/** The gradient element a paint like url(#id) points at, in the same SVG. */
function paintTarget(el: Element, paint: string): Element | null {
  const m = /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(paint);
  if (!m) return null;
  const root = el.closest('svg') ?? el.ownerDocument;
  return root?.querySelector(`[id="${m[1].replace(/"/g, '')}"]`) ?? null;
}

/** An attribute of a gradient, or of the gradients it inherits from (href). */
function gradAttr(g: Element, name: string): string | null {
  for (let e: Element | null = g, i = 0; e && i < 8; i++) {
    const v = e.getAttribute(name);
    if (v != null) return v;
    const href: string | null = e.getAttribute('href') ?? e.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    e = href ? paintTarget(e, `url(${href})`) : null;
  }
  return null;
}

/** The stops of a gradient (its own, or inherited through href). */
function gradStops(g: Element): GradientStop[] {
  for (let e: Element | null = g, i = 0; e && i < 8; i++) {
    const stops = Array.from(e.children).filter((c) => c.localName === 'stop');
    if (stops.length) {
      let last = 0;
      return stops.map((st) => {
        const raw = st.getAttribute('offset') ?? '0';
        const at = Math.max(last, Math.max(0, Math.min(1, raw.trim().endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw) || 0)));
        last = at;
        const color = normalizeColor(styleValue(st, 'stop-color', null), '#000000');
        const op = parseFloat(styleValue(st, 'stop-opacity', null) ?? '1');
        return { at, color: color === 'none' ? '#000000' : color.slice(0, 7), opacity: Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1 };
      });
    }
    const href: string | null = e.getAttribute('href') ?? e.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    e = href ? paintTarget(e, `url(${href})`) : null;
  }
  return [];
}

/**
 * fill="url(#…)" pointing at a linear or radial gradient → a menagori gradient in the shape's own
 * coordinates (objectBoundingBox fractions placed on its box; gradientTransform applied to the
 * points, so a squashed radial gradient comes in round). Null for anything else (patterns).
 */
function readGradient(el: Element, paint: string): Gradient | null {
  const ge = paintTarget(el, paint);
  if (!ge || (ge.localName !== 'linearGradient' && ge.localName !== 'radialGradient')) return null;
  const stops = gradStops(ge);
  if (!stops.length) return null;
  if (stops.length === 1) stops.push({ ...stops[0], at: 1 });
  const bbox = (() => { try { return (el as SVGGraphicsElement).getBBox(); } catch { return null; } })();
  const box = (gradAttr(ge, 'gradientUnits') ?? 'objectBoundingBox') === 'objectBoundingBox' ? bbox : null;
  const len = (v: string | null, def: number, axis: 'x' | 'y' | 'r') => {
    let f = def;
    if (v != null) f = v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
    if (!Number.isFinite(f)) f = def;
    if (!box) return v != null && v.trim().endsWith('%') ? f * (axis === 'y' ? (bbox?.height ?? 100) : (bbox?.width ?? 100)) : f;
    return axis === 'x' ? box.x + f * box.width : axis === 'y' ? box.y + f * box.height : f * Math.max(box.width, box.height);
  };
  const tf = gradAttr(ge, 'gradientTransform');
  let m = new DOMMatrix();
  if (tf) { try { m = new DOMMatrix(tf.replace(/,/g, ' ').replace(/\s+/g, ' ')); } catch { /* unreadable: left out */ } }
  // Fractions of the box: the transform applies inside the box space (menagori points are absolute).
  const map = (x: number, y: number) => {
    if (box && tf) {
      const fx = (x - box.x) / (box.width || 1), fy = (y - box.y) / (box.height || 1);
      const q = new DOMPoint(fx, fy).matrixTransform(m);
      return { x: box.x + q.x * box.width, y: box.y + q.y * box.height };
    }
    const q = new DOMPoint(x, y).matrixTransform(m);
    return { x: q.x, y: q.y };
  };
  if (ge.localName === 'linearGradient') {
    const a = map(len(gradAttr(ge, 'x1'), 0, 'x'), len(gradAttr(ge, 'y1'), 0, 'y'));
    const b = map(len(gradAttr(ge, 'x2'), 1, 'x'), len(gradAttr(ge, 'y2'), 0, 'y'));
    return { kind: 'linear', a, b, stops };
  }
  const cx = len(gradAttr(ge, 'cx'), 0.5, 'x'), cy = len(gradAttr(ge, 'cy'), 0.5, 'y');
  const r = len(gradAttr(ge, 'r'), 0.5, 'r');
  return { kind: 'radial', a: map(cx, cy), b: map(cx + r, cy), stops };
}
