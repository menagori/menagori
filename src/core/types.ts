// menagori project model.
// Core rule: everything that moves is a keyframe. Presets only write keyframes.

export type PropName =
  | 'x'
  | 'y'
  | 'rotation'
  | 'scale'
  | 'opacity'
  | 'fill'
  | 'fillGradient'
  | 'textStart'
  | 'blur'
  | 'skew'
  | 'stroke'
  | 'strokeWidth'
  | 'draw'
  | 'fillOpacity'
  | 'reveal'
  | 'dashOffset'
  | 'width'
  | 'height'
  | 'stretch'
  | 'stretchAngle'
  | 'shape'
  | 'pathData';

/** A path outline used as a keyframe value for morphing. */
export interface ShapeValue {
  points: PathPoint[];
  closed: boolean;
}

export type PropValue = number | string | ShapeValue;

export type EasingName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'backOut' | 'hold' | 'custom';

/** cubic-bezier(x1, y1, x2, y2), like CSS. */
export type Bezier = [number, number, number, number];

export interface Keyframe {
  id: string;
  /** Seconds from the start of the animation. */
  time: number;
  value: PropValue;
  /** Easing of the segment that LEAVES this keyframe. */
  easing: EasingName;
  /** Curve used when easing is 'custom'. */
  bezier?: Bezier;
  /** Shape keys only: shifts which point the morph starts from (in segments). */
  morphOffset?: number;
  /**
   * Shape keyframes: blend point by point in order, without menagori's automatic matching
   * (how imported SVG morphs are played, so they look exactly as before).
   */
  morphByIndex?: boolean;
  /** X keys only: motion path handles, as offsets from the path point (parent coordinates). */
  pathIn?: Vec;
  pathOut?: Vec;
}

/** An effect on the timeline: a named group of keyframes made by a preset. */
export interface EffectClip {
  id: string;
  presetId: string;
  label: string;
  /** The keyframes that belong to this effect (any property). */
  keys: { prop: PropName; keyId: string }[];
}

export type Tracks = Partial<Record<PropName, Keyframe[]>>;

/** Static, non-animated values of a node. Animated tracks override these. */
export interface BaseProps {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  opacity: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  /** 0..1, how much of the outline is drawn. */
  draw: number;
  /** 0..1, opacity of the fill only (the outline stays). */
  fillOpacity: number;
  /** Text along a path: where it starts, in % of the path's length (missing = 0). */
  textStart?: number;
  /** Blur: how soft the whole layer is, in px (its own units; missing = 0). */
  blur?: number;
  /** Slant, degrees (a skew along the layer's own x, round its pivot; missing = 0). */
  skew?: number;
  /**
   * Gradient fill (core/gradient.ts), in the layer's own coordinates; empty or missing = the plain
   * fill colour. Painted only while the fill is on; `fill` stays as its fallback colour.
   */
  fillGradient?: string;
  /** 0..1, how much of a text layer's letters are shown. */
  reveal: number;
  /** Shifts a dashed stroke along the path (animate it for marching ants and flowing lines). */
  dashOffset: number;
  /** Rectangles and ellipses: size at this moment (from the outline unless animated). */
  width?: number;
  height?: number;
  /**
   * Squash (below 0) or stretch (above 0) along `stretchAngle`, keeping the area: × (1 + s)
   * along, × 1 / (1 + s) across (see core/stretch.ts). Missing = 0.
   */
  stretch?: number;
  /** Direction of the stretch, degrees, in the parent's coordinates (outside the rotation). Missing = 0. */
  stretchAngle?: number;
  /** Morphing outline at this moment (only when the shape is animated). */
  shape?: ShapeValue;
  /** Imported path data at this moment (only when it is animated). */
  pathData?: string;
}

export type NodeType = 'group' | 'path' | 'rect' | 'ellipse' | 'text';

export interface Vec {
  x: number;
  y: number;
}

/**
 * One point of an editable path.
 * A corner is rounded by `radius`; `in`/`out` are optional Bézier handles (absolute positions).
 * A point with handles is a smooth point and ignores its radius.
 */
export interface PathPoint extends Vec {
  radius?: number;
  in?: Vec;
  out?: Vec;
  /** Morph pin letter (A, B, C …): pinned points travel to the point with the same letter on the next shape. */
  pin?: string;
  /** Height above the picture, for lighting in FoxPack (low-poly shading). Not drawn in menagori. */
  z?: number;
}

