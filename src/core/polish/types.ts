// Polish scripts: small clean-ups that run on what a lasso encloses (Polish tool, Q). Each script
// is pure: it gets the paths in artboard coordinates and returns what changes. See docs/polish.md.

import type { ShapeValue, StrokeStyle, Vec, WidthPoint } from '../types';

/**
 * A setting of a script, shown in the Polish bar and menu. Units: 'px' screen pixels (a tolerance,
 * the same at any zoom); 'len' a size in the drawing (artboard px in the editor, mm in the plot
 * export: see PolishInput.size); '°' degrees.
 */
export type SettingSpec =
  | { key: string; label: string; kind: 'number'; unit: 'px' | 'len' | '°' | ''; min: number; max: number; step?: number; default: number; tip: string }
  | { key: string; label: string; kind: 'toggle'; default: boolean; tip: string }
  | { key: string; label: string; kind: 'choice'; options: { value: string; label: string }[]; default: string; tip: string };

/** The lasso: areas added (drag, Shift-drag) and taken away (Alt-drag), in artboard units. */
export interface Lasso { add: Vec[][]; sub: Vec[][] }

/** How a target looks (artboard units). */
export interface TargetStyle { fill: string; stroke: string; strokeWidth: number }

/** A text layer as the scripts see it: its words and where they sit (its own coordinates + matrix to the artboard). */
export interface TextInfo {
  content: string;
  size: number;
  letterSpacing: number;
  anchor: 'start' | 'middle' | 'end';
  x: number;
  y: number;
  /** Its matrix to the artboard [a, b, c, d, e, f]. */
  world: [number, number, number, number, number, number];
}

/** One ring of a shape with several parts or holes. `hole`: it cuts a hole (nonzero winding: inside it nothing is drawn). */
export type PolishPart = ShapeValue & { hole?: boolean };

/** A path the lasso touches, in artboard coordinates. */
export interface PolishTarget {
  id: string;
  /** The outline. For a shape with several parts or holes: its first ring that is not a hole (all of them are in `parts`). */
  shape: ShapeValue;
  /**
   * A shape with several parts or holes (path data, `geom.d`): every ring in the order of the
   * data. Only scripts with `parts: 'whole'` see these; `parts: 'each'` scripts get one target
   * per ring. See docs/plans/compound-shapes-in-polish.md.
   */
  parts?: PolishPart[];
  /** 'text': a text layer (shape is empty; see `text`). Default: a path (rectangles and ellipses come as their outline). */
  kind?: 'path' | 'text';
  text?: TextInfo;
  /** Its look; missing: a 1-unit black stroke without fill. */
  style?: TargetStyle;
  /**
   * Hides what is behind it (a filled closed shape). Kept from the original fill when a script
   * empties the fill (Hatch fills), so hatch lines behind it are still cut. Default: filled && closed.
   */
  occludes?: boolean;
  /** Has a visible fill / stroke (Remove duplicates only looks at strokes without a fill). */
  filled: boolean;
  stroked: boolean;
  /** Paths with the same key look the same (Join ends only joins those). */
  styleKey: string;
  /** Stacking order: higher is in front. */
  order: number;
  /** How its stroke is drawn (Outline strokes): line ends, corners, width along the line. */
  line?: { cap: NonNullable<StrokeStyle['cap']>; join: NonNullable<StrokeStyle['join']>; profile?: WidthPoint[]; dashed?: boolean; align?: StrokeStyle['align'] };
}

/**
 * Something a script asks before it runs (`PolishScript.asks`, a custom script's `const asks`):
 * a point, a line or layers, one or many, under its `key` in `PolishInput.asked`. `optional`: the
 * user may skip it (then the key is missing). See core/polish/asks.ts.
 */
export interface AskSpec { key: string; ask: 'point' | 'line' | 'layers'; many?: boolean; optional?: boolean; label?: string; text: string }

/** An answer: a point ({ x, y }), points, a line ([a, b]), lines, or layer ids. */
export type AskedValue = Vec | Vec[] | [Vec, Vec] | [Vec, Vec][] | string[];

