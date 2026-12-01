import { test } from 'node:test';
import assert from 'node:assert/strict';
import { burst } from './motionScripts/burst';
import { motionTargets, computeMotion } from './motionScripts/run';
import { motionValues } from './motionScripts/index';
import { READY_MADE, pickPart, runRecipeOn } from './motionRecipes';
import type { PolishStepRunner } from './motionRecipes';
import { shatter } from './polish/shatterScripts';
import { collectTargets } from './polish/targets';
import { forScript } from './polish/compound';
import { pathNode } from './shapes';
import { emptyProject } from './sample';
import { valueAt } from './interpolate';
import { walk, findNode } from './tree';
import type { PathPoint, Project, SceneNode } from './types';
import { defaultBase } from './types';
import { POLISH_SCRIPTS } from './polish';
import { MOTION_SCRIPTS } from './motionScripts/index';
import { FORCES } from './physics/presets';

const sq = (x: number, y: number, s: number): PathPoint[] => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
const box = (name: string, x: number, y: number, s = 20): SceneNode => {
  const n = pathNode(name, sq(x, y, s), true, { fill: '#ff0000', stroke: 'none', strokeWidth: 1 });
  n.anchor = { x: x + s / 2, y: y + s / 2 };
  return n;
};
const project = (nodes: SceneNode[], duration = 1): Project => { const p = emptyProject(); p.nodes = nodes; p.duration = duration; p.mode = 'animated'; return p; };
const num = (keys: SceneNode['tracks']['x'], t: number, d = 0) => valueAt(keys, t, d) as number;

test('Burst: layers fly out from their middle, turn and fade; the animation gets as long as it needs', () => {
  const left = box('left', 0, 90), right = box('right', 180, 90);
  const p = project([left, right], 1);
  const { result } = computeMotion(p, burst, [left.id, right.id], { start: 0.5, end: 1 }, motionValues(burst, { length: 1.5, ripple: 0 }));
  assert.equal(result.duration, 2);
  const keys = (id: string, prop: string) => result.set.find((s) => s.id === id && s.prop === prop)!.keys;
  assert.ok(num(keys(left.id, 'x'), 2) < -50, 'the left one goes left');
  assert.ok(num(keys(right.id, 'x'), 2) > 50, 'the right one goes right');
  assert.equal(num(keys(left.id, 'x'), 0.5), 0, 'still where it was at the start');
  assert.equal(num(keys(left.id, 'opacity'), 2, 1), 0, 'faded out');
  assert.ok(Math.abs(num(keys(left.id, 'rotation'), 2)) > 1, 'turned');
});

test('Burst keeps keys before its start; Assemble lands where the layers are and keeps keys after its end', () => {
  const a = box('a', 0, 0), b = box('b', 100, 0);
  a.tracks.y = [{ id: 'k1', time: 0, value: -40, easing: 'linear' }, { id: 'k2', time: 0.5, value: 0, easing: 'linear' }, { id: 'k3', time: 3, value: 30, easing: 'linear' }];
  const p = project([a, b], 4);
  const out = computeMotion(p, burst, [a.id, b.id], { start: 0.5, end: 4 }, motionValues(burst, { length: 1 })).result;
  const ya = out.set.find((s) => s.id === a.id && s.prop === 'y')!.keys;
  assert.ok(ya.some((k) => k.id === 'k1'), 'the key before the start stays');
  assert.ok(!ya.some((k) => k.id === 'k3'), 'after the start it bursts instead');
  const back = computeMotion(p, burst, [a.id, b.id], { start: 0.5, end: 4 }, motionValues(burst, { length: 1, assemble: true })).result;
  const yb = back.set.find((s) => s.id === a.id && s.prop === 'y')!.keys;
  const xb = back.set.find((s) => s.id === a.id && s.prop === 'x')!.keys;
  assert.ok(yb.some((k) => k.id === 'k3'), 'the key after the end stays');
  assert.equal(num(xb, 1.5), 0, 'landed where it is');
  assert.notEqual(num(xb, 0.5), 0, 'away at the start');
  assert.equal(num(back.set.find((s) => s.id === a.id && s.prop === 'opacity')!.keys, 0.5, 1), 0, 'hidden at the start');
});

