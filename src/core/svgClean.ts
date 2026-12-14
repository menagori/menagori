// Clean SVG: one moment of the project with every transform worked into the coordinates, the
// same group structure (a menagori group is a <g>, a layer's own wrappers go), nothing unused, no
// default attributes, short path data. Looks exactly the same as staticSvg. Where a transform
// can't be worked in exactly (a stroke under uneven scaling, turned or scaled text, blur and
// shadows under uneven scaling), that one element keeps a transform and the report counts it.
// See docs/rendering-and-export.md → Clean SVG.

import { IDENTITY, drawList, layerMatrix, mulMat } from './drawList';
import type { DrawItem, DrawLayer, DrawShape, DrawText, Mat2D } from './drawList';
import { arcCubics } from './flatten';
import { gradientId, gradientSvg } from './gradient';
import { MASK_FILTERS_SVG, maskedMarkup, usesMasks } from './masks';
import { drawnGeom } from './size';
import { strokeStyleAttrs } from './strokes';
import { blurFilterSvg, drawItemsSvg, paintGradient, pathD, pathDecimals, shadowFilterSvg } from './svgExport';
import type { SvgOptions } from './svgExport';
import { IdBook, explicitIds, layerName, nameMarkup, outerElement } from './svgNames';
import type { SvgNames } from './svgNames';
import type { Project, SceneNode, Vec } from './types';

const r3 = (v: number) => { const x = Number(v.toFixed(3)); return Object.is(x, -0) ? '0' : String(x); };
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (name: string, v: string | number | undefined | null) => (v == null || v === '' ? '' : ` ${name}="${esc(String(v))}"`);

// ---------- Matrices ----------

const apply = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const isIdentity = (m: Mat2D) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[4]) < 1e-9 && Math.abs(m[5]) < 1e-9;
const onlyMoves = (m: Mat2D) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9;
// The turn / scale part is multiplied by coordinates in the hundreds: 6 decimals keep it far below a pixel.
const r6 = (v: number) => { const x = Number(v.toFixed(6)); return Object.is(x, -0) ? '0' : String(x); };
const matrixAttr = (m: Mat2D) => `matrix(${m.map((v, i) => (i < 4 ? r6(v) : r3(v))).join(' ')})`;

/** Uniform scale (with any turn or a flip): returns the scale, or null when the matrix stretches one way more than another. */
function similarity(m: Mat2D): number | null {
  const [a, b, c, d] = m;
  const s = Math.sqrt(Math.abs(a * d - b * c));
  if (!(s > 1e-12)) return null;
  const tol = 1e-6 * Math.max(1, s);
  const keeps = Math.abs(a - d) < tol && Math.abs(b + c) < tol; // turn
  const flips = Math.abs(a + d) < tol && Math.abs(b - c) < tol; // turn and mirror
  return keeps || flips ? s : null;
}

// ---------- Path data through a matrix ----------

type Cmd = { c: 'M' | 'L' | 'C' | 'Q' | 'A' | 'Z'; v: number[] };

