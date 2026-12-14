# Plan: layer names in SVG, clean SVG export, Fit to content

Status: **Phase 1 built** (2026-11-26): `SceneNode.named`, the import order and `#id.class` in
imported names (`core/svgNames.ts`, `importedName`, tested in `svgNames.test.ts`). Decided while
building: ids programs make up (Inkscape's `path1234`, Illustrator's `_x3C_Path_x3E_`, menagori's
`kf…` / `g-n…`) don't name a layer and aren't kept; classes the file's own `<style>` names
(`.st0`, `.cls-1`, animation classes) aren't kept either, so menagori's own exports and
Illustrator files import with plain names; an id that is the label plus a unique suffix (`arm_2`,
`Layer_1_1_`, `Page-1-2`) counts as the label; a group's `<title>` names it when nothing else
does (read already, from phase 2); a mask nobody named is called `mask`. The import wrapper group
(named after the file) is not `named`.

**Phase 2 built** (2026-11-26): see [rendering-and-export.md](../rendering-and-export.md) →
Layer names. Decided while building: the checkbox sits with the other options (next to
*Transparent background*), for both SVG formats; one `IdBook` for a whole clips file (the second
clip's layer is `arm_2`, not a per-clip prefix); a made-up-looking id gets `_` in front rather
than being refused; a mask layer's name goes inside its `<mask>`; a name with nothing usable for
an id (`★`) writes only `data-name`. Lottie needed no change (shape and text `nm` already carry
the layer's name; phase 3 must strip `#id` / `.class` from it). The plotter SVG doesn't carry
layer names yet (its pen layers are already named; shapes inside are flattened polylines): left
for later.

**Phase 3 built** (2026-11-26): see [rendering-and-export.md](../rendering-and-export.md) →
Developer names. Decided while building: instead of a one-time tip (tips follow editor state;
this is a dialog setting), a hint line under the checkbox shows an example while it is on; the
checkbox also shows for Lottie, on its own; asked-for ids are reserved before writing
(`IdBook(reserved)`), not handed out in a first pass; a user class on an animated element goes on
a `<g>` round it and menagori's classes get a `kf` prefix in this mode, so user CSS can't fight the
animation; the export check (not a suggestion) reports repeated and doubled ids. Lottie: `ln` /
`cl` on layers only (lottie-web ignores them on shape groups), so such a layer is a Lottie layer
of its own; a group with text or masks inside gets none.

**Phase 4 built** (2026-11-26), 4b included: see [rendering-and-export.md](../rendering-and-export.md)
→ Clean SVG. Decided while building: `cleanSvg` is a function of its own (the exporter picks
it), not a `staticSvg` option, so frames for PNG / video stay on the plain writer; arcs stay arcs
under turns and even scaling (only stretching makes them curves); gradients under uneven
scaling use `gradientTransform` instead of keeping a group transform; matrices that stay keep 6
decimals in their turn / scale part; still paths get one decimal more than `pathDecimals`. The
report shows under the Still SVG checkbox ("Clean: 7 KB → 3.4 KB …"); the animated size panel
just measures with the option. Animated: unchanging groups without anything of their own go the
usual way so their children still merge; the final rounding pass was fixed to keep compact
numbers. Animated Clean file stays **off by default** (decided with the owner). Found on the way: the
plain writers drew a dot for a line drawn on to 0 with round caps (a zero-length dash); fixed in
the still writer, the animated writer's fixed draw-on and the editor (`stroke-opacity="0"`).

**Phase 5 built** (2026-11-26): see [editor-ui.md](../editor-ui.md) → Artboard → Fit to content.
Decided while building: the box is measured on the draw list (`core/contentBox.ts`), not on
`layersBox`, so everything every export draws counts; the end of the animation is sampled too
(an animation played once stays on its last frame); the button is never disabled for a drawing
that turns out empty: it says "Nothing to fit yet" instead (disabled only with no visible
layers); content smaller than 16 px is centred; `resizeArtboard` also moves the drawing area
and the mirror line (`setArtboardSize` didn't). The lesson step went into *Rulers, guides, grid
and references* (optional). No tip after importing: import already scales artwork bigger than
the artboard down to fit. FoxPack not checked (behind its flag; an asset's size changes, its
instances are placed by centre). **All phases built.** Covers:

1. Layer names in the exported SVG (`id` + `data-name`, the Illustrator way).
2. Only names the user gave are exported (no `Rectangle 3`, no `path-12`).
3. An export switch for names (off by default).
4. A developer switch that reads `#id` and `.class` from layer names.
5. A **Clean SVG** option: same structure, no transforms, nothing unused.
6. **Fit to content** on the artboard.

Touches `core/svgExport.ts`, `core/importSvg.ts`, `core/lottie.ts`, `ui/ExportDialog.tsx`,
`ui/exporter.ts`, `ui/PropertiesPanel.tsx` (`ArtboardSection`), `state/actions.ts`.

## Decided with the owner

- Names go in `id` (cleaned up, unique) and the exact name in `data-name`, as Illustrator does.
  `data-name` is valid SVG 2, survives inlining into HTML and is what our import already reads.
- The `#id` / `.class` syntax is **an export checkbox**, read only at export time. Names are
  stored exactly as typed; nothing is parsed when renaming. A name like `logo.svg` only becomes a
  class if the user turns the checkbox on. That is fine: the checkbox is for developers, who name
  layers on purpose, and everyone else leaves it off.
- Clean SVG keeps the group structure, but writes no `transform` and nothing unused.
- Fit to content changes the artboard size to the drawing's box **over the whole animation**.
- Import puts an element's `#id` / `.class` **into the layer name** (visible; round-trips with
  the developer switch on).
- Clean SVG is **on by default** for Still SVG.
- *Keep layer names* also writes a `<title>` on named groups, for screen readers.

## Background: how other tools do it

- **Illustrator**: "Object IDs" (Layer Names / Minimal / Unique); `id="Layer_1"` plus
  `data-name="Layer 1"` when the name had to change; repeated names get `_1_`; unnamed objects
  get no id.
- **Affinity**: "Set ID attributes"; exact name in `serif:id` (its own namespace).
- **Figma**: optional "Include id attribute"; layer names as ids with suffixes.
- **Sketch**: always on, `id="Page-1"`; known for noisy output.
- **Inkscape**: name in `inkscape:label`, id separate; "plain SVG" drops the labels.
- **bodymovin (After Effects → Lottie)**: a layer named `#x` gets `id="x"`, `.y` gets `class="y"`.
- **SVGO**: `cleanupIds` removes ids that nothing points to; this is the reference for "clean".

## Phase 1: names the user gave

- **Model**: `SceneNode.named?: true`, set when the name is the user's and not one menagori made
  up. Set by `renameNode` (`state/actions.ts`), by import when the name came from `id`,
  `inkscape:label` or `data-name` (`niceName` in `core/importSvg.ts`), and kept by copy and paste,
  split and combine (a copy of a named layer is still named: `Arm copy`). Not set by
  `makeShape` / pencil / pen (`${SHAPE_LABELS[…]} ${nextLayerNumber()}`), nor by the import
  fallback `${type}-${index + 1}`. `parseProject` reads it; old projects have no named layers.
  A flag is better than matching patterns like `Rectangle 3`, which a user could also type.
- **Import order**: when an element has both, `data-name` (and `inkscape:label`) win over `id`,
  so a round trip keeps `Left arm` and not `Left_arm`. Change `niceName` to
  `data-name || inkscape:label || serif:id || id || fallback`.
- **Import with the developer switch in mind**: when an element has a `class`, or an `id` that
  is not just the cleaned-up label, keep them by adding the syntax to the name:
  `data-name="Left arm" id="arm-l" class="limb"` → `Left arm#arm-l.limb`. An Illustrator file
  (`id="Layer_1" data-name="Layer 1"`) stays `Layer 1`, because the id is just the cleaned-up
  name. With the export switch off, this extra text simply travels along as part of the name.
- Tests: `importSvg.test.ts` for the order and the round trip; `named` survives save / load.

## Phase 2: names in the export (switch, off by default)

- **Core**: `core/svgNames.ts` (pure, tested):
  - `svgIdFrom(label)`: trims, turns runs of spaces and symbols into `_` (`Left arm` → `Left_arm`),
    keeps letters (Unicode is fine in ids), digits, `-`, `_`; adds `_` in front when it would start
    with a digit or `-`; empty → no id.
  - `IdBook`: hands out unique ids in tree order (the first `arm` keeps it, then `arm_2`, `arm_3`)
    and refuses menagori's own patterns (see *Clashes* below).
  - `layerNameAttrs(node, book, opts)` → `{ id?, className?, dataName? }`; `data-name` only when
    it differs from the id, so there's no noisy `id="hero" data-name="hero"`.
- **Option**: `SvgOptions.names?: 'off' | 'ids' | 'dev'` (`'dev'` is phase 3). It is used by
  `staticSvg` (Still SVG), `animatedSvg`, `clipsSvg` (each clip's tree keeps its ids; the second
  copy gets the clip's `ns`) and the plotter SVG (its pen layers already have names: leave those
  alone, add names only to the shapes inside).
- **Where the attributes go**:
  - Still SVG: on the layer's outer `<g>` (`drawItemSvg` case `'layer'`), or on the shape
    element when the layer has no group of its own. `DrawLayer` carries `id`; add `name?`,
    `named?` to `DrawLayer` / `DrawShape` / `DrawText` in `nodeItems`, so the draw list stays the
    one source and FoxPack ignores them.
  - Animated SVG: on the **outermost** wrapper `animatedNode` writes for the layer (outside
    shadow, blend, motion), so `#arm` selects the whole animated layer.
  - Masked layers: on the group that holds body and mask.
  - Merged shapes (`mergeShapes`): layers with an exported name are **not merged**; merging
    would lose the name. The size panel shows the cost.
- **Titles**: a named **group** layer also gets `<title>label</title>` as its first child (the
  label, without `#id` / `.class`), so screen readers and tooltips in browsers name it. Named
  shapes don't get one (it would add up fast in drawings with many shapes). The document keeps
  its own `<title>` (the project name). Import reads a group's `<title>` as its name when it has
  no `data-name`, label or id, and doesn't turn the `<title>` into a layer.
- **Clashes**: internal ids and classes (`kfc…`, `kfb-…`, `kfp-…`, `${ns}${idp}g-…`, animation
  names) all start with `k` plus a known prefix. `IdBook` adds `_2` when a user id matches one
  of those patterns. Animations only ever target menagori's own classes, so a user class can't
  restyle them by accident.
- **UI** (`ExportDialog.tsx`, SVG formats only, a checkbox under the size row):
  *☐ Keep layer names*: tooltip "Puts the names you gave your layers into the file as IDs, for
  people who style or script it. Off: smaller file." Remembered on this device, like precision.
  The size panel (`SvgSizePanel`) recomputes with it, so the extra bytes show.
- **Lottie**: layer and group `nm` already carry the slot name (`lottie.ts` 411, 438). Make sure
  that is the user's label (or the made-up name; Lottie always has names). With *dev* on, write
  `ln` (id) and `cl` (class) too, which lottie-web uses in its SVG renderer.
- Tests: `svgNames.test.ts` (cleaning, unique ids, clashes, only named layers); svgExport tests
  check that turning names off gives the exact same output as today.

## Phase 3: `#id` and `.class` in names (developer checkbox)

- **UI**: under *Keep layer names*, enabled only when that is on:
  *☐ Read #id and .class from names (for developers)*: tooltip "A layer named `Arm#arm-l.limb`
  exports as id arm-l, class limb, data-name Arm. Leave off if your names have dots or #s you
  want kept." `names: 'dev'`.
- **Grammar** (`parseLayerName(name)` in `svgNames.ts`):
  - Tokens sit at the **end** of the name: `^(label)((?:[#.][A-Za-z_][\w-]*)+)$`. The label is
    anything before them and may be empty.
  - `.x` adds a class, as many as you like. `#x` sets the id; if there are two, the last one
    wins (and a suggestion says so).
  - Order is free after the label: `one.no-label#no-label-one` → label `one`, class
    `no-label`, id `no-label-one`, written as
    `<g id="no-label-one" class="no-label" data-name="one">`.
  - A token must start with a letter or `_`, so `v1.2` and `Layer #3` stay plain names even
    with the switch on. `Mr. Fox` too (space). `logo.svg` does become class `svg`: that is the
    trade-off the checkbox accepts.
  - `#hero` alone: id `hero`, no `data-name` (label empty).
  - Without an explicit `#id`, the id comes from the label as in phase 2.
  - Explicit ids are a promise: in the `IdBook` they are handed out **before** the made-up ones,
    so `#arm` gets `arm` even if a layer labelled `arm` comes earlier. Repeated explicit ids
    still get `_2`, and `exportCheck` warns: "2 layers both ask for the ID arm".
- **With the switch on**, a typed name counts as named even if the layer still has `named`
  unset (a name containing a token always exports).
- **Docs and lessons**: no lesson (developer feature); one tip the first time the box is ticked,
  showing an example name.
- Tests: grammar table (the cases above), the `IdBook` order, Lottie `ln` / `cl`.

## Phase 4: Clean SVG (no transforms, nothing unused)

A checkbox for **Still SVG** first (`staticSvg`), then for the animated SVG where possible:
*☐ Clean file: no transforms, no empty groups or unused parts*, with the tooltip "Puts every
shape at its final place, so the file is simpler to edit by hand or in other apps. Looks
exactly the same." **On by default** for Still SVG; unticking is remembered on this device. A
rotated rectangle comes out as a path, which the note under the checkbox says ("Turned shapes
become paths").

- **Core**: `core/svgClean.ts` works on the **draw list**, not on SVG text: it walks
  `drawList(project, t).items` carrying the matrix, and writes the same tree with the matrices
  applied. It reuses `drawItemSvg` pieces where it can. Pure and tested.
- **What it does**:
  - **Bakes transforms**: layer matrices (`layerTransformSvg`, stretch, skew, `geomTransform`)
    are multiplied out and applied to the points. Paths get new `d`; a rectangle or ellipse
    under a rotation or skew becomes a `<path>` (a moved or scaled one stays a `<rect>` /
    `<ellipse>` with new numbers); a line stays a line.
  - **Strokes**: stroke width is scaled along with uniform scale. Under a non-uniform matrix a
    stroke can't be baked exactly, so that one shape keeps a `transform` (the only place left;
    counted in the report).
  - **Gradients**: their points go through the same matrix (`userSpaceOnUse`), with no
    `gradientTransform`.
  - **Blur and shadow**: `stdDeviation` and the shadow offset scale with the matrix (uniform);
    non-uniform keeps the transform on that group.
  - **Text**: plain moves become `x` / `y`. Rotation or scale keeps a `transform` on the
    `<text>` (outlining letters is a separate choice, not this one).
  - **Masks**: body and mask both baked; the mask's `<defs>` stay next to their use.
  - **Groups**: a user group (a group layer in menagori) stays a `<g>`, so structure and names
    are kept. Wrappers menagori adds for itself (transform-only, opacity 1, no name) go away. A
    group with one child and only opacity merges onto the child if the child has no opacity of
    its own.
  - **Leaves out**: empty groups, `<defs>` nothing uses, identical filters and gradients written
    twice (kept once, same id), default attributes (`opacity="1"`, `fill-opacity="1"`,
    `stroke-width` without a stroke, `fill="black"`), invisible things (opacity 0, `draw` 0).
  - **Numbers**: `pathDecimals` for coordinates, shorter of relative and absolute per path
    command, repeated commands dropped.
  - **Never changes**: how it looks. That is checked, not trusted (see below).
- **Animated SVG**: only transforms that **never change** can be baked. Phase 4b applies the
  same clean-up to `animatedSvg` for still layers inside the animation: bake still layers,
  drop identity transforms and wrappers, unused defs and empty groups. Moving layers keep their
  transform chain. One switch, same wording; the note says "Moving layers keep their
  transforms". Off by default for the animated SVG until 4b has been checked on every example.
- **Names** (phases 2 and 3) go on the groups and shapes that remain; a named layer always
  keeps its `<g>`, even if it would be flattened, so its id has something to sit on.
- **Checking**:
  - Unit: on every example, clean vs normal draw the same boxes (`layersBox`), no `transform=`
    in the clean output except the counted cases, no empty `<g>`, every `url(#…)` has its def and
    every def is used.
  - Visual: `visualCheck` compares clean vs normal still SVG at the playhead before the file is
    saved; above the usual threshold the export falls back to the normal file and says so.
  - Manual: open the clean file in Inkscape and Illustrator (or Figma) on examples 01–09 and a
    rigged example; layers and names show as expected.
- **Report**: the size panel shows "Clean: 18.2 kB → 11.4 kB, 2 shapes kept a transform
  (stretched strokes)".

## Phase 5: Fit to content

- **UI**: in `ArtboardSection` (`PropertiesPanel.tsx`), a button *⤢ Fit to content* next to
  *⇄ Rotate*, and a *Margin* field (px, default 0, remembered). Tooltip: "Makes the artboard
  just big enough for your drawing, over the whole animation. Margin adds room around it."
- **Core**: `contentBox(project, opts)` in `core/placement.ts`, next to `layersBox`:
  - Union of `layersBox(project.nodes, t)` over the timeline: every key time plus one frame
    step in between (still projects: t = 0). Hidden layers left out.
  - Grown by half the stroke width (with the joins), blur radius and shadow offset plus blur,
    so nothing is cut off. `layersBox` leaves out Bézier bulges: use the curve's real extremes
    (`pathPoints` already has the maths) for this one.
  - Rounded out to whole pixels; at least 16 px, at most 8192 (same as `setArtboardSize`).
- **Action**: `fitArtboardToContent(margin)` in `state/actions.ts`: one `edit()` (one undo step
  "Fit to content") that sets width and height and moves everything by (−x0 + margin, −y0 +
  margin), using the same moves as `setArtboardSize` (layers with `shiftPosition`, guides,
  references, assistants, drawing area, mirror). Better: generalise `setArtboardSize` into
  `resizeArtboard(w, h, dx, dy)` and have both call it.
- **Edge cases**: nothing drawn → button disabled ("Nothing to fit yet"). A box that is already
  the artboard → toast "Already fits". FoxPack: an asset's size changes, so instances keep their
  place (they are placed by centre); check on the parity page.
- **Lesson**: one step in the artboard lesson (or the first lesson's artboard part): "Press Fit
  to content". A tip after importing artwork larger than the artboard.
- Tests: `contentBox` on a moving square (union over time), a thick stroke, a blur, a curve that
  bulges; the action moves keys too.

## Docs to update while building

- [rendering-and-export.md](../rendering-and-export.md): names in SVG, Clean SVG, the new
  options.
- [architecture.md](../architecture.md): `SceneNode.named`.
- [editor-ui.md](../editor-ui.md): Fit to content, the export checkboxes.
- `README.md`: feature list (names in SVG, clean SVG, fit to content).
- `src/learn/lessons.ts`: the Fit to content step; the tips above.

## Open questions

- None left from the first review (2026-11-26). Clean SVG on by default for the animated SVG
  is decided after phase 4b.
