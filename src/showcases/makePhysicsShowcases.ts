// Builds the physics example projects (examples/16–21) with menagori's own model code: the
// layers, the physics settings, and the baked result, exactly as the editor would make them.
// Run: npm run showcases:physics

import { mkdirSync, writeFileSync } from 'node:fs';
import '../core/physics/generator';
import { addGenerator, fromInputView, toInputView } from '../core/generators';
import { newId } from '../core/ids';
import { serializeProject } from '../core/projectFile';
import { makeShape, pathNode, TEXT_FONTS, textCenter } from '../core/shapes';
import { defaultBody, defaultForce, PHYSICS_KIND } from '../core/physics/settings';
import type { BodySettings, ForceSettings, PhysicsSettings } from '../core/physics/settings';
import { emptyGroup } from '../core/groups';
import type { EasingName, Guide, Keyframe, Project, PropValue, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';
import type { ShapeKind } from '../core/shapes';

// ---------- helpers ----------

const k = (time: number, value: PropValue, easing: EasingName = 'linear'): Keyframe => ({ id: newId('k'), time, value, easing });
const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };

function project(name: string, nodes: SceneNode[], o: Partial<Project> = {}): Project {
  return { format: 'menagori', version: 1, name, width: 800, height: 450, fps: 30, duration: 4, background: '#f6f1e7', nodes, ...o };
}

function shape(kind: ShapeKind, x: number, y: number, w: number, h: number, name: string, fill: string, stroke = 'none', strokeWidth = 0, o: Partial<typeof opts> = {}): SceneNode {
  const n = makeShape(kind, { x, y }, { x: x + w, y: y + h }, { ...opts, ...o }, name);
  n.base.fill = fill; n.base.stroke = stroke; n.base.strokeWidth = strokeWidth || 1;
  if (stroke === 'none') n.base.strokeWidth = 1;
  return n;
}

const ball = (cx: number, cy: number, r: number, name: string, fill: string, stroke = 'none') => shape('ellipse', cx - r, cy - r, 2 * r, 2 * r, name, fill, stroke, stroke === 'none' ? 0 : 3);

function text(name: string, s: string, x: number, y: number, size: number, fill = '#57534e'): SceneNode {
  const geom: SceneNode['geom'] = { text: s, x, y, fontSize: size, fontWeight: 600, fontFamily: TEXT_FONTS[0].css, textAnchor: 'middle', letterSpacing: 0 };
  return { id: newId(), name, type: 'text', base: defaultBase({ fill }), anchor: textCenter(geom), geom, tracks: {} };
}

function group(name: string, children: SceneNode[], anchor: Vec = { x: 0, y: 0 }): SceneNode {
  return { id: newId(), name, type: 'group', base: defaultBase(), anchor, geom: {}, tracks: {}, children };
}

const ground = (y: number, fill = '#a8a29e', w = 800, h = 450) => pathNode('Ground', [{ x: 0, y }, { x: w, y }, { x: w, y: h }, { x: 0, y: h }], true, { fill, stroke: 'none' });
const line = (name: string, a: Vec, b: Vec, stroke: string, width: number) => { const n = pathNode(name, [a, b], false, { fill: 'none', stroke, strokeWidth: width }); n.strokeStyle = { cap: 'round', join: 'round' }; return n; };

const floor = (y: number, extra: Partial<Guide> = {}): Guide => ({ id: newId('g'), axis: 'y', pos: y, solid: true, ...extra });
const wall = (x: number, extra: Partial<Guide> = {}): Guide => ({ id: newId('g'), axis: 'x', pos: x, solid: true, ...extra });

type Body = Partial<BodySettings> & { node: SceneNode };
type Force = Partial<ForceSettings> & { node: SceneNode };

/** Adds the physics world and bakes it, as pressing Make physical (and Add force point) and setting these would. */
function withPhysics(p: Project, bodies: Body[], world: Partial<Omit<PhysicsSettings, 'bodies' | 'forces'>> & { to?: number } = {}, forces: Force[] = []): Project {
  const d = structuredClone(p);
  toInputView(d);
  const settings: PhysicsSettings = {
    gravity: world.gravity ?? 980, gravityAngle: world.gravityAngle ?? 90, backwards: world.backwards ?? false,
    bodies: bodies.map(({ node, ...b }) => ({ ...defaultBody(node.id, 0), ...b })),
    forces: forces.map(({ node, ...f }) => ({ ...defaultForce(node.id, 0, d.duration), ...f })),
  };
  const from = Math.min(...settings.bodies.map((b) => (b.start === 'time' ? b.at : 0)));
  addGenerator(d, { id: newId('ph'), kind: PHYSICS_KIND, label: 'Physics', from, to: world.to ?? d.duration, settings: { ...settings } });
  fromInputView(d);
  return d;
}

