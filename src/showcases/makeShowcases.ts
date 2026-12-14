// Builds the showcase projects in examples/ with menagori's own model code, so they are always valid.
// Run: npm run showcases

import { mkdirSync, writeFileSync } from 'node:fs';
import { newId } from '../core/ids';
import { polygonPoints, rectPoints, starPoints } from '../core/pathPoints';
import { applyPreset, PRESETS } from '../core/presets';
import { serializeProject } from '../core/projectFile';
import { ensureEditablePoints, makeShape, pathNode, TEXT_FONTS, textCenter } from '../core/shapes';
import { WIDTH_PROFILES } from '../core/widthStroke';
import { arcPoints } from '../core/assistants';
import type { EasingName, Keyframe, PathPoint, Project, PropValue, SceneNode, ShapeValue, Vec } from '../core/types';
import { defaultBase } from '../core/types';

// ---------- small helpers ----------

const k = (time: number, value: PropValue, easing: EasingName = 'easeInOut', extra: Partial<Keyframe> = {}): Keyframe => ({ id: newId('k'), time, value, easing, ...extra });

function project(name: string, nodes: SceneNode[], o: Partial<Project> = {}): Project {
  return { format: 'menagori', version: 1, name, width: 800, height: 450, fps: 30, duration: 3, background: '#ffffff', nodes, ...o };
}

function text(name: string, s: string, x: number, y: number, size: number, o: { fill?: string; weight?: number; anchor?: 'start' | 'middle' | 'end'; spacing?: number } = {}): SceneNode {
  const geom: SceneNode['geom'] = { text: s, x, y, fontSize: size, fontWeight: o.weight ?? 600, fontFamily: TEXT_FONTS[0].css, textAnchor: o.anchor ?? 'middle', letterSpacing: o.spacing ?? 0 };
  return { id: newId(), name, type: 'text', base: defaultBase({ fill: o.fill ?? '#1c1917' }), anchor: textCenter(geom), geom, tracks: {} };
}

function group(name: string, children: SceneNode[], anchor: Vec = { x: 0, y: 0 }): SceneNode {
  return { id: newId(), name, type: 'group', base: defaultBase(), anchor, geom: {}, tracks: {}, children };
}

const preset = (node: SceneNode, id: string, start: number, duration: number) => {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`no preset ${id}`);
  applyPreset(node, p, start, duration);
  return node;
};

/** A path through points with smooth handles (Catmull-Rom style), open or closed. */
function smoothPath(pts: Vec[], closed = false, tension = 0.33): PathPoint[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const tx = (next.x - prev.x) * tension, ty = (next.y - prev.y) * tension;
    const first = !closed && i === 0, last = !closed && i === n - 1;
    return {
      x: p.x, y: p.y,
      ...(first ? {} : { in: { x: p.x - tx, y: p.y - ty } }),
      ...(last ? {} : { out: { x: p.x + tx, y: p.y + ty } }),
    };
  });
}

