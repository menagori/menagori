// What a pen's buttons do, per tool (Settings → Pen buttons; tablet mode). A map has an *All
// tools* row and rows per tool that override it; the defaults are menagori's built-in behaviour
// (so a fresh map changes nothing). `stroke` is what the side buttons do while a Pencil stroke is
// being drawn. The UI runs the actions (ui/PenUi.tsx, ui/Canvas.tsx).

/** A tool's id (state/store ToolId; core does not import the editor state). */
type ToolId = string;

/** Upper side button click / drag, lower side button click, and the eraser end (pen turned round). */
export type PenSlot = 'upperClick' | 'upperDrag' | 'lowerClick' | 'eraser';
export type PenAction =
  | 'undo' | 'redo' | 'toolSwitch' | 'quickMenu' | 'previousTool' | 'nextAssistant' | 'previousAssistant' | 'delete' | 'fit' | 'play'
  | 'pan' | 'zoom'
  | 'erase'
  | 'holdShift' | 'holdAlt' | 'holdMod'
  | 'nothing';

/** A key a side button can be held as. */
export type PenModifier = 'shift' | 'alt' | 'mod';
/** The key a *Hold as …* action holds, or null. */
export const modifierOf = (a: PenAction): PenModifier | null => (a === 'holdShift' ? 'shift' : a === 'holdAlt' ? 'alt' : a === 'holdMod' ? 'mod' : null);

export type PenSlots = Record<PenSlot, PenAction>;

/** The side buttons while a Pencil stroke is being drawn (the pen is on the canvas). */
export type StrokeSlot = 'upper' | 'lower';
export type StrokeAction = 'corner' | 'takeBack' | 'nextAssistant' | 'previousAssistant' | 'nothing';

export interface PenButtonMap {
  all: PenSlots;
  tools: Partial<Record<ToolId, Partial<PenSlots>>>;
  /** Mid Pencil stroke (one row: only the Pencil draws strokes). */
  stroke: Record<StrokeSlot, StrokeAction>;
}

export const PEN_SLOTS: { id: PenSlot; label: string; tip: string }[] = [
  { id: 'upperClick', label: 'Upper button', tip: 'A click of the side button nearer the eraser end (sent as a middle click)' },
  { id: 'upperDrag', label: 'Upper, held', tip: 'Holding the upper side button and moving the pen over the canvas' },
  { id: 'lowerClick', label: 'Lower button', tip: 'A click of the side button nearer the tip (sent as a right click)' },
  { id: 'eraser', label: 'Eraser end', tip: 'Touching the canvas with the pen turned round' },
];

export const PEN_ACTIONS: Record<PenAction, { label: string; tip: string }> = {
  undo: { label: 'Undo', tip: 'Undo the last change (with the Pen, while drawing a path: its last point)' },
  redo: { label: 'Redo', tip: 'Redo what was undone' },
  toolSwitch: { label: 'Tool\'s own switch', tip: 'Extend ⇄ Shorten, Pencil ⇄ Erase, Low-poly: Connect ⇄ Move, Pen: finish the path, Polish: run the last script again' },
  quickMenu: { label: 'Quick menu', tip: 'The round menu of tools at the pen tip' },
  previousTool: { label: 'Previous tool', tip: 'Back to the tool used before this one' },
  nextAssistant: { label: 'Next assistant', tip: 'Snap to the next drawing assistant (1, 2, 3 …); after the last one, to none (drawing freely)' },
  previousAssistant: { label: 'Previous assistant', tip: 'Snap to the drawing assistant before this one (3, 2, 1 …); before the first, to none (drawing freely)' },
  delete: { label: 'Delete', tip: 'Delete the selected points, keyframes or layers' },
  fit: { label: 'Fit to window', tip: 'Zoom so the whole artboard shows' },
  play: { label: 'Play / pause', tip: 'Play or pause the animation' },
  pan: { label: 'Pan', tip: 'Move the view' },
  zoom: { label: 'Zoom', tip: 'Move the pen up to zoom in, down to zoom out' },
  erase: { label: 'Erase', tip: 'Rub out what the eraser end goes over' },
  holdShift: { label: 'Hold as Shift', tip: 'While the button is held, the pen works as with Shift held: tap more layers or points to add them to the selection, keep proportions, straight angles. (Upper, held does nothing then.)' },
  holdAlt: { label: 'Hold as Alt (⌥)', tip: 'While the button is held, the pen works as with Alt held: drag to duplicate, resize from the centre, draw separately. (Upper, held does nothing then.)' },
  holdMod: { label: 'Hold as ⌘ / Ctrl', tip: 'While the button is held, the pen works as with ⌘ (Ctrl on Windows) held: draw freely past the assistants, pick inside groups. (Upper, held does nothing then.)' },
  nothing: { label: 'Nothing', tip: 'The button does nothing here' },
};

export const STROKE_SLOTS: { id: StrokeSlot; label: string; tip: string }[] = [
  { id: 'upper', label: 'Upper button', tip: 'The side button nearer the eraser end, pressed while drawing a Pencil stroke' },
  { id: 'lower', label: 'Lower button', tip: 'The side button nearer the tip, pressed while drawing a Pencil stroke' },
];

