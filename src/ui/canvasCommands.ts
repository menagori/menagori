// Canvas actions that live inside the Canvas component (view, pen drafts, point deletion),
// made reachable for the pen bar and the quick menu. The Canvas fills this in while mounted.

export interface CanvasCommands {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  /** Zoom to a level (1 = 100%), keeping the middle of the canvas in place. */
  zoomTo(zoom: number): void;
  /** The zoom now (1 = 100%). */
  zoomLevel(): number;
  /** Zoom to a level keeping the point under (clientX, clientY) in place. */
  zoomAround(zoom: number, clientX: number, clientY: number): void;
  /** Pan the view by a screen distance. */
  panBy(dx: number, dy: number): void;
  /** Pencil, while a stroke is being drawn: runs that side button's mid-stroke action (Settings → Pen buttons). False when no stroke is being drawn. */
  strokeButton(slot: 'upper' | 'lower'): boolean;
  /** Pen tool: finish the path being drawn. False when there is none. */
  penFinish(): boolean;
  /** Pen tool: remove the last placed point. False when there is no path being drawn. */
  penRemoveLast(): boolean;
  /** Point select: delete the selected points. False when none are selected. */
  deletePoints(): boolean;
}

export const canvasCommands: Partial<CanvasCommands> = {};