const ellipsePoints = (cx: number, cy: number, rx: number, ry: number): PathPoint[] => {
  const n = makeShape('ellipse', { x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, 'tmp');
  ensureEditablePoints(n);
  return n.geom.points!;
};

const withPins = (pts: PathPoint[], pins: Record<number, string>): PathPoint[] => pts.map((p, i) => (pins[i] ? { ...p, pin: pins[i] } : p));

// ---------- 1. Morph with pins ----------

function morphShowcase(): Project {
  const cx = 400, cy = 205;
  const circle: ShapeValue = { closed: true, points: withPins(ellipsePoints(cx, cy, 110, 110), { 3: 'A', 1: 'B' }) };
  const star: ShapeValue = { closed: true, points: withPins(starPoints(cx, cy, 130, 130, 5, 0.45, 6), { 0: 'A', 5: 'B' }) };
  const diamond: ShapeValue = { closed: true, points: withPins(polygonPoints(cx, cy, 120, 135, 4, 18), { 0: 'A', 2: 'B' }) };
  const blob: ShapeValue = { closed: true, points: withPins(smoothPath([{ x: cx, y: cy - 120 }, { x: cx + 140, y: cy - 30 }, { x: cx + 70, y: cy + 110 }, { x: cx - 90, y: cy + 100 }, { x: cx - 130, y: cy - 40 }], true), { 0: 'A', 3: 'B' }) };
  const shape = pathNode('morphing shape', circle.points, true, { fill: '#f97316' });
  shape.anchor = { x: cx, y: cy };
  shape.tracks.shape = [
    k(0.2, circle, 'backOut'), k(1.2, star, 'easeInOut'), k(2.2, diamond, 'easeInOut'), k(3.2, blob, 'easeInOut'), k(4.2, circle),
  ];
  shape.tracks.fill = [k(0.2, '#f97316'), k(1.2, '#eab308'), k(2.2, '#0ea5e9'), k(3.2, '#a855f7'), k(4.2, '#f97316')];
  shape.tracks.rotation = [k(0.2, 0), k(4.2, 360)];
  const title = text('title', 'Morph · with pins A and B', 400, 405, 26, { fill: '#57534e', weight: 500 });
  return project('Showcase 1 · Morph with pins', [shape, preset(title, 'fadeIn', 0, 4.5)], { duration: 4.5 });
}

// ---------- 2. Paper plane on a motion path ----------

function motionShowcase(): Project {
  // Plane pointing right (auto-orient turns it along the path).
  const plane = pathNode('paper plane', [{ x: -26, y: -16 }, { x: 30, y: 0 }, { x: -26, y: 16 }, { x: -14, y: 0 }], true, { fill: '#ffffff', stroke: '#1e3a8a', strokeWidth: 2.5 });
  plane.anchor = { x: 0, y: 0 };
  plane.autoOrient = true;
  plane.strokeStyle = { join: 'round' };
  const route: [number, Vec, Vec | null, Vec | null][] = [
    [0, { x: 70, y: 360 }, null, { x: 120, y: -40 }],
    [1.4, { x: 330, y: 150 }, { x: -110, y: 70 }, { x: 110, y: -70 }],
    [2.6, { x: 560, y: 270 }, { x: -60, y: -120 }, { x: 60, y: 120 }],
    [4, { x: 740, y: 90 }, { x: -140, y: 60 }, null],
  ];
  plane.tracks.x = route.map(([t, p, i, o]) => k(t, p.x, 'easeInOut', { ...(i ? { pathIn: i } : {}), ...(o ? { pathOut: o } : {}) }));
  plane.tracks.y = route.map(([t, p]) => k(t, p.y));
  plane.base.x = route[0][1].x; plane.base.y = route[0][1].y;
  // The same route drawn as a dotted trail.
  const trail = pathNode('trail', route.map(([, p, i, o]) => ({ x: p.x, y: p.y, ...(i ? { in: { x: p.x + i.x, y: p.y + i.y } } : {}), ...(o ? { out: { x: p.x + o.x, y: p.y + o.y } } : {}) })), false, { stroke: '#93c5fd', strokeWidth: 3 });
  trail.strokeStyle = { dash: [0.01, 10], cap: 'round' };
  const cloud = (name: string, x: number, y: number, s: number) => {
    const c = pathNode(name, smoothPath([{ x: x - 50 * s, y }, { x: x - 30 * s, y: y - 25 * s }, { x: x + 5 * s, y: y - 35 * s }, { x: x + 40 * s, y: y - 20 * s }, { x: x + 55 * s, y }, { x: x, y: y + 8 * s }], true, 0.3), true, { fill: '#ffffff' });
    c.base.opacity = 0.9;
    return preset(c, 'float', 0, 4);
  };
  const title = text('title', 'Motion path + auto-orient', 400, 425, 22, { fill: '#1e3a8a', weight: 500 });
  return project('Showcase 2 · Paper plane on a motion path', [cloud('cloud 1', 170, 110, 1), cloud('cloud 2', 600, 380, 0.8), cloud('cloud 3', 470, 70, 0.6), trail, plane, title], { duration: 4.5, background: '#dbeafe' });
}

// ---------- 3. Masks: wipe and spotlight ----------

function maskShowcase(): Project {
  // Wipe: a title shows only inside a bar that slides across.
  const word = text('REVEAL', 'REVEAL', 400, 165, 96, { fill: '#0f172a', weight: 800, spacing: 6 });
  const wipe = pathNode('wipe (mask)', rectPoints(160, 70, 480, 120), true, { fill: '#000000' });
  wipe.tracks.x = [k(0.2, -480, 'easeOut'), k(1.2, 0, 'easeOut')];
  wipe.tracks.y = [k(0.2, 0), k(1.2, 0)];
  word.mask = { id: wipe.id };
  // Spotlight: a dark cover with a round hole that wanders over colourful stripes.
  const stripes = group('stripes', ['#f97316', '#eab308', '#22c55e', '#0ea5e9', '#a855f7', '#ec4899'].map((c, i) => pathNode(`stripe ${i + 1}`, rectPoints(i * 134, 220, 134, 230), true, { fill: c })));
  const cover = pathNode('dark cover', rectPoints(0, 220, 800, 230), true, { fill: '#0f172a' });
  const hole = pathNode('spotlight (mask)', ellipsePoints(0, 0, 70, 70), true, { fill: '#000000' });
  hole.anchor = { x: 0, y: 0 };
  const path: [number, Vec][] = [[0.3, { x: 110, y: 330 }], [1.6, { x: 400, y: 300 }], [2.8, { x: 690, y: 350 }], [4, { x: 400, y: 345 }]];
  hole.tracks.x = path.map(([t, p]) => k(t, p.x));
  hole.tracks.y = path.map(([t, p]) => k(t, p.y));
  hole.tracks.scale = [k(0.3, 0.6), k(1.6, 1.2), k(2.8, 0.9), k(4, 1.4)];
  hole.base.x = path[0][1].x; hole.base.y = path[0][1].y;
  cover.mask = { id: hole.id, invert: true };
  const label = text('label', 'Masks: wipe (inside) and spotlight (inverted)', 400, 212, 18, { fill: '#64748b', weight: 500 });
  return project('Showcase 3 · Masks: wipe and spotlight', [stripes, cover, hole, word, wipe, preset(label, 'fadeIn', 1.2, 4.5)], { duration: 4.5 });
}

// ---------- 4. Stroke styles ----------

function strokeShowcase(): Project {
  const ants = pathNode('marching ants', rectPoints(60, 70, 200, 140, 14), true, { fill: '#fff7ed', stroke: '#ea580c', strokeWidth: 3 });
  ants.strokeStyle = { dash: [10, 7], cap: 'butt' };
  ants.tracks.dashOffset = [k(0, 0, 'linear'), k(3, -102, 'linear')];
  const dots = pathNode('dotted ring', ellipsePoints(400, 140, 72, 72), true, { stroke: '#0284c7', strokeWidth: 8 });
  dots.strokeStyle = { dash: [0.01, 18], cap: 'round' };
  dots.anchor = { x: 400, y: 140 };
  preset(dots, 'spin', 0, 3);
  const flow = pathNode('flowing line', smoothPath([{ x: 560, y: 190 }, { x: 610, y: 90 }, { x: 680, y: 170 }, { x: 740, y: 80 }]), false, { stroke: '#16a34a', strokeWidth: 5 });
  flow.strokeStyle = { dash: [20, 8, 0.01, 8], cap: 'round' };
  flow.tracks.dashOffset = [k(0, 0, 'linear'), k(3, -144, 'linear')];
  const box = (name: string, x: number, align: 'inside' | 'center' | 'outside', label: string) => {
    const b = pathNode(name, rectPoints(x, 270, 140, 100), true, { fill: '#e7e5e4', stroke: '#1c1917', strokeWidth: 14 });
    b.strokeStyle = { align, join: 'miter', cap: 'butt' };
    b.tracks.strokeWidth = [k(0.5, 4), k(1.5, 18), k(2.5, 4)];
    return [b, text(`${label} label`, label, x + 70, 410, 16, { fill: '#57534e', weight: 500 })];
  };
  const labels = [
    text('ants label', 'Marching ants (dash offset)', 160, 238, 15, { fill: '#57534e', weight: 500 }),
    text('dots label', 'Dotted + spin', 400, 238, 15, { fill: '#57534e', weight: 500 }),
    text('flow label', 'Dash-dot flowing', 650, 238, 15, { fill: '#57534e', weight: 500 }),
  ];
  return project('Showcase 4 · Stroke styles', [ants, dots, flow, ...box('inside box', 140, 'inside', 'Inside'), ...box('centre box', 330, 'center', 'Centre'), ...box('outside box', 520, 'outside', 'Outside'), ...labels]);
}

// ---------- 5. Brush strokes (width tool) ----------

function brushShowcase(): Project {
  const sig = pathNode('signature', smoothPath([
    { x: 120, y: 250 }, { x: 170, y: 150 }, { x: 200, y: 250 }, { x: 240, y: 170 }, { x: 280, y: 245 }, { x: 330, y: 160 },
    { x: 360, y: 240 }, { x: 420, y: 180 }, { x: 470, y: 235 }, { x: 540, y: 175 }, { x: 600, y: 230 }, { x: 680, y: 190 },
  ], false, 0.35), false, { stroke: '#1c1917', strokeWidth: 10 });
  sig.widthProfile = [{ at: 0, w: 0.1 }, { at: 0.15, w: 1.2 }, { at: 0.45, w: 0.5 }, { at: 0.7, w: 1.4 }, { at: 1, w: 0 }];
  sig.base.draw = 0;
  sig.tracks.draw = [k(0.2, 0, 'easeInOut'), k(2.4, 1)];
  const stroke = (name: string, pts: Vec[], color: string, w: number, profile: keyof typeof WIDTH_PROFILES, start: number) => {
    const s = pathNode(name, smoothPath(pts), false, { stroke: color, strokeWidth: w });
    s.widthProfile = WIDTH_PROFILES[profile].points;
    s.tracks.draw = [k(start, 0, 'easeOut'), k(start + 0.7, 1)];
    s.base.draw = 0;
    return s;
  };
  const underline = stroke('underline', [{ x: 140, y: 320 }, { x: 400, y: 305 }, { x: 680, y: 318 }], '#f97316', 14, 'taperBoth', 2.3);
  const swoosh = stroke('swoosh', [{ x: 600, y: 120 }, { x: 660, y: 80 }, { x: 730, y: 95 }], '#0ea5e9', 12, 'taperEnd', 2.6);
  const caption = text('caption', 'Width tool: tapered, pressure-like strokes', 400, 395, 20, { fill: '#57534e', weight: 500 });
  return project('Showcase 5 · Brush strokes (width tool)', [sig, underline, swoosh, preset(caption, 'fadeIn', 2.8, 3.6)], { duration: 3.6, background: '#fffbeb' });
}

// ---------- 6. Loaders ----------

function loaderShowcase(): Project {
  const dots = [0, 1, 2].map((i) => {
    const d = makeShape('ellipse', { x: 110 + i * 40, y: 205 }, { x: 134 + i * 40, y: 229 }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, `dot ${i + 1}`);
    d.base.fill = '#f97316';
    d.tracks.y = [k(i * 0.15, 0, 'easeOut'), k(i * 0.15 + 0.3, -26, 'easeIn'), k(i * 0.15 + 0.6, 0, 'linear'), k(2, 0)];
    d.tracks.x = [k(0, 0), k(2, 0)];
    return d;
  });
  const arc = pathNode('spinner arc', ellipsePoints(400, 217, 40, 40), true, { stroke: '#0ea5e9', strokeWidth: 8 });
  arc.strokeStyle = { dash: [90, 161.3], cap: 'round' };
  arc.anchor = { x: 400, y: 217 };
  arc.tracks.rotation = [k(0, 0, 'linear'), k(2, 720, 'linear')];
  arc.tracks.dashOffset = [k(0, 0, 'easeInOut'), k(1, -120, 'easeInOut'), k(2, -251.3)];
  const track = pathNode('bar track', rectPoints(560, 210, 160, 14, 7), true, { fill: '#e7e5e4' });
  const bar = pathNode('bar', [{ x: 567, y: 217 }, { x: 713, y: 217 }], false, { stroke: '#22c55e', strokeWidth: 14 });
  bar.tracks.draw = [k(0, 0, 'easeInOut'), k(1.6, 1), k(2, 1)];
  const pulse = makeShape('ellipse', { x: 380, y: 300 }, { x: 420, y: 340 }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, 'pulse');
  pulse.base.fill = '#a855f7';
  preset(pulse, 'breathe', 0, 2);
  const caption = text('caption', 'Loops: bouncing dots · spinner · progress · breathe', 400, 120, 20, { fill: '#57534e', weight: 500 });
  return project('Showcase 6 · Loaders', [...dots, arc, track, bar, pulse, caption], { duration: 2, background: '#fafaf9' });
}

// ---------- 7. Title card ----------

function titleShowcase(): Project {
  const title = text('title', 'Hello, menagori!', 400, 200, 72, { fill: '#1c1917', weight: 800 });
  preset(title, 'typewriter', 0.2, 4);
  const sub = text('subtitle', 'A no-code animation tool for SVG, video and more', 400, 250, 22, { fill: '#78716c', weight: 500 });
  preset(sub, 'lettersFade', 1.4, 4);
  const shapes = [
    pathNode('star', starPoints(120, 100, 34, 34, 5, 0.45, 3), true, { fill: '#eab308' }),
    makeShape('ellipse', { x: 650, y: 70 }, { x: 710, y: 130 }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, 'circle'),
    pathNode('triangle', polygonPoints(690, 350, 40, 40, 3, 6), true, { fill: '#0ea5e9' }),
    pathNode('square', rectPoints(90, 320, 60, 60, 10), true, { fill: '#a855f7' }),
  ];
  shapes[1].base.fill = '#22c55e';
  shapes.forEach((s, i) => { preset(s, 'pop', 2.2 + i * 0.15, 4); preset(s, 'float', 0, 4); });
  const underline = pathNode('underline', smoothPath([{ x: 200, y: 280 }, { x: 400, y: 272 }, { x: 600, y: 282 }]), false, { stroke: '#f97316', strokeWidth: 10 });
  underline.widthProfile = WIDTH_PROFILES.taperBoth.points;
  underline.base.draw = 0;
  underline.tracks.draw = [k(2.6, 0, 'easeOut'), k(3.3, 1)];
  return project('Showcase 7 · Title card', [...shapes, underline, title, sub], { duration: 4 });
}


// ---------- 8. Tap hand (icon: draw on, tap, ripple) ----------

/** Points of the arc through p, m and q (circle through three points). */
function arc3(p: Vec, m: Vec, q: Vec): PathPoint[] {
  const d = 2 * (p.x * (m.y - q.y) + m.x * (q.y - p.y) + q.x * (p.y - m.y));
  const a2 = p.x * p.x + p.y * p.y, b2 = m.x * m.x + m.y * m.y, c2 = q.x * q.x + q.y * q.y;
  const c = { x: (a2 * (m.y - q.y) + b2 * (q.y - p.y) + c2 * (p.y - m.y)) / d, y: (a2 * (q.x - m.x) + b2 * (p.x - q.x) + c2 * (m.x - p.x)) / d };
  const r = Math.hypot(p.x - c.x, p.y - c.y);
  const ang = (v: Vec) => Math.atan2(v.y - c.y, v.x - c.x);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const a0 = ang(p), am = ang(m), a1 = ang(q);
  const sweep = norm(am - a0) <= norm(a1 - a0) ? norm(a1 - a0) : -norm(a0 - a1);
  return arcPoints(c, r, a0, a0 + sweep);
}

/** Joins runs of points into one path (a shared end point keeps both handles). */
function chain(...runs: PathPoint[][]): PathPoint[] {
  const out: PathPoint[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && Math.hypot(last.x - run[0].x, last.y - run[0].y) < 0.5) {
      out[out.length - 1] = { ...last, ...(run[0].out ? { out: run[0].out } : {}) };
      out.push(...run.slice(1));
    } else out.push(...run);
  }
  return out;
}