export type ArrowMode = 'none' | 'end' | 'start' | 'both';

/** Shape geometry in the node's local coordinates. */
export interface Geometry {
  /** Raw SVG path data (imported paths that have not been converted to points). */
  d?: string;
  /** Editable points. When present they win over `d`. */
  points?: PathPoint[];
  closed?: boolean;
  arrow?: ArrowMode;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rx?: number;
  ry?: number;
  cx?: number;
  cy?: number;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  letterSpacing?: number;
  textAnchor?: 'start' | 'middle' | 'end';
  /** How text appears while `reveal` animates: letters pop in (typewriter) or fade in one by one. */
  revealMode?: 'type' | 'fade';
  /**
   * Text along a path (core/textPath.ts): the letters follow the outline of layer `id`, wherever
   * it is and however it moves. `flip`: the other side / direction. Where along it: `textStart`.
   */
  onPath?: { id: string; flip?: boolean };
  /** Static transform kept from an imported SVG, applied inside the animated transform. */
  transform?: string;
  /** Exports only: one path per frame for outlines that change (variable-width strokes). */
  dFrames?: string[];
}

/** A low-poly part that bends: where it is joined, how far the bend reaches, and its angle over time. */
export interface BendData {
  /** The corners it shares with the body, in the part's coordinates (taken when bending starts). */
  joint: Vec[];
  /** How far from the joint the bend reaches full angle (units). */
  zone: number;
  /** Angle (degrees) at times; between keys it moves with the key's easing. */
  keys: { time: number; angle: number; easing: EasingName }[];
}

import type { PouchSettings } from './pouch';

export interface SceneNode {
  id: string;
  name: string;
  /**
   * The name is the user's (typed, or taken from an imported file's id / label), not one menagori
   * made up (`Rectangle 3`, `path-12`). Only these names go into an exported SVG. Copies keep it.
   */
  named?: true;
  type: NodeType;
  base: BaseProps;
  /** Pivot for rotation and scale, in the node's local coordinates. */
  anchor: { x: number; y: number };
  geom: Geometry;
  tracks: Tracks;
  children?: SceneNode[];
  hidden?: boolean;
  /** Locked layers cannot be clicked, boxed or moved on the canvas (select them in the Layers panel). */
  locked?: boolean;
  effects?: EffectClip[];
  /** Turn the layer to face the direction it moves (added to its rotation). */
  autoOrient?: boolean;
  /** Show this layer only inside (or, inverted, only outside) another layer of the same group. */
  mask?: { id: string; invert?: boolean };
  /** How the outline is drawn (static). Defaults: solid, round ends, round corners, centred. */
  strokeStyle?: StrokeStyle;
  /** Width tool: the stroke gets thicker / thinner along the line. */
  widthProfile?: WidthPoint[];
  /**
   * Variable-width stroke drawing on: 'mask' reveals the finished stroke through a moving
   * mask (a small file; the tip of the reveal is round) instead of an outline per frame (exact).
   */
  widthDraw?: 'mask';
  /** Smear: fading copies behind the layer (echoes) and / or a trail drawn out of its outline. */
  smear?: Smear;
  /** Low-poly tool: the fill it gave this face (while the fill is still that, the tool may recolour it). */
  autoFill?: string;
  /** Fill tool: made by it (a click on it with the tool recolours it; it is not a border for other fills). */
  bucketFill?: true;
  /** Low-poly tool: a joint cap (drawn behind a part to hide the gap when it turns): not a mesh face. */
  meshRole?: 'cap' | 'part';
  /** Low-poly part: bends at its joint instead of turning (see core/bend.ts). */
  bend?: BendData;
  /** Group: a Shape Pouch, a skin wrapped round its children (see core/pouch.ts). */
  pouch?: PouchSettings;
  /** Inside a pouch: drawn (and clipped) but does not shape the skin. */
  pouchContent?: boolean;
  /**
   * Properties whose keys a generator writes (core/generators.ts). `tracks[prop]` holds the
   * result, which is what every renderer reads; `input` holds the keys the user made, which is
   * what editing changes and what the generator starts from.
   */
  driven?: Partial<Record<PropName, DrivenProp>>;
  /** A rig's bone (a group): how its joint may turn and how IK treats it (core/rig.ts, core/ik.ts). */
  joint?: JointSettings;
  /**
   * A bone-only group (it draws nothing; it bends a shape bound to it, core/skin.ts). `tip`: where
   * the bone ends, in its own coordinates (used when it has no child bone).
   */
  bone?: { tip: Vec };
  /** How the layer mixes with what is behind it (missing = normal). */
  blend?: BlendMode;
  /** A drop shadow under the whole layer (offset in its parent's coordinates, so light comes from one side). */
  shadow?: LayerShadow;
}