// ---------- 16: crates ----------

function cratesShowcase(): Project {
  const thrown = ball(88, 328, 28, 'Ball', '#f97316', '#7c2d12');
  const small = ball(658, 38, 18, 'Small ball', '#0f766e', '#134e4a');
  const crates: SceneNode[] = [];
  const colors = ['#d6a46c', '#c8925a', '#b98149'];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) {
    const x = 520 + j * 62 + i * 31, y = 420 - (i + 1) * 60;
    crates.push(shape('rect', x, y, 60, 60, `Crate ${crates.length + 1}`, colors[(i + j) % 3], '#78350f', 3, { cornerRadius: 4 }));
  }
  const p = project('Physics: crates', [small, thrown, ...crates, ground(420)], { guides: [floor(420), wall(0), wall(800)] });
  return withPhysics(p, [
    { node: thrown, at: 0.2, force: 900, direction: -18, spin: 0.5, bounciness: 0.5, friction: 0.5, weight: 8, squash: 0.45 },
    { node: small, at: 1.3, bounciness: 0.7, squash: 0.35 },
    ...crates.map((node) => ({ node, start: 'hit' as const, bounciness: 0.15, friction: 0.4, squash: 0 })),
  ]);
}

// ---------- 17: bouncing balls ----------

function bouncingShowcase(): Project {
  const kinds = [
    { b: 0.2, sq: 0, ss: 0, fill: '#a8a29e', label: 'Bounciness 20 %' },
    { b: 0.55, sq: 0, ss: 0, fill: '#60a5fa', label: '55 %' },
    { b: 0.8, sq: 0.45, ss: 0, fill: '#f97316', label: '80 % · squash' },
    { b: 0.9, sq: 0.6, ss: 0.25, fill: '#ec4899', label: '90 % · jelly, stretch' },
  ];
  const balls = kinds.map((q, i) => ball(130 + i * 180, 70, 30, `Ball ${i + 1}`, q.fill, '#1c1917'));
  const labels = kinds.map((q, i) => text(`Label ${i + 1}`, q.label, 130 + i * 180, 410, 16));
  const p = project('Physics: bouncing balls', [...balls, ground(360, '#d6d3d1'), ...labels], { duration: 5, guides: [floor(360)] });
  return withPhysics(p, balls.map((node, i) => ({ node, at: 0.2 + i * 0.15, bounciness: kinds[i].b, squash: kinds[i].sq, speedStretch: kinds[i].ss, friction: 0.3, rest: 6 })));
}

// ---------- 18: dominoes ----------

function dominoesShowcase(): Project {
  // A ramp (an obstacle: it never moves) the ball rolls down into the first domino.
  // Its low end at (285, 345): the ball leaves it at domino height and strikes the first one high.
  const ramp = shape('rect', 46, 287, 250, 14, 'Ramp', '#78716c', 'none', 0, { cornerRadius: 7 });
  ramp.base.rotation = 24;
  const post = shape('rect', 270, 350, 16, 50, 'Ramp post', '#a8a29e');
  const b = ball(72, 222, 18, 'Ball', '#dc2626', '#7f1d1d');
  const colors = ['#1c1917', '#44403c'];
  const dominoes = Array.from({ length: 11 }, (_, i) => shape('rect', 300 + i * 42, 320, 14, 80, `Domino ${i + 1}`, colors[i % 2], 'none', 0, { cornerRadius: 2 }));
  const p = project('Physics: dominoes', [post, ramp, b, ...dominoes, ground(400)], { duration: 5, guides: [floor(400), wall(800)] });
  return withPhysics(p, [
    { node: ramp, start: 'never', friction: 0.6 },
    { node: post, start: 'never', friction: 0.6 },
    { node: b, at: 0, bounciness: 0.2, friction: 0.6, weight: 4, squash: 0.2 },
    ...dominoes.map((node) => ({ node, start: 'hit' as const, bounciness: 0.05, friction: 0.5, weight: 1, squash: 0, rest: 3 })),
  ]);
}

