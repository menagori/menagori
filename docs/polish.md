# Polish tool (Q) and polish scripts

Lasso part of a drawing and run a small clean-up script on it. Only what the lasso encloses
changes; the rest of every path stays exactly as it was. Example: `examples/22-sketch-to-polish`
(`npm run showcases:polish`), a sketch with one of each mistake.

## Files

| File | What |
|---|---|
| `core/polish/types.ts` | `PolishScript` (id, name, tip, `settings: SettingSpec[]`, pure `run`), `PolishInput` (lasso, targets in artboard coordinates, values, `unit` = artboard units per screen px), `PolishResult` (`changed`, `removed`, `added: {from, shape}`, `note`), `settingValue` (stored value clamped, else default) |
| `core/polish/geometry.ts` | Lasso (`insideLasso`: inside an *add* polygon and not a *sub* one), `splitAtLasso` (inserts points exactly where segments cross the lasso edge with `insertPointAt`, so the shape is unchanged, and says which segments are inside), `insideRuns` / `runPoints` / `sampleRun` / `replaceRun` (the stretch inside, redrawn and put back between the outside parts), `sampleShape`, `endDirection`, `moveEnd` (an end moves with its handle, so its direction is kept), `lineCross` |
| `core/polish/pointScripts.ts` | Round corners, Sharpen corners, Remove Béziers, Straighten, Clean up |
| `core/polish/refitScripts.ts` | Smooth (`curveFit.fitCurves`), Lines & arcs (`lineArcFit.fitLinesAndArcs`); the redrawn stretch keeps its two end points so it joins the rest |
| `core/polish/endScripts.ts` | Close corners, Meet at one point, Join ends |
| `core/polish/duplicates.ts` | Remove duplicates |
| `core/polish/index.ts` | `POLISH_SCRIPTS` (menu order), `polishScript(id)` |
| `state/polish.ts` | `polishTargets(lasso)` (editable paths: `type: 'path'` with points, visible, unlocked, not size-animated, inside the entered group if any; read at the playhead through `layerMatrices`; bounding-box prefilter; cached per project, time and lasso), `runPolish(id)` (one `edit()`: changed outlines written back with the inverse matrix through `withShapeAt`, pieces added as clones of their source after it, removed layers deleted), `polishPreview(id)` |
| `ui/PolishOverlay.tsx` | The lasso (drag; Shift adds, Alt takes away, a click lets go), its drawing, the preview, the **Ask** menu (`PolishSettings` for each script's inputs) |
| `ui/Tools.tsx` (`case 'polish'`) | Bar: *Script* (Ask or one script, which then runs on every lasso), its settings, **Run again**, **Scripts…** |

State: `EditorState.polishLasso`, `polishMenu`, `polishLast` (UI, not undo); settings in
`toolOptions.polishScript` and `toolOptions.polishValues[scriptId][key]`. Leaving the tool or
Esc clears the lasso. Rectangles, ellipses and imported path data are not touched (convert them
to paths first); the toast says so when nothing editable is inside.

## The scripts

| Script | What it does | Settings |
|---|---|---|
| Close corners | Pairs of open ends inside, within *Gap*: both go to where their lines cross (`lineCross`), so neither line changes direction (ends may also be trimmed back). Left-over ends go onto the nearest line along their own direction (a T). *Join into one path*: a pair becomes one path (a line meeting itself is closed); each path joins once per run | Gap 12 px, Join off |
| Meet at one point | Clusters of ends linked within *Gap* go to the point nearest all their lines (least squares on the lines' normals; the cluster's centre when nearly parallel or the point is more than 2 × Gap away) | Gap 12 px |
| Join ends | Ends within *Gap* of paths with the same look (`styleKey`: fill, stroke, width, stroke style) become one path, at the midpoint; a path's own two ends close it. One join per path per run (the note says to run again) | Gap 2 px |
| Remove duplicates | Strokes only (no fill). Samples every stroke every Distance/2; a sample is doubled when another stroke that wins (longer; equal: in front) runs within *Distance*, or the same stroke passed there earlier (at least max(Length, 4 × Distance) back along it). Doubled runs of at least *Length* are cut out (`piece` splits exactly with `insertPointAt`); all of it doubled → the layer is removed. Closed outlines are unrolled first; a kept stretch across the start is one piece. A spatial grid (cell 2 × Distance) keeps it from comparing everything with everything | Distance 3 px, Length 10 px |
| Clean up | Strokes all inside and shorter than *Shorter than* (or with fewer than two points) are deleted; points within half a pixel of the one before are merged | 4 px |
| Smooth | Each stretch inside is redrawn with the pencil's curve fit | Smoothing 50 |
| Lines & arcs | Each stretch inside is redrawn with lines and arcs | Tidiness 50 |
| Straighten | Curves inside that bulge less than *Within* lose their handles; points between two straight segments within *Within* of the line past them go; *Level and upright*: lines within 4° of level or upright are made exactly so (the later point moves) | 3 px, on |
| Remove Béziers | Curved segments inside lose their handles (*Only nearly straight*: only those within *Within*) | off, 3 px |
| Round corners | Points inside without handles whose corner angle is below *Only sharper than* get `radius` | 8 px, 150° |
| Sharpen corners | Points inside lose radius and handles | — |

Settings in px are screen pixels (`unit`), so they feel the same at any zoom.

## Behaviour and gotchas

- **Edit scope**: `runPolish` is one `edit()`, so in the Draw view of an animated project the
  change follows *Whole animation / This key* like any edit (points added or removed are spread
  by `spreadShape`); in Animate it keys the playhead.
- **Pieces** from Remove duplicates are clones of their source (same look, effects, keys other
  than the outline); their outline is still (`tracks.shape` and `widthProfile` dropped).
- **Closed paths with several runs inside** (Smooth, Lines & arcs): only one run is redrawn per
  run of the script; run it again for the others.
- **Preview**: hovering a script in the menu runs it; if the script takes more than 8 ms the
  preview is skipped for that lasso ("Run to see"). Reading the paths is cached when the lasso is
  drawn, so it is not counted.
- **Performance**: 500 short strokes: Remove duplicates, Close corners and Smooth together run in
  about 100 ms (`polish.test.ts`).
- Tests: `core/polish.test.ts` (each script, the lasso split, the example sketch, 500 strokes).