export type BlendMode = 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'difference';

export interface LayerShadow {
  color: string;
  /** Offset, px (parent coordinates). */
  x: number;
  y: number;
  /** Softness, px (0 = a hard edge). */
  blur: number;
  /** 0..1 */
  opacity: number;
}

/** A bone's joint. Angles are the group's own Rotation values (as in Properties). */
export interface JointSettings {
  /** It turns no further than these (degrees of its Rotation). Missing: free that way. */
  min?: number;
  max?: number;
  /** 0 = turns easily … 1 = barely turns when IK pulls the chain (default 0). */
  stiffness?: number;
  /** IK pulls stop here: dragging a hand turns the arm up to this bone, not past it. */
  chainStart?: boolean;
  /**
   * Stretch to reach: how much longer the bone may get when IK pulls past what the limb reaches
   * (0 … 0.5 = up to half again; missing: it doesn't). See core/reach.ts.
   */
  reach?: number;
}

/** A property written by generators: who writes it and the user's own keys under it. */
export interface DrivenProp {
  /** Generator ids, in the order they run. */
  by: string[];
  /** The user's keys (empty: none; the base value applies). */
  input: Keyframe[];
}

export type GeneratorKind = 'physics' | 'pin' | 'lookAt' | 'hold' | 'spring' | 'skin' | 'script';

/**
 * A stored recipe that writes keys (physics, pins, look at, hold, springs, skins). Its settings
 * are the source; the keys it writes are re-made whenever they or what it reads change.
 */
export interface Generator {
  id: string;
  kind: GeneratorKind;
  /** Shown on its timeline bar ("Physics", "Foot stays on the spot"). */
  label: string;
  /** Seconds: the time range it writes. */
  from: number;
  to: number;
  /** Per kind (typed in that kind's module). */
  settings: Record<string, unknown>;
  /** Kept but not applied: the layers show their own keys. */
  off?: boolean;
}

/** A point of a width profile: where along the line (0 = start, 1 = end) and how wide (× stroke width). */
export interface WidthPoint {
  at: number;
  w: number;
}

export interface Smear {
  /** Echoes: how many fading copies trail behind (0 = none). Works on any layer. */
  echoes?: number;
  /** Frames between one echo and the next (default 2). */
  echoGap?: number;
  /** Trail: how many frames back the outline reaches (0 = none). Closed shapes only. */
  length?: number;
  /** Streaks in the trail (0 = one plain stretch; default 3). */
  count?: number;
  /** 1 = separate, pointed streaks … 0 = one continuous blob (default 1). */
  separation?: number;
  /** Motion lines: thick lines behind the moving layer, along the way its trailing edge came. */
  lines?: MotionLines;
}

/** Motion lines (a smear). Every line follows the real path of one spot of the outline. */
export interface MotionLines {
  /** How many lines (0 = none). */
  count: number;
  /** How many frames back the lines reach (so faster motion gives longer lines; default 6). */
  length?: number;
  /** 0..1, how much of the trailing edge they spread over: 1 = all of it, small = bunched in the middle (default 0.8). */
  spread?: number;
  /** 0..1, how far each line wanders from even spacing (default 0.3). */
  jitter?: number;
  /** 0..1, how much shorter some lines are than others (default 0.4). */
  vary?: number;
  /** Changes the random layout (jitter and length differences). */
  seed?: number;
  /** Line thickness (default 4). */
  width?: number;
  /** Space between the layer and where the lines start, along the way (default 4). */
  gap?: number;
  /** Pushes the lines out from the outline, sideways (arcs around turning parts; default 0). */
  offset?: number;
  /** Shortest line drawn; slower motion shows no lines (default: the line thickness). */
  min?: number;
  /** Colour; empty = the layer's fill (or stroke when it has no fill). */
  color?: string;
  /** 0..1 (default 1). */
  opacity?: number;
  /** Line ends. */
  cap?: 'round' | 'butt';
  /** Draw the lines in front of the layer instead of behind it. */
  front?: boolean;
}