test('Burst in a scaled group: the move is in the group’s own units, so it goes as far on the artboard', () => {
  const inner = box('inner', 0, 0), other = box('other', 100, 0);
  const group: SceneNode = { id: 'g', name: 'g', type: 'group', base: defaultBase({ scale: 2 }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [inner, other] };
  const p = project([group], 2);
  const targets = motionTargets(p, [inner.id, other.id], { start: 0, end: 1 });
  assert.equal(targets[0].parent[0], 2, 'the parent matrix is there');
  const flat = project([box('a', 0, 0), box('b', 200, 0)], 2);
  const vals = motionValues(burst, { length: 1, ripple: 0 });
  const inG = computeMotion(p, burst, [inner.id, other.id], { start: 0, end: 1 }, vals).result;
  const plain = computeMotion(flat, burst, flat.nodes.map((n) => n.id), { start: 0, end: 1 }, vals).result;
  const dx = (r: typeof inG, id: string) => num(r.set.find((s) => s.id === id && s.prop === 'x')!.keys, 1);
  // Same layout on the artboard (the group doubles 0…100 to 0…200): half the move inside the group.
  assert.ok(Math.abs(dx(inG, other.id) * 2 - dx(plain, flat.nodes[1].id)) < 1e-6);
});

test('built-in Shatter: pieces of a shape with a hole, all in one pack, the shape removed, nothing lost', () => {
  const p = emptyProject();
  p.nodes = [{ ...box('logo', 0, 0, 100), geom: { d: 'M0 0 H100 V100 H0 Z M30 30 v40 h40 v-40 z' } }];
  const found = collectTargets(p, 0, { compound: true });
  const prep = forScript(shatter, found);
  assert.equal(prep.found[0].target.parts?.length, 2, 'it takes the shape whole');
  const r = shatter.run({ lasso: { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] }, targets: prep.found.map((f) => f.target), values: { count: 12 }, unit: 1 });
  assert.ok(r.added.length >= 8);
  assert.ok(r.added.every((a) => a.pack === 'shatter' && a.from === p.nodes[0].id));
  assert.deepEqual(r.removed, [p.nodes[0].id]);
  const area = (pts: { x: number; y: number }[]) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return s / 2; };
  const total = r.added.reduce((s, a) => s + (a.parts ?? [a.shape]).reduce((u, ring, k) => u + (k ? -1 : 1) * Math.abs(area(ring.points)), 0), 0);
  assert.ok(Math.abs(total - (10000 - 1600)) < 20, `pieces add up (${total.toFixed(1)})`);
});

test('pickPart: halves by where the drawing is, the largest and the smallest', () => {
  const top = box('top', 0, 0, 30), bottom = box('bottom', 0, 100, 10), right = box('right', 200, 50, 20);
  const p = project([top, bottom, right]);
  const ids = [top.id, bottom.id, right.id];
  assert.deepEqual(pickPart(p, ids, 'upper', 0), [top.id]);
  assert.deepEqual(pickPart(p, ids, 'lower', 0).sort(), [bottom.id, right.id].sort());
  assert.deepEqual(pickPart(p, ids, 'right', 0), [right.id]);
  assert.deepEqual(pickPart(p, ids, 'largest', 0), [top.id]);
  assert.deepEqual(pickPart(p, ids, 'smallest', 0), [bottom.id]);
});

/** A polish step as the editor does it, simplified: built-in scripts, pieces as plain layers next to their source. */
const polishStub: PolishStepRunner = async (p, script, values, ids, t) => {
  const sc = POLISH_SCRIPTS.find((s) => s.id === script)!;
  const found = collectTargets(p, t, { only: new Set(ids), compound: true });
  const prep = forScript(sc, found);
  const r = sc.run({ lasso: { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] }, targets: prep.found.map((f) => f.target), values, unit: 1 });
  const made: string[] = [];
  for (const a of r.added) { const n = pathNode('piece', a.shape.points, true, { fill: '#ff0000', stroke: 'none', strokeWidth: 1 }); p.nodes.push(n); made.push(n.id); }
  p.nodes = p.nodes.filter((n) => !r.removed.includes(n.id));
  return { made, changed: r.changed.map((c) => c.id), ...(r.note ? { note: r.note } : {}) };
};

