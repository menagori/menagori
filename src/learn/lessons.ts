// Hands-on lessons. Every step asks the learner to do something in the real editor; `done`
// watches the editor state and the lesson moves on by itself when it is true. Steps without
// `done` show a "Next" button (things menagori cannot see, like a file download).

import { isPolishTool } from '../state/polishTools';
import { PEN_ACTIONS, penAction } from '../core/penButtons';
import type { PenSlot } from '../core/penButtons';
import { getPenButtons } from '../ui/penButtonPrefs';
import { FOXPACK } from '../features';
import { resolveProps } from '../core/interpolate';
import type { EditorState, ToolId } from '../state/store';
import type { AssistantKind, SceneNode, ShapeValue } from '../core/types';
import { activeAssistantOf, insideGroupOf, pencilOnGrid, phaseOf } from '../state/store';
import { isStill } from '../core/projectMode';
import { lookupNode, walk } from '../core/tree';
import { parseSubpaths } from '../core/pathPoints';
import { nodeReduction } from '../core/keyReduce';
import { inputView } from '../core/generators';
import { physicsSettings } from '../core/physics/settings';
import { bonesOf } from '../core/rig';
import { canBeSpringy, springSettings } from '../core/springs';
import { skinSettings } from '../core/skin';

/** The selected layer is path data of several parts (an imported icon, a shape with a hole). */
function severalParts(s: EditorState): boolean {
  const n = s.selectedId ? lookupNode(s.project.nodes, s.selectedId) : null;
  return !!n && n.type === 'path' && !n.geom.points && !!n.geom.d && (parseSubpaths(n.geom.d)?.length ?? 0) > 1;
}

export interface StepCtx {
  /** Editor state when this step started. */
  start: EditorState;
  /** Editor state when the lesson started. */
  lessonStart: EditorState;
}

type Dyn<T> = T | ((s: EditorState) => T);

export interface Step {
  /** What to do. **bold** is supported. */
  text: Dyn<string>;
  /** CSS selector of the thing to highlight (optional). */
  target?: Dyn<string | undefined>;
  /** Finished? Leave out for steps the learner confirms with "Next". */
  done?: (s: EditorState, ctx: StepCtx) => boolean;
  /** Step can be skipped (it shows "Skip" more prominently). */
  optional?: boolean;
}

export interface Lesson {
  id: string;
  title: string;
  summary: string;
  minutes: number;
  steps: Step[];
  /** Lesson to suggest when this one is finished. */
  next?: string;
  /**
   * Needs a timeline: a first step asks for **Add animation** when the project is a still
   * (passed by itself when it is already animated).
   */
  animated?: boolean;
}