/** Path data → absolute commands through `m` (H/V become L, S/T become C/Q; arcs stay arcs under uniform scale, else become curves). */
export function transformPath(d: string, m: Mat2D): Cmd[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: Cmd[] = [];
  const sim = similarity(m);
  const turn = Math.atan2(m[1], m[0]) * 180 / Math.PI;
  const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
  let i = 0, cmd = '', cur: Vec = { x: 0, y: 0 }, start: Vec = { x: 0, y: 0 };
  let lastC: Vec | null = null, lastQ: Vec | null = null;
  const num = () => parseFloat(tokens[i++]);
  const flag = () => {
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1') && !t.includes('.')) { tokens[i] = t.slice(1); return t[0] === '1'; }
    i++;
    return t === '1' || parseFloat(t) === 1;
  };
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const pt = (rel: boolean): Vec => { const x = num(), y = num(); return rel ? { x: cur.x + x, y: cur.y + y } : { x, y }; };
  const T = (p: Vec): number[] => { const w = apply(m, p); return [w.x, w.y]; };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { out.push({ c: 'Z', v: [] }); cur = { ...start }; lastC = lastQ = null; continue; }
    if (!isNum()) { cmd = ''; continue; }
    switch (C) {
      case 'M': { cur = pt(rel); start = { ...cur }; out.push({ c: 'M', v: T(cur) }); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; break; }
      case 'L': { cur = pt(rel); out.push({ c: 'L', v: T(cur) }); lastC = lastQ = null; break; }
      case 'H': { const x = num(); cur = { x: rel ? cur.x + x : x, y: cur.y }; out.push({ c: 'L', v: T(cur) }); lastC = lastQ = null; break; }
      case 'V': { const y = num(); cur = { x: cur.x, y: rel ? cur.y + y : y }; out.push({ c: 'L', v: T(cur) }); lastC = lastQ = null; break; }
      case 'C': case 'S': {
        const b = C === 'C' ? pt(rel) : lastC ? { x: 2 * cur.x - lastC.x, y: 2 * cur.y - lastC.y } : { ...cur };
        const c = pt(rel), e = pt(rel);
        out.push({ c: 'C', v: [...T(b), ...T(c), ...T(e)] });
        lastC = c; lastQ = null; cur = e;
        break;
      }
      case 'Q': case 'T': {
        const q: Vec = C === 'Q' ? pt(rel) : lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : { ...cur };
        const e = pt(rel);
        out.push({ c: 'Q', v: [...T(q), ...T(e)] });
        lastQ = q; lastC = null; cur = e;
        break;
      }
      case 'A': {
        const rx = Math.abs(num()), ry = Math.abs(num()), rot = num(), large = flag(), sweep = flag();
        const e = pt(rel);
        if (sim != null) {
          const r = mirrored ? turn - rot : turn + rot;
          out.push({ c: 'A', v: [rx * sim, ry * sim, ((r % 360) + 360) % 360, large ? 1 : 0, (sweep !== mirrored) ? 1 : 0, ...T(e)] });
        } else {
          for (const k of arcCubics(cur, e, rx, ry, rot, large, sweep)) out.push({ c: 'C', v: [...T(k.b), ...T(k.c), ...T(k.d)] });
        }
        cur = e; lastC = lastQ = null;
        break;
      }
      default: i++;
    }
  }
  return out;
}

/** Commands as short path data: each command absolute or relative (whichever is shorter), repeated letters left out. */
export function writePath(cmds: Cmd[], dec: number): string {
  const f = 10 ** dec;
  const rd = (v: number) => Math.round(v * f) / f;
  const num = (v: number) => {
    const s = String(rd(v) === 0 ? 0 : rd(v));
    return s.replace(/^(-?)0\./, '$1.');
  };
  const join = (vals: string[]) => {
    let s = '';
    for (const v of vals) {
      if (!s) { s = v; continue; }
      const prev = s.slice(s.lastIndexOf(' ') + 1);
      s += v[0] === '-' || (v[0] === '.' && /\.\d*$/.test(prev)) ? v : ` ${v}`;
    }
    return s;
  };
  let out = '', last = '';
  let cur = { x: 0, y: 0 }, start = { x: 0, y: 0 };
  for (const k of cmds) {
    if (k.c === 'Z') { out += 'z'; last = 'z'; cur = { ...start }; continue; }
    const v = k.c === 'A' ? [k.v[0], k.v[1], k.v[2], k.v[3], k.v[4], rd(k.v[5]), rd(k.v[6])] : k.v.map(rd);
    const end = { x: v[v.length - 2], y: v[v.length - 1] };
    let abs: string[], rel: string[], A: string, R: string;
    if (k.c === 'L' && Math.abs(end.y - cur.y) < 0.5 / f) { A = 'H'; R = 'h'; abs = [num(end.x)]; rel = [num(end.x - cur.x)]; }
    else if (k.c === 'L' && Math.abs(end.x - cur.x) < 0.5 / f) { A = 'V'; R = 'v'; abs = [num(end.y)]; rel = [num(end.y - cur.y)]; }
    else if (k.c === 'A') {
      const head = [num(v[0]), num(v[1]), num(v[2]), String(v[3]), String(v[4])];
      A = 'A'; R = 'a'; abs = [...head, num(end.x), num(end.y)]; rel = [...head, num(end.x - cur.x), num(end.y - cur.y)];
    } else {
      A = k.c; R = k.c.toLowerCase();
      abs = v.map(num);
      rel = v.map((x, j) => num(x - (j % 2 ? cur.y : cur.x)));
    }
    // After a move, the letter of a line is implied (M → L, m → l).
    const implied = (letter: string) => letter === last || (last === 'M' && letter === 'L') || (last === 'm' && letter === 'l');
    const a = (implied(A) ? (/[\d.]$/.test(out) && !abs.join('').startsWith('-') ? ' ' : '') : A) + join(abs);
    const r = k.c === 'M' && !out ? null : (implied(R) ? (/[\d.]$/.test(out) && !rel.join('').startsWith('-') ? ' ' : '') : R) + join(rel);
    const useRel = r != null && r.length < a.length;
    out += useRel ? r : a;
    last = useRel ? R : A;
    if (k.c === 'M') { start = { ...end }; last = useRel ? 'm' : 'M'; }
    cur = end;
  }
  return out;
}

