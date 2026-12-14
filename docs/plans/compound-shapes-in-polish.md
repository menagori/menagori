# Plan: shapes with several parts and holes in polish scripts

Status: **Phases 1, 2 and 3 built** (2026-12-01); see [polish.md](../polish.md) → Shapes with
several parts or holes, and → Custom scripts. The even-odd import fix (Open questions) is built
too: `core/fillRule.ts`, see [architecture.md](../architecture.md) → The project model. Decided while building Phase 3:
- The helpers are `h.pieces`, `h.split`, `h.clip`, `h.pieceShape` and `h.drawPiece` (not
  `drawParts`): they all speak "pieces" `{ outer, holes }`, the shape `core/bridges.ts` uses.
- `cleanResult` sets `shape` to `parts[0]` (one part: a plain shape), as decided in Phase 1.
- `const parts` is read in the sandbox when a script is saved or trusted, and stored with it;
  an imported script has none until it is trusted.
- Shatter lives in the repo as `examples/scripts/shatter.menagori-script.json` (its test reads it).
- No lesson line: there is no lesson step about custom scripts to add one to.

Decided while building Phase 2:
- Outline strokes and Plot order run per ring (`'each'`), not whole: the fold merges one layer's
  outlines into one outline layer, and keeps the planned order of a layer's rings.
- `h.region` is nonzero **inside** one shape only; between separate shapes it stays as it was (a
  shape inside another is a hole), which the Patterns rely on.
- Hatch fills is nonzero for every shape, not only ones with holes: a self-crossing outline (a
  pentagram) is hatched as it is drawn (filled middle), where even-odd left a gap.
- Line drawings with several parts (an O of two stroked rings) are cut ring by ring by Remove
  hidden lines and Add bridges, and what is left stays one layer (`ringsResult`).
- Single-stroke text, Cutout text and Gears take `'whole'` so they don't report shapes with holes
  as left out (they change text and circles only; `h.circles` skips shapes with parts).

Decided while building Phase 1:
- `changed` / `added` keep `shape` (the first ring) next to `parts`, so readers that only know
  `shape` (the preview, chaining) keep working. Phase 3's check therefore sets `shape` to
  `parts[0]` instead of refusing entries that give both.
- `collectTargets` only gives `parts` when asked (`compound: true`). The editor and recipes ask;
  the plot export doesn't yet (Phase 2).
- Merge points is not marked, as planned.
- An added piece with `parts` becomes a compound clone already.
- The menu's left-out note names the script under the pointer.
- The ring write-back geometry is in core (`ringsGeom`), so it is tested.

Builds on [polish.md](../polish.md) (targets, results, custom scripts) and on how combine, the
shape builder and Erase store their results ([editor-ui.md](../editor-ui.md) → Combine and
Grow / shrink).

**Target:** a non-animator rounds the corners of a donut, hatches a letter *O* for the plotter,
fills a ring with dots that stay out of the hole, or shatters a shape with a hole for a burst,
and it just works. Polish scripts no longer skip a shape because it has a hole or several parts.

## Where things stood (before Phase 1)

- A polish target is **one outline**: `PolishTarget.shape: ShapeValue` (`points`, `closed`).
  Results are one outline per entry too (`changed[].shape`, `added[].shape`).
