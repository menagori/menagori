// The top bar's toolbar when the window is narrow (ui/Tools.tsx measures, this decides).

/**
 * How the toolbar fits the top bar: everything in one row; or the polish tools (after Polish)
 * folded into one button; or, when even that is too wide, wrapped onto rows of equal length
 * (`perRow` buttons each). Worked out from the room the rest of the top bar leaves it.
 */
export function toolbarLayout(avail: number, buttonW: number, total: number, polish: number): { group: boolean; perRow: number | null } {
  const width = (n: number) => n * buttonW + 4; // buttons with their gaps, and the toolbar's padding
  if (width(total) <= avail) return { group: false, perRow: null };
  const grouped = polish >= 2 ? total - polish + 1 : total;
  if (polish >= 2 && width(grouped) <= avail) return { group: true, perRow: null };
  const fit = Math.max(1, Math.floor((avail - 4) / buttonW));
  const rows = Math.ceil(grouped / fit);
  return { group: polish >= 2, perRow: Math.ceil(grouped / rows) };
}