// ---------- Shapes ----------

/** A rectangle or ellipse as path data with arcs (so it stays round through a turn). */
function primitiveD(type: 'rect' | 'ellipse', g: ReturnType<typeof drawnGeom>): string {
  if (type === 'ellipse') {
    const cx = g.cx ?? 0, cy = g.cy ?? 0, rx = g.rx ?? 0, ry = g.ry ?? 0;
    if (!(rx > 0) || !(ry > 0)) return '';
    return `M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`;
  }
  const x = g.x ?? 0, y = g.y ?? 0, w = g.width ?? 0, h = g.height ?? 0;
  if (!(w > 0) || !(h > 0)) return '';
  let rx = g.rx ?? g.ry ?? 0, ry = g.ry ?? g.rx ?? 0;
  rx = Math.min(Math.max(0, rx), w / 2); ry = Math.min(Math.max(0, ry), h / 2);
  if (rx <= 0 || ry <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
}

const painted = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

/** What the clean writer couldn't work into the coordinates (each kept a transform). */
export interface CleanReport {
  /** Strokes under uneven scaling (a stroke would get thicker one way). */
  strokes: number;
  /** Text that is turned, scaled or slanted. */
  text: number;
  /** Blur or a shadow under uneven scaling. */
  effects: number;
}

interface Ctx {
  dec: number;
  defs: Map<string, string>;
  report: CleanReport;
  masks: boolean;
  book: IdBook | null;
  names: SvgNames;
}

function shapeMarkup(it: DrawShape, m: Mat2D, ctx: Ctx): string {
  const { node, props: p } = it;
  const draw = Math.min(1, Math.max(0, p.draw));
  const fillOn = painted(p.fill) && (p.fillOpacity ?? 1) > 0.0005;
  const strokeOn = painted(p.stroke) && p.strokeWidth > 0 && draw > 0.0001;
  if (!fillOn && !strokeOn) return '';
  const sim = similarity(m);
  // A stroke can't be scaled unevenly by hand: keep this shape's matrix.
  if (strokeOn && sim == null) {
    ctx.report.strokes++;
    return shapeMarkup(it, IDENTITY, ctx).replace(/^<(path|rect|ellipse)/, `<$1 transform="${matrixAttr(m)}"`);
  }
  const s = sim ?? 1;
  const g = drawnGeom(node, p);
  // Geometry: a rectangle or ellipse that is only moved or scaled stays one; everything else is a path.
  let geom = '';
  const axis = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && m[3] > 0;
  if (axis && node.type === 'rect' && (g.width ?? 0) > 0 && (g.height ?? 0) > 0) {
    const o = apply(m, { x: g.x ?? 0, y: g.y ?? 0 });
    const rx = g.rx ?? g.ry, ry = g.ry ?? g.rx;
    const sameR = rx != null && ry != null && Math.abs(rx * m[0] - ry * m[3]) < 1e-6;
    geom = `<rect${attr('x', r3(o.x))}${attr('y', r3(o.y))}${attr('width', r3((g.width ?? 0) * m[0]))}${attr('height', r3((g.height ?? 0) * m[3]))}` +
      (rx != null && rx > 0 ? attr('rx', r3(rx * m[0])) + (sameR ? '' : attr('ry', r3((ry ?? 0) * m[3]))) : '');
  } else if (axis && node.type === 'ellipse' && (g.rx ?? 0) > 0 && (g.ry ?? 0) > 0) {
    const c = apply(m, { x: g.cx ?? 0, y: g.cy ?? 0 });
    geom = `<ellipse${attr('cx', r3(c.x))}${attr('cy', r3(c.y))}${attr('rx', r3((g.rx ?? 0) * m[0]))}${attr('ry', r3((g.ry ?? 0) * m[3]))}`;
  } else {
    const d = node.type === 'path' ? pathD(node, p.strokeWidth, it.t, g) : node.type === 'rect' || node.type === 'ellipse' ? primitiveD(node.type, g) : '';
    const out = d ? writePath(transformPath(d, m), ctx.dec) : '';
    if (!out) return '';
    geom = `<path d="${out}"`;
  }
  // Paint.
  let fill = 'none';
  if (fillOn) {
    fill = p.fill;
    const grad = paintGradient(p);
    if (grad) {
      const gm = sim != null ? { ...grad.g, a: apply(m, grad.g.a), b: apply(m, grad.g.b) } : grad.g;
      const id = gradientId(`${JSON.stringify(gm)}${sim == null ? matrixAttr(m) : ''}`);
      let def = gradientSvg(id, gm, r3);
      if (sim == null) def = def.replace(/^(<(?:linear|radial)Gradient id="[^"]*")/, `$1 gradientTransform="${matrixAttr(m)}"`);
      ctx.defs.set(id, def);
      fill = `url(#${id})`;
    }
  }
  let paint = fill === 'none' ? (strokeOn ? ' fill="none"' : '') : attr('fill', fill);
  if (fillOn && (p.fillOpacity ?? 1) < 0.999) paint += attr('fill-opacity', r3(p.fillOpacity));
  if (strokeOn) {
    paint += attr('stroke', p.stroke) + attr('stroke-width', r3(p.strokeWidth * s));
    const st = strokeStyleAttrs(node.strokeStyle, p);
    for (const [k, v] of Object.entries(st)) {
      if (k === 'stroke-dasharray') paint += attr(k, v.split(' ').map((x) => r3(Number(x) * s)).join(' '));
      else if (k === 'stroke-dashoffset') paint += attr(k, r3(Number(v) * s));
      else paint += attr(k, v);
    }
    if (draw < 0.9999) paint += ` pathLength="1" stroke-dasharray="${r3(draw)} 1"`;
  }
  return `${geom}${paint}/>`;
}

/** Leaves SVG's own defaults off a <text> tag (and stroke settings when there is no stroke). */
function tidyText(markup: string): string {
  return markup.replace(/^<text[^>]*>/, (tag) => {
    let t = tag.replace(/ letter-spacing="0"/, '').replace(/ text-anchor="start"/, '');
    if (/ stroke="(none|transparent)"/.test(t) || !/ stroke="/.test(t)) t = t.replace(/ stroke="[^"]*"/, '').replace(/ stroke-width="[^"]*"/, '');
    return t;
  });
}

function textMarkup(it: DrawText, m: Mat2D, ctx: Ctx): string {
  return tidyText(textRaw(it, m, ctx));
}

function textRaw(it: DrawText, m: Mat2D, ctx: Ctx): string {
  if (onlyMoves(m)) {
    const dx = m[4], dy = m[5];
    const g = it.node.geom;
    const node = { ...it.node, geom: { ...g, x: (g.x ?? 0) + dx, y: (g.y ?? 0) + dy } };
    const along = it.along ? { ...it.along, x: it.along.x.map((v) => v + dx), y: it.along.y.map((v) => v + dy) } : undefined;
    return drawItemsSvg([{ ...it, node, ...(along ? { along } : {}) }]);
  }
  // Letters set by the viewer can't be moved point by point: the text keeps its matrix.
  ctx.report.text++;
  return drawItemsSvg([it]).replace(/^<text/, `<text transform="${matrixAttr(m)}"`);
}

/** Opacity on the markup's one element (when it has none), else on a group round it. */
function withOpacity(markup: string, opacity: number): string {
  if (!markup || opacity >= 0.9999) return markup;
  const el = outerElement(markup);
  const op = ` opacity="${r3(opacity)}"`;
  if (el && !/\sopacity="/.test(markup.slice(0, el.openEnd))) {
    const cut = el.openEnd - (el.selfClosing ? 2 : 1);
    return markup.slice(0, cut) + op + markup.slice(cut);
  }
  return `<g${op}>${markup}</g>`;
}

function named(markup: string, label: DrawLayer['label'], ctx: Ctx): string {
  const a = ctx.book && label ? layerName(label, ctx.book, ctx.names) : null;
  return a ? nameMarkup(markup, a, label!.group) : markup;
}

/** Keeps the matrix on a group and writes what is inside without it (when it can't be worked in). */
const keepMatrix = (m: Mat2D, inner: string) => (inner ? (isIdentity(m) ? inner : `<g transform="${matrixAttr(m)}">${inner}</g>`) : '');

function itemsMarkup(items: DrawItem[], m: Mat2D, ctx: Ctx): string {
  return items.map((it) => itemMarkup(it, m, ctx)).join('');
}

function itemMarkup(it: DrawItem, m: Mat2D, ctx: Ctx): string {
  switch (it.kind) {
    case 'shape': return shapeMarkup(it, m, ctx);
    case 'text': return textMarkup(it, m, ctx);
    case 'tint': return itemsMarkup(it.body, m, ctx);
    case 'fade': return withOpacity(itemsMarkup(it.body, m, ctx), it.opacity);
    case 'blur': {
      const s = similarity(m);
      if (s == null) { ctx.report.effects++; return keepMatrix(m, itemMarkup(it, IDENTITY, ctx)); }
      const inner = itemsMarkup(it.body, m, ctx);
      if (!inner) return '';
      const radius = it.radius * s;
      const id = gradientId(`blur${r3(radius)}`, 'kfb-');
      ctx.defs.set(id, blurFilterSvg(id, radius));
      return `<g filter="url(#${id})">${inner}</g>`;
    }
    case 'masked': {
      ctx.masks = true;
      const only = it.body.length === 1 && it.body[0].kind === 'layer' ? it.body[0] : null;
      const lift = !!(ctx.book && only?.label);
      const body = lift ? itemsMarkup([{ ...only!, label: undefined }], m, ctx) : itemsMarkup(it.body, m, ctx);
      if (!body) return '';
      const markup = maskedMarkup(it.id, it.invert, body, itemsMarkup(it.mask, m, ctx));
      return lift ? named(markup, only!.label, ctx) : markup;
    }
    case 'layer': return layerMarkup(it, m, ctx);
  }
}

function layerMarkup(it: DrawLayer, m: Mat2D, ctx: Ctx): string {
  if (it.opacity <= 0.0001) return '';
  // A shadow sits in the parent's space: it can move with an even scale, else the parent's matrix stays.
  if (it.shadow && similarity(m) == null) { ctx.report.effects++; return keepMatrix(m, layerMarkup(it, IDENTITY, ctx)); }
  const own = mulMat(m, layerMatrix(it));
  const inner = itemsMarkup(it.body, own, ctx);
  if (!inner) return '';
  // A menagori group stays a group (the drawing's structure); a layer's own wrappers go.
  const group = !!it.label?.group || it.body.some((b) => b.kind === 'layer' || b.kind === 'masked' || b.kind === 'fade');
  let out = group ? `<g${it.opacity < 0.9999 ? ` opacity="${r3(it.opacity)}"` : ''}>${inner}</g>` : withOpacity(inner, it.opacity);
  if (it.shadow) {
    const s = similarity(m)!;
    const off = { x: m[0] * it.shadow.x + m[2] * it.shadow.y, y: m[1] * it.shadow.x + m[3] * it.shadow.y };
    const shadow = { ...it.shadow, x: off.x, y: off.y, blur: it.shadow.blur * s };
    const id = gradientId(`shadow${JSON.stringify(shadow)}`, 'kfs-');
    ctx.defs.set(id, shadowFilterSvg(id, shadow));
    out = `<g filter="url(#${id})">${out}</g>`;
  }
  if (it.blend) out = `<g style="mix-blend-mode:${it.blend}">${out}</g>`;
  return named(out, it.label, ctx);
}

export interface CleanResult { svg: string; report: CleanReport }

/** True when nothing in this layer (or inside it) ever changes: no keyframes, per-frame outlines or smears. */
export function neverChanges(n: SceneNode): boolean {
  if (Object.values(n.tracks).some((k) => k && k.length)) return false;
  // Text along a path follows another layer, which may move.
  if (n.effects?.length || n.smear || n.geom.dFrames || n.driven || n.geom.onPath) return false;
  return (n.children ?? []).every(neverChanges);
}

/**
 * Draw items written clean, for a layer that never changes inside an animated SVG: its markup
 * and the defs it needs (written next to it). `book` / `names`: the animated file's layer names.
 */
export function cleanItemsMarkup(items: DrawItem[], o: { dec: number; book: IdBook | null; names: SvgNames }): { markup: string; defs: string; report: CleanReport } {
  const ctx: Ctx = { dec: o.dec, defs: new Map(), report: { strokes: 0, text: 0, effects: 0 }, masks: false, book: o.book, names: o.names };
  const markup = itemsMarkup(items, IDENTITY, ctx);
  return { markup, defs: [...ctx.defs.values()].join(''), report: ctx.report };
}

/** The project at time t as a clean SVG (see the top of this file). Same options as staticSvg. */
export function cleanSvg(project: Project, t: number, o: SvgOptions = {}): CleanResult {
  const names = o.names ?? 'off';
  const ctx: Ctx = {
    dec: pathDecimals(project) + 1, defs: new Map(), report: { strokes: 0, text: 0, effects: 0 }, masks: false,
    book: names === 'ids' ? new IdBook() : names === 'dev' ? new IdBook(explicitIds(project.nodes)) : null, names,
  };
  const body = itemsMarkup(drawList(project, t).items, IDENTITY, ctx);
  const s = o.scale ?? 1;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${project.width} ${project.height}" width="${r3(project.width * s)}" height="${r3(project.height * s)}">`;
  const defs = [...(ctx.masks && usesMasks(project.nodes) ? [MASK_FILTERS_SVG] : []), ...ctx.defs.values()].join('');
  const bg = o.transparent || !painted(project.background) ? '' : `<rect width="${project.width}" height="${project.height}"${attr('fill', project.background)}/>`;
  return { svg: `${open}${defs ? `<defs>${defs}</defs>` : ''}${bg}${body}</svg>`, report: ctx.report };
}

/** The report in plain words ("2 shapes kept a transform (stretched strokes)"), or '' when nothing did. */
export function describeClean(r: CleanReport): string {
  const parts: string[] = [];
  if (r.strokes) parts.push(`${r.strokes} stretched stroke${r.strokes > 1 ? 's' : ''}`);
  if (r.text) parts.push(`${r.text} turned or scaled text${r.text > 1 ? 's' : ''}`);
  if (r.effects) parts.push(`${r.effects} blur or shadow${r.effects > 1 ? 's' : ''} under uneven scaling`);
  return parts.length ? `Kept a transform: ${parts.join(', ')}.` : '';
}
