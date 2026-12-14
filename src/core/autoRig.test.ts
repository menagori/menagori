import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRig, planRig } from './autoRig';
import type { RigPart } from './autoRig';
import { drawList } from './drawList';
import { contentOutlines, contentPoints, layerMatrices } from './worldPoints';
import { bonesOf, chainFor } from './rig';
import { makeShape, pathNode } from './shapes';
import { upsertKey } from './keyframes';
import type { Project, SceneNode, Vec } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const rect = (name: string, x0: number, y0: number, x1: number, y1: number) => { const n = makeShape('rect', { x: x0, y: y0 }, { x: x1, y: y1 }, o, name); n.base.stroke = 'none'; return n; };
const line = (name: string, a: Vec, b: Vec) => pathNode(name, [a, b], false, { fill: 'none', stroke: '#000', strokeWidth: 6 });
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 600, height: 500, fps: 30, duration: 2, background: '#fff', nodes } as Project);

function partsOf(p: Project, t = 0): RigPart[] {
  const layers = layerMatrices(drawList(p, t).items);
  return p.nodes.map((n) => ({ id: n.id, outlines: contentOutlines(layers.get(n.id)!.item.body, layers.get(n.id)!.world) }));
}
/** Every part's drawing on the artboard, by name. */
function drawing(p: Project, names: string[], t = 0) {
  const layers = layerMatrices(drawList(p, t).items);
  const byName = new Map<string, string>();
  const walk = (l: SceneNode[]) => l.forEach((n) => { if (names.includes(n.name) && n.type !== 'group') byName.set(n.name, n.id); if (n.children) walk(n.children); });
  walk(p.nodes);
  return names.map((nm) => { const l = layers.get(byName.get(nm)!)!; return JSON.stringify(contentPoints(l.item.body, l.world).map((q) => [q.x.toFixed(4), q.y.toFixed(4)])); });
}
const rig = (p: Project) => {
  const plan = planRig(partsOf(p));
  buildRig(p.nodes, plan, (q) => q, { x: 300, y: 260 });
  return plan;
};

function blockFigure() {
  // Arms out sideways (each part overlaps the next where they join); the left hand hangs down
  // from the forearm's end.
  return [
    rect('head', 285, 150, 315, 205),
    rect('upper arm L', 220, 205, 284, 221), rect('forearm L', 160, 205, 226, 221), rect('hand L', 160, 216, 172, 314),
    rect('torso', 280, 200, 320, 320),
    rect('upper arm R', 316, 205, 380, 221), rect('forearm R', 374, 205, 440, 221),
    rect('thigh L', 282, 312, 298, 370), rect('shin L', 282, 362, 298, 420),
    rect('thigh R', 302, 312, 318, 370), rect('shin R', 302, 362, 318, 420),
  ];
}

test('a figure of blocks: the torso is the root; joints where parts overlap at their ends', () => {
  const p = proj(blockFigure());
  const names = p.nodes.map((n) => n.name);
  const before = drawing(p, names);
  const plan = rig(p);
  assert.equal(p.nodes.length, 1, 'one rig');
  const bones = bonesOf(p.nodes);
  const byName = (nm: string) => [...bones.values()].find((b) => b.node.name === nm)!;
  assert.equal(p.nodes[0].name, 'torso');
  assert.deepEqual(chainFor(bones, byName('hand L').id).map((id) => bones.get(id)!.node.name), ['upper arm L', 'forearm L', 'hand L']);
  assert.deepEqual(chainFor(bones, byName('shin R').id).map((id) => bones.get(id)!.node.name), ['thigh R', 'shin R']);
  assert.equal(byName('head').parent, byName('torso').id);
  // Pivots at the joints: the elbow is in the middle of where forearm and upper arm overlap.
  const elbow = byName('forearm L').node.anchor;
  assert.ok(Math.abs(elbow.x - 223) < 2 && Math.abs(elbow.y - 213) < 2, `elbow ${JSON.stringify(elbow)}`);
  const shoulder = byName('upper arm L').node.anchor;
  assert.ok(Math.abs(shoulder.x - 282) < 2, `shoulder ${JSON.stringify(shoulder)}`);
  assert.equal(plan.loose.length, 0);
  // Nothing moved.
  assert.deepEqual(drawing(p, names), before);
});