// ---------- 19: pool break (no gravity) ----------

function poolShowcase(): Project {
  const felt = pathNode('Table', [{ x: 40, y: 40 }, { x: 760, y: 40 }, { x: 760, y: 410 }, { x: 40, y: 410 }], true, { fill: '#15803d', stroke: '#713f12', strokeWidth: 16 });
  const colours = ['#facc15', '#2563eb', '#dc2626', '#7c3aed', '#f97316', '#16a34a', '#7f1d1d', '#1c1917', '#facc15', '#2563eb'];
  const r = 15, balls: SceneNode[] = [];
  let n = 0;
  for (let row = 0; row < 4; row++) for (let j = 0; j <= row; j++) {
    const x = 540 + row * r * 1.75, y = 225 + (j - row / 2) * r * 2.02;
    balls.push(ball(x, y, r, `Ball ${n + 1}`, colours[n % colours.length], '#0c0a09'));
    n++;
  }
  const cue = ball(190, 228, r, 'Cue ball', '#fafaf9', '#78716c');
  const p = project('Physics: pool break', [felt, ...balls, cue], { background: '#292524', duration: 5,
    guides: [floor(410 - 8, { bounciness: 0.8, friction: 0.2 }), floor(40 + 8, { bounciness: 0.8, friction: 0.2 }), wall(40 + 8, { bounciness: 0.8, friction: 0.2 }), wall(760 - 8, { bounciness: 0.8, friction: 0.2 })] });
  const felty = { bounciness: 0.92, friction: 0.15, airDrag: 0.55, squash: 0, rest: 6 };
  return withPhysics(p, [
    { node: cue, at: 0.3, force: 2100, direction: 0, ...felty },
    ...balls.map((node) => ({ node, start: 'hit' as const, ...felty })),
  ], { gravity: 0 });
}

// ---------- 20: throw from the hand ----------

function throwShowcase(): Project {
  // A stick figure whose arm swings underarm; the ball rides in the hand until it lets go, then
  // physics takes over with the speed the swing gave it (Start from its motion).
  const ink = '#1c1917';
  const head = ball(150, 190, 22, 'Head', '#f6f1e7', ink);
  const torso = line('Torso', { x: 150, y: 212 }, { x: 150, y: 320 }, ink, 6);
  const legL = line('Left leg', { x: 150, y: 320 }, { x: 125, y: 400 }, ink, 6);
  const legR = line('Right leg', { x: 150, y: 320 }, { x: 178, y: 400 }, ink, 6);
  const upper = line('Upper arm line', { x: 150, y: 240 }, { x: 205, y: 240 }, ink, 6);
  const fore = line('Forearm line', { x: 205, y: 240 }, { x: 255, y: 240 }, ink, 6);
  const thrown = ball(272, 240, 15, 'Ball', '#f97316', '#7c2d12');
  const forearm = group('Forearm', [fore, thrown], { x: 205, y: 240 });
  const arm = group('Arm', [upper, forearm], { x: 150, y: 240 });
  // Wind back, swing through (the ball lets go at 0.72 s, the arm swinging up and forward), follow through.
  arm.tracks.rotation = [k(0, 90, 'easeInOut'), k(0.35, 165, 'linear'), k(0.8, 20, 'easeOut'), k(1.1, -10, 'easeInOut'), k(1.8, 80, 'easeInOut')];
  forearm.tracks.rotation = [k(0, 0, 'easeInOut'), k(0.35, 15, 'linear'), k(0.8, -15, 'easeOut'), k(1.1, -25, 'easeInOut'), k(1.8, 0, 'easeInOut')];
  const figure = group('Thrower', [legL, legR, torso, head, arm], { x: 150, y: 320 });
  const colors = ['#0ea5e9', '#0284c7', '#0369a1'];
  const cans: SceneNode[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) {
    const x = 648 + j * 36 + i * 18, y = 400 - (i + 1) * 52;
    cans.push(shape('rect', x, y, 34, 52, `Can ${cans.length + 1}`, colors[(i + j) % 3], '#0c4a6e', 2, { cornerRadius: 5 }));
  }
  const p = project('Physics: throw from the hand', [figure, ...cans, ground(400)], { duration: 4, guides: [floor(400), wall(0), wall(800)] });
  return withPhysics(p, [
    { node: thrown, at: 0.72, fromMotion: true, bounciness: 0.45, friction: 0.5, weight: 6, squash: 0.35 },
    ...cans.map((node) => ({ node, start: 'hit' as const, bounciness: 0.2, friction: 0.4, squash: 0 })),
  ]);
}