// ---------- helpers ----------
// Tips and lesson checks run on every change: these are cached by the layer list (edits make a
// new one), so a project with thousands of layers isn't walked again on every pointer move.
const allCache = new WeakMap<SceneNode[], SceneNode[]>();
export const allNodes = (s: EditorState): SceneNode[] => {
  let out = allCache.get(s.project.nodes);
  if (!out) {
    const list: SceneNode[] = [];
    walk(s.project.nodes, (n) => list.push(n));
    allCache.set(s.project.nodes, list);
    out = list;
  }
  return out;
};
const byId = (s: EditorState, id: string | null | undefined) => (id ? lookupNode(s.project.nodes, id) ?? undefined : undefined);
const sel = (s: EditorState) => byId(s, s.selectedId);
const addedSince = (s: EditorState, from: EditorState) => {
  const ids = new Set(allNodes(from).map((n) => n.id));
  return allNodes(s).filter((n) => !ids.has(n.id));
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pathTimes = (n: SceneNode) => (n.tracks.x ?? []).filter((k) => (n.tracks.y ?? []).some((y) => Math.abs(y.time - k.time) < 1e-6)).length;
const keyCount = (n: SceneNode | undefined) => (n ? Object.values(n.tracks).reduce((t, k) => t + (k?.length ?? 0), 0) : 0);
const bucketFills = (s: EditorState) => allNodes(s).filter((n) => n.bucketFill).length;
const drawable = (n: SceneNode) => n.type !== 'group' && n.type !== 'text';
/** Short "keyboard or pen" wording. */
const kp = (s: EditorState, keys: string, pen: string) => (s.tabletMode ? pen : keys);
/** The tool's button in the top bar: its own, or More tools (the lesson card then says so: LearnLayer). */
const tool = (id: ToolId) => `.toolbar button[data-tools~="${id}"]`;
/** Which pen button opens the quick menu with the tool in use (Settings → Pen buttons), in words, or null. */
function quickButton(s: EditorState): string | null {
  const names = { lowerClick: '**lower** side button', upperClick: '**upper** side button', eraser: 'eraser end' } as const;
  const slot = (['lowerClick', 'upperClick', 'eraser'] as const).find((sl) => penAction(getPenButtons(), s.tool, sl) === 'quickMenu');
  return slot ? names[slot] : null;
}
/** What a pen button does now, in words (Settings → Pen buttons). */
const penDoes = (s: EditorState, slot: PenSlot) => PEN_ACTIONS[penAction(getPenButtons(), s.tool, slot)].label;
/** What the side buttons do while drawing a Pencil stroke, in words (Settings → Pen buttons), or null when neither places / takes back corners. */
function strokeButtons(s: EditorState): string | null {
  const st = getPenButtons().stroke;
  const part = (b: 'lower' | 'upper') => st[b] === 'corner' ? `the **${b} button** drops a corner where you are` : st[b] === 'takeBack' ? `the **${b} button** removes the last one` : st[b] === 'nextAssistant' ? `the **${b} button** switches to the next assistant` : st[b] === 'previousAssistant' ? `the **${b} button** switches to the previous assistant` : null;
  if (!s.tabletMode) return null;
  const ps = [part('lower'), part('upper')].filter(Boolean);
  return ps.length ? ps.join(', ') : null;
}
const quick = (s: EditorState) => { const b = s.tabletMode ? quickButton(s) : null; return b ? ` (or the quick menu: the ${b.replace(/\*\*/g, '')})` : ''; };

/** Two path layers have a point on the same spot (their position offsets counted). */
const sharedPoint = (s: EditorState): boolean => {
  const pts: { id: string; x: number; y: number }[] = [];
  for (const n of allNodes(s)) {
    if (n.type !== 'path' || !n.geom.points) continue;
    for (const p of n.geom.points) pts.push({ id: n.id, x: p.x + n.base.x, y: p.y + n.base.y });
  }
  return pts.some((a, i) => pts.some((b, j) => j > i && a.id !== b.id && Math.hypot(a.x - b.x, a.y - b.y) < 0.5));
};
/** How many layers look different now than at `from` (outline or keyframes). */
const changedLayers = (s: EditorState, from: EditorState) => allNodes(s).filter((n) => { const o = byId(from, n.id); return !!o && !same({ g: n.geom, t: n.tracks }, { g: o.geom, t: o.tracks }); }).length;
/** Low-poly lessons: meshes (groups with faces the tool made), their faces, and parts. */
const meshGroups = (s: EditorState) => allNodes(s).filter((n) => n.type === 'group' && !!n.children?.some((c) => c.autoFill !== undefined));
const meshes = (s: EditorState) => meshGroups(s).length;
const meshFaces = (s: EditorState) => allNodes(s).filter((n) => n.type === 'path' && n.autoFill !== undefined).length;
const parts = (s: EditorState) => allNodes(s).filter((n) => n.type === 'group' && /^Part \d+$/.test(n.name)).length;

const pouches = (s: EditorState) => allNodes(s).filter((n) => !!n.pouch);
/** Any group's own Rotation changed since `from` (a pose). */
const rotated = (s: EditorState, from: EditorState) => allNodes(s).some((n) => { const o = byId(from, n.id); return n.type === 'group' && !!o && (n.base.rotation !== o.base.rotation || JSON.stringify(n.tracks.rotation) !== JSON.stringify(o.tracks.rotation)); });
/** Physical layers' settings. */
const bodies = (s: EditorState) => { const g = s.project.generators?.find((x) => x.kind === 'physics'); return g ? physicsSettings(g).bodies : []; };
/** The project's constraints of a kind (pin, look at, hold). */
const constraints = (s: EditorState, kind?: string) => (s.project.generators ?? []).filter((g) => (kind ? g.kind === kind : ['pin', 'lookAt', 'hold'].includes(g.kind)));
/** The project's springy bones' settings. */
const springs = (s: EditorState) => (s.project.generators ?? []).filter((g) => g.kind === 'spring').map(springSettings);
/** The project's skins (shapes bound to bones). */
const skins = (s: EditorState) => (s.project.generators ?? []).filter((g) => g.kind === 'skin').map(skinSettings);
const forces = (s: EditorState) => { const g = s.project.generators?.find((x) => x.kind === 'physics'); return g ? physicsSettings(g).forces : []; };

const nothingSelected: Step = {
  text: (s) => `Click an empty spot next to the artboard${s.tabletMode ? '' : ' (or press Esc)'} so nothing is selected: Properties now shows the **Project**.`,
  target: 'svg.artboard',
  done: (s) => !s.selectedId,
};

const selectLayer: Step = {
  text: 'Select a layer: click it on the canvas or in **Layers**.',
  target: '.layer-list',
  done: (s) => !!sel(s) && sel(s)!.type !== 'group',
};

const LESSON_LIST: Lesson[] = [
  {
    id: 'basics',
    title: 'Draw, move and play',
    summary: 'The editor in two minutes: draw a shape, move it, colour it, play.',
    minutes: 2,
    next: 'transform',
    steps: [
      { text: (s) => `Pick the **Shapes** tool in the top bar${quick(s)}.`, target: tool('shape'), done: (s) => s.tool === 'shape' },
      { text: 'Drag on the white artboard to draw a shape.', target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).length > 0 },
      {
        text: (s) => `Switch to **Select** (${kp(s, 'V', 'top bar or quick menu')}) and drag your shape somewhere else.`,
        target: tool('select'),
        done: (s, c) => s.tool === 'select' && !!sel(s) && !same(sel(s)!.base, byId(c.start, s.selectedId)?.base ?? sel(s)!.base) ,
      },
      { text: 'Give it a new colour: **Fill** under Appearance on the right.', target: '#f-fill', done: (s, c) => !!sel(s) && byId(c.start, s.selectedId)?.base.fill !== sel(s)!.base.fill },
      { text: 'New projects are **still pictures**: draw, colour and export them as SVG or PNG. To make things move, press **Add animation** at the top: a timeline appears below the canvas.', target: '[data-add-animation]', done: (s) => !isStill(s.project) },
      { text: (s) => `Press **Play** at the bottom left${s.tabletMode ? '' : ' (or Space)'}. Your new shape doesn’t move yet: that is the next lesson.`, target: '.play-btn', done: (s) => s.playing },
      { text: 'One last thing: can’t find something? Press **⌘K** and type what you want to do (it is also under Project → **Shortcuts**), such as “fade in”, “export” or “artboard”. **More tools** (▾, at the end of the tools) has the ones without a button, each with a line on what it does; **Settings** chooses which tools get a button. Press **Finish**.' },
    ],
  },
  {
    id: 'transform',
    title: 'Resize, rotate and duplicate',
    summary: 'Handles on the canvas, squash and stretch, and copies of layers with their animation.',
    minutes: 2,
    next: 'tweens',
    steps: [
      { text: (s) => `Use **Select** (${kp(s, 'V', 'top bar or quick menu')}) and click a shape.`, target: tool('select'), done: (s) => s.tool === 'select' && !!sel(s) && sel(s)!.type !== 'group' },
      {
        text: 'Drag a **square handle** on the frame to resize. The outline itself changes; stroke and rounded corners keep their size.',
        target: '.sel-handle.live[data-handle="1,1"]',
        done: (s, c) => !!sel(s) && !same(sel(s)!.geom, byId(c.start, s.selectedId)?.geom),
      },
      { text: (s) => (s.tabletMode ? 'Hold **Shift** while dragging a corner to keep the proportions, or skip this if your keyboard is away.' : 'Now hold **Shift** while dragging a corner: the proportions stay the same. **Alt** resizes from the centre.'), target: '.sel-handle.live[data-handle="1,1"]', optional: true, done: (s, c) => !!sel(s) && !same(sel(s)!.geom, byId(c.start, s.selectedId)?.geom) },
      { text: 'Drag the **round knob** to rotate. Shift snaps to 15° steps; hold Alt to turn a copy instead.', target: '.rot-knob', done: (s, c) => !!sel(s) && (sel(s)!.base.rotation !== byId(c.start, s.selectedId)?.base.rotation || (sel(s)!.tracks.rotation?.length ?? 0) !== (byId(c.start, s.selectedId)?.tracks.rotation?.length ?? 0)) },
      { text: 'The buttons in the bar above the canvas give it a **quarter turn** or **flip** it (⇧H left-right, ⇧V upside down). Try one.', target: '.opt-turn', optional: true, done: (s, c) => !!sel(s) && !same([sel(s)!.base.rotation, sel(s)!.tracks.rotation, sel(s)!.geom], [byId(c.start, s.selectedId)?.base.rotation, byId(c.start, s.selectedId)?.tracks.rotation, byId(c.start, s.selectedId)?.geom]) },
      { text: 'Squash it: in **Properties → Transform**, set **Stretch** to **-30**. It flattens and gets wider, keeping its area. **Direction** says which way (90 = up and down), and it stays that way when the layer turns.', target: '#f-stretch', optional: true, done: (s, c) => !!sel(s) && ((sel(s)!.base.stretch ?? 0) !== (byId(c.start, s.selectedId)?.base.stretch ?? 0) || (sel(s)!.tracks.stretch?.length ?? 0) !== (byId(c.start, s.selectedId)?.tracks.stretch?.length ?? 0)) },
      { text: (s) => `Duplicate the layer with ${kp(s, '**⌘D**', '**Duplicate** in the pen bar')}. The copy keeps its animation and effects.`, target: (s) => (s.tabletMode ? '.pen-bar button[aria-label="Duplicate"]' : '.layer-list'), done: (s, c) => allNodes(s).length > allNodes(c.start).length },
      { text: (s) => (s.tabletMode ? 'With a keyboard, **Alt-drag** a layer to drag out a copy. Press **Next**.' : 'Faster still: hold **Alt** and drag a layer. You drag out a copy and the original stays put.'), target: 'svg.artboard', optional: true, done: (s, c) => !s.tabletMode && allNodes(s).length > allNodes(c.start).length },
      { text: (s) => (s.tabletMode ? 'Copy and Paste in the pen bar work the same way. Press **Next**.' : '**⌘C** and **⌘V** copy and paste layers, even into another project or browser tab; **⇧⌘V** pastes them exactly where they were. Try it, then press **Next**.') },
      { text: (s) => `Many copies at once: **Repeat…** (right-click a layer${s.tabletMode ? '' : ', or **⇧⌘D**'}) makes a grid, a ring round a centre or a row along a path, with a live preview; on an animated project each copy can start a little later. Press **Next**.` },
      { text: (s) => (s.tabletMode ? 'To give other layers the same colours and stroke, right-click a layer in the **Layers** panel: **Copy style**, then select the others and **Paste style**. Press **Next**.' : 'To give other layers the same colours and stroke: select them, pick the **Style** tool (**I**) and click the shape whose look they should take. **⌥⌘C** / **⌥⌘V** (copy and paste style, also in the right-click menu) do the same. Press **Next**.') },
    ],
  },
  {
    id: 'tweens',
    title: 'Animate with keyframes',
    summary: 'Key a property, change it later in time, and menagori fills in the motion.',
    minutes: 3,
    next: 'views',
    animated: true,
    steps: [
      selectLayer,
      { text: (s) => `Put the playhead at the start: press **Go to start** (⏮) at the bottom left${s.tabletMode ? '' : ' or Home'}.`, target: 'button[aria-label="Go to start"]', done: (s) => s.time < 0.001 },
      { text: 'Click the **◇** next to **X** in Properties. It turns solid: X is keyed at 0 s.', target: 'button[aria-label="Add X keyframe"]', done: (s) => (sel(s)?.tracks.x?.length ?? 0) >= 1 },
      { text: 'Click the ruler around **1.5s** to move the playhead.', target: '.tl-row.ruler .tl-lane', done: (s, c) => s.time > 0.3 && Math.abs(s.time - c.start.time) > 0.05 },
      { text: 'Now change **X**: type a new value or drag the layer. A second keyframe appears by itself.', target: '#f-x', done: (s) => (sel(s)?.tracks.x?.length ?? 0) >= 2 },
      { text: 'Press **Play** and watch it move.', target: '.play-btn', done: (s) => s.playing },
      {
        text: 'Open the layer in the timeline with the small **›** in front of its name to see its keyframes.',
        target: (s) => (sel(s) ? `button[aria-label="Expand ${sel(s)!.name}"]` : undefined),
        done: (s) => !!s.selectedId && !!s.expanded[s.selectedId],
      },
      { text: 'Click one of the **X** keyframes (◆) in the timeline.', target: 'button[aria-label^="X keyframe at"]', done: (s) => s.selectedKeys.some((k) => k.prop === 'x') },
      {
        text: 'Pick a different **Easing** in Properties and play again: same move, different feel.',
        target: '#key-easing',
        done: (s, c) => { const a = sel(s)?.tracks.x, b = byId(c.start, s.selectedId)?.tracks.x; return !!a && !!b && a.some((k) => b.find((o) => o.id === k.id)?.easing !== k.easing); },
      },
      { text: 'Every property with a **◇** works the same way: rotation, scale, opacity, colours… And to move the **whole** animation somewhere else, hold **Alt** while dragging the layer (a plain drag moves only the moment at the playhead). Try one on your own, then press **Next**.' },
    ],
  },
  {
    id: 'views',
    title: 'Draw and Animate',
    summary: 'Two views of an animation: change the drawing everywhere at once, or key a moment.',
    minutes: 2,
    next: 'motion',
    animated: true,
    steps: [
      { text: 'An animation has two views at the top: **Animate** keys every change at the playhead. Press **Draw** (or ⇧Tab).', target: '.phase-switch [data-phase="draw"]', done: (s) => phaseOf(s) === 'draw' },
      { text: 'Switching to Draw asks how changes to animated layers apply. Pick **The whole animation**: every keyframe changes alike and none is added.', target: '.scope-ask', done: (s) => !s.scopeAsk && phaseOf(s) === 'draw' },
      {
        text: 'Move or recolour an animated layer, then play it: the whole animation changed.',
        target: 'svg.artboard',
        done: (s, c) => changedLayers(s, c.start) > 0 || allNodes(s).some((n) => { const o = byId(c.start, n.id); return !!o && !same(n.base, o.base); }),
      },
      { text: 'The message after the change offers the other way (**Only this key instead**). To change your choice for good, click **Draw** again. Press **Next**.', target: '.phase-switch [data-phase="draw"]' },
      { text: 'Back to **Animate** to key moments again.', target: '.phase-switch [data-phase="animate"]', done: (s) => phaseOf(s) === 'animate' },
      { text: 'Done animating and only need a picture? **Make still…** in the menagori menu keeps what is at the playhead and removes the animation (⌘Z brings it back). Press **Next**.', target: '.app-menu-btn' },
      { text: 'Want fewer buttons while drawing? **Settings…** in the menagori menu shows every tool at work: **Keep** gives it a button, **Hide** puts it under **More tools** (its key still works), for each view. It also picks which sections each view shows (presets: Everything, Simple drawing, Simple animation, Animator). Rarely used sections (Shadow, Mask, Smear, Physics, Pouch) show once a layer uses them, and wait under **More…** at the foot of Properties until then. Lessons always show everything. Press **Finish**.', target: '.app-menu-btn' },
    ],
  },
  {
    id: 'motion',
    title: 'Motion paths',
    summary: 'Curve the route a layer travels, and let it turn along the way.',
    minutes: 3,
    next: 'motion-pencil',
    animated: true,
    steps: [
      selectLayer,
      { text: (s) => `Put the playhead at the start (**Go to start**${s.tabletMode ? '' : ' or Home'}).`, target: 'button[aria-label="Go to start"]', done: (s) => s.time < 0.001 },
      { text: 'Click the **◇** next to **X**. X and Y are keyed together: that is the first point of the path.', target: 'button[aria-label="Add X keyframe"]', done: (s) => (sel(s)?.tracks.x?.length ?? 0) >= 1 && (sel(s)?.tracks.y?.length ?? 0) >= 1 },
      { text: 'Move the playhead to about **1.5 s** on the ruler.', target: '.tl-row.ruler .tl-lane', done: (s, c) => s.time > 0.3 && Math.abs(s.time - c.start.time) > 0.05 },
      { text: 'Drag the layer to a new spot on the artboard. A dotted path appears with a ◆ at each end.', target: 'svg.artboard', done: (s) => !!sel(s) && pathTimes(sel(s)!) >= 2 },
      { text: '**Alt-drag** one of the ◆ dots: curve handles come out and the path bends. Double-clicking a ◆ smooths or straightens it.', target: '.motion-dot', done: (s) => !!sel(s) && (sel(s)!.tracks.x ?? []).some((k) => k.pathIn || k.pathOut) },
      { text: 'Press **Play**: the layer follows the curve.', target: '.play-btn', done: (s) => s.playing },
      { text: 'Turn on **Auto-orient** under Motion path in Properties: the layer turns to face where it is going.', target: '.panel.right', done: (s) => !!sel(s)?.autoOrient, optional: true },
      { text: 'Drag the round handles to reshape the curve; Alt-drag a handle to make a sharp corner. Press **Finish**.', target: '.motion-handle' },
    ],
  },
  {
    id: 'motion-pencil',
    title: 'Draw how it moves',
    summary: 'Draw a path with the Motion pencil: the layer follows it at the speed you drew, pauses included.',
    minutes: 2,
    next: 'motion-scripts',
    animated: true,
    steps: [
      selectLayer,
      { text: (s) => `Pick the **Motion pencil**${quick(s)} (**⇧N**).`, target: tool('motion'), done: (s) => s.tool === 'motion' },
      { text: 'Draw on the artboard where the layer should go: start slowly, speed up, and hold still for a moment on the way. The layer follows your pen while the playhead runs.', target: 'svg.artboard', done: (s, c) => !!sel(s) && pathTimes(sel(s)!) >= 2 && !same(sel(s)!.tracks.x, byId(c.start, s.selectedId)?.tracks.x) },
      { text: 'Press **Play**: it moves exactly as you drew it, and waits where you held still.', target: '.play-btn', done: (s) => s.playing },
      { text: 'Pick **½×** above the canvas and draw again from the same moment: you draw in slow motion, and it plays twice as fast. Drawing over the same time replaces only that stretch.', target: '.tool-options', done: (s, c) => s.toolOptions.motionSpeed === 0.5 && !same(sel(s)?.tracks.x, byId(c.start, s.selectedId)?.tracks.x), optional: true },
      { text: 'Pick **Turn** at the start of the bar and drag up and down: the layer turns as you go, while the playhead runs (**Size** and **Fade** work the same way). Pick **Path** again when you are done.', target: '.tool-options', done: (s) => (sel(s)?.tracks.rotation?.length ?? 0) >= 2, optional: true },
      { text: '**Timing: Even speed** keeps your path but moves steadily; **Eased** starts and stops softly. **Loop** closes a path that ends near its start, and with several layers selected **One after another** starts each a little later. Drawing past the end makes the animation longer. Press **Finish**.', target: '.tool-options' },
    ],
  },
  {
    id: 'motion-scripts',
    title: 'Polish the motion',
    summary: 'The Motion tool: drag across the timeline, then one click adds overshoot, a hand-drawn feel, smoother moves or one-after-another timing.',
    minutes: 2,
    next: 'effects',
    animated: true,
    steps: [
      { text: 'You need something that moves: select a layer and give it a move (the **Motion pencil**, ⇧N, or two position keys). Press **Next** when one moves.', target: 'svg.artboard', done: (s) => allNodes(s).some((n) => (n.tracks.x?.length ?? 0) >= 2 || (n.tracks.y?.length ?? 0) >= 2) },
      { text: (s) => `Pick the **Motion** tool${quick(s)} (**⇧Q**).`, target: tool('motiontool'), done: (s) => s.tool === 'motiontool' },
      { text: 'In the timeline, drag across the layer\'s row over the stretch where it moves. A purple band marks it, and a menu of scripts opens beside it.', target: '.timeline', done: (s) => !!s.motionLasso?.ids.length },
      { text: 'Hover **Overshoot**: green ghosts show where the layer would go. Press its **Run**: the layer now goes a little past its stop and springs back.', target: '.motion-menu', done: (s) => s.motionLast === 'overshoot' },
      { text: 'Press **Play** to see it. **⌘Z** undoes it in one step.', target: '.play-btn', done: (s) => s.playing, optional: true },
      { text: '**On twos** gives a hand-drawn feel, **Anticipation** winds up before a move, **Arcs** curves straight moves, **Smooth motion** takes the shake out of hand-made moves, and **Stagger** starts several layers one after another, and **Burst** sends layers flying out from their middle; select a figure made with Make rig and **Walk cycle** makes it walk. The **Ready-made** group runs several steps at once: select a logo, choose **Selection** in the bar (recipes start at the playhead) and run **Shatter & burst** to cut it into pieces that fly apart (it asks how many first). **Slice & slide** asks you to drag a cut across it instead. **● Record** in the menu makes recipes of your own. Open a script’s row (▸) and press **Keep live** to keep it on the layers: change their keys later and it runs again by itself. The bar above the canvas can run a script on the **Selection** or the **Whole animation** too, and **Check** looks the whole animation over for pops, fast flashing and more, each with a fix. Press **Finish**.', target: '.tool-options' },
    ],
  },
  {
    id: 'effects',
    title: 'One-click effects',
    summary: 'Ready-made entrances, exits and loops that you can stretch and stack.',
    minutes: 2,
    next: 'timeline',
    animated: true,
    steps: [
      selectLayer,
      { text: 'Hover an effect on the left to preview it, then click one to apply it.', target: '.preset-grid', done: (s, c) => (sel(s)?.effects?.length ?? 0) > (byId(c.start, s.selectedId)?.effects?.length ?? 0) },
      { text: 'Press **Play** to see it on your layer.', target: '.play-btn', done: (s) => s.playing },
      {
        text: 'The effect is an orange bar in the timeline. Drag one of its **ends** to make it faster or slower, or drag the middle to move it.',
        target: '.tl-lane .span-label',
        done: (s, c) => !!sel(s) && !same(sel(s)!.tracks, byId(c.start, s.selectedId)?.tracks),
      },
      { text: 'Try another tab: **Loops** keep going for the whole animation, **Exits** leave the stage. Effects stack, so apply a second one.', target: '.fx-tabs', done: (s, c) => (sel(s)?.effects?.length ?? 0) > (byId(c.start, s.selectedId)?.effects?.length ?? 0), optional: true },
      { text: 'To take an effect off, use **×** under **Applied effects** on the right. Press **Next**.' },
      { text: 'Made a move you like? Select its layer, open **Mine** and press **Save as effect…**: it becomes an effect of your own for any layer, with **Length**, **Distance**, **Strength** and **Flip**. Press **Next** to finish.', target: '.fx-tabs' },
    ],
  },
  {
    id: 'timeline',
    title: 'Timeline moves',
    summary: 'Select, drag, copy and paste keyframes; move a whole animation at once.',
    minutes: 3,
    next: 'graph',
    animated: true,
    steps: [
      { text: 'Select an **animated** layer (it has a small dot in Layers). No animation yet? Apply an effect first.', target: '.layer-list', done: (s) => keyCount(sel(s)) >= 2 },
      {
        text: 'Open its row in the timeline with **›**.',
        target: (s) => (sel(s) ? `button[aria-label="Expand ${sel(s)!.name}"]` : undefined),
        done: (s) => !!s.selectedId && !!s.expanded[s.selectedId],
      },
      { text: (s) => `Select two or more keyframes: ${kp(s, 'click one, then Shift-click another to select everything between them', 'drag a box around them on an empty part of the timeline')}.`, target: '.timeline .tl-scroll', done: (s) => s.selectedKeys.length >= 2 },
      {
        text: 'Drag one of the selected keyframes sideways: they all move together.',
        target: '.timeline .tl-scroll',
        done: (s, c) => { const a = sel(s), b = byId(c.start, s.selectedId); return !!a && !!b && !same(a.tracks, b.tracks) && keyCount(a) === keyCount(b); },
      },
      { text: 'Drag the **layer’s bar** (the collapsed row) to shift its whole animation in time. Press **Next** when you have tried it.' },
      {
        text: (s) => (s.tabletMode ? 'Copy and paste keyframes needs the keyboard (⌘C, move the playhead, ⌘V). Skip this if your keyboard is away.' : 'Copy the selected keyframes with **⌘C**, move the playhead, and paste with **⌘V**.'),
        target: '.timeline .tl-scroll',
        done: (s, c) => keyCount(sel(s)) > keyCount(byId(c.start, s.selectedId)),
        optional: true,
      },
      { text: (s) => `Need room? Fold the timeline with the arrow at its right end${s.tabletMode ? '' : ' (or \\)'}, and open it again the same way.`, target: '.tl-toolbar button[aria-label$="timeline"]', done: (s, c) => s.timelineCollapsed !== c.start.timelineCollapsed },
    ],
  },
  {
    id: 'graph',
    title: 'Graph editor',
    summary: 'See values as curves, drag keyframes in time and value, and shape the easing by hand.',
    minutes: 2,
    next: 'pen',
    animated: true,
    steps: [
      { text: 'Select a layer with keyframes on a number (position, rotation, scale, opacity…). Do the keyframes lesson first if you have none.', target: '.layer-list', done: (s) => !!sel(s) && ['x', 'y', 'rotation', 'scale', 'opacity', 'strokeWidth', 'draw', 'fillOpacity', 'reveal'].some((p) => (sel(s)!.tracks[p as 'x']?.length ?? 0) >= 2) },
      { text: (s) => `Switch the timeline from **Bars** to **Curves**${s.tabletMode ? '' : ' (or press G)'}.`, target: '.tl-toolbar .seg[aria-label="Timeline view"]', done: (s) => s.timelineMode === 'curves' },
      { text: 'Drag a keyframe ◆ up or down to change its value, or sideways to change its time (Shift after you start: only one direction).', target: 'svg.graph', done: (s, c) => !!sel(s) && !same(sel(s)!.tracks, byId(c.start, s.selectedId)?.tracks) },
      { text: 'Click a keyframe: round handles appear. Drag one to shape how the value speeds up and slows down. The Easing in Properties becomes **Custom**.', target: 'svg.graph', done: (s, c) => !!sel(s) && Object.values(sel(s)!.tracks).some((ks) => ks?.some((k) => k.easing === 'custom' && !Object.values(byId(c.start, s.selectedId)?.tracks ?? {}).some((o) => o?.some((x) => x.id === k.id && x.easing === 'custom' && same(x.bezier, k.bezier))))) },
      { text: 'Like a curve? **+ Save** under **My curves** in Properties keeps it (for every project); click it there to give it to other selected keys. Press **Next**.', target: '.my-curves' },
      { text: 'Tick properties on and off on the left. **Fit each** stretches every curve to the full height; untick it to compare real values on one scale. Press **Finish**.', target: '.graph-names' },
    ],
  },
  {
    id: 'pen',
    title: 'Pen and points',
    summary: 'Draw exact paths with rounded corners, then reshape them point by point.',
    minutes: 3,
    next: 'pencil',
    steps: [
      { text: (s) => `Pick the **Pen** tool${quick(s)}.`, target: tool('pen'), done: (s) => s.tool === 'pen' },
      {
        text: (s) => `Click on the artboard to place at least **three points**. Each click is a corner with a radius; drag while clicking for Bézier handles. Finish by clicking the first point, or ${kp(s, 'press **Enter**', 'tap **Finish** in the pen bar')}.`,
        target: 'svg.artboard',
        done: (s, c) => addedSince(s, c.start).some((n) => (n.geom.points?.length ?? 0) >= 3),
      },
      { text: (s) => `Switch to **Point select** (${kp(s, 'A', 'top bar or quick menu')}) and click one point of your path.`, target: tool('direct'), done: (s) => s.tool === 'direct' && s.selectedPoints.length >= 1 },
      { text: 'Change its **Point radius** in the bar above the canvas: the corner rounds off.', target: '.tool-options', done: (s, c) => !!sel(s) && !same(sel(s)!.geom.points, byId(c.start, s.selectedId)?.geom.points) },
      { text: 'Drag a point to reshape the path. Double-click a point to switch it between corner and smooth.', target: 'svg.artboard', done: (s, c) => !!sel(s) && !same(sel(s)!.geom.points, byId(c.start, s.selectedId)?.geom.points) },
      { text: 'Double-click on a line between two points to **add a point** there. Select a point and press **Backspace** to remove it.', target: 'svg.artboard', done: (s, c) => (sel(s)?.geom.points?.length ?? 0) > (byId(c.start, s.selectedId)?.geom.points?.length ?? 0) },
      { text: 'With the **Pen** (or the **Pencil**), start at an end of the selected path to **continue** it; finish on its other end to close it. The Pen also adds a point when you click a line, and removes one when you click a point. Hold **Alt** to start a separate path instead. Press **Next**.', target: 'svg.artboard' },
      { text: 'Round parts are easier as circles: in **Point select**, turn on **Circles** in its bar. Arcs and rounded corners of the selected path show as circles: drag one to move it, drag its knob to resize it, and the outline follows. (Rounded corners come from **Point radius**; arcs from the Pencil\'s **Lines & arcs** or Simplify.) Press **Next**.', target: '#circles-chip' },
    ],
  },
  {
    id: 'pencil',
    title: 'Pencil and grid',
    summary: 'Sketch freely, or snap to a grid for tidy, regular shapes.',
    minutes: 2,
    next: 'fill',
    steps: [
      { text: (s) => `Pick the **Pencil**${quick(s)}.`, target: tool('pencil'), done: (s) => s.tool === 'pencil' },
      { text: 'Draw a stroke on the artboard. menagori turns it into an editable path.', target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).length > 0 },
      { text: 'Switch the output to **Points with radius** (the middle icon of the three above the canvas; hover them to see their names) and draw again: fewer points, rounded corners.', target: '.tool-options', done: (s, c) => s.toolOptions.pencilMode === 'radius' && addedSince(s, c.start).length > 0 },
      { text: 'Pick **Lines & arcs** (the third icon) and draw a rough square or a wobbly circle: it comes out as clean straight lines and arcs, at any angle. **Tidiness** sets how much it straightens. Press **Next**.', target: '.tool-options' },
      { text: 'Draw a loop that ends near where it started: it closes by itself. **Close within** sets how near is near enough (0: never). Press **Alt** while drawing to do the opposite when you let go. Press **Next**.', target: '.tool-options' },
      { text: 'Your drawing stays open for fixing until you press **Done**: start a stroke on it to **redraw that part** (end back on it), or at one of its ends to carry on. **Close path** joins its ends. Press **Next**.', target: '.tool-options' },
      { text: 'Turn on **Snap to grid** (the grid icon) and draw a shape: the project grid shows, points snap to it and lines go only straight or at 45°. Its size is in the View menu, and the project keeps the grid and the pencil settings.', target: '#pencil-grid', done: (s, c) => pencilOnGrid(s) && addedSince(s, c.start).length > 0 },
      {
        text: (s) => `While the pen is still down: ${strokeButtons(s) ?? '**Space** drops a corner where you are, **Backspace** removes the last one'}. Try it in one stroke, then press **Next**.`,
        target: 'svg.artboard',
      },
      { text: (s) => `Click **Erase** in the bar${s.tabletMode ? ' (or turn the pen round: its eraser end erases)' : ' (or press **E**)'} and drag over a line: the part you went over goes.`, target: (s) => (s.tool === 'erase' ? 'svg.artboard' : '#pencil-erase'), done: (s, c) => s.tool === 'erase' && JSON.stringify(s.project.nodes) !== JSON.stringify(c.start.project.nodes) },
      { text: (s) => `Erase works on filled shapes too: rub across one and it splits, or dab in the middle for a hole. Each stroke is one undo step. Click **Erase** again${s.tabletMode ? '' : ' (or press **N**)'} to draw with the Pencil, then press **Next**.`, target: '.tool-options' },
    ],
  },
  {
    id: 'fill',
    title: 'Fill',
    summary: 'Colour in a drawing: click inside lines, or paint across areas to fill them as one shape.',
    minutes: 2,
    next: 'assistants',
    steps: [
      { text: (s) => `Draw a loop with the **Pencil**${kp(s, ' (key **N**)', '')}, then a line across it. It does not have to close exactly.`, target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).filter((n) => !n.bucketFill).length >= 2 },
      { text: (s) => `Pick **Fill**${quick(s)}${kp(s, ' (key **B**)', '')}.`, target: tool('fill'), done: (s) => s.tool === 'fill' },
      { text: 'Move over your drawing: the area under the pointer lights up. Click inside one part of the loop: it fills, right up to the lines. The fill goes under the lines, so they stay on top.', target: 'svg.artboard', done: (s, c) => bucketFills(s) > bucketFills(c.start) },
      { text: 'Now press and drag from the other part of the loop out into the space around it: every area the stroke passes through becomes one shape.', target: 'svg.artboard', done: (s, c) => bucketFills(s) > bucketFills(c.start) },
      { text: 'Pick another colour in the bar (the circles next to it are the colours you used last) and click a fill: it takes the new colour. Alt-click takes a colour from the drawing.', target: '.tool-options', done: (s, c) => allNodes(s).some((n) => n.bucketFill && allNodes(c.start).some((m) => m.id === n.id && m.base.fill !== n.base.fill)) },
      { text: 'Lines that stop a little short still close an area: **Close gaps** is how short (a small mark shows where). Little shapes inside an area, like a dot for an eye, are filled over up to **Skip small bits**; click inside one to fill just that. Press **Next**.', target: '.tool-options' },
    ],
  },
  {
    id: 'assistants',
    title: 'Drawing assistants',
    summary: 'Rulers, circles, parallel lines, concentric circles and vanishing points that make Pencil strokes perfectly straight or round, and a mirror.',
    minutes: 3,
    next: 'extend',
    steps: [
      { text: (s) => `Pick the **Assistant** tool${quick(s)} (key **K**).`, target: tool('assistant'), done: (s) => s.tool === 'assistant' },
      { text: 'Drag on the canvas from one point to another: that makes an **infinite ruler** through both points.', target: 'svg.artboard', done: (s, c) => countAssist(s, 'line') > countAssist(c.start, 'line') },
      { text: 'Pick **Circle** above the canvas, then drag from a centre outwards.', target: '.tool-options', done: (s, c) => countAssist(s, 'circle') > countAssist(c.start, 'circle') },
      {
        text: (s) => `Each assistant has a **number**; strokes snap to one at a time, the pink one. The new circle is pink now: press the ruler's number (${kp(s, '**1**–**9**', 'or click it above the canvas')}) to draw with the ruler instead.`,
        target: '.tool-options .assist-pick',
        done: (s) => activeAssistantOf(s)?.kind === 'line',
      },
      { text: 'Pick the **Pencil** and draw along the ruler, starting near it. However shaky your hand, the line comes out straight.', target: 'svg.artboard', done: (s, c) => s.tool === 'pencil' && addedSince(s, c.start).length > 0 },
      { text: "Press the circle's number and draw around it: you get an exact arc, or a whole circle if you go all the way round. Move away from it to draw freely, run along it again to pick it back up. **0** draws freely, without any assistant. Pressing a number while drawing switches right there, with a sharp corner. Press **Next**.", target: 'svg.artboard' },
      { text: 'Back in the Assistant tool, pick **Parallel** and drag out a direction.', target: '.tool-options', done: (s, c) => countAssist(s, 'parallel') > countAssist(c.start, 'parallel') },
      { text: 'Now draw with the **Pencil** anywhere: every stroke runs parallel to that direction, wherever it starts. **Concentric** works the same way with circles round one centre. Press **Next**.', target: 'svg.artboard' },
      { text: 'Pick **Vanishing point** and drag from the point along its horizon. Now every Pencil stroke heads straight for that point, wherever it starts: draw a road or the sides of a box in perspective. Put a second one on the same horizon for two-point perspective. Press **Next**.', target: '.tool-options' },
      { text: 'In the Assistant tool, drag the dots to adjust, drag the line to move it, and press **Backspace** to delete the selected one. **Show** above the canvas (or the View menu) hides them. They are never exported. Press **Next**.', target: '.tool-options' },
      { text: 'One more: pick **Mirror** and drag out a line. Everything you draw now also gets a mirrored copy, together with the other assistants.', target: '.tool-options', done: (s) => !!s.project.mirror },
      { text: 'Draw half of something with the **Pencil**, starting and ending on the mirror line: it closes into one whole shape (half a heart makes a heart). **Round a centre** makes a ring of copies instead; the mirror chip in the Pencil bar turns it on and off. Press **Next**.', target: 'svg.artboard' },
    ],
  },
  {
    id: 'extend',
    title: 'Extend and shorten lines',
    summary: 'Grow a line to the next thing it meets, or cut it back to the last crossing.',
    minutes: 1,
    next: 'area',
    steps: [
      { text: (s) => `Draw a few lines that cross or nearly meet (Pen or Pencil). Then pick **Point select**${quick(s)} and **Extend / Shorten** in its bar (or press **A** again).`, target: tool('direct'), done: (s) => s.tool === 'extend' },
      { text: 'Point at the end of a line: a dashed line shows how far it would grow (to the next line or shape, a ruler, or the artboard edge). Click to extend it.', target: 'svg.artboard', done: (s, c) => s.tool === 'extend' && pointsChanged(s, c.start) },
      {
        text: (s) => `Pick **Shorten** above the canvas (or hold **Alt**${s.tabletMode ? ', or press the upper pen button' : ''}) and click the end of a line that crosses something: the red part goes, back to the nearest crossing.`,
        target: '.tool-options',
        done: (s, c) => s.tool === 'extend' && pointsChanged(s, c.start),
      },
      { text: 'Click again to go one crossing further. Each click is one undo step, and it changes the drawing only, not the animation. Press **Next**.', target: 'svg.artboard' },
    ],
  },
  {
    id: 'area',
    title: 'Drawing area',
    summary: 'Draw a lasso once, and the Pencil, Pen, Shapes and Erase only work inside it.',
    minutes: 2,
    next: 'polish',
    steps: [
      { text: (s) => `Pick the **Drawing area** tool${quick(s)} (key **D**).`, target: tool('area'), done: (s) => s.tool === 'area' },
      { text: 'Drag round a part of the artboard. Marching ants show the area; **Polygon** above the canvas clicks corners instead.', target: 'svg.artboard', done: (s) => !!s.project.drawArea },
      { text: (s) => `Now draw with the **Pencil**${s.tabletMode ? '' : ' (N)'} right across the edge of the area: only the part inside is kept, and the preview shows it while you draw.`, target: 'svg.artboard', done: (s, c) => s.tool === 'pencil' && addedSince(s, c.start).length > 0 },
      { text: 'Shapes and **Erase** obey it too. In the Drawing area tool, **Shift**-drag adds another piece, **Alt**-drag cuts one out, **Outside** protects the area instead, and **On** / the area chip in the Pencil bar turns it off. It is never exported. Press **Next**.', target: 'svg.artboard' },
    ],
  },
  {
    id: 'polish',
    title: 'Polish a sketch',
    summary: 'Circle part of a drawing and tidy it: close corners, remove doubled lines, straighten, smooth.',
    minutes: 3,
    next: 'plotting',
    steps: [
      { text: 'Draw a few lines with the **Pencil** to tidy: let two lines stop just short of a corner, and draw one line twice over itself. Press **Next** when you have some.', target: tool('pencil') },
      { text: (s) => `Pick the **Polish** tool (key **Q**${quick(s)}).`, target: tool('polish'), done: (s) => s.tool === 'polish' },
      { text: 'Drag a lasso around the lines to tidy. Only what is inside changes.', target: 'svg.artboard', done: (s) => !!s.polishLasso },
      { text: 'A menu of scripts opens by the lasso (click a group’s name to open it, or type in **Find a script…**). Hover one to see what it would do (red goes, green comes), click its name for its settings, then press **Run** on **Close corners** or **Remove duplicates**.', target: '.polish-menu', done: (s, c) => !!s.polishLast && (s.polishLast !== c.start.polishLast || !same(s.project.nodes, c.start.project.nodes)) },
      { text: 'The lasso stays, so you can run more: **Run again** in the bar repeats the last script, **Scripts…** opens the menu. Shift-drag adds to the lasso, Alt-drag takes away, Esc lets go; **Polygon** in the bar draws the lasso by clicking corners. Pick a script under **Script** in the bar to run it on every lasso straight away. Press **Next**.', target: '.tool-options' },
      { text: 'No lasso needed: **Selection** or **Whole drawing** at the left of the bar runs scripts on those (hover one in the menu to preview it). **Merge points** moves points close together to one spot; **Snap to angles** turns lines to set directions (every 90° for level and upright, 30° for 0°, 30°, 60°…). The menu’s **For plotters** scripts get a drawing ready for a pen plotter, **For cutters** for a laser or vinyl cutter. Press **Next**.', target: '.tool-options .seg' },
      { text: 'Doing the same clean-up often? Open the menu, press **● Record**, run the scripts you use, then **■ Stop** and give it a name: it is a **recipe** under *My recipes*, one click from then on. What you ran last is always under **Recent** at the top. **Settings…** at the foot of the menu (also *menagori → Settings… → Polish scripts*) moves, hides and renames scripts and groups. Press **Next**.', target: '.tool-options' },
      { text: 'Use one script or recipe a lot? Click its name in the menu and press **Make a tool**: it gets a button of its own in the top bar, after Polish (**⇧1**). With it, drag a lasso, check the preview, and press **Enter** to run it. Press **Finish**.', target: '.toolbar' },
    ],
  },
  {
    id: 'plotting',
    title: 'Plot it with a pen plotter',
    summary: 'Export lines on paper for an AxiDraw-style plotter or a laser cutter, one question at a time.',
    minutes: 2,
    next: 'strokes',
    steps: [
      { text: (s) => `Press **Export**${s.tabletMode ? '' : ' (⌘E)'} at the top right.`, target: '.topbar-actions .btn.primary', done: (s) => s.exportOpen },
      { text: 'Pick **For a plotter or cutter**. A few questions follow, one at a time, with a preview of the paper beside them. Press **Next**.', target: '.format-card:last-child' },
      { text: 'Answer them with **Next**: the file type (plotter SVG or DXF), the paper (turn the drawing a quarter if your plotter only takes paper one way round), the pens (one file, or a file per colour), what to do with filled shapes (hatching), hidden lines, text (single-line letters, or stencil letters for a cutter), bridges that keep the middles of holes attached, tidy-ups and the plot order. Each says which polish script it uses. Press **Next**.', target: '.plot-wizard' },
      { text: 'The last step shows lines, pens and about how long it takes to plot. Your drawing stays as it is, unless you tick **Also apply these changes to my drawing**. Press **Finish**.', target: '.plot-wizard' },
    ],
  },
  {
    id: 'strokes',
    title: 'Stroke styles',
    summary: 'Dashes, dots, line ends and corners, strokes inside or outside a shape, marching ants.',
    minutes: 2,
    next: 'gradients',
    steps: [
      { text: 'Select a shape (draw one if you need to).', target: '.layer-list', done: (s) => !!sel(s) && drawable(sel(s)!) },
      { text: 'Give it a visible outline: pick a **Stroke** colour and set **Stroke width** to 8 or more in Appearance.', target: '#f-stroke', done: (s) => !!sel(s) && sel(s)!.base.stroke !== 'none' && sel(s)!.base.strokeWidth >= 4 },
      { text: 'Under **Stroke style**, choose **Dashed** (or Dotted).', target: '#stroke-dash', done: (s) => !!sel(s)?.strokeStyle?.dash?.length },
      { text: 'In an animated project, marching ants: put the playhead at the start, click ◇ next to **Dash offset**, move the playhead later and type a big number (like 100). Play it.', target: '#f-dashOffset', done: (s) => (sel(s)?.tracks.dashOffset?.length ?? 0) >= 2, optional: true },
      { text: 'Try **Ends**, **Corners** and **Position**: Inside and Outside keep the stroke within or around a closed shape.', target: '.stroke-style', done: (s, c) => !!sel(s) && !same({ ...sel(s)!.strokeStyle, dash: 0 }, { ...byId(c.start, s.selectedId)?.strokeStyle, dash: 0 }), optional: true },
      { text: 'Everything here exports as it looks. Press **Finish**.' },
    ],
  },
  {
    id: 'gradients',
    title: 'Gradients',
    summary: 'Fill a shape with colours that blend along a line or out from a centre, and animate them.',
    minutes: 2,
    next: 'text',
    steps: [
      { text: 'Select a filled shape (draw one if you need to).', target: '.layer-list', done: (s) => !!sel(s) && drawable(sel(s)!) && resolveProps(sel(s)!, s.time).fill !== 'none' },
      { text: 'In **Properties → Fill**, set **Paint** to **Linear**. The colours now blend across the shape.', target: '#fill-kind', done: (s) => !!sel(s) && !!resolveProps(sel(s)!, s.time).fillGradient },
      { text: 'Drag the **square ends** on the canvas to aim it (Shift: 45° steps). Drag the line itself to move it.', target: '.grad-layer', done: (s, c) => !!sel(s) && resolveProps(sel(s)!, s.time).fillGradient !== (byId(c.start, s.selectedId) ? resolveProps(byId(c.start, s.selectedId)!, s.time).fillGradient : undefined) },
      { text: 'Click the **colour bar** to add a stop, then pick its colour below it. Drag a stop down off the bar to remove it.', target: '.grad-bar', done: (s, c) => { const n = (st: EditorState) => (sel(st) ? (resolveProps(sel(st)!, st.time).fillGradient ?? '').split('|').length : 0); return n(s) > n(c.start); } },
      { text: '**Radial** blends out from a centre instead (drag the centre and the edge). To animate a gradient, key it with the ◇ next to **Paint**, move the playhead and change it: stops, colours and the line all blend. Press **Next**.', target: '#fill-kind' },
      { text: 'More looks: **Opacity → Blend** mixes a layer with what is behind it (Multiply darkens like ink, Screen lightens like light), **Shadow and blur** gives it a soft drop shadow or blurs it (animate Blur to bring things into focus), and **Transform → Slant** leans it over. Press **Next**.', target: '[data-sec="opacity"]' },
    ],
  },
  {
    id: 'text',
    title: 'Text on the canvas and along a path',
    summary: 'Type right where the text goes, and lay it along a curve that it follows.',
    minutes: 2,
    next: 'width',
    steps: [
      { text: (s) => `Pick the **Text** tool${s.tabletMode ? '' : ' (T)'} and click on the canvas.`, target: tool('text'), done: (s, c) => allNodes(s).filter((n) => n.type === 'text').length > allNodes(c.start).filter((n) => n.type === 'text').length },
      { text: 'Type your words right there; **Enter** finishes. (Double-click a text later to change it.)', target: 'svg.artboard', done: (s) => !s.textEdit && allNodes(s).some((n) => n.type === 'text' && !!n.geom.text && n.geom.text !== 'Text') },
      { text: (s) => `Now draw a curve for it to follow, with the **Pencil**${s.tabletMode ? '' : ' (N)'} or the **Pen**${s.tabletMode ? '' : ' (P)'}.`, target: tool('pencil'), done: (s, c) => allNodes(s).filter((n) => n.type === 'path').length > allNodes(c.start).filter((n) => n.type === 'path').length },
      { text: 'Select the text, and in **Properties → Text** set **Along** to the curve. The letters follow it.', target: '#text-path', done: (s) => allNodes(s).some((n) => n.type === 'text' && !!n.geom.onPath) },
      { text: '**Start %** slides the text along the curve (key it with ◇ to animate it), and **Other side** flips it over. Reshape the curve and the text follows. Press **Next**.', target: '#text-path' },
      { text: 'Want to reshape the letters themselves (for a logo)? **Outline text** turns them into shapes, in the same font; they can no longer be typed, and undo brings the text back. Try it, or press **Next**.', target: '#outline-text', optional: true, done: (s, c) => allNodes(c.start).some((n) => n.type === 'text' && byId(s, n.id)?.type === 'path') },
    ],
  },
  {
    id: 'width',
    title: 'Width tool',
    summary: 'Make a line thicker or thinner along its length, like brush strokes.',
    minutes: 2,
    next: 'morph',
    steps: [
      { text: 'Draw a line or curve (Pen, Pencil or the Line shape) and give it a thick stroke (Stroke width 10 or more).', target: tool('pen'), done: (s) => !!sel(s) && drawable(sel(s)!) && sel(s)!.base.stroke !== 'none' && sel(s)!.base.strokeWidth >= 6 },
      { text: (s) => `Pick the **Width** tool${s.tabletMode ? '' : ' (W)'}.`, target: tool('width'), done: (s) => s.tool === 'width' },
      { text: 'Hover over the line, then drag away from it in the middle: the line swells there and tapers back towards the ends.', target: 'svg.artboard', done: (s) => (sel(s)?.widthProfile?.length ?? 0) >= 3 },
      { text: 'Drag a ◆ along the line to move that width point. Double-click a ◆ to remove it.', target: '.width-point', done: (s, c) => !!sel(s) && !same(sel(s)!.widthProfile, byId(c.start, s.selectedId)?.widthProfile), optional: true },
      { text: 'Try the ready-made profiles in the bar above the canvas: tapered ends, a bulge, a pinch. **Uniform** makes it even again.', target: '.tool-options .seg[aria-label="Width profile"]', done: (s, c) => !!sel(s) && !same(sel(s)!.widthProfile, byId(c.start, s.selectedId)?.widthProfile), optional: true },
      { text: 'The same width is also a graph, in the bar above and in **Properties → Stroke**: the line straightened out, start on the left. Drag a ◆ up or down, click the graph to add one, double-click one to remove it. Press **Next**.', target: '.tool-options .wp-graph' },
      { text: 'The varying width exports to every format, and Draw on still works with it. Press **Finish**.' },
    ],
  },
  {
    id: 'morph',
    title: 'Morph one shape into another',
    summary: 'Turn any shape into any other, and choose which points meet with pins.',
    minutes: 3,
    next: 'masks',
    animated: true,
    steps: [
      { text: 'You need two shapes, for example a rectangle and a star (Shapes tool, then pick Star above the canvas).', target: tool('shape'), done: (s) => allNodes(s).filter((n) => drawable(n) && !n.hidden).length >= 2 },
      { text: (s) => `Select the shape that should change, then ${kp(s, 'Shift-click', 'Shift-click (or Shift-tap in Layers)')} the target shape.`, target: '.layer-list', done: (s) => s.selectedIds.length === 2 },
      { text: 'Under **Morph** on the right, set how long it takes and press **Morph**. It starts at the playhead.', target: '#morph-dur', done: (s, c) => allNodes(s).some((n) => (n.tracks.shape?.length ?? 0) >= 2 && (byId(c.start, n.id)?.tracks.shape?.length ?? 0) < 2) },
      { text: 'Press **Play**.', target: '.play-btn', done: (s) => s.playing },
      {
        text: 'Want certain points to meet? Pick **Point select**, put the playhead on a shape keyframe, click a point and give it a letter under **Morph pin**. Give the matching point on the other keyframe the same letter.',
        target: 'select[aria-label="Morph pin"]',
        done: (s) => allNodes(s).some((n) => (n.tracks.shape ?? []).some((k) => (k.value as ShapeValue).points.some((p) => p.pin))),
        optional: true,
      },
      { text: 'The **Shape** section says whether your pins match. Press **Next** to finish.', target: '.panel.right' },
    ],
  },
  {
    id: 'masks',
    title: 'Masks and onion skin',
    summary: 'Show a layer only inside (or outside) another shape, and see neighbouring frames.',
    minutes: 3,
    next: 'builder',
    animated: true,
    steps: [
      { text: 'Make two shapes: something to show (say a big rectangle) and, in front of it, the mask shape (say a circle).', target: tool('shape'), done: (s) => allNodes(s).filter((n) => drawable(n) && !n.hidden).length >= 2 },
      { text: (s) => `Select both: click one, then ${kp(s, 'Shift-click', 'Shift-click')} the other (on the canvas or in Layers).`, target: '.layer-list', done: (s) => s.selectedIds.length === 2 },
      { text: 'Press **Use the front layer as a mask** in Properties. The other layer now shows only inside it.', target: '.panel.right', done: (s) => allNodes(s).some((n) => !!n.mask) },
      {
        text: 'Select the mask layer (tagged **mask** in Layers). It is drawn as a dashed outline; move it, resize it or animate it for wipes and reveals.',
        target: '.layer-list',
        done: (s, c) => allNodes(s).some((n) => allNodes(s).some((t) => t.mask?.id === n.id) && !same({ b: n.base, t: n.tracks, g: n.geom }, (() => { const o = byId(c.start, n.id); return o ? { b: o.base, t: o.tracks, g: o.geom } : null; })())),
        optional: true,
      },
      { text: 'Select the masked layer and tick **Inverted**: now it shows only outside the mask, like a hole.', target: '.panel.right', done: (s) => allNodes(s).some((n) => !!n.mask?.invert), optional: true },
      { text: (s) => `Turn on **Onion** in the timeline${s.tabletMode ? '' : ' (or press O)'}: faint orange copies show earlier moments, blue ones later moments. How many and how far apart is in the View menu.`, target: '.tl-toolbar .btn-chip[title^="Onion"]', done: (s) => s.canvasPrefs.onion },
      { text: 'Onion skins are only a drawing aid: they are never exported. Press **Finish**.' },
    ],
  },
  {
    id: 'builder',
    title: 'Shape builder',
    summary: 'Join and cut overlapping shapes: drag across their regions, or one click in the bar.',
    minutes: 2,
    next: 'align',
    steps: [
      { text: 'Draw two shapes that **overlap**.', target: 'svg.artboard', done: (s) => allNodes(s).filter((n) => drawable(n) && !n.hidden).length >= 2 },
      { text: (s) => `Select both: click one, ${kp(s, 'Shift-click', 'Shift-click')} the other.`, target: '.layer-list', done: (s) => s.selectedIds.length >= 2 },
      { text: (s) => `Pick the **Shape builder**${s.tabletMode ? ' (or the quick menu)' : ' (M)'}.`, target: tool('builder'), done: (s) => s.tool === 'builder' },
      { text: 'Drag across two regions to join them into one shape.', target: 'svg.artboard', done: (s, c) => !same(s.project.nodes, c.start.project.nodes) },
      { text: 'Click a single region to split it off as its own shape; Alt-drag removes regions. Press **Next** when done.', target: 'svg.artboard' },
      { text: 'For the usual cases there are one-click buttons in the bar: **Join**, **Cut away**, **Keep overlap**, **Remove overlap** and **Split into pieces**. With two overlapping shapes selected, hover one to see what stays, click to do it. Press **Next**.', target: '.opt-combine' },
      { text: 'One more: **Grow / shrink…** in **Properties → Shape** (or the right-click menu) makes an outline bigger or smaller all round, as a new layer behind it if you like (a sticker outline). Open it, or press **Next**.', target: '#grow-shrink', optional: true, done: (s) => !!s.growOpen },
      { text: 'A result with a hole, or an imported icon, is one shape made of several pieces. To edit the points of each piece, right-click it → **Separate parts**: every piece becomes its own layer, holes stay with their piece. Press **Next**.', target: 'svg.artboard', optional: true },
    ],
  },
  {
    id: 'align',
    title: 'Align and distribute',
    summary: 'Line layers up with each other, the artboard or a key object.',
    minutes: 1,
    next: 'groups',
    steps: [
      { text: 'Select two or more layers.', target: '.layer-list', done: (s) => s.selectedIds.length >= 2 },
      { text: 'Click an **Align** button on the right.', target: '.align-row', done: (s, c) => s.selectedIds.some((id) => !same(byId(s, id)?.base, byId(c.start, id)?.base)) },
      { text: '**Align to** chooses what they line up with: the selection, the artboard, or the first selected layer. With three or more layers, the last two buttons spread them evenly. Press **Next**.', target: '#align-target' },
    ],
  },
  {
    id: 'groups',
    title: 'Groups to draw into',
    summary: 'Make an empty group, go inside it, and everything you draw goes in.',
    minutes: 2,
    next: 'layout',
    steps: [
      {
        text: (s) => `Make an empty group: the **New group** button above Layers${s.tabletMode ? '' : ' (or ⌘G with nothing selected)'}.`,
        target: '.layer-order button[aria-label="New group"]',
        done: (s, c) => addedSince(s, c.start).some((n) => n.type === 'group' && !n.children?.length),
      },
      {
        text: 'Go inside it with **⤵** on its row in Layers (on the canvas, double-click a group to go inside). Everything else fades, and the bar above the canvas shows where you are.',
        target: '.layer-row.selected .mini-btn.enter',
        done: (s) => !!insideGroupOf(s),
      },
      {
        text: 'Draw something with any tool (Pencil, Pen, Shapes…): it goes into this group.',
        target: 'svg.artboard',
        done: (s, c) => { const id = insideGroupOf(s); return !!id && (byId(s, id)?.children?.length ?? 0) > (byId(c.start, id)?.children?.length ?? 0); },
      },
      { text: (s) => `Leave the group: ${s.tabletMode ? 'click **Artboard** in the bar above the canvas' : 'press **Esc** (once to deselect, again to leave), or click **Artboard** in the bar above the canvas'}.`, target: '.group-crumbs', done: (s) => !insideGroupOf(s) },
    ],
  },
  {
    id: 'layout',
    title: 'Rulers, guides, grid and references',
    summary: 'Place things exactly, snap to guides and the grid, and trace over an image.',
    minutes: 3,
    next: 'export',
    steps: [
      { text: 'Open **View** (the grid button at the bottom right of the canvas) and turn on **Rulers and guides**.', target: '.view-btn', done: (s) => s.canvasPrefs.rulers },
      { text: 'Drag from the **top ruler** down onto the artboard: that makes a guide. The left ruler makes vertical guides.', target: '.ruler.top', done: (s, c) => (s.project.guides?.length ?? 0) > (c.start.project.guides?.length ?? 0) },
      { text: 'Draw a shape or move a layer close to the guide: it snaps on, and a pink line shows what it snapped to. Hold ⌘/Ctrl to snap nothing.', target: 'svg.artboard', done: (s, c) => !same(s.project.nodes, c.start.project.nodes) },
      { text: (s) => `Turn on the **Grid** in View${s.tabletMode ? '' : " (or ⌘')"}. Its size is in the same menu; things snap to it too.`, target: '.view-btn', done: (s) => s.canvasPrefs.grid },
      { text: 'Guides move when you drag them (Select tool), and go away when you drag them back onto a ruler.', target: '.guide-hit', done: (s, c) => !same(s.project.guides, c.start.project.guides), optional: true },
      {
        text: 'Add a **reference image** to trace: click an empty spot to see the project settings, then **Add image…** under Reference images. Dropping a PNG or JPG on the canvas, or pasting a screenshot with **⌘V**, works too.',
        target: '.panel.right',
        done: (s, c) => (s.project.references?.length ?? 0) > (c.start.project.references?.length ?? 0),
        optional: true,
      },
      {
        text: 'Make the artboard just big enough for your drawing: click an empty spot, then under **Artboard** press **⤢ Fit to content** (Margin adds room round it). It covers everything over the whole animation; ⌘Z puts it back.',
        target: '[data-sec="p-artboard"]',
        done: (s, c) => s.project.width !== c.start.project.width || s.project.height !== c.start.project.height,
        optional: true,
      },
      { text: 'Reference images are never exported. They start locked at 50% opacity; unlock one to drag it, and set its size and Behind / In front in Properties. Press **Finish**.' },
    ],
  },
  {
    id: 'export',
    title: 'Export',
    summary: 'SVG and PNG for pictures; animated SVG, video, WebP, APNG, GIF, PNG frames or a sprite sheet for animations.',
    minutes: 1,
    next: 'tablet',
    steps: [
      { text: (s) => `Press **Export** at the top right${s.tabletMode ? '' : ' (⌘E)'}.`, target: '.topbar-actions .btn.primary', done: (s) => s.exportOpen },
      { text: 'Pick a format. A still picture exports as SVG or PNG. An animation also offers animated WebP or PNG (great for websites and chats), Lottie for apps, MP4 for social media, a sprite sheet for games. The list underneath warns about anything that format can’t keep.', target: '.modal .format-grid' },
      { text: 'Set the **Size** (or a custom width) and, for formats that allow it, **Transparent background**. With named clips you can also export one clip or all of them (**Clips**). For SVG, **Clean file** puts every shape at its final place, which makes the file simpler to edit in other apps (on by default for a still picture). Press the Export button to download, then press **Next**.', target: '.modal .export-options' },
    ],
  },
  {
    id: 'tablet',
    title: 'Working with a pen tablet',
    summary: 'Side buttons, the quick menu and the pen bar, for working without a keyboard.',
    minutes: 2,
    steps: [
      { text: 'Turn on **Tablet mode** with the tablet button in the top bar.', target: 'button[aria-label="Tablet mode"]', done: (s) => s.tabletMode },
      { text: (s) => { const b = quickButton(s); return b ? `Hover over the canvas and press the ${b}: the quick menu opens at the pen tip.` : 'None of your pen buttons opens the quick menu (Settings → Pen buttons), so this step is skipped.'; }, target: 'svg.artboard', done: (s) => !!s.quickMenu || !quickButton(s) },
      { text: 'Pick a tool from the ring. The ring holds a few items that are always there, then the tools you used last; choose both in **Settings → Pen buttons → Quick menu**.', target: '.quick-menu', done: (s, c) => !s.quickMenu && s.tool !== c.start.tool },
      { text: (s) => `The **upper** side button: a click does *${penDoes(s, 'upperClick')}*, holding it and moving the pen does *${penDoes(s, 'upperDrag')}*. Draw something, then try both. What every button does, for every tool, is up to you in **Settings → Pen buttons**. Press **Next** when you have.`, target: 'svg.artboard' },
      { text: 'To select **several** layers with the pen alone, set a side button to **Hold as Shift** in **Settings → Pen buttons**: hold it and tap the layers one by one (a chip at the top says Shift is held). **Hold as Alt** and **Hold as ⌘** work the same way. Press **Next**.', target: 'svg.artboard', optional: true },
      { text: 'Drag the **rotate** slider in the pen bar to turn the canvas, like turning paper. **Reset** turns it back. Rotating is only a view: exports are never rotated.', target: '.pen-bar input[aria-label="Rotate canvas"], .pen-bar-open', done: (s) => (s.viewRotation || 0) !== 0 },
      { text: 'The **pen bar** at the bottom left has big buttons and a zoom slider for everything else. Hide it with **×**; the small tablet button brings it back. Press **Next**.', target: '.pen-bar, .pen-bar-open' },
    ],
  },
  {
    id: 'smears',
    title: 'Smears and motion lines',
    summary: 'Echoes, a trail and motion lines that follow the real motion of any animation.',
    minutes: 3,
    next: 'timing',
    animated: true,
    steps: [
      { text: 'Select a **closed shape that moves** (a circle or rectangle with an animation). Nothing moving yet? Draw a circle and give it an entrance from **Effects**.', target: '.layer-list', done: (s) => !!sel(s) && ['path', 'rect', 'ellipse'].includes(sel(s)!.type) && keyCount(sel(s)) >= 2 },
      { text: 'Open **Smear** in Properties (click its title) and set **Echoes** to 3: fading copies trail behind.', target: '[data-sec="smear"]', done: (s) => (sel(s)?.smear?.echoes ?? 0) > 0 },
      { text: 'Press **Play**. Echoes follow everything the layer does: moves, turns, morphs.', target: '.play-btn', done: (s) => s.playing },
      { text: 'Set **Trail** to 4: the shape itself is drawn out backwards along the way it came, longer where it moves faster. Try the **Blob ↔ Streaks** slider.', target: '#smear-length', done: (s) => (sel(s)?.smear?.length ?? 0) > 0, optional: true },
      { text: 'Now set **Lines** to 4: thick motion lines behind the moving edge. A move gives straight lines; a turn gives arcs.', target: '#lines-count', done: (s) => (sel(s)?.smear?.lines?.count ?? 0) > 0 },
      { text: 'Play with **Length**, **Thickness**, **Bunched ↔ Spread** and **Shuffle**. **Push out** moves them sideways, for arcs around a spinning wheel. Want to draw on them by hand? **Extract lines as layers** makes them ordinary layers (no longer linked to the shape). Open **examples/11-motion-lines** for more. Press **Next**.', target: '[data-sec="smear"]' },
    ],
  },
  {
    id: 'timing',
    title: 'Timing, loops and cuts',
    summary: 'Make things faster or slower, loop without a jump, repeat, ping-pong, and cut time out.',
    minutes: 3,
    next: 'clips',
    animated: true,
    steps: [
      { text: 'Select an **animated** layer. No animation yet? Apply an effect first.', target: '.layer-list', done: (s) => keyCount(sel(s)) >= 2 },
      {
        text: 'Open **Timing** in Properties and change **Plays in**: the layer’s animation gets faster or slower, its keyframes keep their spacing. (Dragging the ends of its bar in the timeline does the same.)',
        target: '[data-sec="timing"]',
        done: (s, c) => { const a = sel(s), b = byId(c.start, s.selectedId); return !!a && !!b && !same(a.tracks, b.tracks); },
      },
      { text: 'A layer with a keyframe on almost every frame (baked or imported animation)? **Fewer keyframes** in **Timing** keeps only the keyframes it needs, with curves between them: at 0.2 px it moves the same. A bigger **within** keeps even fewer and smooths the motion out.', target: '[data-sec="timing"]', done: (s, c) => totalKeys(s) < totalKeys(c.start), optional: true },
      nothingSelected,
      { text: 'Under **Animation**, tick **Keys stretch with it** and change **Length**: now the whole animation plays faster or slower.', target: '[data-sec="p-animation"]', done: (s, c) => Math.abs(s.project.duration - c.start.project.duration) > 1e-6, optional: true },
      { text: 'Press **Make seamless**: every moving property gets a keyframe at the end with the value it starts with, so the loop has no jump.', target: '[data-sec="p-animation"]', done: (s, c) => totalKeys(s) > totalKeys(c.start), optional: true },
      { text: 'Press **Repeat ×** (2): the whole animation plays twice in a row and the timeline doubles. (**Ping-pong** plays it forwards, then backwards.)', target: '[data-sec="p-animation"]', done: (s, c) => s.project.duration > c.start.project.duration * 1.5 },
      {
        text: 'Too long now? Under **Cut or trim**, set **From** to the old length and **To** to the end (or mark it with the **[ ]** play range in the timeline), then press **Cut out**. **Keep only this** keeps just that stretch instead.',
        target: '[data-sec="p-animation"]',
        done: (s, c) => s.project.duration < c.start.project.duration - 1e-6,
      },
      { text: '⌘Z undoes any of these in one step. Press **Next**.' },
    ],
  },
  {
    id: 'clips',
    title: 'Named clips',
    summary: 'Name parts of the timeline (idle, jump…), play them on their own and export them together.',
    minutes: 3,
    next: 'joints',
    animated: true,
    steps: [
      { text: 'Clips are parts of an animation, so you need something animated: apply an effect or two, or open **examples/12-clips**. Then press **Next**.', target: '.layer-list' },
      { text: 'Mark a stretch of time: put the playhead where it starts and press **[** in the timeline bar, then move it to the end and press **]**.', target: '.tl-toolbar .play-range', done: (s) => !!s.playRange },
      nothingSelected,
      { text: 'Open **Clips** in Properties, type a name (say **idle**) and press **+ Add clip**. A coloured bar appears above the layers in the timeline.', target: '[data-sec="p-clips"]', done: (s, c) => (s.project.clips?.length ?? 0) > (c.start.project.clips?.length ?? 0) },
      { text: 'Make a second clip the same way: set another play range, name it, **+ Add clip**.', target: '[data-sec="p-clips"]', done: (s) => (s.project.clips?.length ?? 0) >= 2, optional: true },
      { text: 'Click a clip’s bar above the layers: just that part plays. Drag its ends to change it; **↻ / →** in the list makes it loop or play once.', target: '.clips-row', done: (s) => s.playing && !!s.playRange && !!s.project.clips?.some((c) => Math.abs(c.from - s.playRange!.from) < 1e-6 && Math.abs(c.to - s.playRange!.to) < 1e-6) },
      { text: (s) => `Open **Export**${s.tabletMode ? '' : ' (⌘E)'}.`, target: '.topbar-actions .btn.primary', done: (s) => s.exportOpen },
      { text: 'Under **Clips**, pick **Every clip, a file each** (a zip, any format) or, for Animated SVG, **All clips in one SVG**: the first plays, and setting data-clip="jump" on the svg switches. Press **Next**.', target: '#export-clip' },
    ],
  },
  {
    id: 'joints',
    title: 'Joined points',
    summary: 'Shapes that share a corner move together: low-poly art, puzzle pieces, rigs.',
    minutes: 2,
    next: 'lowpoly',
    steps: [
      { text: 'You need shapes that share a corner: open **examples/13-low-poly-joints**, or draw two triangles with the **Pen** so a corner of the second lands on a corner of the first (points snap). Then press **Next**.', target: 'svg.artboard' },
      { text: (s) => `Pick **Point select** (${kp(s, 'A', 'top bar or quick menu')}) and click one of the shapes.`, target: tool('direct'), done: (s) => s.tool === 'direct' && sel(s)?.type === 'path' },
      { text: 'Points with a dashed **ring** are shared with another shape. Drag one: every shape that meets there follows, so they stay joined.', target: '.joint-ring', done: (s, c) => changedLayers(s, c.start) >= 2 },
      { text: 'To pull one shape away, turn off **Move joined points together** (the chain-link chip in the bar above the canvas) and drag the point.', target: '#join-points', done: (s) => s.toolOptions.joinPoints === false, optional: true },
      { text: 'Turn **Move joined points together** back on.', target: '#join-points', done: (s) => s.toolOptions.joinPoints !== false },
      nothingSelected,
      { text: 'See thin lines between touching shapes? Under **Artboard**, tick **Hide seams between touching shapes**.', target: '[data-sec="p-artboard"]', done: (s) => !!s.project.seams, optional: true },
      { text: 'When joined shapes are animated, they are keyed together, so they keep moving as one. Press **Finish**.' },
    ],
  },
  {
    id: 'lowpoly',
    title: 'Low-poly meshes',
    summary: 'Trace a picture into joined triangles coloured from it, and make parts that turn at their joints.',
    minutes: 4,
    next: 'pouch',
    steps: [
      { text: 'Tracing a picture is easiest: with nothing selected, open **Reference images** in Properties and **Add image…** (any photo or drawing). Or skip this and work without one. Press **Next**.', target: '.panel.right', optional: true },
      { text: (s) => `Pick the **Low-poly** tool (${kp(s, 'L', 'top bar')}).`, target: tool('lowpoly'), done: (s) => s.tool === 'lowpoly' },
      nothingSelected,
      { text: 'Click round a shape to outline it: points snap onto edges in the picture (hold ⌘/Ctrl to place one freely). Click the **first point** again (or press Enter) to close it. It becomes one shape in the picture’s colour.', target: 'svg.artboard', done: (s, c) => meshes(s) > meshes(c.start) },
      { text: 'Add detail: click **inside the shape** or **on an edge**: the dashed preview shows the new triangles. Hold and drag inside to place the point exactly. Add a few. (Or press **Fill with triangles** in the bar to cut the whole shape at once.)', target: 'svg.artboard', done: (s, c) => meshFaces(s) >= meshFaces(c.start) + 4 },
      { text: 'You are in **Connect**: drag from a **side** of the outline out into empty space, and a triangle grows from that side. Drag from a corner across the shape to a side: it cuts the triangles on the way. Nothing else changes; a red line says why a line can’t join.', target: 'svg.artboard', done: (s, c) => meshFaces(s) >= meshFaces(c.start) + 2 },
      { text: 'Press **L** (or **Move** in the bar) and drag a point: every triangle on it follows. Drag a side to move both its ends. **Alt-click** an edge between two triangles to flip it; **Backspace** removes the point (or triangle) under the pointer. Press **Next**.', target: '#lp-move' },
      { text: 'Make a part that moves on its own (a leg, a head): **Shift-click** the triangles that belong to it (or Shift-drag round them). Its corners shared with the rest show red; then press **Make part**.', target: '.lp-parts, svg.artboard', done: (s, c) => parts(s) > parts(c.start) },
      { text: (s) => `Pick the **Select** tool (${kp(s, 'V', 'top bar')}) and turn the part (R in Properties, or the round knob): it turns at the joint. Sharing one corner, it never comes apart; sharing more, a joint cap fills the gap.`, target: '#f-rotation', done: (s) => allNodes(s).some((n) => n.type === 'group' && /^Part \d+$/.test(n.name) && (n.base.rotation !== 0 || !!n.tracks.rotation?.length)) },
      { text: 'Back in the Low-poly tool: **Palette** gives fewer, cleaner colours (then **Recolour**), and **Merge flat areas** makes neighbours of one colour a single shape: a smaller file. Triangles never rearrange by themselves: **Tidy triangles** evens out thin ones when you ask. Press **Next**.', target: '.tool-options' },
      // FoxPack is behind a feature flag (src/features.ts): this step is only built in with it.
      ...(FOXPACK ? [{ text: 'For light and shade in FoxPack, select the mesh and press **Generate heights** under **Heights** in Properties. Press **Finish**.', target: '[data-sec="heights"]' }] : []),
    ],
  },
  {
    id: 'pouch',
    title: 'Shape Pouch',
    summary: 'One organic skin round a group of shapes: it bridges, stretches and pinches off as they move.',
    minutes: 3,
    next: 'physics',
    steps: [
      { text: 'You need a few shapes near each other: draw three or four with the **Shapes** tool, or open **examples/14-shape-pouch** and skip ahead. Press **Next** when they are there.', target: 'svg.artboard' },
      { text: 'Select them all (drag a box round them with **Select**), right-click one, open **Rig & physics** and choose **Wrap in a pouch** (or Properties → Pouch). One skin now wraps them.', target: 'svg.artboard', done: (s) => allNodes(s).some((n) => !!n.pouch) },
      { text: 'Under **Pouch** in Properties, set **Tension** to 10: the skin hugs each shape with thin tendrils. Then 90: taut, like shrink-wrap.', target: '[data-sec="pouch"]', done: (s, c) => pouches(s).some((p) => { const o = pouches(c.start).find((q) => q.id === p.id); return !!o && p.pouch!.tension !== o.pouch!.tension; }) },
      { text: 'Tick **Limit the reach**: a dashed circle appears round the anchor (the cross). Drag its handle so one shape is outside it, or move a shape out.', target: '[data-sec="pouch"]', done: (s) => pouches(s).some((p) => p.pouch!.reach !== null) },
      { text: 'Move a shape slowly out across the circle (or animate it): its bridge thins and parts at zero width, never with a pop. **Let go** sets how gradually. Press **Next**.', target: 'svg.artboard' },
      { text: 'Switch **Skin behind** to **Clip the shapes**: the shapes now show only inside the pouch, so one leaving the reach is masked out.', target: '[data-sec="pouch"]', done: (s) => pouches(s).some((p) => p.pouch!.use !== 'skin'), optional: true },
      { text: 'Try **Polygon** for straight sides, **Padding** to grow the skin and **Keep holes** for rings. The pouch never moves your shapes: animate them and it follows, in every export. To change the skin by hand, **Extract as layer** turns it into an ordinary layer keyed frame by frame. Press **Finish**.', target: '[data-sec="pouch"]' },
    ],
  },
  {
    id: 'physics',
    title: 'Physics: drop, throw, bounce',
    summary: 'Layers that fall, bounce, roll and hit each other, as ordinary keyframes made from a few settings.',
    minutes: 3,
    next: 'rigging',
    animated: true,
    steps: [
      { text: 'Draw a ball near the top of the artboard with the **Shapes** tool (Ellipse), then select it with **Select**.', target: tool('shape'), done: (s) => !!sel(s) && sel(s)!.type !== 'group' },
      { text: 'In Properties, open **Physics** and press **Make physical**. A floor appears at the bottom (a solid guide) and the ball falls from the playhead. Press **Play** to watch.', target: '[data-sec="physics"]', done: (s) => bodies(s).length > 0 },
      { text: 'Throw it: on the canvas, drag the tip of the little **arrow** at the ball. Longer is harder; the dotted line shows where it will go.', target: '.physics-throw', done: (s, c) => bodies(s).some((b) => b.force !== bodies(c.start).find((x) => x.id === b.id)?.force) },
      { text: 'Pick a **Material** (try *Rubber ball* or *Jelly*), or set **Bounciness** to 80 yourself: it bounces higher. **Friction** is grip: it makes things roll.', target: '#ph-material', done: (s, c) => bodies(s).some((b) => { const o = bodies(c.start).find((x) => x.id === b.id); return !!o && (['bounciness', 'friction', 'weight', 'airDrag', 'squash', 'speedStretch'] as const).some((k) => b[k] !== o[k]); }) },
      { text: 'Press **Add walls** so it stays on the artboard. Any ruler guide can be a floor or wall: right-click it.', target: '[data-sec="physics"]', optional: true, done: (s) => (s.project.guides ?? []).some((g) => g.solid && g.axis === 'x') },
      { text: (s) => `Duplicate the ball (${kp(s, '**⌘D**', '**Duplicate** in the pen bar')}): the copy is physical too, and the two hit each other. Only physical layers collide; everything else is scenery.`, optional: true, done: (s) => bodies(s).length >= 2 },
      { text: 'Make a burst: with the ball selected (or both, shift-click), press **Add force point** under Physics. A point appears in the middle and kicks them away from it at the playhead. Drag the point, or its dashed ring to change how far it reaches; under **Kind**, *Gather* pulls them in instead.', target: '[data-sec="physics"]', optional: true, done: (s) => forces(s).length > 0 },
      { text: 'Now tick **Backwards (come together)**: the same motion plays in reverse, so the balls fly in and land exactly where you drew them. It looks best without gravity (press **Use Space** if it offers).', target: '#fp-backwards, #ph-backwards', optional: true, done: (s) => s.project.generators?.some((g) => g.kind === 'physics' && !!(g.settings as { backwards?: boolean }).backwards) ?? false },
      { text: 'Or let them spring back instead: select a ball and tick **Go home** under Physics. From **From** on, a spring pulls it back to where it started; **Speed** and **Wobble** set how. Untick **Backwards** first if it is on.', target: '#ph-home-on', optional: true, done: (s) => bodies(s).some((b) => b.home > 0) },
      { text: 'The motion is ordinary keyframes, made again whenever you change a setting (the **Physics** bar in the timeline). **Make editable** turns them into keys to change by hand. For a ramp, shelf or paddle, make a layer physical and set **Starts** to **Never**: it keeps its own animation and things bounce off it. To do a whole effect in one go, the **Motion** tool’s (**⇧Q**) **Ready-made** recipes cut a selected logo into pieces and set the physics up: **Shatter & burst (physics)**, **Assemble (physics)** and **Crumble**. Press **Finish**.', target: '[data-sec="physics"], [data-sec="force"]' },
    ],
  },
  {
    id: 'rigging',
    title: 'Pivots and rigging a figure',
    summary: 'Move the point a layer turns around, and nest groups so arms bend at shoulders and elbows.',
    minutes: 3,
    next: 'pose',
    steps: [
      { text: (s) => `Pick the **Shapes** tool${quick(s)} (key **R**) and draw a tall, thin rectangle: an arm.`, target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).length > 0 },
      { text: 'Pick the **Select** tool (**V**). Every layer has a **pivot**, the point it turns around. It is hidden so it cannot be grabbed by mistake: under **Transform**, press **⊕ Show on canvas**.', target: '#pivot-show', done: (s) => !!s.canvasPrefs.showPivot },
      { text: 'The **⊕** in the middle of the arm is its pivot. Drag it up to the top edge (it snaps there): that is the shoulder. The arm itself does not move.', target: '.pivot-mark, svg.artboard', done: (s, c) => { const n = sel(s), o = byId(c.start, s.selectedId); return !!n && !!o && (Math.abs(n.anchor.x - o.anchor.x) > 1 || Math.abs(n.anchor.y - o.anchor.y) > 1); } },
      { text: 'Type a **Rotation** (R) in Properties, or drag the round knob: the arm swings around the shoulder now.', target: '#f-rotation', done: (s) => !!sel(s) && (sel(s)!.base.rotation !== 0 || !!sel(s)!.tracks.rotation?.length) },
      { text: 'Under **Transform**, **Pivot** has X / Y fields and a little grid: click a square to put the pivot on a corner, an edge or the centre. Press **Next**.', target: '.pivot-row' },
      { text: 'To make a limb **bend**: draw a lower arm, select it with the hand and press **⌘G**; put that group\'s pivot at the elbow. Then group it with the upper arm and put that group\'s pivot at the shoulder. Turning the shoulder carries the elbow and hand along. Open **examples/09-rigged-figure** to see a whole figure built this way. Quicker: select all the parts of a figure and right-click → **Make rig**: menagori builds the groups, with pivots where the parts overlap. Then pose it with the **Pose** tool (**J**): the next lesson. Press **Next**.', target: 'svg.artboard' },
    ],
  },
  {
    id: 'pose',
    title: 'Posing with the Pose tool',
    summary: 'Drag a hand or foot and the limb follows (IK); limits keep elbows and knees natural.',
    minutes: 3,
    next: 'constraints',
    animated: true,
    steps: [
      { text: 'You need a rig: groups inside groups with pivots at the joints. Open **examples/09-rigged-figure** (Open… in the top bar), use your own from the rigging lesson, or draw a figure from separate parts (body, head, arms, legs, each overlapping the one it hangs from), select them all and right-click → **Rig & physics** → **Make rig** (or **Make rig** in the bar of the Pose tool). Press **Next** when it is there.', target: 'svg.artboard' },
      { text: (s) => `Pick the **Pose** tool (key **J**${quick(s)}). Every rig shows its skeleton: a bone from each joint to the next, round handles at the hands and feet.`, target: tool('pose'), done: (s) => s.tool === 'pose' },
      { text: 'Drag a **hand** (the filled round handle at the end of an arm): the arm turns at the shoulder and the elbow to follow it. That is IK.', target: '.pose-tip', done: (s, c) => rotated(s, c.start) },
      { text: 'Click the **elbow** (the joint between the upper arm and the forearm), then in Properties → **Joint** press **Bends one way**. A wedge shows how far it may turn.', target: '[data-sec="joint"]', done: (s) => allNodes(s).some((n) => n.joint?.min !== undefined || n.joint?.max !== undefined) },
      { text: 'Drag the hand again: the elbow never bends backwards now. Drag the wedge\'s round ends to change the limits. Press **Next**.', target: '.pose-wedge' },
      { text: 'More: drag a bone itself to turn just it (Shift: 15° steps); **Flip bend** in the bar bends an elbow or knee the other way; drag the root (at the feet) to move the whole figure; **Pin** (or **P**) keeps the selected hand or foot on its spot for a second while the body moves. Poses are ordinary Rotation keys, so animate by posing at different moments. Press **Finish**.', target: '.tool-options' },
    ],
  },
  {
    id: 'constraints',
    title: 'Pin, look at, hold and throw',
    summary: 'A foot that stays on the spot, a head that keeps facing something, a ball carried in a hand and thrown.',
    minutes: 4,
    next: 'springy',
    animated: true,
    steps: [
      { text: 'You need a rig that moves: open **examples/09-rigged-figure** (Open… in the top bar), or use your own figure with some animation. Press **Next** when it is there.', target: 'svg.artboard' },
      { text: (s) => `Pick the **Pose** tool (key **J**${quick(s)}).`, target: tool('pose'), done: (s) => s.tool === 'pose' },
      { text: 'Click a **knee**: the joint between an upper and a lower leg. That selects the lower leg, with the foot at its end.', target: 'svg.artboard', done: (s) => { const b = s.selectedId ? bonesOf(s.project.nodes).get(s.selectedId) : undefined; return !!b && !b.children.length && !!b.parent; } },
      { text: 'Press **Pin** in the tool bar (or **P**): from the playhead for one second, the foot stays where it is on the artboard and the leg bends to keep it there. Press **Play** to see it.', target: '#pose-pin', done: (s) => constraints(s, 'pin').length > 0 },
      { text: 'The pin shows as a bar on the leg\'s row in the timeline. **Properties → Constraints** sets how long it lasts: change **To**. **Blend** eases it in and out so the leg never snaps.', target: '[data-sec="constraints"]', optional: true, done: (s, c) => constraints(s, 'pin').some((g) => { const o = constraints(c.start, 'pin').find((x) => x.id === g.id); return !!o && Math.abs(o.to - g.to) > 1e-3; }) },
      { text: 'Now a head that watches something: click the **neck** joint to select the head, press **Look at…** in the tool bar, click a **hand** on the canvas, then **Continue**.', target: '#pose-look', done: (s) => constraints(s, 'lookAt').length > 0 },
      { text: (s) => `Draw a small **circle** next to a hand: a ball (**Shapes** tool${quick(s)}, key **R**).`, target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).length > 0 },
      { text: 'Pick the **Select** tool (**V**), right-click the ball → **Rig & physics** → **Hold…**, click the **hand**, then **Continue**. From the playhead the ball moves with the hand.', target: 'svg.artboard', done: (s) => constraints(s, 'hold').length > 0 },
      { text: 'With the ball selected, in **Properties → Constraints** set **Lets go** to a moment the arm swings, and tick **Then throw**. Press **Play**: physics takes the ball when it lets go, with the hand\'s speed.', target: '[data-sec="constraints"]', done: (s) => constraints(s, 'hold').some((g) => !!(g.settings as { throw?: boolean }).throw) },
      { text: 'Each constraint can be turned off, made into ordinary keys (**Make editable**) or removed. Your own keys stay underneath until then. **examples/35-constraints** shows a whole walk made this way: only the hips and the leg swings are keyed, pins keep the feet down. Press **Finish**.', target: '[data-sec="constraints"]' },
    ],
  },
  {
    id: 'springy',
    title: 'Springy parts',
    summary: 'Tails, hair and floppy arms that lag behind when the body moves and wobble back.',
    minutes: 2,
    next: 'bones',
    animated: true,
    steps: [
      { text: 'You need a rig that moves: open **examples/09-rigged-figure** (Open… in the top bar; its arms swing), or use your own. Press **Next** when it is there.', target: 'svg.artboard' },
      { text: (s) => `Pick the **Pose** tool (key **J**${quick(s)}).`, target: tool('pose'), done: (s) => s.tool === 'pose' },
      { text: 'Click an **elbow**: the joint between an upper arm and a forearm. That selects the forearm.', target: 'svg.artboard', done: (s) => !!s.selectedId && canBeSpringy(s.project, s.selectedId) },
      { text: 'Press **Springy** in the tool bar, then **Play**: the forearm lags behind when the arm swings and wobbles back. (Springy on a bone makes every bone hanging from it springy too: a whole tail at once.)', target: '#pose-springy', done: (s) => springs(s).length > 0 },
      { text: 'In **Properties → Joint**, change **Wobble** (how long it keeps swinging) or **Droop** (how much gravity pulls it down), and play it again.', target: '#spring-wobble', done: (s, c) => springs(s).some((sp) => { const o = springs(c.start).find((x) => x.bone === sp.bone); return !!o && (o.wobble !== sp.wobble || o.droop !== sp.droop || o.stiffness !== sp.stiffness); }) },
      { text: 'This animation loops: tick **Seamless loop**, so the wobble at the end leads into the start without a jump.', target: '#spring-seamless', optional: true, done: (s) => springs(s).some((sp) => sp.seamless) },
      { text: 'Your own Rotation keys stay underneath: the spring follows them. Press **Springy** again to stop. **examples/35-constraints** has a springy ponytail of three bones that bounces with each step. Press **Finish**.', target: '.tool-options' },
    ],
  },
  {
    id: 'bones',
    title: 'Bend a shape with bones',
    summary: 'One shape (a noodle arm, a tail, a worm) bent smoothly by bones inside it: no pieces, no seams.',
    minutes: 2,
    animated: true,
    steps: [
      { text: (s) => `Pick the **Shapes** tool${quick(s)} (key **R**) and draw a long, thin box: a noodle arm. (A shape drawn with the Pencil or the Pen works too.)`, target: 'svg.artboard', done: (s, c) => addedSince(s, c.start).length > 0 },
      { text: 'Pick the **Select** tool (**V**), right-click the box → **Rig & physics** → **Add bones (bend it smoothly)**. menagori puts 3 bones along its middle and switches to the **Pose** tool.', target: 'svg.artboard', done: (s) => skins(s).length > 0 },
      { text: 'Drag the **round handle at the end** of the box: the bones turn and the box bends smoothly with them, staying as thick as it was.', target: 'svg.artboard', done: (s, c) => rotated(s, c.start) },
      { text: 'Select the box again (Select tool), and in **Properties → Bends with bones** change **Softness**: low makes sharp bends at the joints, high spreads them into long curves.', target: '#skin-softness', done: (s, c) => skins(s).some((k) => { const o = skins(c.start).find((x) => x.layer === k.layer); return !!o && o.softness !== k.softness; }) },
      { text: 'The bones are ordinary bones: pose them at different moments to animate, **Pin** an end, or make them **Springy** for a floppy tail. **examples/36-noodle-arms** has a waving arm and a springy one. Press **Finish**.', target: '.tool-options' },
    ],
  },
];