function tapHandShowcase(): Project {
  const INK = '#111111', W = 16;
  const line = (name: string, pts: PathPoint[], closed = false) => {
    const n = pathNode(name, pts, closed, { stroke: INK, strokeWidth: W });
    n.strokeStyle = { cap: 'round', join: 'round' };
    return n;
  };
  const P = (x: number, y: number): PathPoint => ({ x, y });

  // The whole hand is one path, drawn like one pen stroke: from the wrist along the thumb, up the
  // index finger and round its tip, then over the knuckles (each line between the fingers is gone
  // down and back up), down the palm and round the cuff.
  const tipC = { x: 203, y: 125 }, tipR = 27;
  const u = { x: Math.cos((57 * Math.PI) / 180), y: Math.sin((57 * Math.PI) / 180) }; // along the finger, towards the wrist
  const nrm = { x: u.y, y: -u.x };
  const right = { x: tipC.x + nrm.x * tipR, y: tipC.y + nrm.y * tipR };
  const left = { x: tipC.x - nrm.x * tipR, y: tipC.y - nrm.y * tipR };
  const aR = Math.atan2(right.y - tipC.y, right.x - tipC.x);
  const along = (o: Vec, d: Vec, t: number) => ({ x: o.x + d.x * t, y: o.y + d.y * t });
  const lerp = (a: Vec, b: Vec, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  // Cuff corners: A top-left (where the thumb meets it), B top-right, C and D below.
  const A = { x: 392, y: 436 }, B = { x: 545, y: 339 };
  const topLen = Math.hypot(B.x - A.x, B.y - A.y), ax = { x: (B.x - A.x) / topLen, y: (B.y - A.y) / topLen };
  const down = { x: -ax.y, y: ax.x }, cuffH = 43;
  const C = along(B, down, cuffH), D = along(A, down, cuffH);
  const Pw = lerp(A, B, (527 - A.x) / (B.x - A.x)); // where the palm meets the cuff

  // Between the fingers: each line starts on the previous line and ends inside the palm.
  const J1 = along(right, u, 113), E1 = along(right, u, 158); // on the index finger's inner edge
  const K1 = { x: 347, y: 181 }, E2 = { x: 377, y: 227 }, J2 = lerp(K1, E2, 0.25);
  const K2 = { x: 406, y: 167 }, E3 = { x: 437, y: 212 }, J3 = lerp(K2, E3, 0.2);

  const thumb = smoothPath([A, { x: 382, y: 423 }, { x: 360, y: 418 }, { x: 332, y: 427 }, { x: 300, y: 443 }, { x: 272, y: 444 }, { x: 251, y: 431 }, { x: 246, y: 405 }, { x: 262, y: 386 }]);
  const corner = (v: Vec, radius = 9): PathPoint => ({ x: v.x, y: v.y, radius });
  const handPts = chain(
    thumb,
    [P(262, 386), P(312, 352), P(left.x, left.y)],
    arcPoints(tipC, tipR, aR - Math.PI, aR),
    [P(right.x, right.y), P(J1.x, J1.y), P(E1.x, E1.y), P(J1.x, J1.y)],
    arc3(J1, { x: 320, y: 171 }, K1),
    [P(K1.x, K1.y), P(J2.x, J2.y), P(E2.x, E2.y), P(J2.x, J2.y)],
    arc3(J2, { x: 378, y: 151 }, K2),
    [P(K2.x, K2.y), P(J3.x, J3.y), P(E3.x, E3.y), P(J3.x, J3.y)],
    arc3(J3, { x: 452, y: 157 }, { x: 479, y: 178 }),
    [P(479, 178), P(500, 206)],
    arc3({ x: 500, y: 206 }, { x: 523, y: 256 }, Pw),
    [P(Pw.x, Pw.y), corner(A), corner(D), corner(C), corner(B), P(Pw.x, Pw.y)],
  );
  const hand = line('hand', handPts);
  hand.anchor = { ...tipC };
  // Draw on, hidden until it starts (a round cap would show a dot at the start point).
  hand.base.draw = 0;
  hand.tracks.draw = [k(0.1, 0, 'easeInOut'), k(2.0, 1)];
  hand.tracks.opacity = [k(0.1, 0, 'linear'), k(0.14, 1)];

  // The tap: the hand pushes towards the fingertip and back, pressing in a little.
  const push = { x: -u.x * 10, y: -u.y * 10 };
  hand.tracks.x = [k(2.2, 0, 'easeIn'), k(2.4, push.x, 'easeOut'), k(2.65, 0)];
  hand.tracks.y = [k(2.2, 0, 'easeIn'), k(2.4, push.y, 'easeOut'), k(2.65, 0)];
  hand.tracks.scale = [k(2.2, 1, 'easeIn'), k(2.4, 0.96, 'easeOut'), k(2.65, 1)];

  // The ripple: an open circle round the fingertip that draws itself as the finger lands.
  const ripC = { x: 200, y: 130 }, ripR = 75;
  const ripple = line('tap circle', arcPoints(ripC, ripR, (117 * Math.PI) / 180, 2 * Math.PI));
  ripple.anchor = { ...ripC };
  ripple.base.draw = 0;
  ripple.tracks.draw = [k(2.4, 0, 'easeOut'), k(2.9, 1)];
  ripple.tracks.scale = [k(2.4, 0.75, 'backOut'), k(2.95, 1)];
  ripple.tracks.opacity = [k(2.4, 0, 'linear'), k(2.46, 1)];
  ripple.base.opacity = 0;

  return project('Showcase 8 · Tap hand', [ripple, hand], { width: 712, height: 550, duration: 3.8, background: '#f4f4f6' });
}


// ---------- 9. Rigged figure (pivots at the joints, nested groups) ----------

function riggedFigureShowcase(): Project {
  const SKIN = '#f4c7a1', SHIRT = '#2563eb', PANTS = '#1e293b', SHOE = '#0f172a', INK = '#1c1917';
  /** A limb: a rounded bar from (x, y1) down to y2, with its pivot at the top joint. */
  const limb = (name: string, x: number, y1: number, y2: number, w: number, fill: string) => {
    const n = pathNode(name, rectPoints(x - w / 2, y1 - w / 2, w, y2 - y1 + w, w / 2), true, { fill });
    n.anchor = { x, y: y1 };
    return n;
  };
  const ellipse = (name: string, cx: number, cy: number, rx: number, ry: number, fill: string) => {
    const n = makeShape('ellipse', { x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, name);
    n.base.fill = fill;
    n.base.stroke = 'none';
    return n;
  };
  const joint = (name: string, children: SceneNode[], at: Vec) => group(name, children, at);
  const turn = (n: SceneNode, steps: [number, number, EasingName?][]) => { n.tracks.rotation = steps.map(([t, v, e]) => k(t, v, e ?? 'easeInOut')); };

  // Legs (behind the body). Each: thigh group (pivot at the hip) holding the shin group (pivot at the knee).
  const leg = (side: string, x: number, sway: number) => {
    const foot = ellipse(`${side} foot`, x + 8, 492, 19, 10, SHOE);
    const shin = joint(`${side} shin`, [limb(`${side} lower leg`, x, 410, 478, 22, PANTS), foot], { x, y: 410 });
    const thigh = joint(`${side} leg`, [limb(`${side} upper leg`, x, 340, 410, 24, PANTS), shin], { x, y: 340 });
    turn(thigh, [[0, 0], [1.5, sway], [3, 0]]);
    turn(shin, [[0, 0], [1.5, -sway * 1.4], [3, 0]]);
    return thigh;
  };
  const legL = leg('left', 286, 4);
  const legR = leg('right', 314, -3);

  const torso = limb('body', 300, 228, 330, 64, SHIRT);
  torso.anchor = { x: 300, y: 340 };

  // Head (pivot at the neck), with a face that moves with it.
  const head = joint('head', [
    limb('neck', 300, 196, 214, 18, SKIN),
    ellipse('face', 300, 160, 40, 44, SKIN),
    ellipse('eye left', 286, 154, 4, 5, INK),
    ellipse('eye right', 314, 154, 4, 5, INK),
    (() => { const m = pathNode('smile', arcPoints({ x: 300, y: 168 }, 13, 0.25 * Math.PI, 0.75 * Math.PI), false, { stroke: INK, strokeWidth: 3 }); m.strokeStyle = { cap: 'round' }; return m; })(),
  ], { x: 300, y: 212 });
  turn(head, [[0, 0], [0.6, -8], [1.5, 6], [2.4, -6], [3, 0]]);

  // Arms: upper arm group (pivot at the shoulder) holds the forearm group (pivot at the elbow), which holds the hand.
  const arm = (side: string, x: number) => {
    const hand = ellipse(`${side} hand`, x, 352, 14, 14, SKIN);
    const fore = joint(`${side} forearm`, [limb(`${side} lower arm`, x, 290, 345, 20, SKIN), hand], { x, y: 290 });
    const upper = joint(`${side} arm`, [limb(`${side} upper arm`, x, 228, 292, 22, SHIRT), fore], { x, y: 228 });
    return { upper, fore };
  };
  const L = arm('left', 258);
  const R = arm('right', 342);
  // Right arm: up, waves from the elbow, back down.
  turn(R.upper, [[0, 8], [0.5, -150], [2.5, -150], [3, 8]]);
  turn(R.fore, [[0, 0], [0.5, -10], [0.8, -45], [1.1, 10], [1.4, -45], [1.7, 10], [2.0, -45], [2.3, 10], [2.5, -10], [3, 0]]);
  // Left arm swings a little.
  turn(L.upper, [[0, 6], [1.5, -4], [3, 6]]);
  turn(L.fore, [[0, 8], [1.5, 14], [3, 8]]);

  // The whole figure bobs gently (pivot at the feet), with a shadow that breathes along.
  const figure = joint('figure', [legL, legR, L.upper, torso, head, R.upper], { x: 300, y: 500 });
  figure.tracks.y = [k(0, 0), k(0.75, -5), k(1.5, 0), k(2.25, -5), k(3, 0)];
  figure.tracks.x = [k(0, 0), k(3, 0)];
  const shadow = ellipse('shadow', 300, 503, 70, 9, '#c7d2fe');
  shadow.tracks.scale = [k(0, 1), k(0.75, 0.9), k(1.5, 1), k(2.25, 0.9), k(3, 1)];

  return project('Showcase 9 · Rigged figure', [shadow, figure], { width: 600, height: 560, duration: 3, background: '#eef2ff' });
}

// ---------- write ----------

export const SHOWCASES: [string, () => Project][] = [
  ['01-morph-with-pins', morphShowcase],
  ['02-paper-plane-motion-path', motionShowcase],
  ['03-masks-wipe-and-spotlight', maskShowcase],
  ['04-stroke-styles', strokeShowcase],
  ['05-brush-strokes-width-tool', brushShowcase],
  ['06-loaders', loaderShowcase],
  ['07-title-card', titleShowcase],
  ['08-tap-hand', tapHandShowcase],
  ['09-rigged-figure', riggedFigureShowcase],
];

if (process.argv[1]?.includes('makeShowcases')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  for (const [file, make] of SHOWCASES) {
    writeFileSync(`${out}/${file}.menagori.json`, serializeProject(make()));
    console.log(`${out}/${file}.menagori.json`);
  }
}

export { group };