export interface PolishInput {
  lasso: Lasso;
  targets: PolishTarget[];
  values: Record<string, number | boolean | string>;
  /** Artboard units per screen pixel (settings in px are on screen). */
  unit: number;
  /** Artboard units per 'len' unit (1 in the editor: artboard px; artboard units per mm in the plot export). */
  size?: number;
  /**
   * The box to work in when making new shapes (artboard units): round the lasso; for the selection
   * round the selected shapes; for the whole drawing the artboard. Set by the editor.
   */
  area?: { x: number; y: number; width: number; height: number };
  /** The artboard's background colour: shapes filled with it read as holes (Add bridges). Default white. */
  background?: string;
  /** The answers to the script's `asks`, by key (a skipped optional ask is missing). */
  asked?: Record<string, AskedValue>;
}

export interface PolishResult {
  /**
   * New outlines of existing paths (artboard coordinates). `parts`: several rings (parts and
   * holes, as one compound path); then `shape` is the first of them.
   */
  changed: { id: string; shape: ShapeValue; parts?: ShapeValue[] }[];
  /** Paths to delete. */
  removed: string[];
  /**
   * New paths, each looking like the path `from` (with `style` changes). Items with the same
   * `group` name go together into one new group placed with `from`. Without `from` (custom
   * scripts only): a plain new layer with `style`, in front, in the entered group if there is one.
   * `pack` (with `from`, no `group`): pieces with the same pack go together into one new group
   * named after what they came from (Shatter), each still a copy of its source (look, effects,
   * keys), placed where the first of them was.
   */
  added: { from?: string; shape: ShapeValue; parts?: ShapeValue[]; style?: Partial<TargetStyle>; group?: string; outline?: boolean; pack?: string }[];
  /**
   * Layers whose stroke became a filled outline (Outline strokes): the editor drops what only a
   * stroke uses (stroke style, width profile, draw-on) and its shape keys. In `changed`: the layer
   * is its outline now; otherwise it kept its fill and lost its stroke, and the outline is in
   * `added` with `outline: true`.
   */
  outlined?: string[];
  /** Look changes of existing targets (Hatch fills empties a fill). */
  restyled?: { id: string; style: Partial<TargetStyle> }[];
  /** Pen-up moves, for the preview (Plot order). */
  travel?: Vec[][];
  /** The order to draw in (Plot order): target ids, first first. */
  order?: string[];
  /** Said after running (what happened, in plain words). */
  note?: string;
  /** How many things it made (Add bridges: bridges), for summaries like the plot wizard's. */
  count?: number;
}

export interface PolishScript {
  id: string;
  name: string;
  /** What it does, in one sentence. */
  tip: string;
  settings: SettingSpec[];
  /** Makes new shapes (Patterns): it runs on an empty spot too, where there is nothing to polish. */
  makes?: boolean;
  /**
   * Shapes with several parts or holes: 'each' runs the script on every ring as a target of its
   * own and folds the result back into the layer (core/polish/compound.ts); 'whole' gives it the
   * target with `parts`. Not set: such shapes are left out.
   */
  parts?: 'each' | 'whole';
  /** What it asks the user before it runs (points, lines, layers), answered in `input.asked`. */
  asks?: AskSpec[];
  run(input: PolishInput): PolishResult;
  /**
   * A custom script (the user's own JavaScript): `run` is not called; the code runs in a sandbox
   * (state/scriptSandbox.ts) and its result is checked (validate.ts). `approved`: it may run (its
   * author saved it, or the user agreed after reading an imported one).
   */
  custom?: { code: string; approved: boolean; imported?: boolean };
}

export const emptyResult = (): PolishResult => ({ changed: [], removed: [], added: [] });

/** The targets that are paths (outlines with points), not text layers. */
export const pathTargets = (input: PolishInput): PolishTarget[] => input.targets.filter((t) => t.kind !== 'text' && t.shape.points.length > 0);

/** A setting's value, or its default. */
export function settingValue(script: PolishScript, values: Record<string, number | boolean | string>, key: string): number | boolean | string {
  const spec = script.settings.find((s) => s.key === key);
  const v = values[key];
  if (spec?.kind === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, v)) : spec.default;
  if (spec?.kind === 'toggle') return typeof v === 'boolean' ? v : spec.default;
  if (spec?.kind === 'choice') return typeof v === 'string' && spec.options.some((o) => o.value === v) ? v : spec.default;
  return v ?? 0;
}
