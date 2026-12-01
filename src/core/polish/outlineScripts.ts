// Outline strokes: a stroke becomes the filled shape it covers (core/outlineStroke.ts), the same
// as the Outline stroke command, for the strokes inside the lasso.

import type { PolishScript } from './types';
import { emptyResult, pathTargets } from './types';
import { insideLasso } from './geometry';
import { outlineStroke } from '../outlineStroke';

export const outlineStrokes: PolishScript = {
  id: 'outline',
  parts: 'each',
  name: 'Outline strokes',
  tip: 'Strokes wholly inside the lasso become filled shapes that look the same. A shape that also has a fill keeps it, with the outline as a new layer on top.',
  settings: [],
  run(input) {
    const res = emptyResult();
    res.outlined = [];
    res.restyled = [];
    let skipped = 0;
    for (const t of pathTargets(input)) {
      const st = t.style;
      if (!t.stroked || !st || st.stroke === 'none' || !(st.strokeWidth > 0)) continue;
      if (!t.shape.points.every((p) => insideLasso(input.lasso, p))) continue;
      // Dashes and inside / outside strokes would not look the same as one centred outline.
      if (t.line?.dashed || (t.line?.align && t.shape.closed)) { skipped++; continue; }
      const shape = outlineStroke(t.shape, st.strokeWidth, { cap: t.line?.cap, join: t.line?.join }, t.line?.profile);
      if (!shape) continue;
      const paint = { fill: st.stroke, stroke: 'none', strokeWidth: 0 };
      if (t.filled) {
        res.added.push({ from: t.id, shape, style: paint, outline: true });
        res.restyled!.push({ id: t.id, style: { stroke: 'none', strokeWidth: 0 } });
      } else {
        res.changed.push({ id: t.id, shape });
        res.restyled!.push({ id: t.id, style: paint });
      }
      res.outlined.push(t.id);
    }
    const made = res.outlined.length;
    if (made || skipped) {
      const parts = [];
      if (made) parts.push(`${made} stroke${made > 1 ? 's' : ''} turned into shapes.`);
      if (skipped) parts.push(`${skipped} dashed or inside / outside stroke${skipped > 1 ? 's' : ''} left as ${skipped > 1 ? 'they are' : 'it is'}.`);
      res.note = parts.join(' ');
    }
    res.count = made;
    return res;
  },
};