// ---------- 21: falling shapes ----------

function shapesShowcase(): Project {
  // Shapes of every outline rain into a bin; a spinning paddle (an obstacle with its own turning
  // keys) and a fixed shelf knock them about. Concave stars collide as their hull.
  const palette = ['#f97316', '#0ea5e9', '#16a34a', '#e11d48', '#7c3aed', '#eab308', '#14b8a6'];
  const kinds: { kind: ShapeKind; o?: Partial<typeof opts> }[] = [
    { kind: 'polygon', o: { sides: 3 } }, { kind: 'polygon', o: { sides: 6 } }, { kind: 'star', o: { starPoints: 5, innerRatio: 0.5 } },
    { kind: 'rect', o: { cornerRadius: 6 } }, { kind: 'ellipse' }, { kind: 'polygon', o: { sides: 5 } },
  ];
  // A fixed sequence (no randomness): x, size, time.
  const drops = Array.from({ length: 18 }, (_, i) => ({ x: 110 + ((i * 137) % 560), s: 34 + ((i * 29) % 26), t: 0.15 * i }));
  const shapes = drops.map((d, i) => {
    const q = kinds[i % kinds.length];
    const n = shape(q.kind, d.x, -d.s - 10, d.s, d.s, `Shape ${i + 1}`, palette[i % palette.length], '#1c1917', 2, q.o);
    n.base.rotation = (i * 47) % 90;
    return n;
  });
  const paddle = shape('rect', 300, 182, 200, 16, 'Paddle', '#57534e', 'none', 0, { cornerRadius: 8 });
  paddle.tracks.rotation = [k(0, 0), k(5, -540)];
  const hub = ball(400, 190, 10, 'Hub', '#292524');
  const shelf = shape('rect', 40, 150, 170, 14, 'Shelf', '#78716c', 'none', 0, { cornerRadius: 7 });
  shelf.base.rotation = 18;
  const binL = shape('rect', 60, 300, 14, 120, 'Bin left', '#a8a29e');
  const binR = shape('rect', 726, 300, 14, 120, 'Bin right', '#a8a29e');
  const p = project('Physics: falling shapes', [paddle, hub, shelf, ...shapes, binL, binR, ground(420)], { duration: 5, guides: [floor(420)] });
  return withPhysics(p, [
    { node: paddle, start: 'never', friction: 0.4, bounciness: 0.3 },
    { node: shelf, start: 'never', friction: 0.3 },
    { node: binL, start: 'never' }, { node: binR, start: 'never' },
    ...shapes.map((node, i) => ({ node, at: drops[i].t, bounciness: 0.35, friction: 0.5, squash: 0, spin: ((i % 5) - 2) * 0.3 })),
  ]);
}

// ---------- 28: force points ----------

function forcePointsShowcase(): Project {
  // A tiled badge in one group: a Burst point in its middle kicks every tile outwards at 0.5 s
  // (they bounce off the artboard's edges and slow down in the air), then a Gather point pulls
  // them all back into a heap from 2 s on. No gravity (World → Space).
  const palette = ['#f97316', '#0ea5e9', '#16a34a', '#e11d48', '#7c3aed', '#eab308'];
  const tiles: SceneNode[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
    if ((r === 0 || r === 3) && (c === 0 || c === 4)) continue; // round the corners off
    const s = 34, x = 400 - 2.5 * 38 + c * 38 + 2, y = 225 - 2 * 38 + r * 38 + 2;
    tiles.push(shape('rect', x, y, s, s, `Tile ${tiles.length + 1}`, palette[(r * 5 + c) % palette.length], '#1c1917', 2, { cornerRadius: 6 }));
  }
  const badge = group('Badge', tiles, { x: 0, y: 0 });
  const burst = { ...emptyGroup('Burst', { x: 400, y: 225 }), id: newId() };
  const gather = { ...emptyGroup('Gather', { x: 400, y: 260 }), id: newId() };
  const p = project('Physics: force points', [badge, burst, gather], { duration: 5, guides: [floor(446), floor(4), wall(4), wall(796)] });
  return withPhysics(p, tiles.map((node) => ({ node, bounciness: 0.5, friction: 0.3, airDrag: 0.6, squash: 0 })), { gravity: 0 }, [
    { node: burst, kind: 'push', when: 'once', strength: 900, reach: 300, fade: 0.3, at: 0.5 },
    { node: gather, kind: 'pull', when: 'steady', strength: 900, reach: 0, fade: 0, at: 2, until: 5 },
  ]);
}