export interface StrokeStyle {
  /** Dash and gap lengths, repeating (absolute units). Empty or missing: solid. */
  dash?: number[];
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
  /** Inside / outside work on closed shapes; open lines are always centred. */
  align?: 'center' | 'inside' | 'outside';
}

export interface Project {
  format: 'menagori';
  version: 1;
  name: string;
  /**
   * 'still': a picture (no timeline, still exports). 'animated': has a timeline. Missing (older
   * files): animated when anything in it moves. Read it with projectMode() (core/projectMode.ts).
   */
  mode?: 'still' | 'animated';
  width: number;
  height: number;
  fps: number;
  /** Seconds. */
  duration: number;
  background: string;
  nodes: SceneNode[];
  /** Ruler guides, in artboard units. axis 'x' = a vertical line at x; 'y' = a horizontal line at y. */
  guides?: Guide[];
  /** Images to trace or time against. Shown only in the editor, never exported. */
  references?: RefImage[];
  /** Drawing assistants (snap guides for the pencil and pen). Shown only in the editor, never exported. */
  assistants?: Assistant[];
  /**
   * Mirror drawing (core/mirror.ts): new drawings also get mirrored copies. copies 1: mirrored
   * across the line a–b; 2…12: that many copies in all, turned round the centre a. Editor only.
   */
  mirror?: Mirror;
  /** The drawing area (see DrawArea). */
  drawArea?: DrawArea;
  /** Named parts of the timeline (idle, jump…), each exported as its own animation. */
  clips?: AnimClip[];
  /** Hide the hairlines between shapes that touch (a thin outline in each shape's fill colour). */
  seams?: boolean;
  /** Physics, constraints, springs, skins: settings that write keys (core/generators.ts). */
  generators?: Generator[];
  /** The pencil and grid settings this project was drawn with (see DrawingSettings). Editor only. */
  drawing?: DrawingSettings;
}

/**
 * Drawing settings kept with a project, so it opens the way it was drawn: its style defaults
 * (line width and colour, fill colour, how shapes look, corner radius), the pencil's pressure and
 * assistant, and the grid. Changing them is not an undo step. Missing values keep what the editor has.
 */
export interface DrawingSettings {
  /** The project's line width: every new line (Pencil, Pen, Line, Arrow, shape outlines, ⇧X) gets it. */
  lineWidth?: number;
  /** Older files: the pencil's width (read as lineWidth). */
  pencilWidth?: number;
  /** Colour of new lines and text. */
  lineColor?: string;
  /** Colour new shapes are filled with. */
  fillColor?: string;
  /** New shapes (rectangle, ellipse, polygon, star): filled, outlined or both. */
  shapeLook?: ShapeLook;
  /** Corner radius of new rectangles, polygons and stars. */
  cornerRadius?: number;
  pencilPressure?: boolean;
  /** The assistant strokes snap to (an Assistant id), or null: none. Missing: the first one. */
  assistant?: string | null;
  /** The grid is shown. */
  grid?: boolean;
  /** Grid size in artboard units. */
  gridSize?: number;
  /** Things snap to the grid (with snapping on). */
  snapGrid?: boolean;
  /** The Pencil snaps to the grid and draws only straight and 45° lines. */
  pencilGrid?: boolean;
}

/** How new shapes look: filled (no outline), outlined (no fill) or both. */
export type ShapeLook = 'fill' | 'outline' | 'both';

/** A named stretch of the timeline that plays as an animation of its own. */
export interface AnimClip {
  id: string;
  name: string;
  /** Seconds. */
  from: number;
  to: number;
  /** Loops when played on its own (default true). */
  loop?: boolean;
}

/**
 * A drawing assistant, in artboard units.
 * line: an infinite ruler through a and b. circle: centre a, b is a point on the circle.
 * parallel: a→b is a direction; strokes run parallel to it. concentric: centre a, b is a point on
 * a reference circle; strokes run on circles round a. vanishing: a is the vanishing point, b a
 * point on its horizon (the line through a and b); strokes run on lines through a.
 */
