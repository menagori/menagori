# Plan: plotter scripts and the plot export wizard

Status: **built** (2026-11-23): all of the below, with tests (`core/plot.test.ts`), a lesson (*Plot it with a pen plotter*) and docs ([polish.md](../polish.md)). Decided while building: tidy-up distances in the export are in pen widths; hatch lines of all shapes sit on one grid; new groups (hatching, letters) start folded in Layers; a layer left with no fill and no stroke is removed in the drawing (kept as an invisible occluder in the export). menagori drawings are meant to be drawn by pen plotters
(AxiDraw, iDraw, Saxi / vpype users, laser cutters via DXF). The Polish tool's clean-ups are the
start; this adds the plotter steps and an export that asks its way through them.

Decisions made with the owner:

| Question | Decision |
|---|---|
| Outputs | **Plotter SVG** (real size in mm on a paper, strokes only, one Inkscape layer per pen, so AxiDraw / Saxi / vpype read pens as layers) and **DXF** (polylines, a layer per pen, for laser cutters and CAD) |
| What export does to the project | **Export only**: the scripts run on a copy; *Also apply to my drawing* makes them real (one undo step) |
| Animated projects | The **frame at the playhead** |
| New scripts | **Plot order + start points** (like vpype linesort / reloop), **Hatch fills**, **Remove hidden lines** (like vpype-occult), **Single-stroke text** (Hershey fonts) |
| Scope | Every polish script runs on the **lasso**, the **selection** or the **whole drawing**, with a preview |
| Export | A **question wizard** (one question per step), each step naming the script it uses |

## Design

- **Targets in core** (`core/polish/targets.ts`): the project's paths, rectangles, ellipses (as
  points) and text layers at time t, in artboard coordinates, with their look (fill, stroke,
  width). The editor (`state/polish.ts`) and the export use the same function.
  `applyResult(targets, result)` applies a script's result to targets in memory, so scripts can
  be chained (the export runs several in a row on a copy).
- **Results** gain `restyled` (fill / stroke changes, e.g. Hatch fills empties the fill), styled
  `added` items with a `group` name (hatch lines go into one new group, not hundreds of layers),
  and `travel` (pen-up moves, for the plot order preview). Text targets can be replaced by paths.
- **Order and occlusion**: targets keep their stacking `order`; Remove hidden lines cuts strokes
  where a filled shape in front covers them (`occludes`, kept from the original fill even after
  Hatch fills empties it, so hatch lines of a shape at the back are cut by shapes in front).
- **Plot pipeline** (`core/plot/`): targets → (single-stroke text) → (hatch fills) → (remove hidden
  lines) → (tidy: duplicates, join, clean up) → flatten to polylines → pens (by stroke colour or
  one pen) → (plot order per pen) → paper (fit or actual size, margins, centred, mm) → writer
  (SVG / DXF) + stats (lines, drawn length, pen-up travel before/after, estimated time).
- **Settings in the export are in mm** (scripts get `unit` = artboard units per mm).

## Wizard steps (skipped when they don't apply)

1. Format: Plotter SVG / DXF.
2. Paper: size (A5, A4, A3, Letter, custom), orientation, the drawing upright or turned a quarter
   either way (added 2026-12-10: plotters that only take portrait paper), margin, fit or actual size.
3. Pens: one pen, or one per colour (listed, with pen width); with a pen per colour, one file or a
   file per colour (zipped; added 2026-12-10).
4. Filled shapes: hatch (spacing, angle, cross) / outline only / leave out → *Hatch fills*.
5. Overlaps: remove hidden lines → *Remove hidden lines*.
6. Text: single-line strokes (Sans, Script) / stencil letters / leave out → *Single-stroke text* / *Cutout text*.
6b. Bridges (when there are fills or stencil text): off / on, width in mm, two per hole → *Add bridges*.
7. Tidy up: remove duplicates, join ends, clean up (with counts) → those scripts.
8. Plot order: optimise order and start points (travel before → after, time) → *Plot order*.
9. Check and export: preview of the paper with pens (travel moves on/off), stats,
   *Also apply to my drawing*, Export.

## Known limits (v1)

- Text in the export is single-stroke, stencil letters (one bundled stencil font, no kerning) or
  left out: menagori has no outlines for the editor's own fonts.
- Add bridges makes polygon pieces of filled shapes (no Bézier handles); lines get gaps.
- Remove hidden lines in the drawing cuts stroke-only paths (cutting a filled shape would lose
  its fill); the export cuts everything, since fills are hatched or outlined there.
- Plot order in the drawing sets each line's direction and start point (stacking is not changed);
  the export also orders the lines.