export const STROKE_ACTIONS: Record<StrokeAction, { label: string; tip: string }> = {
  corner: { label: 'Place a corner', tip: 'A sharp corner where the pen is (like Space)' },
  takeBack: { label: 'Take back a corner', tip: 'Remove the last corner placed (like Backspace)' },
  nextAssistant: { label: 'Next assistant', tip: 'Snap to the next drawing assistant from here on, with a sharp corner (like pressing its number); after the last one, to none' },
  previousAssistant: { label: 'Previous assistant', tip: 'Snap to the drawing assistant before this one from here on, with a sharp corner; before the first one, to none' },
  nothing: { label: 'Nothing', tip: 'The button does nothing while drawing' },
};
export const STROKE_ACTION_LIST: StrokeAction[] = ['corner', 'takeBack', 'nextAssistant', 'previousAssistant', 'nothing'];

const CLICKS: PenAction[] = ['undo', 'redo', 'toolSwitch', 'quickMenu', 'previousTool', 'nextAssistant', 'previousAssistant', 'delete', 'fit', 'play', 'nothing'];
/** What each slot can be set to. */
/** Side buttons can also be held as a key (not the eraser end: that is the tip). */
const HOLDS: PenAction[] = ['holdShift', 'holdAlt', 'holdMod'];
export const SLOT_ACTIONS: Record<PenSlot, PenAction[]> = {
  upperClick: [...CLICKS.slice(0, -1), ...HOLDS, 'nothing'],
  lowerClick: [...CLICKS.slice(0, -1), ...HOLDS, 'nothing'],
  upperDrag: ['pan', 'zoom', 'nothing'],
  eraser: ['erase', ...CLICKS],
};

/** menagori's built-in behaviour: undo / pan on the upper button, the quick menu on the lower one, erasing with drawing tools. */
export const DEFAULT_PEN_BUTTONS: PenButtonMap = {
  all: { upperClick: 'undo', upperDrag: 'pan', lowerClick: 'quickMenu', eraser: 'nothing' },
  tools: {
    extend: { upperClick: 'toolSwitch' },
    pencil: { eraser: 'erase' },
    pen: { eraser: 'erase' },
    erase: { eraser: 'erase' },
    fill: { upperClick: 'holdAlt' },
  },
  stroke: { upper: 'takeBack', lower: 'corner' },
};

/** What a button does with a tool: the tool's own choice, else the All tools row. */
export function penAction(map: PenButtonMap, tool: ToolId, slot: PenSlot): PenAction {
  return map.tools[tool]?.[slot] ?? map.all[slot];
}

/** A map read from storage: unknown tools, slots and actions are dropped, missing ones take the defaults. */
export function readPenButtons(raw: unknown): PenButtonMap {
  const out: PenButtonMap = structuredClone(DEFAULT_PEN_BUTTONS);
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { all?: Record<string, unknown>; tools?: Record<string, Record<string, unknown>>; stroke?: Record<string, unknown> };
  const ok = (slot: string, a: unknown): a is PenAction => slot in SLOT_ACTIONS && SLOT_ACTIONS[slot as PenSlot].includes(a as PenAction);
  if (r.all && typeof r.all === 'object') for (const [slot, a] of Object.entries(r.all)) if (ok(slot, a)) out.all[slot as PenSlot] = a;
  if (r.tools && typeof r.tools === 'object') {
    out.tools = {};
    for (const [tool, slots] of Object.entries(r.tools)) {
      if (!slots || typeof slots !== 'object') continue;
      const kept: Partial<PenSlots> = {};
      for (const [slot, a] of Object.entries(slots)) if (ok(slot, a)) kept[slot as PenSlot] = a;
      if (Object.keys(kept).length) out.tools[tool as ToolId] = kept;
    }
  }
  if (r.stroke && typeof r.stroke === 'object') {
    for (const [slot, a] of Object.entries(r.stroke)) {
      if ((slot === 'upper' || slot === 'lower') && STROKE_ACTION_LIST.includes(a as StrokeAction)) out.stroke[slot] = a as StrokeAction;
    }
  }
  return out;
}

/** The map with one tool's slot set (null: back to *Same as all tools*), or the All tools row's when `tool` is null. */
export function withPenAction(map: PenButtonMap, tool: ToolId | null, slot: PenSlot, action: PenAction | null): PenButtonMap {
  const next: PenButtonMap = structuredClone(map);
  if (!tool) { if (action) next.all[slot] = action; return next; }
  const row = { ...(next.tools[tool] ?? {}) };
  if (action) row[slot] = action; else delete row[slot];
  if (Object.keys(row).length) next.tools[tool] = row; else delete next.tools[tool];
  return next;
}

/** The map with a mid-stroke button set. */
export function withStrokeAction(map: PenButtonMap, slot: StrokeSlot, action: StrokeAction): PenButtonMap {
  const next: PenButtonMap = structuredClone(map);
  next.stroke[slot] = action;
  return next;
}
