// What a pen's buttons do, per tool (Settings → Pen buttons; tablet mode). A map has an *All
// tools* row and rows per tool that override it; the defaults are Velori's built-in behaviour
// (so a fresh map changes nothing). The UI runs the actions (ui/PenUi.tsx, ui/Canvas.tsx).

/** A tool's id (state/store ToolId; core does not import the editor state). */
type ToolId = string;

/** Upper side button click / drag, lower side button click, and the eraser end (pen turned round). */
export type PenSlot = 'upperClick' | 'upperDrag' | 'lowerClick' | 'eraser';
export type PenAction =
  | 'undo' | 'redo' | 'toolSwitch' | 'quickMenu' | 'previousTool' | 'delete' | 'fit' | 'play'
  | 'pan' | 'zoom'
  | 'erase'
  | 'nothing';

export type PenSlots = Record<PenSlot, PenAction>;
export interface PenButtonMap { all: PenSlots; tools: Partial<Record<ToolId, Partial<PenSlots>>> }

export const PEN_SLOTS: { id: PenSlot; label: string; tip: string }[] = [
  { id: 'upperClick', label: 'Upper button', tip: 'A click of the side button nearer the eraser end (sent as a middle click)' },
  { id: 'upperDrag', label: 'Upper, held', tip: 'Holding the upper side button and moving the pen over the canvas' },
  { id: 'lowerClick', label: 'Lower button', tip: 'A click of the side button nearer the tip (sent as a right click)' },
  { id: 'eraser', label: 'Eraser end', tip: 'Touching the canvas with the pen turned round' },
];

export const PEN_ACTIONS: Record<PenAction, { label: string; tip: string }> = {
  undo: { label: 'Undo', tip: 'Undo the last change (with the Pen, while drawing a path: its last point)' },
  redo: { label: 'Redo', tip: 'Redo what was undone' },
  toolSwitch: { label: 'Tool\'s own switch', tip: 'Extend ⇄ Shorten, Pencil ⇄ Erase, Pen: finish the path, Polish: run the last script again' },
  quickMenu: { label: 'Quick menu', tip: 'The round menu of tools at the pen tip' },
  previousTool: { label: 'Previous tool', tip: 'Back to the tool used before this one' },
  delete: { label: 'Delete', tip: 'Delete the selected points, keyframes or layers' },
  fit: { label: 'Fit to window', tip: 'Zoom so the whole artboard shows' },
  play: { label: 'Play / pause', tip: 'Play or pause the animation' },
  pan: { label: 'Pan', tip: 'Move the view' },
  zoom: { label: 'Zoom', tip: 'Move the pen up to zoom in, down to zoom out' },
  erase: { label: 'Erase', tip: 'Rub out what the eraser end goes over' },
  nothing: { label: 'Nothing', tip: 'The button does nothing here' },
};

const CLICKS: PenAction[] = ['undo', 'redo', 'toolSwitch', 'quickMenu', 'previousTool', 'delete', 'fit', 'play', 'nothing'];
/** What each slot can be set to. */
export const SLOT_ACTIONS: Record<PenSlot, PenAction[]> = {
  upperClick: CLICKS,
  lowerClick: CLICKS,
  upperDrag: ['pan', 'zoom', 'nothing'],
  eraser: ['erase', ...CLICKS],
};

/** Velori's built-in behaviour: undo / pan on the upper button, the quick menu on the lower one, erasing with drawing tools. */
export const DEFAULT_PEN_BUTTONS: PenButtonMap = {
  all: { upperClick: 'undo', upperDrag: 'pan', lowerClick: 'quickMenu', eraser: 'nothing' },
  tools: {
    extend: { upperClick: 'toolSwitch' },
    pencil: { eraser: 'erase' },
    pen: { eraser: 'erase' },
    erase: { eraser: 'erase' },
  },
};

/** What a button does with a tool: the tool's own choice, else the All tools row. */
export function penAction(map: PenButtonMap, tool: ToolId, slot: PenSlot): PenAction {
  return map.tools[tool]?.[slot] ?? map.all[slot];
}

/** A map read from storage: unknown tools, slots and actions are dropped, missing ones take the defaults. */
export function readPenButtons(raw: unknown): PenButtonMap {
  const out: PenButtonMap = structuredClone(DEFAULT_PEN_BUTTONS);
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { all?: Record<string, unknown>; tools?: Record<string, Record<string, unknown>> };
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