test('a recipe hands Shatter’s pieces to Burst: one run, every piece animated, a still made into an animation that is long enough', async () => {
  const logo = box('logo', 50, 50, 100);
  const p = project([logo], 1);
  p.mode = 'still';
  const r = await runRecipeOn(p, READY_MADE[0], { ids: [logo.id], start: 0, end: 1 }, polishStub);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  assert.equal(r.animated, true);
  assert.equal(p.mode, 'animated');
  assert.equal(r.longer, 1.2, 'Burst is 1.2 s long');
  assert.ok(r.layers.length >= 15, `${r.layers.length} pieces`);
  assert.ok(!findNode(p.nodes, logo.id), 'the logo became its pieces');
  for (const id of r.layers) {
    const n = findNode(p.nodes, id)!;
    assert.ok(n.tracks.x?.length && n.tracks.opacity?.length, 'each piece bursts');
  }
});

test('a recipe stops with a plain note when a step has nothing to work on, and select steps pick parts', async () => {
  const line = pathNode('line', [{ x: 0, y: 0 }, { x: 50, y: 0 }], false, { fill: 'none', stroke: '#000000', strokeWidth: 2 });
  const p = project([line]);
  const r = await runRecipeOn(p, READY_MADE[0], { ids: [line.id], start: 0, end: 1 }, polishStub);
  assert.ok(!r.ok && /filled or closed shape/.test(r.error), r.ok ? '' : r.error);
  // Shatter → keep only the upper pieces → burst them.
  const logo = box('logo', 0, 0, 100);
  const q = project([logo], 2);
  const upper = await runRecipeOn(q, { id: 'x', name: 'x', steps: [{ kind: 'polish', script: 'shatter', values: { count: 8, style: 'tiles' } }, { kind: 'select', what: 'made', part: 'upper' }, { script: 'burst' }] }, { ids: [logo.id], start: 0, end: 2 }, polishStub);
  assert.ok(upper.ok);
  if (!upper.ok) return;
  let still = 0, moving = 0;
  walk(q.nodes, (n) => { if (n.name === 'piece') { if (n.tracks.x?.length) moving++; else still++; } });
  assert.equal(moving, upper.layers.length);
  assert.ok(still > 0 && moving > 0, 'the lower half stays');
});

test('every ready-made recipe names steps that exist', () => {
  for (const r of READY_MADE) for (const st of r.steps) {
    if (st.kind === 'select' || st.kind === 'ask') continue;
    if (st.kind === 'physics') { if (st.op === 'force') assert.ok(FORCES.some((f) => f.id === st.preset), `${r.name}: ${st.preset}`); continue; }
    const list: { id: string }[] = st.kind === 'polish' ? POLISH_SCRIPTS : MOTION_SCRIPTS;
    assert.ok(list.some((s) => s.id === st.script), `${r.name}: ${st.script}`);
  }
});

// ---------- Physics steps (Phase 2) ----------

test('physics steps: bodies with their settings, a force point at the middle set to its preset, the world as named', async () => {
  const { physicsOf } = await import('./physics/settings');
  const logo = box('logo', 100, 100, 100);
  const p = project([logo], 1);
  const r = await runRecipeOn(p, READY_MADE.find((x) => x.name === 'Shatter & burst (physics)')!, { ids: [logo.id], start: 0.5, end: 1 }, polishStub);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const world = physicsOf(p)!;
  const s = world.settings as unknown as import('./physics/settings').PhysicsSettings;
  assert.equal(s.bodies.length, r.layers.length, 'every piece is physical');
  assert.ok(s.bodies.every((b) => b.bounciness === 0.4 && b.at === 0.5), 'with the step’s settings, from the start');
  assert.equal(s.forces.length, 1);
  const f = s.forces[0], fp = findNode(p.nodes, f.id)!;
  assert.equal(f.kind, 'push');
  assert.equal(f.when, 'once');
  assert.equal(f.at, 0.5);
  assert.deepEqual(fp.anchor, { x: 150, y: 150 }, 'at the middle of the pieces');
  assert.equal(p.duration, 3.5, 'physics runs 3 s from the start');
  assert.equal(world.to, 3.5);
  assert.equal((p.guides ?? []).filter((g) => g.solid && g.axis === 'y').length, 1, 'a floor');
  assert.ok(!r.layers.includes(f.id), 'the force point is not handed on as a layer to work on');
});

