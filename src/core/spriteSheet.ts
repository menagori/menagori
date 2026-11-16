// Sprite sheets: every frame in a grid on one image, plus a JSON file describing the grid.

export interface SheetLayout {
  columns: number;
  rows: number;
  width: number;
  height: number;
}

/** Grid for `count` frames of fw × fh; `columns` 0 = about square. */
export function sheetLayout(count: number, fw: number, fh: number, columns = 0): SheetLayout {
  const cols = Math.max(1, Math.min(count, columns > 0 ? Math.round(columns) : Math.ceil(Math.sqrt((count * fh) / Math.max(1, fw)))));
  const rows = Math.ceil(count / cols);
  return { columns: cols, rows, width: cols * fw, height: rows * fh };
}

/** The JSON that goes next to the sheet: frame rectangles and timing. */
export function sheetJson(name: string, count: number, fw: number, fh: number, fps: number, layout: SheetLayout, loop: boolean): string {
  const frames = Array.from({ length: count }, (_, i) => ({
    x: (i % layout.columns) * fw,
    y: Math.floor(i / layout.columns) * fh,
    w: fw,
    h: fh,
    time: Math.round((i / fps) * 1e4) / 1e4,
  }));
  return JSON.stringify({ image: `${name}.png`, frameWidth: fw, frameHeight: fh, frameCount: count, fps, columns: layout.columns, rows: layout.rows, loop, frames }, null, 2);
}

/** Largest canvas edge browsers reliably draw. */
export const MAX_SHEET_SIDE = 16384;
export const MAX_SHEET_AREA = 16384 * 16384 / 4;