// ---------- 29: come together (Backwards) ----------

function comeTogetherShowcase(): Project {
  // A heart of dots, as drawn. A Burst point in its middle blows it apart and the dots slow down
  // in the air; with Backwards on the whole run plays in reverse: the dots fly in from all over,
  // knock into each other on the way and land exactly on the drawing at the end. No gravity.
  const palette = ['#e11d48', '#f43f5e', '#be123c', '#fb7185'];
  const dots: SceneNode[] = [];
  const heart = (u: number) => ({ x: 16 * Math.sin(u) ** 3, y: -(13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u)) });
  for (let i = 0; i < 28; i++) { const q = heart((i / 28) * 2 * Math.PI); dots.push(ball(400 + q.x * 8, 215 + q.y * 8, 9, `Dot ${dots.length + 1}`, palette[i % 4])); }
  for (const [x, y] of [[-40, -30], [40, -30], [0, 0], [-60, 10], [60, 10], [-30, 40], [30, 40], [0, 70], [-20, 0], [20, 0], [0, -40]]) dots.push(ball(400 + x, 215 + y, 9, `Dot ${dots.length + 1}`, palette[dots.length % 4]));
  const heartGroup = group('Heart', dots);
  const burst = { ...emptyGroup('Burst', { x: 400, y: 222 }), id: newId() };
  // Physics ends at 2 s (the heart is whole), then it holds for a second.
  const p = project('Physics: come together', [heartGroup, burst], { duration: 3, guides: [floor(446), floor(4), wall(4), wall(796)] });
  const d = withPhysics(p, dots.map((node) => ({ node, bounciness: 0.4, friction: 0.2, airDrag: 2.5, squash: 0 })), { gravity: 0, backwards: true, to: 2 }, [
    { node: burst, kind: 'push', when: 'once', strength: 1300, reach: 0, fade: 0, at: 0 },
  ]);
  return d;
}

// ---------- 30: shockwave ----------

function shockwaveShowcase(): Project {
  // A field of dots; a Shockwave in the middle at 0.4 s: the ring spreads out at 500 px/s, so
  // the dots near it go first and the far ones after, softer the further they are. No gravity,
  // a little air drag, so the dots drift to a stop as a hollow ring.
  const dots: SceneNode[] = [];
  for (let r = 0; r < 7; r++) for (let c = 0; c < 13; c++) {
    const x = 85 + c * 52 + (r % 2) * 26, y = 69 + r * 52;
    dots.push(ball(x, y, 7, `Dot ${dots.length + 1}`, ['#0ea5e9', '#0284c7', '#38bdf8'][(r + c) % 3]));
  }
  const field = group('Field', dots);
  const wave = { ...emptyGroup('Shockwave', { x: 410, y: 225 }), id: newId() };
  const p = project('Physics: shockwave', [field, wave], { duration: 3, guides: [floor(446), floor(4), wall(4), wall(796)] });
  return withPhysics(p, dots.map((node) => ({ node, bounciness: 0.5, friction: 0.2, airDrag: 1.2, squash: 0 })), { gravity: 0 }, [
    { node: wave, kind: 'push', when: 'once', strength: 700, reach: 500, fade: 0.5, spread: 500, at: 0.4 },
  ]);
}

// ---------- 31: black hole ----------