test('physics steps leave physics already in the project alone, and stagger starts by height', async () => {
  const { physicsOf, defaultBody } = await import('./physics/settings');
  const ball = box('ball', 0, 0, 10);
  const logo = box('logo', 100, 0, 100);
  const p = project([ball, logo], 1);
  p.generators = [{ id: 'ph', kind: 'physics', label: 'Physics', from: 0, to: 1, settings: { gravity: 500, gravityAngle: 90, backwards: false, bodies: [{ ...defaultBody(ball.id, 0), bounciness: 0.9 }], forces: [] } }];
  p.guides = [{ id: 'floor', axis: 'y', pos: 300, solid: true }];
  const r = await runRecipeOn(p, READY_MADE.find((x) => x.name === 'Crumble')!, { ids: [logo.id], start: 0, end: 1 }, polishStub);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const s = physicsOf(p)!.settings as unknown as import('./physics/settings').PhysicsSettings;
  assert.equal(s.gravity, 500, 'gravity not named: left as it was');
  assert.equal(s.bodies.find((b) => b.id === ball.id)!.bounciness, 0.9, 'the ball keeps its settings');
  assert.equal((p.guides ?? []).length, 1, 'there was a floor already');
  // Starts spread over 1.5 s, the top pieces first.
  const mids = new Map<string, number>();
  for (const id of r.layers) { const n = findNode(p.nodes, id)!; const ys = n.geom.points!.map((q) => q.y); mids.set(id, (Math.min(...ys) + Math.max(...ys)) / 2); }
  const pieces = s.bodies.filter((b) => r.layers.includes(b.id)).sort((a, b) => mids.get(a.id)! - mids.get(b.id)!);
  assert.equal(pieces[0].at, 0, 'the top piece starts first');
  assert.ok(Math.abs(pieces[pieces.length - 1].at - 1.5) < 1e-9, 'the bottom one 1.5 s later');
  for (let i = 1; i < pieces.length; i++) assert.ok(pieces[i].at >= pieces[i - 1].at - 1e-9);
});

test('a physics recipe bakes motion: after the edit every piece has keys from the engine', async () => {
  await import('./physics/generator');
  const { fromInputView, toInputView } = await import('./generators');
  const logo = box('logo', 300, 100, 80);
  const p = project([logo], 1);
  toInputView(p);
  const r = await runRecipeOn(p, READY_MADE.find((x) => x.name === 'Assemble (physics)')!, { ids: [logo.id], start: 0, end: 1 }, polishStub);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  fromInputView(p);
  for (const id of r.layers) {
    const n = findNode(p.nodes, id)!;
    assert.ok(n.tracks.x?.length && n.tracks.y?.length, 'baked x and y');
    // Backwards: they end where they were drawn.
    assert.ok(Math.abs(num(n.tracks.x, 2)) < 0.5 && Math.abs(num(n.tracks.y, 2)) < 0.5, 'landed where drawn');
    assert.ok(Math.abs(num(n.tracks.x, 0)) + Math.abs(num(n.tracks.y, 0)) > 1, 'away at the start');
  }
});

// ---------- Ask steps and Slice (Phase 3) ----------

