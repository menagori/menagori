# Polish tool (Q), polish scripts and the plot / cut export

Run small clean-up scripts on part of a drawing (a lasso), the selection or the whole drawing,
with a preview. With a lasso only what it encloses changes; the rest of every path stays exactly
as it was. The plotter scripts (Hatch fills, Remove hidden lines, Single-stroke text, Plot order),
the cutter scripts (Cutout text, Add bridges) and the tidy-ups are also what the **plot export** runs on a copy (§ Plot export). Examples:
`22-sketch-to-polish` (one of each mistake), `23-still-illustration` (fills to hatch) and
`27-polish-scripts` (every script, before and after).

## Files

| File | What |
|---|---|
| `core/polish/types.ts` | `PolishScript` (id, name, tip, `settings: SettingSpec[]`, pure `run`, `parts`: how it takes shapes with holes), `PolishInput` (lasso, targets in artboard coordinates, values, `unit` = artboard units per screen px), `PolishTarget` (`shape`, and `parts` for shapes with several parts or holes), `PolishResult` (`changed`, `removed`, `added: {from, shape}`, `note`; `changed` / `added` may carry `parts`), `settingValue` (stored value clamped, else default) |
| `core/polish/compound.ts` | Shapes with several parts or holes (§ below): `ringHoles` / `toParts` (holes by nonzero winding), `forScript` (rings, whole or left out, per script), `foldResult` (a result on rings back onto layers; plot order of rings, one outline layer per layer), `ringsOf`, `ringsResult` (what is left of each ring, as one change of the layer), `keepDirection` / `reverseRing`, `ringsGeom` (rings back to geometry: points for one, path data for several) |
| `core/polish/validate.ts` | Custom scripts: `checkCode`, `cleanSettings`, `cleanResult`, script files (`scriptToFile`, `scriptFromFile`), `CUSTOM_PREFIX` |
| `core/polish/sandboxApi.ts` | `sandboxApi()`: the helpers custom scripts get, copied into their sandbox as text (the Patterns use the same ones) |
| `core/polish/shatterScripts.ts` | Shatter (the *Break apart* group): cells in four styles (`shatterCells`: Shards = Voronoi of seeds scattered in the shapes, evened twice; Cracked = rings × spokes from the middle; Slices; Tiles), each shape clipped to them as pieces with `h.clip` (holes kept: `parts: 'whole'`), outlines simplified; pieces are `added` with `from` and `pack`, the shape removed. Used by the ready-made motion recipes ([motion-scripts.md](motion-scripts.md) → Recipes) |
| `core/polish/shatterScripts.ts` (`slice`) | Slice (*Break apart*): cuts shapes in two along a line with `h.split` on both sides (holes kept), the parts packed like Shatter's (`pack: 'slice'`). The lines: `lines` ("ax ay bx by;…", up to 50) or `ax`, `ay`, `bx`, `by` when a motion recipe's ask step gave them (hidden values, not settings), else one through the middle of the shapes at *Angle*, moved across by *Position* (% of how far they reach from the middle). Each line cuts every part so far that it crosses (three bands from two level cuts, six with a cut across). A shape no line crosses is left as it is; *Gap* moves each side back by half |
| `core/polish/patternScripts.ts` | The Patterns (they make new shapes): Dot fill, Maze, Sunflower, Starburst, Stained glass, Gears. Written with `h` (`sandboxApi()`), each `run` 40 lines or fewer, as a model for custom scripts |
| `state/scriptSandbox.ts` | The sandbox: hidden iframe (opaque origin, strict CSP) running each custom script in a Web Worker with a time limit |
| `ui/ScriptEditor.tsx` | The custom script editor |
| `core/polish/geometry.ts` | Lasso (`insideLasso`: inside an *add* polygon and not a *sub* one), `splitAtLasso` (inserts points exactly where segments cross the lasso edge with `insertPointAt`, so the shape is unchanged, and says which segments are inside), `insideRuns` / `runPoints` / `sampleRun` / `replaceRun` (the stretch inside, redrawn and put back between the outside parts), `sampleShape`, `endDirection`, `moveEnd` (an end moves with its handle, so its direction is kept), `lineCross` |
| `core/polish/pointScripts.ts` | Round corners, Sharpen corners, Remove Béziers, Straighten, Clean up |
| `core/polish/refitScripts.ts` | Smooth (`curveFit.fitCurves`), Lines & arcs (`lineArcFit.fitLinesAndArcs`); the redrawn stretch keeps its two end points so it joins the rest |
| `core/polish/arcScripts.ts` | Radius to arcs (`radiusToArcs`), Arcs to radius (`arcsToRadius`): swap the two ways of drawing a rounded corner without changing the picture (both read `pathPoints.corners`, the renderer's own corner geometry) |
| `core/polish/mergeScripts.ts` | Merge points (seeded groups on a grid of cell Range) |
| `core/polish/angleScripts.ts` | Snap to angles (`snapDirection`; a least-squares solve with `solveSparse`, a sparse symmetric elimination in path order) |
| `core/polish/outlineScripts.ts` | Outline strokes (`outlineStroke` from `core/outlineStroke.ts`, the same as the *Outline stroke* command) |
| `core/polish/endScripts.ts` | Close corners, Meet at one point, Join ends |
| `core/polish/duplicates.ts` | Remove duplicates |
| `core/polish/plotScripts.ts` | Hatch fills (`hatchLines`: scanlines on one grid for all shapes, filled by the nonzero rule like the drawing; takes one polygon or the rings of a shape with holes), Remove hidden lines, Plot order (`planOrder`: greedy nearest, either end, best start on closed shapes; `travelLength`), Single-stroke text (`hersheyLines`, fonts in `core/plot/hersheyData.ts`: public-domain Hershey Sans = Roman simplex `futural`, Script = `cursive`; generated by `scripts/extractHershey.ts` from the hersheytext package's JSON. Hershey's `scripts` / `timesr` were dropped: they draw thick strokes two or three times side by side, which a cutter cuts as separate lines, and there is no single-line serif. The generator also drops any stroke lying entirely within 1.6 units of a longer one (`@ [ ] { } ~`). Accented letters: the base letter plus drawn marks (acute, grave, double acute, circumflex, caron, diaeresis, ring; i / j lose their dot); an old *Serif* choice falls back to Sans) |
| `core/polish/targets.ts` | `collectTargets(project, t, {inside, only, box, text, leftOut, compound})`: paths (path data too), rectangles and ellipses (as outlines, `convert`), text layers (`kind: 'text'`), with `style` and `occludes`; path data with several parts or holes comes with `parts` when `compound` is set (the editor), else it goes in `leftOut` (the plot export) like animated path data; `leftOutNote(list, who?)` words them; `applyResult(targets, result)` applies a result in memory (chaining, keeps `parts`) |
| `core/polish/index.ts` | `POLISH_SCRIPTS`, `DEFAULT_GROUPS` (the menu's built-in groups: Tidy up, Lines and curves, For plotters, For cutters, Patterns, My recipes), `PLOTTER_SCRIPTS` / `CUTTER_SCRIPTS`, `polishScript(id)` |
| `core/polish/recipes.ts` | Menu layout (`PolishLayout`: groups of script and recipe ids, hidden ids; `fitLayout`, `moveItem`, `nudgeItem`, group edits) and recipes (`PolishRecipe`, the `.menagori-recipe.json` file: `recipeToFile`, `recipeFromFile`) |
| `ui/polishPrefs.ts` | The layout and the recipes, app-wide in `localStorage` (`menagori.ui.polishLayout.v1`, `menagori.polishRecipes.v1`); add / rename / delete / import / export recipes |
| `core/polish/cutScripts.ts` | Cutout text (`stencilLetters`), Add bridges (`core/bridges.ts`) |
| `core/bridges.ts` | Pure polygon geometry for bridges: `inkPieces` (what a back-to-front stack looks like per colour; shapes in the background colour are holes; an `InkShape` with `rings` covers a region when its rings wind round it, so its own holes show what is behind), `evenOddPieces`, `bridgeBars` / `subtractBars` / `bridgePieces`, `overlapGroups`; built on `core/arrangement.ts` (`buildRegions` / `mergeRegions`) |
| `core/plot/stencil.ts`, `core/plot/stencilData.ts` | Stencil letters: `stencilLetters(text, size, spacing, anchor, x, y)` (closed outlines with handles, baseline at y, 1 em = font size), `stencilHas`, `stencilMissing`. Data generated from Allerta Stencil (OFL; shown as "Stencil", not under its reserved name) by `scripts/extractStencilFont.ts` (`npx tsx scripts/extractStencilFont.ts`; the font and `OFL.txt` are in `scripts/fonts/`). ő ű Ő Ű are made from ó ú Ó Ú with the accent doubled; other missing accented letters fall back to their base letter; `# ^ _ { } ~` are not in the font (left out, named in the note) |
| `core/plot/plot.ts` | `planPlot(project, t, options)` (§ Plot export), `plotSvg`, `plotDxf`, `PAPERS`, `DEFAULT_PLOT` |
| `ui/PlotWizard.tsx` | Export → *For a plotter* |
| `state/polish.ts` | `polishTargets(lasso)` (editable paths: `type: 'path'` with points, visible, unlocked, not size-animated, inside the entered group if any; read at the playhead through `layerMatrices`; bounding-box prefilter; cached per project, time and lasso), `runPolish(id)` (one `edit()`: changed outlines written back with the inverse matrix through `withShapeAt`, pieces added as clones of their source after it, removed layers deleted), `polishPreview(id)` |
| `ui/PolishOverlay.tsx` | The lasso (drag, or with `toolOptions.polishLassoMode` 'polygon' click corners: the first corner, a double-click or Enter closes it, ⌫ takes a corner back, Esc drops it, through a capture keydown listener so the editor's Enter / Esc don't act; Shift adds, Alt takes away, a click lets go; `finishLasso` is shared; the *Free hand / Polygon* switch is `LassoModeSeg` in `Tools.tsx`, in the Polish bar and polish tools' bars), its drawing, the preview (red goes, green comes, blue dashes: pen-up moves), the **Ask** menu (`PolishSettings` for each script's inputs), and `PolishListSettings` (Settings → Polish scripts: the same `PolishMenuList` with `editing`) |
| `ui/Tools.tsx` (`case 'polish'`) | Bar: **Lasso / Selection / Whole drawing** (`toolOptions.polishScope`), *Script* (Ask or one script), its settings, **Run again**, **Scripts…** (or *Run …* with a chosen script outside the lasso) |

State: `EditorState.polishLasso`, `polishMenu`, `polishLast` (UI, not undo); settings in
`toolOptions.polishScope`, `polishScript` and `polishValues[scriptId][key]`. Leaving the tool or
Esc clears the lasso. With *Selection* / *Whole drawing* the scripts get a lasso round everything
(`EVERYWHERE`) and the targets are filtered (`collectTargets`' `only`); the preview budget is
80 ms there (8 ms for a lasso).

Writing results back (`applyToProject`): changed outlines through `withShapeAt` (a rectangle or
ellipse whose outline changed becomes a path); new pieces are clones of their source; items with
a `group` (hatch lines, letters) go into one new group that copies the source's transform and
its transform / opacity keys (so the lines keep their place and a text's slide-in stays) and
starts folded in Layers; `restyled` sets fill / stroke / width (layers in `outlined` are handled as Outline strokes says instead)
(at the playhead if animated) and removes a layer left with neither; then removals. A layer
that becomes a path (rectangle, ellipse, outline, new piece, grouped lines) keeps the
`geom.transform` an imported SVG gave it: results are mapped into the coordinates inside it.

Imported path data (`geom.d` without points): `collectTargets` reads it with `parseSubpaths`
(cached per `d` string). One part: a normal target; a script that changes it writes points
(`withShapeAt` drops the `d`), one that doesn't leaves the exact path data. Several parts or
holes (menagori's points hold one outline), or animated path data (`tracks.pathData`): left out,
listed in `CollectOptions.leftOut`; `polishLeftOut()` turns that into a note ("Left out 2
imported shapes with holes or several parts…") shown at the top of the Polish menu and after
each run's toast.

Settings: `px` = screen pixels (tolerances), `len` = a size in the drawing (artboard px in the
editor; mm in the plot export, via `PolishInput.size`), `choice` (e.g. the font).

## The scripts

| Script | What it does | Settings |
|---|---|---|
| Close corners | Pairs of open ends inside, within *Gap*: both go to where their lines cross (`lineCross`), so neither line changes direction (ends may also be trimmed back). Left-over ends go onto the nearest line along their own direction (a T). *Join into one path*: a pair becomes one path (a line meeting itself is closed); each path joins once per run | Gap 12 px, Join off |
| Meet at one point | Clusters of ends linked within *Gap* go to the point nearest all their lines (least squares on the lines' normals; the cluster's centre when nearly parallel or the point is more than 2 × Gap away) | Gap 12 px |
| Merge points | Any points inside (corners, middle points, closed shapes; not only open ends like Meet at one point) within *Range* go to the middle of their group; handles move with them. Groups are seeded, not chained: the point with the most neighbours starts one and takes every free point within Range of it (nearest first), so a group is at most 2 × Range wide and a dense line is not pulled into one spot. *Same line too* off: at most one point per path in a group, so a line's own points never meet. On: neighbouring points of one path on the same spot become one (the first's way in, the last's way out, no radius); a path left with one point is removed | Range 6 px, Same line too off |
| Join ends | Ends within *Gap* of paths with the same look (`styleKey`: fill, stroke, width, stroke style) become one path, at the midpoint; a path's own two ends close it. One join per path per run (the note says to run again) | Gap 2 px |
| Remove duplicates | Strokes only (no fill). Samples every stroke every Distance/2; a sample is doubled when another stroke that wins (longer; equal: in front) runs within *Distance*, or the same stroke passed there earlier (at least max(Length, 4 × Distance) back along it). Doubled runs of at least *Length* are cut out (`piece` splits exactly with `insertPointAt`); all of it doubled → the layer is removed. Closed outlines are unrolled first; a kept stretch across the start is one piece. A spatial grid (cell 2 × Distance) keeps it from comparing everything with everything | Distance 3 px, Length 10 px |
| Clean up | Strokes all inside and shorter than *Shorter than* (or with fewer than two points) are deleted; points within half a pixel of the one before are merged; a closed outline that ends on its start loses the repeat, and its closing curve's handle moves to the first point (so the curve keeps its shape) | 4 px |
| Smooth | Each stretch inside is redrawn with the pencil's curve fit | Smoothing 50 |
| Lines & arcs | Each stretch inside is redrawn with lines and arcs | Tidiness 50 |
| Straighten | Curves inside that bulge less than *Within* lose their handles; points between two straight segments within *Within* of the line past them go; *Level and upright*: lines within 4° of level or upright are made exactly so (the later point moves) | 3 px, on |
| Snap to angles | Straight segments inside turn to the nearest allowed direction: multiples of *Every* from level (lines have no way round, so 0–180°; 90 = level and upright, 30 = 0°, 30° … 150°). Only lines within *Only within* of one. Each snapped segment a→b is a constraint n·(b − a) = 0; the points move as little as possible (least squares, δ = Aᵀλ with (A Aᵀ + 1e-9 I) λ = −A p) so all hold at once: joined lines stay joined, a skewed box becomes a rectangle. Handles move with their point; curves are not snapped but follow their end points. Points on a segment outside the lasso stay put. A shape that would lose a side (a segment under a quarter of its length or turned round, e.g. a triangle at 90°, a circle drawn as a polygon) is left as it was; the note says how many | Every 45°, Only within 45° |
| Remove Béziers | Curved segments inside lose their handles (*Only nearly straight*: only those within *Within*) | off, 3 px |
| Round corners | Points inside without handles whose corner angle is below *Only sharper than* get `radius` | 8 px, 150° |
| Sharpen corners | Points inside lose radius and handles | — |
| Radius to arcs | Points inside with a drawn corner radius become two points (where `corners` starts and ends the rounding) joined by arc handles (`arcHandles`; over 120° in two pieces). A rounded neighbour whose rounding no longer fits (a corner is at most half the distance to the next point, and that point is now the arc's end) is converted too; one that still fits keeps its radius, set to the size it is drawn at. Points on the same spot (corners that met) are merged into one with both handles. Looks the same | — |
| Outline strokes | Strokes of paths wholly inside become the filled shape they cover (`outlineStroke`: width, the target's `line` = cap, join and width profile). No fill: the layer becomes its outline (`changed` + `restyled` fill = stroke colour). With a fill: the layer keeps it and loses its stroke, the outline is a new layer above it (`added` with `outline: true`). Both are listed in `result.outlined`, so the editor's write-back (`becomeOutline` / `dropStroke` in `state/polish.ts`) tidies like the command does: stroke colour keys move to the fill, shape keys, stroke style, width profile and draw-on go. Dashed strokes and inside / outside strokes on closed shapes are skipped (one centred outline would not look the same); the note says how many | — |
| Arcs to radius | Arc runs (`arcRun`, all points inside) that leave and join their neighbours along their tangent (within 1°) become one point where the neighbouring lines meet, with the radius that puts the rounding at the arc's ends. A run of half a circle or more is split at its points (the two ends of a stadium). Two arcs sharing a joint go together or not at all. The result is checked with `corners` (each new corner and its neighbours drawn where they were, within max(0.05, 0.3% of r)); arcs that would move are left as they are | — |

| **For plotters** | | |
| Hatch fills | Filled closed shapes get parallel lines in their fill colour (grouped), clipped to the lasso; the shape's fill goes, its outline stays (in the fill colour if it had none) unless *Keep outline* is off | Spacing 4 len, Angle 45°, Cross-hatch off, Keep outline on, Line width 1 len |
| Remove hidden lines | Lines (stroke-only paths) are cut where a filled shape in front covers them (`occludes`, kept after Hatch fills empties a fill, so a back shape's hatching is cut too). Filled shapes are not cut in the drawing (they would lose their fill) | — |
| Single-stroke text | Text layers become single-line Hershey letters (grouped) in the text colour; the text layer goes. Every stroke is drawn once. Size: cap height ≈ 0.72 × font size, baseline at the text's y, anchor and letter spacing kept; accents drawn on | Letters Sans / Script, Line width 1.5 len |
| **For cutters** | | |
| Cutout text | Text layers become filled stencil letters (grouped) in the text colour, no stroke; the text layer goes. The stencil font's letters have no holes (the inside of O, A, B hangs on designed bridges); a letter that still has a contour inside another gets Add bridges' treatment (width 6% of the font size). 1 em = the font size, baseline at the text's y, anchor and letter spacing kept; no kerning | — |
| Add bridges | Filled closed shapes are read as they look: overlapping shapes are cut into regions, each goes to the front-most shape there, and regions whose front shape is painted the background colour (`PolishInput.background`, default white) are holes. Where a colour's area has a hole (inside the lasso), the shapes of that overlap group are replaced by hole-free pieces (polygons, styled like the front-most shape of each colour, no stroke). Each hole gets a bar along the shortest way to the outside or to another hole, mid-wall where the wall is even; *Two per hole* adds one from the far side (an O becomes two halves). Holes joined into one get another bridge on the next pass, until none are left. Lone shapes never change. **Lines** (stroked, no fill): every area the lines close off (`lineFaces` in `core/arrangement.ts`: the bounded faces of their arrangement, open lines included, with the faces on each side of every edge) gets a gap `width` long left uncut (`lineGaps`: outward from the outside like a spanning tree, the longest edge between an area already held and one not; *Two per hole* adds one on the far side of each area). An end stopping less than half a width short of another line counts as touching (Hershey's A stops its bar 0.3 units short of the legs: that sliver would not hold); those joins are only for finding areas, never gapped. Specks under four widths round (dots) get no gap. Every line through a gap is cut there (`gapPath`: the stretch removed by arc length, curves kept; a closed path opens, pieces across a closed path's start are joined). `result.count` = bridges and gaps | Width 3 len, Two per hole on |
| **Patterns** | | |
| Dot fill | Dots on a grid (*Diamond pattern*: every other row shifted) in the lasso, or the selection's box, or the artboard (`h.region` of the lasso alone), in the first shape's colour; *Wobble* nudges each (seeded) | Spacing 12, Dot size 3, Variation 1 |
| Maze | A maze (depth-first, seeded) on a grid of cells whose middles are inside the shapes (`h.region`: closed or filled targets, even-odd, so a shape inside another is a hole), or the lasso when there are none; each separate part gets its own maze. Walls are lines in `h.ink` | Corridor 18, Wall 2, Variation 1 |
| Sunflower | Dots on a golden-angle spiral round each shape's middle (`h.regions`: one per shape), growing from *Middle dot size* to *Outer dot size*, kept where their middle is inside | Spacing 7, 1.5 → 5, Twist 0° |
| Starburst | Rays from each shape's middle out to its edge (`h.edge`; the tip follows the edge), *Middle hole* left empty | 18 rays, width 0.5, hole 12 |
| Stained glass | Seeded points in the region (`h.scatter`), *Evenness* rounds of Lloyd relaxation, Voronoi cells (`h.voronoi`) cut to the region (`h.clipTo`) and pulled in by *Gap* (`h.shrink`) | 35 pieces, gap 2, evenness 1 |
| Gears | Each circle (`h.circles`: closed, round within 4 %; ellipses and polygons are not) becomes a gear of its size (`from` the circle, so it keeps its look and place; the circle goes unless *Keep the circles*), with a *Middle hole* in the background colour (grouped with it) when it fits. Nothing else is touched; with no circles the note says so | 16 teeth, depth 12, hole 18 |

Patterns have `makes: true`: `runPolish` runs them on an empty spot too. They get `input.area`
like custom scripts (`runBuiltIn` in `state/polish.ts` adds it to every built-in run). Colours:
`h.ink` is a colour that shows on the shape being filled (its outline colour, else black or white
on its fill), so a pattern is never drawn in the colour of the shape it fills. Random ones take a
*Variation* (seed for `h.random`), so the hover preview is what *Run* makes. The settings of
built-in scripts come without defaults (only changed values are stored): read them through
`settingValue` (`settings()` in the file), never `input.values` directly.

| Plot order | Strokes inside get the order and direction that keep pen-up moves shortest; in the drawing it sets directions and start points (the stacking is not changed); the note says travel before → after | Either way on, Best start on closed shapes on |

Settings in px are screen pixels (`unit`), so they feel the same at any zoom.

## Groups and recipes

- **The menu's list** comes from the layout (`usePolishPrefs`): groups in order, each with its
  scripts and recipes; hidden ones are left out (the footer says how many). `fitLayout` runs on
  every load and change: ids that no longer exist go, new ones (a script added in an update, a
  new recipe) join their default group (`DEFAULT_GROUPS`; recipes: *My recipes*, made again if
  it was removed). Empty groups don't show in the menu (only in Settings).
- **Settings → Polish scripts** (`ui/SettingsDialog.tsx`, tab `settingsTab: 'polish'`; the menu's
  footer has *Settings…*, `openPolishSettings`, which closes the menu since it floats above
  modals): ▲ ▼ move a row (into the next group at an edge), the eye hides
  it (hidden scripts still run in recipes), group names are edited in place, groups move or go
  (their rows join the group above), *+ Group*, *+ Recipe*, *+ Script*, *Import…*, *Reset* (the built-in
  layout; recipes stay). Hidden rows are listed struck through so they can come back.
- **Recent** (top of the menu, not in Settings): the last 5 scripts and recipes run from the
  editor, newest first (`pushRecent` / `fitRecent` in `core/polish/recipes.ts`; stored in
  `polishPrefs.ts` as `menagori.ui.polishRecent.v1` `{ on, ids }`). `state/polish.ts` tells
  `onPolishRun` listeners after `commitPolish` and when a recipe's steps ran (before the
  nothing-changed check, so a run that changed nothing still counts); the plot export's
  `runPolishChain` doesn't. Rows stay in their own group too; `openIn` in `PolishMenuList`
  opens only the copy that was clicked. Hidden scripts still show in Recent. *Show the last 5
  used on top of the menu* in Settings turns it off (`setShowRecent`). The Polish bar's *Script*
  picker lists the recent built-in scripts first (it offers built-in scripts only).
- **Open groups** (menu only; Settings shows all): a group opens and closes on a click of its
  name (never on hover: rows must not move under the pointer). Saved on this device
  (`menagori.ui.polishOpenGroups.v1`, `setOpenGroups`); until the user toggles one,
  `openGroupIds` opens none when Recent shows, else the first group with rows. A closed group
  shows how many rows it has.
- **Find a script…** (search box at the top of the menu, not focused on its own so tool keys
  still work): `matchesSearch` (every word typed in the row's name or its group's name; any
  case, accents ignored) filters every group, open or closed; Recent hides meanwhile. The first
  match is hovered, so it previews, and **Enter** runs it. Esc clears the box, then closes the
  menu (the lasso stays).
- **Recipes** (`recipe:` ids): `{ name, steps: { script, values }[] }`. `runRecipe` runs the
  steps one after another on the lasso / selection / whole drawing (`runStepsOn`: targets are
  read again for each step) as one undo step (*Recipe: name*, meta `kind: 'polish'`). It runs on
  a copy first, so a recipe that changes nothing makes no step; then again inside `edit` (which
  works on the user's own keys). `recipePreview` runs it on a copy and reports outlines before the
  first step and after the last as one result, through the same preview budget as scripts.
  With the *Selection* scope, layers a step creates are not selected, so later steps don't see
  them.
- **Making recipes**: *● Record* in the menu head (`toggleRecording`; `EditorState.polishRecording`
  collects `{ script, values }` for every `runPolish` / `runRecipe` while on; *■ Stop (n)* asks
  for a name), *Make recipe* in History (tick polish rows: their `meta.steps`, oldest first), or
  *+ Recipe* and *+ Add a step…* in Settings (a step takes the script's settings as they are
  then). Steps can be removed in Settings; their settings are not edited there.
- **Sharing**: *Share…* downloads `name.menagori-recipe.json` (script ids and settings, no code);
  *Import…* or dropping the file anywhere adds it (`ui/fileDrop.ts`); steps whose script this
  menagori lacks are left out and named in a toast.

## Polish tools

In a narrow window the top bar folds them into one button with a list (see
[editor-ui](editor-ui.md) → the top bar); ⇧1 … ⇧5 still pick them.

Up to five scripts or recipes as tools of their own (`state/polishTools.ts`, stored in
`menagori.polishTools.v1`): `{ id: 'ptool1'…'ptool5', item, name, icon, scope, values }`.

- **Ids**: five fixed `ToolId`s, not dynamic ones, so view settings (`tool:ptoolN`), per-tool
  pen buttons, the quick menu and `setTool` treat them like any tool. A tool keeps its id when
  the order changes (its pen buttons and view ticks follow it); keys **⇧1 … ⇧5** follow the
  toolbar order (`e.code` `DigitN` in `App.tsx`, before the assistant digits, so keyboard layouts
  where Shift gives a digit still work). They are not in the presets' tool lists, so every
  preset shows them.
- **Lists**: `withPolishTools(list)` / `useAllTools()` in `ui/Tools.tsx` put them after Polish
  for the toolbar, the quick menu and both Settings tables (`ToolDef.letter`: the name's first
  letter as the icon, `ToolGlyph`). Use these, not `TOOLS`, wherever a tool can be picked.
- **Scope and settings**: `polishScope()` and `polishValues(id)` in `state/polish.ts` return the
  current polish tool's own (`currentPolishTool()`), so `runPolish`, `runRecipe`, previews and
  custom scripts need no other change. `setPolishValue` writes to the tool's copy when it runs
  that script (the bar's `PolishSettings`), else to `toolOptions.polishValues`. A script tool's
  values are copied when it is made; a recipe carries its own.
- **Using one** (`PolishOverlay`): the same lasso, no menu. The preview of its item shows as soon
  as there is a lasso (or straight away for *Selection* / *Whole drawing*), with a *Run name*
  chip beside the lasso (bottom right of the canvas for the other scopes; z-index under
  windows). **Enter** (`App.tsx`, not on a focused button) or the chip or *Run* in the bar runs it
  through `runPolishItem` (`ui/polishPrefs.ts`). After a run the preview hides (`onPolishRun`)
  until the lasso, selection, scope or tool changes. The tool's pen "switch" runs it. Moving
  between Polish and a polish tool keeps the lasso (`setTool`).
- **Making one**: *Make a tool* in a row's body (menu and Settings; `canMakeTool`: not an
  untrusted import, not an empty recipe; `makePolishTool` takes the current settings and scope).
  At five it is disabled. Settings → Polish scripts → *Tools*: name, icon (`POLISH_TOOL_ICONS`,
  *Draw…* or *SVG…*), what it works on, a script's settings, order (▲ ▼), remove.
- **Drawn icons** (*Draw…*, `ui/IconPad.tsx`): freehand strokes on the icons' 24 × 24 grid
  (shown at 8×, with a toolbar-size preview; Undo stroke, Clear). `core/iconDraw.ts`
  `strokesToIconPath` keeps straight lines only (RDP at 0.35 units, numbers to 0.25, clamped to
  the grid, a tap is a zero-length line that round caps draw as a dot, at most 40 strokes / 4000
  characters), so the toolbar draws it with `Icon` like any other icon. Stored as `drawn` (kept
  when another icon is picked; `icon: 'drawn'` uses it); `cleanIconPath` checks it on load (only
  `M`/`L` and numbers in the grid). *Draw…* again starts from the drawing (`iconPathToStrokes`).
- **SVG icons** (*SVG…*): an SVG file as the icon. `ui/iconSvg.ts` `svgFileToIcon` (DOMParser)
  drops scripts, `foreignObject`, images, media, metadata, `on…` attributes, external `href`/`src`
  and `url(…)`, styles with `@import`, and prefixed editor attributes; unwraps links; sets a
  viewBox from width/height (none of them → refused); removes width/height; at most 32 kB
  (`MAX_ICON_SVG`). Stored as `svg` (kept when another icon is picked; `icon: 'svg'` uses it);
  `core/iconDraw.ts` `cleanIconSvg` checks it on save and load. `ui/Icon.tsx` `SvgIcon` draws it
  as a CSS mask (`.svg-icon`, background `currentColor`), so it takes the button's colour in
  both themes like the other icons and nothing in it can run or load. Only the shape counts,
  not its colours: a white part inside a filled shape shows as solid. `ToolDef.svg` carries it
  to the toolbar and the tablet quick menu.
- **Removing**: deleting the script or recipe removes its tool (`removePolishToolsFor`; the
  delete question says so, `usedByTool`). When the tool in use goes, the editor goes to Polish.

## Shapes with several parts or holes

A ring, a letter O, a shape the shape builder, combine or Erase left with a hole, an imported
icon in several pieces: these are paths with path data (`geom.d`) of several rings, holes being
rings that run the other way (every renderer fills with the nonzero rule). Plan and later phases:
[plans/compound-shapes-in-polish.md](plans/compound-shapes-in-polish.md).

- **Reading** (`collectTargets` with `compound: true`, what `state/polish.ts` asks for): the target
  has every ring in `parts`, in the order of the data, each marked `hole` when the winding just
  inside it is 0 (`ringHoles`: so a ring inside another that runs the same way is not a hole, and
  an island in a hole is not one either). `shape` is the first ring that is not a hole. A ring is
  in the lasso box when any of its points is.
- **Per script** (`PolishScript.parts`, applied by `forScript` in `prepare()`):
  - `'each'`: every ring is a target of its own (`layer~i`, a plain outline; a hole doesn't
    occlude). Round corners, Sharpen corners, Remove Béziers, Straighten, Clean up, Smooth,
    Lines & arcs, Snap to angles, Radius to arcs, Arcs to radius, Close corners, Outline strokes,
    Plot order. The script is unchanged; `foldResult` turns its result back into one change per
    layer: changed rings replace theirs (**turned back if the script reversed them**, so holes
    stay holes), removed rings go, a layer with no ring left is removed, pieces and restyles made
    from a ring belong to the layer. Outline strokes' outlines of one layer's rings become **one**
    outline layer (`mergeOutlines`; an unfilled layer becomes the filled bands of all its rings).
    Plot order's `order` puts a layer's rings in the order they are drawn (the layer changes
    when that differs from the data's order).
  - `'whole'`: the target with `parts`; the script handles the holes.
    - **Patterns** (all six): `h.region` reads every closed ring of a shape and fills it as drawn
      (nonzero inside one shape; between separate shapes a shape inside another is still a hole,
      as before), so dots, mazes, rays and glass stay out of holes. `h.circles` skips shapes with
      parts, so a ring is not made into a gear.
    - **Hatch fills**: `hatchLines` on every closed ring, nonzero.
    - **Remove hidden lines**: a filled shape with holes hides nothing through them (nonzero
      test over its rings); a line drawing with several parts is cut ring by ring and what is
      left stays one layer (`cutPieces` + `ringsResult`).
    - **Add bridges**: a filled shape with holes is an `InkShape` with `rings`, so a shape with a
      hole gets bridges on its own (before, a shape alone never had a hole); a line drawing of
      several rings (an O drawn as two lines) gets gaps ring by ring and stays one layer.
    - Single-stroke text and Cutout text only change text: marked so shapes with holes are not
      reported as left out.
  - Not set (Join ends, Meet at one point, Merge points, Remove duplicates, custom scripts
    without a `const parts` line): such shapes are left out, and the toast (and the menu, for the script under the pointer)
    says "Left out N shapes with holes or several parts: *script* can't change them yet."
- **Writing** (`applyToProject` → `setRings` → `ringsGeom`): several rings are one path data
  string (`pointsToD` per ring, so rounded corners become arcs), one ring left is a plain path
  with points (and can be edited and morphed again). An imported layer keeps its `transform`.
  These layers have no shape keys (animated path data is left out), so the change is still.
- **Preview**: the overlay draws every ring (`ringsOf`); for `'each'` scripts it shows the ring
  targets as the script changed them, before folding.
- **Recipes**, the **plot export** (`planPlot`: each step through `forScript` / `foldResult`,
  then every ring flattened as a line of its own) and *Also apply to my drawing*
  (`runPolishChain`) all read with `compound: true`. `applyResult` keeps `parts` (with their hole
  marks) through a chain. Example `27-polish-scripts` shows Hatch fills on a ring and Sunflower
  on a disc with a hole (`holed()` in `makeScriptsShowcase.ts`, which runs scripts the same way).
- Known: Outline strokes counts rings in its note ("2 strokes turned into shapes" for one ring
  layer).

## Asks

A script can ask the user for points, lines or layers before it runs, each under a **key**, so it
can ask several of a kind for different roles (a *from* and a *to* point, *cuts* and a *guide*).
Declared as `PolishScript.asks` (built-in) or `const asks = [...]` (custom), as
`AskSpec { key, ask: 'point' | 'line' | 'layers', many?, optional?, label?, text }`; the answers
arrive in `input.asked` by key (`{ x, y }` or a list; `[a, b]` or a list; layer ids). Plan:
[plans/motion-recipes.md](plans/motion-recipes.md) → Named asks.

- **Checked** (`core/polish/asks.ts`, tested): `cleanAsks` (at most 8, keys of a letter then letters,
  digits or `_` up to 30, unique; known kinds; `many` not for layers; text up to 300) for custom
  scripts' declarations (read by the worker's `describe`, stored on `StoredScript.asks`);
  `cleanAsked` for every answer (the right kind, finite, at most 100 of a many, layers only among
  the script's targets; in the editor a chosen group stands for the targets inside it,
  `checkAsked` in `state/polish.ts`).
- **Asked** one after another in the ask panel (`askScript`, `state/asking.ts` `askUser`,
  `ui/RecipeAsk.tsx`): "2 of 3", the ask's label, *Skip* for an optional one (its key is then
  missing), *Remove last* for many. On the canvas a click puts a point (each click adds one when
  several are asked), a drag draws a line (each drag adds one), a click on a layer picks the
  innermost layer under the pointer (`elementsFromPoint`, whatever tool is on) and again drops it;
  earlier answers stay drawn with their labels (`AskRequest.marks`), picked layers outlined.
- **Running** (`runPolish` → `runPolishAsking`): the menu closes, the questions are asked, then the
  script runs as usual (one undo step; custom ones in the sandbox); Cancel runs nothing, a
  drawing changed meanwhile runs nothing. Polish tools and Enter go the same way.
- **Preview**: a script with an ask that can't be skipped isn't previewed (`asksFirst`); its row
  says *Asks first*. Only optional asks (Slice): previewed without them.
- **Polish recipes** with a script that asks run the async way (`hasCustom`) and ask at that step,
  before the steps after it run (the steps before are not shown yet). Cancel stops quietly.
- **Motion recipes**: a polish step asks its script's asks itself (with the steps before it shown),
  unless the step hands in answers: `asked: { scriptKey: 'recipeKey' }` takes an ask step's
  answer by its `key`, and `line: 'asked'` gives the recipe's lines to the script's first line
  ask. See [motion-scripts.md](motion-scripts.md) → Recipes.
- **Slice** asks `cuts` (lines, many, optional): dragged cuts first, else lines a recipe passed as
  values, else one cut at *Angle* and *Position*.

## Custom scripts

The user's own scripts, in JavaScript, with the same contract as built-in ones: `settings` (a
`SettingSpec[]`, so the menu draws their controls) and `run(input, h)` returning a
`PolishResult`. Ids start with `custom:`; they join *My scripts* (`SCRIPTS_GROUP`) and work in
recipes. Not offered in the Polish bar's *Script* picker or the plot wizard.

- **Safety** (`state/scriptSandbox.ts`, shared with custom motion scripts: the helpers injected depend on the script's kind): a hidden `<iframe sandbox="allow-scripts">` from
  `srcdoc` (an opaque origin: no access to the page, localStorage, IndexedDB or the project
  library) with its own CSP `default-src 'none'; script-src 'unsafe-inline' blob:; worker-src
  blob:` (no network, `import()` of anything but its own blobs is blocked, no eval /
  `new Function`). The frame runs each script in its own Web Worker (kept per script id, made
  again when the code changes) and terminates it when it overruns: 3 s for a run, 600 ms for a
  hover preview (`CUSTOM_LIMIT`); the page has a backstop that drops the frame if it stops
  answering. Inside the worker a prelude also deletes `fetch`, `XMLHttpRequest`, `WebSocket`,
  `indexedDB`, `caches`, `Worker`, `BroadcastChannel`, `navigator`… from the global scope and its
  prototypes. `checkCode` refuses code with `import(` and code over 100,000 characters. The spike
  (2026-11-25) checked: no network APIs, origin `null`, eval blocked, `import()` blocked by the
  CSP (`requestfailed: csp`), an endless loop stopped on time while the editor stayed responsive,
  a 5,000-point round trip in ~14 ms.
- **Nothing a script returns is trusted** (`core/polish/validate.ts`, tested): `cleanResult`
  rebuilds `changed` / `removed` / `added` / `restyled` / `note` from known fields; ids must be
  among the input's targets, numbers finite and under 1e7, at most 200,000 points in all, a line
  at least 2 points and a closed shape 3, colours from a short pattern; anything else refuses
  the whole result with a message naming the entry. `cleanSettings` does the same for `settings`.
  `changed` and `added` entries may carry `parts` (a shape with holes or several parts: at most
  500 rings, each checked like a shape, counted in the 200,000 points); `shape` is then set to
  the first part, and one part is a plain shape.
- **Helpers** (`core/polish/sandboxApi.ts`): `sandboxApi()` returns `h`: points (dist, add, sub,
  scale, lerp, len, norm, angle, rotate, polar, round), shapes (circle, rect, polygon, line,
  toShape, flatten, length, bounds, area, centroid, simplify, smooth, shrink, cutOff), where
  (region, regions, inside, edge, clipTo, circles, circleOf), making (grid, scatter, voronoi,
  random, colour, ink, contrast), holes (pieces, split, clip, pieceShape: § Shapes with holes in
  custom scripts) and the result (result, draw, drawPiece). The aim: most scripts in 40 lines
  or fewer (the Patterns are the proof); `SCRIPT_TEMPLATE` lists them all with a line each, so
  **a new helper also goes in the template's list**. `h.region` gives an empty region for a
  lasso round everything with no `input.area` (over 100,000 units), and `h.grid` none over
  250,000 points, so a script can't build millions of shapes by accident. It is copied into the
  worker as **source text**, so it must stay self-contained (no imports, no module names); the
  prelude defines `__name` for compilers that add it (tsx keepNames). Its test rebuilds it from
  `toString()` the same way.
- **Running** (`state/polish.ts`): `runCustom` (approval, `checkCode`, sandbox, `cleanResult`),
  `runPolish` → `runPolishCustom` (async; if the project or time changed meanwhile it says so and
  does nothing), `customPreview` (the menu previews it a moment after hover, dropped when stale),
  recipes with custom steps → `runRecipeAsync` (steps on a copy in the generators' input view,
  then one `edit` that puts the nodes in). `fullValues` sends every setting, defaults filled in.
  Errors show in a toast with the line (`Edit script` opens it). Custom scripts also get
  `input.area` (`scriptArea`: the box round the lasso; for Selection round the selected shapes;
  for Whole drawing, or nothing selected, the artboard) and run on an empty lasso too.
  A script that changes nothing gets its `note` in the toast (else "nothing to change"), so it
  can say why (e.g. "Lasso at least one shape"). *Selection* can't be picked with nothing
  selected (the scope buttons, `SCOPES` in `Tools.tsx`, disable it).
- **Shapes with holes or several parts**: a script opts in with a top-level `const parts = 'each'`
  or `'whole'` (same meaning as `PolishScript.parts`, § Shapes with several parts or holes). The
  worker's epilogue hands it back with `settings`; `saveCustomScript` stores it on the
  `StoredScript` (`cleanParts`), so it is read again whenever the script is saved or trusted.
  Without it those shapes are left out, as before, so an older script never drops a hole by
  accident. With `'whole'` the targets come with `parts` (`hole` marks included) and the
  helpers work on **pieces** `{ outer, holes }` (outlines as points; outer and holes run opposite
  ways): `h.pieces(target, step?)` (as drawn, nonzero; a hole goes to the smallest outside round
  it; a filled target's open parts count as closed, as SVG fills them: icons often leave out the
  `Z`, and Slice / Shatter once kept only the closed parts of those), `h.split(pieces, m, n)` (the near side of a line: the crossings of all rings, sorted along
  the line, pair up as the stretches inside, so a cut through a hole opens it into a notch and
  holes the line misses stay with their piece), `h.clip(pieces, convex, gap?)` (`split` once per
  side of a convex outline, each side moved in by gap / 2), `h.pieceShape(piece)` (`{ shape,
  parts? }` for a result) and `h.drawPiece(out, piece, style?, group?, from?)`. The worked
  example is **Shatter** (`examples/scripts/shatter.menagori-script.json`: cuts shapes into
  shards, cracked glass, slices or tiles for a burst; a piece keeps a hole wholly inside it);
  its test runs it on a square with a hole in every cut style. More in `examples/scripts/`:
  *Parallel slices* (strips along an asked line) and *Merge every nth* (every Nth shape along an
  asked helper line merged into one layer, `changed` with `parts`), for recipes with the motion
  script *Slide apart* ([motion-scripts.md](motion-scripts.md) → Custom motion scripts).
- **Packs** (`added[].pack`, built-in scripts only: Shatter): pieces with `from` and the same pack
  go into one new plain group (no transform of its own, `packGroups` in `state/polish.ts`) where
  the first source was, one per parent, so each piece, a copy of its source keeping its own
  transform, look, effects and keys, stays exactly where it was. The group is named *X pieces*
  after the group the sources were in when several shapes were cut together, else after the
  shape; its pivot is the pieces' middle; the pieces are *Piece 1, 2 …*.
- **New shapes from nothing**: an `added` entry without `from` (only custom scripts make these)
  becomes a plain path layer (`freshLayers` in `applyToProject`, which takes the script's name):
  in front, in the entered group if there is one (mapped into its coordinates), with `style` or
  black (fill for a closed shape, a 2 px stroke for a line). Entries with the same `group` name
  go into one new group named after it; outside an entered group, entries without a `group` go
  into one new group named after the script (inside one they go straight in). New groups have
  their pivot in the middle and are folded in Layers. In `applyResult` (chaining) they go
  in front of everything. Example: the template fills the shapes (or the lasso) with dots
  (`h.circle` on `h.grid(h.region(input).box, …)`, kept where `region.inside(c)`).
- **Storage** (`ui/polishPrefs.ts`): `menagori.polishScripts.v1` in localStorage (custom motion
  scripts are in the same list with `kind: 'motion'` and only reach the motion registry:
  [motion-scripts.md](motion-scripts.md) → Custom motion scripts), loaded before the
  menu layout is fitted (so a custom script never falls out of its group), registered in core
  with `setCustomScripts` so `polishScript(id)` finds them. `approved`: saving your own code
  approves it; an imported one is not approved until *Trust*.
- **Editor** (`ui/ScriptEditor.tsx`, `EditorState.scriptEditor`): name, one-line description,
  code with line numbers (Tab indents, ⌘S saves), *Test* (runs on what the Polish tool has now
  and reports counts; changes nothing), *Save* (loads it in the sandbox to read `settings`),
  *Share…* (`.menagori-script.json`: name, description, code), delete. Errors give a clickable
  line. *+ Script* in Settings → Polish scripts makes one from `SCRIPT_TEMPLATE` (every input field, the result and every helper with a line each, then a working dot fill).
  While Settings is open the editor is drawn inside it in place of the list
  (`SettingsScriptEditor`), with *‹ Polish scripts* (or Esc, or the Polish scripts tab) back to
  the list; anywhere else (a failed run's toast, running an untrusted import) it is its own
  window (`ScriptEditor`, which hides while Settings is open). Leaving with unsaved changes asks
  first: Settings calls `canLeaveScriptEditor()` before it closes or changes tab. Opening
  Settings drops a script still marked open from elsewhere, so it always opens on its lists.
- **Imported scripts** (*Import…* in Edit list, or a dropped `.menagori-script.json`): added as
  not trusted and opened read-only with a warning; running one opens it instead; *Trust* lets it
  run.

## Plot / cut export (`core/plot/plot.ts`, `ui/PlotWizard.tsx`)

Export → **For a plotter or cutter** (still and animated projects; the frame at the playhead) is a wizard:
format (plotter SVG / DXF), paper (presets, orientation, margin, fit or actual size: 1 px = 1/96
inch; the drawing **Upright**, **Turn ↻** or **Turn ↺**, a quarter turn on the paper for plotters
that only take paper one way round, with the size it comes out and a hint when turned would be
bigger), pens (one, or one per stroke colour; pen width; with a pen per colour, **One file** with a
layer per pen or **A file per colour**, zipped as `<name>-plot/<name>-pen1-ff0000.dxf`…), filled shapes (hatch / outline / leave
out), hidden lines, text (single-line / stencil letters / leave out), bridges (shown when there
are fills or stencil text: off, or on with a width in mm and *Two per hole*), tidy-ups (duplicates, join, clean up, with
counts), plot order (travel before → after; speed for the time estimate), then a summary with
*Also apply these changes to my drawing* (`runPolishChain`: the same scripts on the drawing, one
undo step). Steps without anything to do (no fills, no text) are skipped. A live preview of the
paper (pens in their colours; pen-up moves dashed) sits beside every step. Answers are remembered
on this computer (`menagori.ui.plot.v1`).

`planPlot` (pure, on a copy): placement (`plotPlacement(project, o)`: the turn, then fit inside the
margins or actual size, centred; `k` mm per artboard unit, size as it lies, `fits`, `toPaper`; the
wizard's size hints and *Also apply*'s mm → units use it too; the turn is export only) →
`collectTargets` → Single-stroke text or Cutout text (or text dropped) → Add bridges (if on,
while fills are still fills; `background` = the project's) → Hatch fills (or fills turned into outlines / dropped) → Remove hidden lines → tidy-ups measured
in pen widths (duplicates within one pen width, of the same colour when there is a pen per colour, ends within one joined, specks under two dropped;
Join ends runs up to four rounds) → flatten to polylines (0.02 mm) → pens by stroke colour →
Plot order per pen → stats (lines, drawn length, travel before / after, time = drawn / speed +
travel / (3 × speed) + 0.3 s per line). Scripts get `size` = artboard units per mm and `unit` =
0.1 mm. Notes: drawing bigger than the paper at actual size; nothing left to plot.

Writers: `plotSvg` (width / height in mm, viewBox in mm, one `inkscape:groupmode="layer"` per pen
labelled "1 #colour" — AxiDraw plots layers by their leading number — strokes only, round caps,
paths in plot order) and `plotDxf` (R12 ASCII, mm, y up, a layer per pen `PEN1`… with the nearest
colour index, every line a POLYLINE). Both take `only` (a pen index) for a file per pen: that pen
alone, keeping its number (`PEN3`, "3 #colour") and the same paper, so the files line up when
plotted one after another; `penFileName(r, i)` names them. A per-pen DXF also has two `POINT`s at
opposite paper corners on a layer `PAPER`: many DXF apps ignore `$EXTMIN` / `$EXTMAX` and size the
file by its contents, which would give every colour a different size and place (the SVG's
width / height / viewBox already fix it). With a pen per colour, Remove duplicates runs within
each colour only: lines of different colours lying on each other are both kept, one per pen / file.

Performance: the illustration example (10 hatched fills, about 750 lines before tidy-up) plans in
about 0.3 s; the wizard re-plans 120 ms after each change.

## Showcase (`27-polish-scripts`)

`src/showcases/makeScriptsShowcase.ts` (`npm run showcases:scripts`) draws one panel per script in
`POLISH_SCRIPTS` order: its name, settings that differ from the defaults, a small drawing and the
same drawing after the real script ran on it (`collectTargets` → `run` → `applyResult`, turned
back into layers). Marks show what the picture alone hides: red dots on line ends (Join ends),
blue dots on points (Merge points, Remove Béziers, Radius ↔ arcs), thin red centre lines
(Remove duplicates, Outline strokes, Remove hidden lines), dashed pen-up moves (Plot order; the
first move, from the paper's corner, is left out). Panels, labels and marks are locked. **A new
script needs a sample in `SAMPLES`**: the generator throws otherwise (`polish.test.ts` checks).
Rerun it when a script changes.

## Behaviour and gotchas

- **Edit scope**: `runPolish` is one `edit()`, so in the Draw view of an animated project the
  change follows *Whole animation / This key* like any edit (points added or removed are spread
  by `spreadShape`); in Animate it keys the playhead.
- **Pieces** from Remove duplicates are clones of their source (same look, effects, keys other
  than the outline); their outline is still (`tracks.shape` and `widthProfile` dropped).
- **Closed paths with several runs inside** (Smooth, Lines & arcs): only one run is redrawn per
  run of the script; run it again for the others.
- **Menu**: hovering a row only previews it (rows never change size under the pointer, so the
  pointer can travel to Run or to another row); clicking a script's name opens its tip and
  settings, and it stays open (and previewed when nothing is hovered) until another is clicked.
- **Preview**: hovering a script in the menu runs it; if the script takes more than 8 ms the
  preview is skipped for that lasso ("Run to see"). Reading the paths is cached when the lasso is
  drawn, so it is not counted.
- **Performance**: 500 short strokes: Remove duplicates, Close corners and Smooth together run in
  about 100 ms (`polish.test.ts`).
- Tests: `core/polish.test.ts` (each script, the lasso split, the example sketch, 500 strokes),
  `core/cut.test.ts` (stencil font and layout, bridges, Add bridges / Cutout text, the cut export).
- **Outline strokes and animation**: the outline is taken at the playhead and is still (like the command); a moving stroke stops moving its shape. Stroke widths are in artboard units (`style.strokeWidth` is scaled by the layer's matrix).
- **Radius ↔ arcs is lossless**: tests compare what the renderer draws (`pointsToD` → `parsePathData`) before and after, both ways (rectangle, stadium, a sharp corner over 120°, a lasso on part). Arcs to radius intersects the long neighbouring lines, not the short handles: for a sharp corner the handles' 0.01 rounding moved the corner by 0.1 px.
- **Plot export and gaps**: with bridges on, Join ends only joins ends closer than 0.4 × the bridge width (and never farther than a pen width), so it can't close the gaps again.
- **Bridges are polygons**: Add bridges' pieces of filled shapes have no Bézier handles (curves are sampled every
  max(unit, width / 8)); run Smooth on them if you want curves back. Thick strokes are treated as
  lines (cut along the middle); outline the stroke first to bridge it as a filled shape. Holes painted in another, non-background colour are a
  different colour's area, not a hole.
- **Bridge placement**: candidates are the hole's outline sampled every width / 2; links within
  5% of the width of the shortest that meet the hole's edge squarely (not at a corner) tie, and
  the middle of the longest run of ties wins.