function blackHoleShowcase(): Project {
  // Confetti scattered round the middle; a Black hole (a pull with 80 % swirl) from 0.3 s: the
  // pieces swing round it clockwise and spiral in, bumping into each other as they pile up.
  const palette = ['#f97316', '#0ea5e9', '#16a34a', '#e11d48', '#7c3aed', '#eab308'];
  const bits: SceneNode[] = [];
  for (let i = 0; i < 30; i++) {
    // Spread evenly round the hole (golden angle), 110–330 px out.
    const a = i * 2.39996, r = 110 + 220 * Math.sqrt(i / 29);
    const w = 14 + (i % 3) * 6, x = 400 + Math.cos(a) * r * 1.15 - w / 2, y = 225 + Math.sin(a) * r * 0.6 - w / 2;
    const n = shape(i % 2 ? 'rect' : 'polygon', x, y, w, i % 2 ? w * 0.5 : w, `Confetti ${i + 1}`, palette[i % palette.length], 'none', 0, { sides: 3 });
    n.base.rotation = (i * 37) % 180;
    bits.push(n);
  }
  const confetti = group('Confetti', bits);
  const hole = { ...emptyGroup('Black hole', { x: 400, y: 225 }), id: newId() };
  const p = project('Physics: black hole', [confetti, hole], { duration: 4, background: '#1c1917' });
  return withPhysics(p, bits.map((node) => ({ node, bounciness: 0.2, friction: 0.3, airDrag: 0.1, squash: 0 })), { gravity: 0 }, [
    { node: hole, kind: 'pull', when: 'steady', strength: 500, reach: 0, fade: 0, swirl: 0.8, at: 0.3, until: 4 },
  ]);
}

// ---------- 32: go home ----------

function goHomeShowcase(): Project {
  // "HI" in tiles. A Burst under it at 0.3 s throws the tiles up and apart; Earth gravity drops
  // them onto the floor in a heap; from 1.5 s every tile goes home (a spring with a little
  // wobble, gravity lets go of it) and the word snaps back together, exactly in place.
  const cells = [
    '#...#.###',
    '#...#..#.',
    '#####..#.',
    '#...#..#.',
    '#...#.###',
  ];
  const palette = ['#f97316', '#fb923c', '#ea580c'];
  const tiles: SceneNode[] = [];
  cells.forEach((row, r) => [...row].forEach((ch, c) => {
    if (ch !== '#') return;
    tiles.push(shape('rect', 400 - 4.5 * 30 + c * 30 + 2, 110 + r * 30 + 2, 26, 26, `Tile ${tiles.length + 1}`, palette[(r + c) % 3], '#7c2d12', 2, { cornerRadius: 5 }));
  }));
  const word = group('HI', tiles);
  const burst = { ...emptyGroup('Burst', { x: 382, y: 300 }), id: newId() };
  const p = project('Physics: go home', [word, burst, ground(420)], { duration: 3.5, guides: [floor(420), wall(4), wall(796)] });
  return withPhysics(p, tiles.map((node) => ({ node, bounciness: 0.3, friction: 0.5, airDrag: 0.1, squash: 0.2, home: 0.45, homeAt: 1.5, homeWobble: 0.35, homeExact: true })), { gravity: 980 }, [
    { node: burst, kind: 'push', when: 'once', strength: 650, reach: 400, fade: 0.3, at: 0.3 },
  ]);
}

// ---------- write ----------

export const PHYSICS_SHOWCASES: [string, () => Project][] = [
  ['16-physics', cratesShowcase],
  ['17-physics-bouncing-balls', bouncingShowcase],
  ['18-physics-dominoes', dominoesShowcase],
  ['19-physics-pool-break', poolShowcase],
  ['20-physics-throw-from-hand', throwShowcase],
  ['21-physics-falling-shapes', shapesShowcase],
  ['28-physics-force-points', forcePointsShowcase],
  ['29-physics-come-together', comeTogetherShowcase],
  ['30-physics-shockwave', shockwaveShowcase],
  ['31-physics-black-hole', blackHoleShowcase],
  ['32-physics-go-home', goHomeShowcase],
];

if (process.argv[1]?.includes('makePhysicsShowcases')) {
  const out = process.argv[2] ?? 'examples';
  const only = process.argv[3];
  mkdirSync(out, { recursive: true });
  for (const [file, make] of PHYSICS_SHOWCASES) {
    if (only && !file.includes(only)) continue;
    writeFileSync(`${out}/${file}.menagori.json`, serializeProject(make()));
    console.log(`${out}/${file}.menagori.json`);
  }
}
