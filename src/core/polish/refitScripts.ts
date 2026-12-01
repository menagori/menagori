// Polish scripts that redraw the stretch inside the lasso: Smooth (the pencil's curve fit) and
// Lines & arcs (the pencil's Lines & arcs fit). The rest of each path is left as it was.

import type { PathPoint, ShapeValue } from '../types';
import type { PolishScript } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { insideRuns, replaceRun, sampleRun, splitAtLasso } from './geometry';
import type { Run } from './geometry';
import { curveTolerance, fitCurves } from '../curveFit';
import { fitLinesAndArcs, linesArcsTolerance } from '../lineArcFit';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every run inside the lasso redrawn by `refit` (samples in, points out; ends stay where they are). */
function refitRuns(input: Parameters<PolishScript['run']>[0], refit: (samples: { x: number; y: number }[], closed: boolean) => PathPoint[]) {
  const res = emptyResult();
  for (const t of pathTargets(input)) {
    const { shape: split, segIn } = splitAtLasso(t.shape, input.lasso);
    const runs: Run[] = insideRuns(segIn, split.closed);
    if (!runs.length) continue;
    let shape: ShapeValue = split;
    // Last run first: replacing one does not move the indexes of earlier ones (open paths). On a
    // closed path a replaced run is moved to the front, so do one run per pass there.
    for (const run of [...runs].reverse()) {
      const samples = sampleRun(shape.points, run, input.unit);
      if (samples.length < 3) continue;
      const fresh = refit(samples, run.all);
      if (fresh.length < (run.all ? 3 : 2)) continue;
      if (!run.all) {
        // The stretch must still start and end where it did, so it joins the rest of the path.
        fresh[0] = { ...fresh[0], x: samples[0].x, y: samples[0].y };
        const l = fresh.length - 1;
        fresh[l] = { ...fresh[l], x: samples[samples.length - 1].x, y: samples[samples.length - 1].y };
      }
      shape = replaceRun(shape, run, fresh);
      if (shape.closed && !run.all && runs.length > 1) break;
    }
    if (!same(shape, t.shape) && !same(shape, split)) res.changed.push({ id: t.id, shape });
  }
  return res;
}

export const smooth: PolishScript = {
  id: 'smooth',
  parts: 'each',
  name: 'Smooth',
  tip: 'Redraws the part inside the lasso as long, even curves with few points (like the Pencil’s Smooth curves).',
  settings: [
    { key: 'smoothing', label: 'Smoothing', kind: 'number', unit: '', min: 0, max: 100, default: 50, tip: 'Low keeps close to the drawing; high gives very even curves with few points' },
  ],
  run(input) {
    const tol = curveTolerance(settingValue(this, input.values, 'smoothing') as number) * input.unit;
    return refitRuns(input, (samples, closed) => fitCurves(samples, tol, { closed, unit: input.unit }));
  },
};

export const linesArcs: PolishScript = {
  id: 'linesarcs',
  parts: 'each',
  name: 'Lines & arcs',
  tip: 'Redraws the part inside the lasso from straight lines and circular arcs only (like the Pencil’s Lines & arcs).',
  settings: [
    { key: 'tidiness', label: 'Tidiness', kind: 'number', unit: '', min: 0, max: 100, default: 50, tip: 'How far the lines and arcs may stray from the drawing: more is tidier' },
  ],
  run(input) {
    const tol = linesArcsTolerance(settingValue(this, input.values, 'tidiness') as number);
    return refitRuns(input, (samples, closed) => fitLinesAndArcs([samples], input.unit, tol, closed).points);
  },
};