test('a stick figure of lines meeting at their ends', () => {
  const head = makeShape('ellipse', { x: 280, y: 160 }, { x: 320, y: 200 }, o, 'head');
  const parts = [
    head, line('torso', { x: 300, y: 200 }, { x: 300, y: 300 }),
    line('arm L', { x: 300, y: 220 }, { x: 260, y: 260 }), line('hand L', { x: 260, y: 260 }, { x: 240, y: 300 }),
    line('leg L', { x: 300, y: 300 }, { x: 280, y: 380 }), line('leg R', { x: 300, y: 300 }, { x: 320, y: 380 }),
  ];
  const p = proj(parts);
  const names = parts.map((n) => n.name), before = drawing(p, names);
  rig(p);
  const bones = bonesOf(p.nodes);
  const byName = (nm: string) => [...bones.values()].find((b) => b.node.name === nm)!;
  assert.equal(p.nodes[0].name, 'torso');
  assert.deepEqual(chainFor(bones, byName('hand L').id).map((id) => bones.get(id)!.node.name), ['arm L', 'hand L']);
  const knee = byName('leg R').node.anchor;
  assert.ok(Math.hypot(knee.x - 300, knee.y - 300) < 4, `leg R pivots at the hip: ${JSON.stringify(knee)}`);
  const wrist = byName('hand L').node.anchor;
  assert.ok(Math.hypot(wrist.x - 260, wrist.y - 260) < 4, `hand pivots at the wrist: ${JSON.stringify(wrist)}`);
  assert.deepEqual(drawing(p, names), before);
});

test('a part that touches nothing stays out; stacking order and keys are kept', () => {
  const body = rect('body', 200, 200, 300, 300);
  const arm = rect('arm', 290, 220, 380, 240);
  const hat = rect('hat', 500, 20, 540, 60);
  upsertKey(arm, 'x', 0, 0, 'linear'); upsertKey(arm, 'x', 1, 30, 'linear');
  // Order (lists draw in order: first is furthest back): arm, then body, then hat.
  const p = proj([arm, body, hat]);
  const before1 = drawing(p, ['arm', 'body'], 1);
  const plan = rig(p);
  assert.deepEqual(plan.loose, [hat.id]);
  assert.deepEqual(p.nodes.map((n) => n.name), ['body', 'hat'], 'the rig takes its first part\'s place; the hat stays');
  // Inside the rig the arm (a limb group) keeps its place before the body.
  assert.deepEqual(p.nodes[0].children!.map((n) => n.name), ['arm', 'body']);
  assert.deepEqual(drawing(p, ['arm', 'body'], 1), before1, 'its own keys still move it the same');
  assert.equal(p.nodes[0].children![0].children![0].tracks.x?.length, 2);
});

test('a joint beats a part lying over another and an accidental graze', async () => {
  const { findJoint } = await import('./autoRig');
  const outl = (n: SceneNode) => partsOf(proj([n]))[0].outlines;
  const upper = rect('upper', 268, 205, 284, 265), fore = rect('fore', 268, 258, 284, 318);
  const torso = rect('torso', 280, 200, 320, 320), thigh = rect('thigh', 282, 312, 298, 370);
  const elbow = findJoint(outl(fore), outl(upper))!.strength;
  assert.ok(elbow > findJoint(outl(fore), outl(torso))!.strength, 'lying along the body is weaker than the elbow');
  assert.ok(elbow > findJoint(outl(fore), outl(thigh))!.strength, 'grazing a corner is weaker than the elbow');
});