/** The step that gives a still a timeline (or switches to Animate), before a lesson that animates. */
const addAnimationStep: Step = {
  text: (s) => (isStill(s.project)
    ? 'This lesson animates, and your project is a still picture. Press **Add animation** at the top: the timeline appears below the canvas.'
    : 'This lesson animates: switch to **Animate** at the top (or ⇧Tab).'),
  target: (s) => (isStill(s.project) ? '[data-add-animation]' : '.phase-switch [data-phase="animate"]'),
  done: (s) => phaseOf(s) === 'animate',
};

export const LESSONS: Lesson[] = LESSON_LIST.map((l) => (l.animated ? { ...l, steps: [addAnimationStep, ...l.steps] } : l));

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id);

/** "Offer the lesson when the learner first does something new." */
export interface Tip {
  id: string;
  lesson: string;
  text: string;
  when: (s: EditorState, prev: EditorState) => boolean;
}

export const TIPS: Tip[] = [
  { id: 'pen', lesson: 'pen', text: 'First time with the Pen?', when: (s, p) => s.tool === 'pen' && p.tool !== 'pen' },
  { id: 'style', lesson: 'transform', text: 'Style tool: select the layers to change first, then click the shape whose look they should take. The chips choose what is taken.', when: (s, p) => s.tool === 'style' && p.tool !== 'style' },
  { id: 'history', lesson: 'basics', text: 'History lists every change by name. Click one to go back to just after it; later ones stay greyed until you change something new.', when: (s, p) => s.leftTab === 'history' && p.leftTab !== 'history' },
  { id: 'restored', lesson: 'basics', text: 'Version restored. ⌘Z brings back what you had, and that is kept as a version too (Before restoring). Name a version in Versions to keep it for good.', when: (s, p) => !s.versionsOf && !!p.versionsOf && s.projectId === p.projectId && s.project !== p.project },
  { id: 'pencil', lesson: 'pencil', text: 'The Pencil has a few tricks: grid snapping and dropping corners mid-stroke.', when: (s, p) => s.tool === 'pencil' && p.tool !== 'pencil' },
  { id: 'line-width', lesson: 'pencil', text: 'That width is the project\'s line width: the Pencil, Pen, lines and outlines all use it. Project → Style defaults (click an empty spot) also has the colours, and can give every line this width.', when: (s, p) => s.projectId === p.projectId && s.toolOptions.lineWidth !== p.toolOptions.lineWidth && s.tool !== 'select' },
  { id: 'direct', lesson: 'pen', text: 'Point select edits single points: radius, handles and morph pins. Drag a segment to bend it into an arc; arcs stay round when you move their points. Ringed points are shared with another shape and move together.', when: (s, p) => s.tool === 'direct' && p.tool !== 'direct' },
  { id: 'joints', lesson: 'joints', text: 'Two shapes share a point now: it moves both. Want the tour of joined points?', when: (s, p) => s.projectId === p.projectId && s.tool === 'direct' && sharedPoint(s) && !sharedPoint(p) },
  { id: 'smear', lesson: 'smears', text: 'Your first smear. Want a quick tour of echoes, trails and motion lines?', when: (s, p) => s.projectId === p.projectId && allNodes(s).some((n) => !!n.smear) && !allNodes(p).some((n) => !!n.smear) },
  { id: 'timing', lesson: 'timing', text: 'Changing the timing? There are loop and cut tools too: want the tour?', when: (s, p) => s.projectId === p.projectId && s.project.duration !== p.project.duration && totalKeys(s) > 0 && s.tool !== 'motion' },
  { id: 'motionTool', lesson: 'motion-scripts', text: 'Motion tool: drag across the timeline, then one click adds overshoot, a hand-drawn feel or one-after-another timing. A two-minute tour?', when: (s, p) => s.tool === 'motiontool' && p.tool !== 'motiontool' },
  { id: 'liveScript', lesson: 'motion-scripts', text: 'That script is live now: change the layer\'s keys and it runs again by itself. Your own keys stay underneath; Properties → Live scripts has its settings, Turn off and Make editable.', when: (s, p) => s.projectId === p.projectId && !!s.project.generators?.some((g) => g.kind === 'script') && !p.project.generators?.some((g) => g.kind === 'script') },
  { id: 'motionPencil', lesson: 'motion-pencil', text: 'Motion pencil: draw where the selected layers go, at the speed they should go. A two-minute tour?', when: (s, p) => s.tool === 'motion' && p.tool !== 'motion' },
  { id: 'denseKeys', lesson: 'timing', text: 'This layer has a keyframe on almost every frame. Timing → Fewer keyframes keeps only the ones it needs, and it moves the same. Want the timing tour?', when: (s, p) => s.selectedId !== p.selectedId && denseKeys(s) },
  { id: 'clips', lesson: 'clips', text: 'You made a clip. Want to see how to play and export clips?', when: (s, p) => s.projectId === p.projectId && (s.project.clips?.length ?? 0) > 0 && !(p.project.clips?.length) },
  { id: 'draw-view', lesson: 'views', text: 'You are in Draw: changes to animated layers follow your choice (whole animation or this moment). Want a quick tour of Draw and Animate?', when: (s, p) => phaseOf(s) === 'draw' && phaseOf(p) === 'animate' },
  { id: 'polish', lesson: 'polish', text: 'Lasso part of your drawing and tidy it with one click: close corners, remove doubled lines, straighten, smooth. Want a quick tour?', when: (s, p) => s.tool === 'polish' && p.tool !== 'polish' },
  { id: 'custom-script', lesson: 'polish', text: 'Your own polish script: change the example, press Test to see what it would do on the lasso, then Save. Errors show their line number; click it to jump there.', when: (s, p) => s.scriptEditor === 'new' && p.scriptEditor !== 'new' },
  { id: 'polish-tool', lesson: 'polish', text: 'Your own polish tool: drag a lasso and the preview shows what it would do; Enter (or Run) does it. Settings → Polish scripts changes its name, icon and settings.', when: (s, p) => isPolishTool(s.tool) && !isPolishTool(p.tool) },
  { id: 'recipe', lesson: 'polish', text: 'Your first recipe: it is under My recipes in the Polish menu. Settings… at the foot of the menu renames it, changes its steps or shares it as a file.', when: (s, p) => !!p.polishRecording && !s.polishRecording },
  { id: 'assistant', lesson: 'assistants', text: 'Rulers, circles, parallel lines, concentric circles and vanishing points that Pencil strokes snap to (keys 1–9 pick one). Want a quick tour?', when: (s, p) => s.tool === 'assistant' && p.tool !== 'assistant' },
  { id: 'area', lesson: 'area', text: 'The Drawing area limits the Pencil, Pen, Shapes and Erase to a lasso you draw. A two-minute tour?', when: (s, p) => s.tool === 'area' && p.tool !== 'area' },
  { id: 'fill', lesson: 'fill', text: 'Fill: click inside lines to colour the area in, or paint across several areas to fill them as one shape. A two-minute tour?', when: (s, p) => s.tool === 'fill' && p.tool !== 'fill' },
  { id: 'extend', lesson: 'extend', text: 'Extend grows a line to the next crossing; Shorten cuts it back (Alt switches). A one-minute tour?', when: (s, p) => s.tool === 'extend' && p.tool !== 'extend' },
  { id: 'builder', lesson: 'builder', text: 'Shape builder joins and cuts overlapping shapes.', when: (s, p) => s.tool === 'builder' && p.tool !== 'builder' },
  { id: 'separate', lesson: 'builder', text: 'This shape is made of several pieces: it resizes and turns as one. Right-click → Separate parts makes each piece its own layer, with points you can edit.', when: (s, p) => s.selectedId !== p.selectedId && severalParts(s) },
  { id: 'two', lesson: 'morph', text: 'Two shapes selected: you can morph one into the other.', when: (s, p) => s.selectedIds.length === 2 && p.selectedIds.length !== 2 },
  { id: 'key', lesson: 'tweens', text: 'You keyed a property. Want the full keyframe walkthrough?', when: (s, p) => totalKeys(s) > totalKeys(p) && s.selectedEffect == null && !anyNewEffect(s, p) },
  { id: 'effect', lesson: 'effects', text: 'Effects can be stretched, moved and stacked.', when: (s, p) => anyNewEffect(s, p) },
  { id: 'rulers', lesson: 'layout', text: 'Rulers are on. Want to see guides, grid snapping and reference images?', when: (s, p) => s.canvasPrefs.rulers && !p.canvasPrefs.rulers },
  { id: 'mask', lesson: 'masks', text: 'You made a mask. Want the tour: inverted masks, animated reveals, onion skin?', when: (s, p) => allNodes(s).some((n) => !!n.mask) && !allNodes(p).some((n) => !!n.mask) },
  { id: 'lowpoly', lesson: 'lowpoly', text: 'First time with the Low-poly tool? A four-minute tour: tracing a picture, adding detail, parts that turn.', when: (s, p) => s.tool === 'lowpoly' && p.tool !== 'lowpoly' },
  { id: 'pouch', lesson: 'pouch', text: 'Your first Shape Pouch: want a three-minute tour of tension, reach and clipping?', when: (s, p) => allNodes(s).some((n) => !!n.pouch) && !allNodes(p).some((n) => !!n.pouch) },
  { id: 'physics', lesson: 'physics', text: 'Your first physical layer. Want a three-minute tour: throwing, bouncing, floors and walls?', when: (s, p) => bodies(s).length > 0 && !bodies(p).length },
  { id: 'bones', lesson: 'bones', text: 'Your first shape with bones. A two-minute tour: posing it, softness, and what else bones can do.', when: (s, p) => skins(s).length > 0 && !skins(p).length },
  { id: 'springy', lesson: 'springy', text: 'Your first springy part. A two-minute tour: wobble, droop and seamless loops.', when: (s, p) => springs(s).length > 0 && !springs(p).length },
  { id: 'constraints', lesson: 'constraints', text: 'Your first constraint. A four-minute tour: a pinned foot, a head that keeps facing something, a ball held and thrown.', when: (s, p) => constraints(s).length > 0 && !constraints(p).length },
  { id: 'pose', lesson: 'pose', text: 'First time with the Pose tool? A three-minute tour: dragging hands and feet, joint limits, flip bend.', when: (s, p) => s.tool === 'pose' && p.tool !== 'pose' },
  { id: 'tablet', lesson: 'tablet', text: 'Tablet mode is on. A two-minute tour of the pen buttons?', when: (s, p) => s.tabletMode && !p.tabletMode },
];