export type AssistantKind = 'line' | 'circle' | 'parallel' | 'concentric' | 'vanishing';

export interface Assistant {
  id: string;
  kind: AssistantKind;
  a: Vec;
  b: Vec;
}

/**
 * The drawing area (Drawing area tool, core/drawArea.ts): Pencil, Pen, Shapes and Erase only work
 * inside it (or, with `outside`, only outside it). On the artboard; editor only, never exported.
 */
export interface DrawArea {
  /** Rings that make up the area… */
  add: Vec[][];
  /** …and rings cut out of it. */
  sub: Vec[][];
  outside?: boolean;
  off?: boolean;
}

export interface Mirror {
  a: Vec;
  b: Vec;
  copies: number;
  /** Turned off for now (kept, so turning it on again puts it back where it was). */
  off?: boolean;
}

export interface Guide {
  id: string;
  axis: 'x' | 'y';
  pos: number;
  /** Physics: a floor (horizontal) or wall (vertical) that physical layers hit. */
  solid?: boolean;
  /** Physics, solid guides: 0 = dead, 1 = bounces back fully (default 0: the layers' own bounciness decides; the larger of the two counts). */
  bounciness?: number;
  /** Physics, solid guides: 0 = ice, 1 = rubber (default 0.6). */
  friction?: number;
}

export interface RefImage {
  id: string;
  name: string;
  /** data: URL of the image (in autosave it may be "idb:<id>" while it loads from the browser's database). */
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0..1 */
  opacity: number;
  visible: boolean;
  /** Drawn on top of the layers instead of behind them. */
  front?: boolean;
  /** Locked references cannot be moved on the canvas. */
  locked: boolean;
}

export const NUMERIC_PROPS: PropName[] = ['x', 'y', 'rotation', 'scale', 'opacity', 'strokeWidth', 'draw', 'fillOpacity', 'reveal', 'dashOffset', 'width', 'height', 'stretch', 'stretchAngle', 'textStart', 'blur', 'skew'];
/** Squash and stretch (core/stretch.ts). */
export const STRETCH_PROPS: PropName[] = ['stretch', 'stretchAngle'];
/** Size properties: rectangles and ellipses only. They grow and shrink around the pivot. */
export const SIZE_PROPS: PropName[] = ['width', 'height'];
export const COLOR_PROPS: PropName[] = ['fill', 'stroke'];
export const SHAPE_PROPS: PropName[] = ['shape'];
/** Raw SVG path data (imported paths with several parts): plays, not editable as points. */
export const RAW_PROPS: PropName[] = ['pathData'];
/** Gradient fills (text values, core/gradient.ts). */
export const GRADIENT_PROPS: PropName[] = ['fillGradient'];
export const ALL_PROPS: PropName[] = [...NUMERIC_PROPS, ...COLOR_PROPS, ...GRADIENT_PROPS, ...SHAPE_PROPS, ...RAW_PROPS];

export const PROP_LABELS: Record<PropName, string> = {
  x: 'X',
  y: 'Y',
  rotation: 'Rotation',
  scale: 'Scale',
  opacity: 'Opacity',
  fill: 'Fill',
  fillGradient: 'Gradient',
  textStart: 'Start along path',
  blur: 'Blur',
  skew: 'Slant',
  stroke: 'Stroke',
  strokeWidth: 'Stroke width',
  draw: 'Draw',
  fillOpacity: 'Fill opacity',
  reveal: 'Text reveal',
  dashOffset: 'Dash offset',
  width: 'Width',
  height: 'Height',
  stretch: 'Stretch',
  stretchAngle: 'Stretch direction',
  pathData: 'Outline',
  shape: 'Shape',
};

export function defaultBase(overrides: Partial<BaseProps> = {}): BaseProps {
  return {
    x: 0,
    y: 0,
    rotation: 0,
    scale: 1,
    opacity: 1,
    fill: 'none',
    stroke: 'none',
    strokeWidth: 1,
    draw: 1,
    fillOpacity: 1,
    reveal: 1,
    dashOffset: 0,
    ...overrides,
  };
}