test('Slice: two parts along a given line (holes and all), in one pack; a line that misses leaves it', async () => {
  const { slice } = await import('./polish/shatterScripts');
  const { toParts } = await import('./polish/compound');
  const EVERY = { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] };
  const sqS = (x: number, y: number, s: number, back = false) => ({ points: back ? sq(x, y, s).reverse() : sq(x, y, s), closed: true });
  const t = { id: 'd', shape: sqS(0, 0, 100), parts: toParts([sqS(0, 0, 100), sqS(30, 30, 40, true)]), filled: true, stroked: false, styleKey: 'a', order: 0 };
  const area = (pts: { x: number; y: number }[]) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return Math.abs(s / 2); };
  const total = (r: ReturnType<typeof slice.run>) => r.added.reduce((s, a) => s + (a.parts ?? [a.shape]).reduce((u, ring, k) => u + (k ? -1 : 1) * area(ring.points), 0), 0);
  // Across the middle, through the hole.
  const r = slice.run({ lasso: EVERY, targets: [t], values: { ax: -10, ay: 50, bx: 110, by: 50 }, unit: 1 });
  assert.equal(r.added.length, 2);
  assert.ok(r.added.every((a) => a.pack === 'slice' && a.from === 'd'));
  assert.ok(Math.abs(total(r) - 8400) < 1);
  // Beside the hole: one part keeps it.
  const beside = slice.run({ lasso: EVERY, targets: [t], values: { ax: 0, ay: 15, bx: 100, by: 15 }, unit: 1 });
  assert.equal(beside.added.filter((a) => a.parts?.length === 2).length, 1);
  // Its own settings: level, through the middle.
  const level = slice.run({ lasso: EVERY, targets: [{ ...t, parts: undefined }], values: { angle: 0, position: 0 }, unit: 1 });
  assert.equal(level.added.length, 2);
  assert.ok(level.added.every((a) => Math.abs(area(a.shape.points) - 5000) < 1));
  // A line that misses: nothing.
  const miss = slice.run({ lasso: EVERY, targets: [t], values: { ax: 0, ay: 200, bx: 100, by: 200 }, unit: 1 });
  assert.equal(miss.added.length, 0);
  assert.match(miss.note ?? '', /misses/);
});