- A layer with several parts or holes is a path with **`geom.d`** (path data) and no
  `geom.points`. The shape builder, the combine buttons (`ui/builder.ts` `nodeFromRings`),
  Erase (`core/erase.ts`), Grow / shrink and SVG import all make these. Holes are rings that
  **wind the other way** and are filled with the **nonzero** rule in every renderer (SceneSvg,
  draw list, FoxPack's stencil fill).
- `core/polish/targets.ts` `ownOutline` reads `geom.d` with `parseSubpaths`. One part counts as
  a normal target. More than one is **left out** (`LeftOut`, `why: 'parts'`), and the menu says
  "Left out N imported shapes with holes or several parts". That wording is wrong: most such
  shapes come from combine or Erase, not from an import.
- Animated path data (`tracks.pathData`) is left out too (`why: 'animated'`). That stays as it is
  (see Open questions).
- Only `bridges` / `cutout` reason about holes today, and only **across** layers (`core/bridges.ts`
  `inkPieces`, `evenOddPieces`), never inside one layer.
- Custom scripts can't see compound shapes at all. The Shatter script (`shatter.menagori-script.json`)
  has its own multi-part line split, but it only gets single outlines to work on.
- Found on the way, not part of this plan: SVG import ignores `fill-rule="evenodd"`, so an
  imported even-odd path whose hole winds the same way as its outside is drawn filled in.

## Decisions (recommended, to confirm)

1. **Keep `geom.d` as the store.** Changing `ShapeValue` to several rings would touch morphs,
   keyframes, every renderer and Lottie. Compound shapes stay path data, and polish reads and
   writes it.
2. **A target gets `parts`; `shape` stays.** `PolishTarget.parts?: ShapeValue[]` lists every
   ring in the order of the data. Each ring is also tagged `hole` by **nonzero winding**, which
   is what is drawn: a ring is a hole when the winding number just inside it is 0. `shape`
   holds the first outside ring, so code that only reads `shape` still sees something sensible.
3. **Scripts opt in**, per script: `PolishScript.parts?: 'each' | 'whole'`.
   - `'each'`: the engine runs the script once per ring, with each ring as its own target
     (`id~0`, `id~1`, …), and folds the results back into the layer. The script itself doesn't
     change. This suits scripts that look at one outline at a time.
   - `'whole'`: the script gets the compound target with `parts` and handles holes itself
     (patterns, hatching, hidden lines, Shatter).
   - Not set: compound targets are still left out, with a corrected note.
4. **Holes stay holes.** When a per-ring result reverses a ring's direction, the engine reverses
   it back. A ring a script removes is dropped from the data. When every ring is gone, the
   layer goes.
5. **One ring left means a normal path again.** A compound result with a single ring is written
   as `geom.points` (editable points, morph keys), and `geom.d` is dropped. Two or more rings are
   written as `geom.d` (`pointsToD` per ring, joined), at the playhead, like other still edits.
6. **Results can carry parts.** `changed[]` and `added[]` entries may have
   `parts: ShapeValue[]` next to `shape` (which is then the first ring). An added piece with parts becomes a clone of its
   source with `geom.d`, so a shatter piece with a hole is one layer.

## Phase 1: core and per-ring scripts

- `core/polish/types.ts`: `PolishTarget.parts`, a `hole` flag per ring, `PolishScript.parts`,
  and `parts` on `changed` / `added`.
- `core/polish/targets.ts`: `ownOutline` returns every ring for multi-part path data with a
  `compound` mark. `collectTargets` puts `parts` on the target. A ring counts as in the lasso box
  when any of its points is in the box (`inBox` per ring).
- `core/polish/compound.ts` (new, pure, tested):
  - `ringHoles(parts)`: the nonzero hole test.
  - `expandTargets(targets)`: compound targets become ring targets for `'each'` scripts.
  - `foldResult(result, map)`: ring ids map back to layer ids, `changed` becomes `parts`,
    removed rings are dropped, winding is restored, and `from: id~i` becomes `from: id`.
- `state/polish.ts`:
  - `runBuiltIn` and `customPreview` expand and fold for scripts marked `'each'`.
  - `applyToProject` writes `parts` back as `geom.d`, or as points when one ring is left
    (Decision 5). It also clones pieces that have parts.
  - `applyResult` (plot chains) keeps `parts` on targets.
- Built-in scripts marked `'each'`: Round corners, Sharpen corners, Remove curves, Straighten,
  Smooth, Lines and arcs, Angles, Radius ⇄ arc, Corners. Check each one on a donut and a figure
  eight. Clean up deletes short **strokes**, so it only applies to rings of unfilled compound
  lines.
- Not marked yet: Join ends, Meet at one point, Merge points, and Remove duplicates. They change which rings exist and
  need their own look (Open questions).
- `leftOutNote`: "N shapes with holes or several parts" (drop "imported"). It only lists the ones
  the chosen script can't handle.
- The preview (green ghost) draws every ring of a changed compound target.
- Tests (`polish.test.ts`, `polishCustom.test.ts`):
  - Round corners on a square with a square hole keeps the hole, its winding and the layer id.
  - A removed ring is dropped.
  - A single ring left becomes points.
  - A lasso round the hole only changes the hole.
  - `foldResult` handles a reversed ring.
  - The draw list of the result equals SceneSvg's (one picture, many outputs).

## Phase 2: whole-shape built-ins (patterns and the plot export)

- `h.region` (`sandboxApi`) already tests even-odd across the outlines it is given. Feed it every
  ring of a compound target, so Dot fill, Maze, Sunflower, Starburst, Stained glass and Gears
  stay out of holes. Switch it to the nonzero test with ring winding, so it matches what is
  drawn.
- Plot scripts marked `'whole'`:
  - Hatch fills: lines clipped to the outside minus the holes.
  - Hidden lines: a compound occluder hides nothing through its holes, so `occludes` uses
    `parts`.
  - Outline strokes: each ring's stroke, and the outline of a compound is compound.
  - Plot order: each ring is its own pen-down.
  - Bridges / Cut-out: rings go into `inkPieces` as they are.
- Tests: hatching a letter *O* leaves the hole empty. A line behind a ring shows through the
  hole after Hidden lines. Dot fill on a donut puts no dot in the hole.
- Example: add a compound shape to `examples/27-polish-scripts.menagori.json`. Built: Hatch fills
  on a ring and Sunflower on a disc with a hole. Not added to FoxPack's parity list
  (example 27 isn't in it): nothing new is drawn, since compound paths (combine, Erase) were
  already drawn by every renderer.

## Phase 3: custom scripts

- **Opt in** with `const parts = 'each'` or `const parts = 'whole'` next to `settings`. The
  sandbox's `describe` returns it, `StoredScript` stores it, and it means the same as for
  built-ins. Without it, compound targets are left out, as today, so old scripts never lose
  holes by accident.
- `cleanResult` (`validate.ts`) accepts `parts` on `changed` / `added`. The limits are:
  - at most 500 rings per entry;
  - each closed ring has at least 3 points, each open one at least 2;
  - the points count towards the 200,000 limit;
  - `shape` is set to `parts[0]` when both are given (Phase 1 keeps both).
- New helpers in `sandboxApi` (self-contained, each with a line in `SCRIPT_TEMPLATE`):
  - `h.pieces(target)`: `[{ outer, holes }]` as drawn (nonzero).
  - `h.split(rings, m, n)`: the near side of a line as `[{ outer, holes }]`. It generalises
    Shatter's split to several rings: crossings from all rings, sorted along the line, pair up.
    Holes the line doesn't cross go to the piece that holds them.
  - `h.clip(rings, convex)`: `h.split` once per side of a convex outline.
  - `h.drawParts(out, pieces, style?, group?, from?)`: adds a compound piece (built as
    `h.drawPiece`, with `h.pieceShape` for `changed` entries).
- Template: a short paragraph on `parts` and the two modes. The dot-fill example already avoids
  holes, through `h.region`.
- **Shatter v2** is the worked example: `parts = 'whole'`, using `h.clip` per cell.
  - A donut breaks into notched pieces.
  - A piece whose hole is wholly inside it stays one compound layer.
  - A group of compound and plain shapes breaks as one picture.
  - The script gets shorter, because its own `split` moves into `h.split`.
- Tests:
  - `h.split` on a square with a hole, cut through the hole (two pieces, no holes left) and
    beside it (the hole stays with its piece).
  - An old custom script without `parts` still leaves compound targets out.
  - `cleanResult` refuses mixed `shape` + `parts` and too many rings.
- Docs and UI: polish.md → Custom scripts (`parts`, helpers, limits), README (polish scripts
  handle holes), and the polish lesson (one line in the custom script step).

## Open questions

- **Animated path data** (`tracks.pathData`): leave it out, as now, or let `'each'` scripts change
  every key the same way (only safe when every key has the same rings)? Recommendation: leave it
  out in this plan.
- **Join / Meet / Merge across rings**: should Join ends join two open rings of one compound
  line? Recommendation: not in this plan. Mark them `'each'` later, once someone asks.
- ~~**Even-odd imports**~~ (built: rings turned by nesting depth on import; rings that cross
  each other stay as they are, as only geometry could match those): fix SVG import to turn `fill-rule="evenodd"` into nonzero-correct winding
  (reverse holes on import) before or alongside Phase 2, so "hole" means the same thing in the
  file, on screen and in polish. Recommendation: a small separate fix first.
- **Rings in the Points tool**: once polish writes compound data, should compound layers get
  editable points too? That is a larger model change and stays out of this plan.