/** The selected layer has a long track that Fewer keyframes would thin out. */
const denseKeys = (s: EditorState) => { const n = sel(s); return !!n && Object.values(n.tracks).some((k) => (k?.length ?? 0) >= 40) && nodeReduction(n, s.project.fps).length > 0; };
/** Keys the user made (generated ones, like physics, don't count: the input view). */
const keysCache = new WeakMap<SceneNode[], number>();
const totalKeys = (s: EditorState) => {
  const nodes = inputView(s.project).nodes;
  let t = keysCache.get(nodes);
  if (t === undefined) { let c = 0; walk(nodes, (n) => { c += keyCount(n); }); keysCache.set(nodes, c); t = c; }
  return t;
};
const effectCount = (s: EditorState) => allNodes(s).reduce((t, n) => t + (n.effects?.length ?? 0), 0);
const anyNewEffect = (s: EditorState, p: EditorState) => effectCount(s) > effectCount(p);

function countAssist(s: EditorState, kind: AssistantKind): number {
  return (s.project.assistants ?? []).filter((a) => a.kind === kind).length;
}
/** Some path's points changed since `before` (Extend / Shorten did something). */
function pointsChanged(s: EditorState, before: EditorState): boolean {
  const outline = (n: SceneNode | undefined) => [n?.geom.points, n?.tracks.shape];
  return allNodes(s).some((n) => n.type === 'path' && !!byId(before, n.id) && !same(outline(n), outline(byId(before, n.id))));
}