test('ask steps: settings change later steps, a point places the force point, a line goes to Slice, Cancel stops', async () => {
  const { physicsOf } = await import('./physics/settings');
  // Settings: fewer pieces than the recipe's own.
  const logo = box('logo', 0, 0, 100);
  const p = project([logo], 1);
  const asked: string[] = [];
  const r = await runRecipeOn(p, READY_MADE[0], { ids: [logo.id], start: 0, end: 1 }, polishStub, async (req) => {
    asked.push(req.ask);
    assert.equal(req.ask, 'settings');
    if (req.ask !== 'settings') return null;
    assert.deepEqual(req.fields.map((f) => [f.label, f.value]), [['Pieces', 24], ['Distance', 320]]);
    return { values: [{ step: 1, key: 'count', value: 6 }] };
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.ok(r.layers.length >= 4 && r.layers.length <= 8, `${r.layers.length} pieces for 6`);
  assert.equal(READY_MADE[0].steps[1].kind === 'polish' && READY_MADE[0].steps[1].values?.count, 24, 'the recipe itself is not changed');
  // A point: the force point goes there; the editor is shown nothing yet (nothing changed before it).
  const q = project([box('logo', 0, 0, 100)], 1);
  let shown: unknown = 'x';
  const rp = await runRecipeOn(q, READY_MADE.find((x) => x.name === 'Burst from a point')!, { ids: [q.nodes[0].id], start: 0, end: 1 }, polishStub, async (_req, s) => { shown = s; return { point: { x: 10, y: 90 } }; });
  assert.ok(rp.ok);
  assert.equal(shown, null);
  const f = (physicsOf(q)!.settings as unknown as { forces: { id: string }[] }).forces[0];
  assert.deepEqual(findNode(q.nodes, f.id)!.anchor, { x: 10, y: 90 });
  // Without anyone to ask, a point can't be had.
  const none = await runRecipeOn(project([box('logo', 0, 0, 100)], 1), READY_MADE.find((x) => x.name === 'Burst from a point')!, { ids: ['x'], start: 0, end: 1 }, polishStub);
  assert.ok(!none.ok && /click a point/.test(none.error));
  // Cancel.
  const c = await runRecipeOn(project([box('logo', 0, 0, 100)], 1), READY_MADE[0], { ids: ['x'], start: 0, end: 1 }, polishStub, async () => null);
  assert.ok(!c.ok && c.cancelled);
});

test('Slice & slide: the lower part stays solid, the upper part slides off along the cut', async () => {
  await import('./physics/generator');
  const { fromInputView, toInputView } = await import('./generators');
  const { physicsOf } = await import('./physics/settings');
  const block = box('block', 300, 200, 120);
  const p = project([block], 1);
  toInputView(p);
  // A steep cut from the top left to the bottom right.
  const r = await runRecipeOn(p, READY_MADE.find((x) => x.name === 'Slice & slide')!, { ids: [block.id], start: 0, end: 1 }, polishStub, async () => ({ line: [{ x: 290, y: 190 }, { x: 430, y: 330 }] }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const s = physicsOf(p)!.settings as unknown as { bodies: { id: string; start: string }[] };
  assert.equal(s.bodies.length, 2);
  const solid = s.bodies.find((b) => b.start === 'never')!, moving = s.bodies.find((b) => b.start === 'time')!;
  assert.ok(solid && moving);
  fromInputView(p);
  const lower = findNode(p.nodes, solid.id)!, upper = findNode(p.nodes, moving.id)!;
  assert.ok(!lower.tracks.x?.length, 'the solid part keeps still');
  // The upper part is the one above the cut (top right) and it moves down the slope: right and down.
  assert.ok(num(upper.tracks.x, 1.5) > 5 && num(upper.tracks.y, 1.5) > 5, `slid: ${num(upper.tracks.x, 1.5)}, ${num(upper.tracks.y, 1.5)}`);
});

test('Slice along several lines: every part is cut by each line that crosses it', async () => {
  const { slice } = await import('./polish/shatterScripts');
  const EVERY = { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] };
  const t = { id: 'b', shape: { points: sq(0, 0, 100), closed: true }, filled: true, stroked: false, styleKey: 'a', order: 0 };
  // Two level cuts: three bands. A crossing one through all three: six parts.
  const two = slice.run({ lasso: EVERY, targets: [t], values: { lines: '-10 30 110 30;-10 70 110 70' }, unit: 1 });
  assert.equal(two.added.length, 3);
  const cross = slice.run({ lasso: EVERY, targets: [t], values: { lines: '-10 30 110 30;-10 70 110 70;50 -10 50 110' }, unit: 1 });
  assert.equal(cross.added.length, 6);
  // A cut that misses still lets the others cut.
  const miss = slice.run({ lasso: EVERY, targets: [t], values: { lines: '-10 300 110 300;-10 50 110 50' }, unit: 1 });
  assert.equal(miss.added.length, 2);
});

test('select parts: lowest, highest, and everything but a part', async () => {
  const a = box('a', 0, 0, 20), b = box('b', 0, 100, 20), c = box('c', 0, 200, 20);
  const p = project([a, b, c]);
  const ids = [a.id, b.id, c.id];
  assert.deepEqual(pickPart(p, ids, 'lowest', 0), [c.id]);
  assert.deepEqual(pickPart(p, ids, 'highest', 0), [a.id]);
  const r = await runRecipeOn(p, { id: 'x', name: 'x', steps: [{ kind: 'select', what: 'start', part: 'lowest', invert: true }, { script: 'burst' }] }, { ids, start: 0, end: 1 }, polishStub);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.layers.sort(), [a.id, b.id].sort());
});

test('Slice & slide with two cuts: the bottom part stays, the two above slide one after another from the top', async () => {
  const { physicsOf } = await import('./physics/settings');
  const block = box('block', 300, 100, 150);
  const p = project([block], 1);
  const r = await runRecipeOn(p, READY_MADE.find((x) => x.name === 'Slice & slide')!, { ids: [block.id], start: 0.5, end: 1 }, polishStub, async (req) => {
    assert.equal(req.ask === 'line' && req.many, true, 'it asks for one or more cuts');
    return { lines: [[{ x: 280, y: 130 }, { x: 470, y: 160 }], [{ x: 280, y: 190 }, { x: 470, y: 220 }]] };
  });
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const s = physicsOf(p)!.settings as unknown as { bodies: { id: string; start: string; at: number }[] };
  assert.equal(s.bodies.length, 3, 'three parts, all in the world');
  const mid = (id: string) => { const ys = findNode(p.nodes, id)!.geom.points!.map((q) => q.y); return ys.reduce((x, y) => x + y, 0) / ys.length; };
  const sorted = s.bodies.slice().sort((x, y) => mid(x.id) - mid(y.id));
  assert.equal(sorted[2].start, 'never', 'the bottom part is solid');
  assert.deepEqual(sorted.slice(0, 2).map((b) => [b.start, b.at]), [['time', 0.5], ['time', 1.5]], 'the top one first, the next a second later');
});
