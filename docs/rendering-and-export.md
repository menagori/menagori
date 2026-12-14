# Rendering and export

How pictures are made from a project, and every export format. Update this file when a
renderer, an export format, the optimizer or a per-frame cache changes.
(Index: [CLAUDE.md](../CLAUDE.md).)

## Three code paths that must agree

| Path | File | Used by |
|---|---|---|
| Draw list | `core/drawList.ts` (`drawList`, `nodeItems`, `layerItem`) | `staticSvg` (PNG, GIF, WebP, APNG, sprite sheet, video frames, thumbnails, visual check), the Lottie export (`core/lottie.ts`), FoxPack's WebGL renderer |
| Editor SVG | `ui/SceneSvg.tsx` (`NodeView`) | The menagori canvas, onion skins, effect previews |
| Animated SVG | `core/svgExport.ts` (`animatedSvg`, `animatedNode`, `clipsSvg`) | The `.svg` export: CSS `@keyframes` (works in `<img>`), SMIL where CSS can't (morphs, motion paths, pouch skins) |

**A new visual feature needs all three**, plus a FoxPack check (the WebGL renderer draws draw-list
items; new item kinds or paint need support in `foxpack/gl/renderer.ts` and
`core/drawGeometry.ts`). Draw items: `layer` (transform + opacity around contents), `shape`
(a node with resolved props), `text`, `fade` (echo copies), `masked`.

**Layer transforms** are built in one place, `core/stretch.ts`: `layerAffine` (matrix: draw
list `layerMatrix`, smears, `meshGroup.ownMatrix`, FoxPack), `layerTransformSvg` (SceneSvg and
`staticSvg`; without a stretch the string is exactly as before), `stretchSvg` / `stretchCss`.
A stretch under `STRETCH_EPS` = 1e-4 (a tenth of a pixel on a 1000 px layer; Optimize's
tolerance for "the same value") counts as none everywhere (`noStretch`), so a leftover hair of
stretch between keys never writes `rotate(θ) scale(1 1) rotate(−θ)`.
Order: `translate(x y) translate(a) [stretch] rotate(r) scale(k) translate(−a)`; the stretch
(`rotate(θ) scale(1+s, 1/(1+s)) rotate(−θ)`) sits outside the rotation. The animated SVG writes an
animated stretch as stops sampled at the frames where a straight CSS blend would be off
(`stretchStops`: 0.002 in scale, 0.1°), so holds cost two stops. Curve detail under a transform
uses `maxAxisScale` (largest axis), not `sqrt(|det|)`, which a stretch leaves unchanged.
Stretched layers are never merged into one path (`mergeShapes`).

**Gradient fills** (`core/gradient.ts`): the draw item's `props.fillGradient` carries the value at
that moment; `paintGradient(props)` (`svgExport.ts`) returns it parsed with a stable id
(`gradientId`: same gradient, same id) only while the fill is on. `staticSvg` writes a `<defs>`
with the gradient right before the shape (`gradientSvg`, `userSpaceOnUse`, in the shape's own
coordinates); `SceneSvg` does the same in React. The animated SVG (`animatedGradient`) writes one
gradient per element (`${ns}${idp}g-${id}`, echoes get their own) with every key resampled to the
same stops and a SMIL `<animate>` (`splineSmil`, same easing as the keys) per changing attribute:
`x1 y1 x2 y2` / `cx cy r`, and per stop `stop-color` / `stop-opacity` (offsets are the same in
every key); the fill's own colour animation is dropped then. Lottie (`gradientFill`) writes a
`gf` per shape, frame by frame, with one stop list for all frames (colour stops, then opacity
stops). FoxPack: `stencilCover` marks the fill, then `GRAD_FS` colours the cover quad from the
layer-coordinate position (up to 16 stops, tinted and shaded per stop). Gradients are never
merged into one path (`mergeShapes.eligible`). Checked: FoxPack parity 0.00–0.01 % on example 24;
the paused animated SVG and lottie-web frames match `staticSvg` (≤ 0.14 % edge pixels).

**Blur, shadows, blend modes, slant.** Slant (`skew`, animatable) is part of the layer matrix
everywhere: `layerLinear` / `layerAffine` / `layerTransformSvg` take it (stretch · rotate ·
skewX · scale round the pivot); the animated SVG has a `skew` part in its transform chain
(`skewX(…deg)`, transform-origin at the pivot); Lottie writes it as `sk` (the opposite sign).
Blur (`blur`, animatable, px in the layer's own units) wraps the layer's content in a `blur` draw
item (spread = radius / 2 everywhere): SVG `feGaussianBlur` (`blurFilterSvg`; animated:
`splineSmil` on `stdDeviation`), FoxPack's existing blur pass. A drop shadow (`node.shadow`,
fixed) and a blend mode (`node.blend`) ride on the `DrawLayer`: SVG puts them on wrappers outside
the layer's transform (`layerExtras`: `feDropShadow`, then `mix-blend-mode`), so the shadow's
offset is in the parent's coordinates; FoxPack draws the shadow first (`drawShadow`: the layer in
the shadow colour through the tint stack at full strength, offset, blurred, blended in) and a
blended layer offscreen, then mixes it with the backdrop resolved from the target (`blendLayer`,
`BLEND_FS`, the CSS separable formulas). Filters use a big `userSpaceOnUse` area (a line's box
has no height). Lottie leaves blur, shadow and blend out (`exportCheck` says so). None of these
layers are merged. Checked on example 26: FoxPack parity 0.03 %, paused animated SVG ≤ 0.7 %,
lottie-web (slant only) ≤ 0.8 %.

**Text along a path** (`core/textPath.ts`): `lettersAlong(root, node, t)` places each letter on
the path layer's outline as drawn at t (`outlineShape`, the path's and the text's matrices from
`insideMatrix`, so moves, morphs and groups count), centred on its spot and turned with it,
from `textStart` % (anchor start / middle / end; closed paths wrap, open ones carry on straight).
The result is per-letter `x / y / rotate` lists in the text's own coordinates, so moving the text
layer itself doesn't take it off the path. Letter widths: `core/textMeasure.ts` (the apps call
`setTextMeasurer(canvasMeasurer())` at start, the parity page too; tests and Node use a fixed
estimate; kerning is left out everywhere, so every renderer agrees). The draw list puts the lists
on the `DrawText` (`along`; `drawRoot` is the tree being listed); `staticSvg` and `SceneSvg`
write them as `x="…" y="…" rotate="…"` (`text-anchor` start, no letter-spacing: it is in the
places); the animated SVG (`alongSmil`) writes plain lists when they never change, else a SMIL
`<animate>` of x, y and rotate over every frame (linear; turns unwrapped). FoxPack draws letter by
letter with the same places; Lottie gets one text layer per letter (position and rotation per
frame). Checked on example 25: FoxPack parity ≤ 0.06 %, paused animated SVG 0.35–0.52 %, lottie-web
about 2 % (glyph rendering; the title card's straight text differs similarly).

Feature hooks inside the draw list: width profiles become filled outlines
(`widthStroke.ts`), inside/outside strokes a masked pair (`strokes.ts`), smear echoes and trails
(`smear.ts`), masks (`masks.ts`), pouch skins (`pouchItems`, see [shape-pouch.md](shape-pouch.md)).

## Export formats (`ui/exporter.ts`, dialog `ui/ExportDialog.tsx`)

- **Animated SVG**: `animatedSvg`. Identical animations shared, transforms with the same timing
  merged, path decimals from `pathDecimals` (Auto / High), neighbouring same-paint layers merged
  into one path (`core/mergeShapes.ts`). **Clips**: one file per clip or one switchable SVG
  (`clipsSvg`, `data-clip` / `svg.kfPlay()`; a small script only when SMIL needs restarting).
- **Lottie** (`core/lottie.ts`, `lottieSteps` / `lottieAnimation`): bodymovin JSON built from the
  draw list sampled at every frame (0 … duration, inclusive; `op` = frames). Each thing drawn
  gets a **slot** keyed by its layer / shape id (`mergeFrame`), so any draw-list feature comes
  along. Values become linear keys, thinned where they move in a straight line or hold
  (`keyFrames`, tolerances in `TOL`); appearing / disappearing is a hold step on opacity.
  Structure: runs of shape-only layers share one shape layer (nested groups, each with its `tr`:
  anchor, position = x/y + anchor, rotation, scale, opacity; a stretch is two groups, rotate θ ·
  scale · rotate −θ; an imported `geom.transform` one more, via `decomposeMatrix`). A masked
  layer is a matte pair (mask layer above with `td: 1`, content `tt: 1`, or `2` inverted; more
  than one Lottie layer on either side goes into a precomp). Text is a text layer (`ty: 5`)
  parented to null layers for its groups' transforms, with their opacity multiplied in (Lottie
  parenting does not pass opacity on); reveal is a range selector in letter units; `fFamily`
  keeps the whole CSS fallback list. A drawing stroke gets its own group with trim paths
  (trim would cut the fill too). Clips become markers; Size wraps everything in a scaled precomp.
  **Player rules (lottie-web, checked by `lottie.test.ts` on every example):** every keyframe
  of a path must have the same number of points, even with hold keys, and no path may be empty
  (`padBez` adds points on the last one); dash entries need distinct `nm`s (`dash`, `gap`,
  `dash2`…); layer transforms are 3D (`[x, y, 0]`). Paths whose point count changes (pouch
  skins, width strokes) are written as hold keys per frame, so they are the bulk of big files.
  Not carried: dashes while a stroke draws on (trim wins), text `fillOpacity` when it has a
  stroke. Parity check: render with lottie-web (`goToAndStop(f, true)`, wait for
  `fontManager.isLoaded`) and compare with `staticSvg` at the same frames; shapes match to
  ~0.05 % of pixels, text within ~2 % (the player sets letters itself).
- **For a plotter or cutter** (`ui/PlotWizard.tsx`, `core/plot/plot.ts`): a question wizard that turns the frame at the playhead into lines in mm (plotter SVG with a layer per pen, or DXF for laser cutters and CAD), running the polish scripts on a copy; for cutting it offers stencil letters and bridges across holes. See [polish.md](polish.md) → Plot / cut export.
- **Still projects** offer only **SVG** (`svg-still`: `staticSvg(project, t)`, the plain
  picture), **PNG** and **For a plotter or cutter** (plotter SVG or DXF). Animated projects get *Still SVG* too (the frame at the
  playhead). A still's files are named without a time.
- **Still and frame formats**: frames are `staticSvg(project, t)` drawn into a canvas, then
  encoded: PNG, PNG sequence (`zip.ts`), GIF (`gif.ts`), animated WebP (`webpAnim.ts`), APNG
  (`apng.ts`), sprite sheet (`spriteSheet.ts`).
- **Video**: WebCodecs (`ui/videoEncode.ts`) muxed by menagori's own writers: MP4 / H.264
  (`core/mp4.ts`), WebM / VP9 with optional alpha (`core/webm.ts`); audio tracks for FoxPack.
- Options: scale or custom width, transparent background, loop / once, selected layers only,
  clips. `exportCheck` warns about things viewers may lack (fonts…).
- **Layer names** (`SvgOptions.names`: `'off'` default, `'ids'`; *Keep layer names* in the dialog,
  remembered in `localStorage` `menagori.export.keepNames`): only `named` layers (see
  [architecture.md](architecture.md)). `core/svgNames.ts`: `svgIdFrom` cleans a name into an id,
  `IdBook` keeps ids unique per file (`arm`, `arm_2`; ids that look made up, like `kf…` or
  `path12`, get a `_` in front so they can't clash with menagori's own), `layerName` gives
  `{ id, dataName?, label }` (`data-name` only when it differs from the id), `nameMarkup` puts
  them on the markup's one outer element or on a `<g>` round it, plus `<title>` for groups.
  - Still SVG: `DrawLayer.label` (set by `layerItem` for named layers, removed from echo copies;
    other renderers ignore it); `drawItemSvg` names a layer's outer markup (with shadow / blend
    wrappers) and a named masked layer round the `<mask>` and the masked group (module-level
    `nameBook` while `staticSvg` runs).
  - Animated SVG: `Ctx.names`; `listMarkup(…, decorate)` (`core/masks.ts`) names each list entry
    after it is written: the layer with its echoes, a masked layer round its mask, a mask layer
    inside its `<mask>`. `mergedList` keeps named layers out of merged paths (`mergeSiblings`'s
    `keepApart`). `clipsSvg` shares one `IdBook`, so a layer in the second clip is `arm_2`.
  - With names off the output is byte-for-byte what it was before (checked on every example).
  - **Developer names** (`'dev'`, *Read #id and .class from names*, `localStorage`
    `menagori.export.devNames`; SVG formats only with *Keep layer names*, Lottie on its own):
    `parseLayerName` reads `#id` / `.class` tokens from the end of a name (a token starts with a
    letter or `_`; the last `#id` wins). `exportsName` (used for merging and naming): named
    layers, plus any layer whose name asks for an id or class (`DrawLayer.label` is set for
    names with `#` or `.` too). `IdBook(reserved)` is built from `explicitIds(nodes)`, so an
    asked-for id is kept for its layer and ids made from labels step round it. A user class that
    looks like menagori's (`kf…`, `k1c2`) gets `_` in front; in `'dev'` the animated SVG's `ns`
    defaults to `kf` (classes `kfc0`, keyframes `kfa0`). `nameMarkup` doesn't add a class to an
    element that has one (the animation's): it wraps a `<g>` round it instead, so user CSS can't
    restyle the animated element. `exportCheck(project, format, names)` adds `devNameNotes`
    (an id asked for twice; a name with two ids).
  - **Lottie** (`LottieOptions.names: 'dev'`): `ctx.names` holds labels (tokens left out of
    every `nm`, shape and text slots renamed by `renameSlots`), `ctx.dev` holds `ln` / `cl` per
    layer id. lottie-web writes `ln` / `cl` only on layers (and fill / stroke paths), not on shape
    groups, so a simple layer with them is flushed into a shape layer of its own (`emitList`);
    text layers get them too. A group that isn't simple (text or masks inside) becomes several
    Lottie layers and gets no `ln` / `cl`.
  - Import (`importedName`) reads them back: an id that is the label cleaned up (with a `_2`
    suffix) is not added to the name; the importer's `flatten` gives a named group's name to the
    masked layer inside it, so masked layers round-trip.

## Clean SVG (`core/svgClean.ts`)

- **Still** (`cleanSvg(project, t, o)` → `{ svg, report }`; Still SVG with *Clean file*, on by
  default, `localStorage` `menagori.export.noClean` when turned off): walks `drawList` carrying the
  matrix and writes each item with it worked in. Paths go through `transformPath` (absolute
  commands; H/V → L, S/T → C/Q; an arc stays an arc under a similarity, with the turn added and
  the sweep flipped by a mirror, else `arcCubics`) and `writePath` (per command the shorter of
  absolute / relative, H/V when level, implied letters, `.5` and `-.5`, no space before `-`).
  A rectangle or ellipse under an axis-aligned positive scale stays one; otherwise
  `primitiveD` (with arcs). Strokes, dashes, blur and shadow offsets scale by the similarity's
  scale; under an uneven matrix a stroke keeps a `transform` on its element, blur / shadow keep
  one on a group (`keepMatrix`), counted in `CleanReport`. Gradients: points through the matrix
  (similarity) or `gradientTransform`. Text: a plain move shifts `x` / `y` (and letters along a
  path), else `transform` on the `<text>`; `tidyText` drops `letter-spacing="0"`,
  `text-anchor="start"` and stroke settings without a stroke. A layer that is a menagori group (or
  holds layers, masks or echoes) stays a `<g>`; a shape layer's wrapper goes and its opacity
  moves onto the element (`withOpacity`). Left out: opacity 0, nothing painted, `draw` 0 without
  fill, empty groups. Defs (gradients, filters) go once into one `<defs>`, keyed by content hash.
  Matrices keep 6 decimals in their turn / scale part (3 moved slanted text visibly). Path
  decimals: `pathDecimals + 1`.
- **Checked before saving** (`ui/exporter.ts` `sameLook`): the plain and clean SVG are drawn and
  compared with `diffFrames` / `verdictOf`; *differs* saves the plain file with a note in the
  toast. The dialog shows the size before and after and `describeClean(report)` (`CleanNote`).
- **Animated** (`AnimatedSvgOptions.clean`, *Clean file* off by default, `localStorage`
  `menagori.export.cleanAnimated`): `renderMaybeMerged` writes a layer that `neverChanges`
  (no tracks, effects, smear, `dFrames`, generator, text on a path) through `cleanStill`:
  `layerDrawItems` (draw list for one layer) → `cleanItemsMarkup` at the file's own decimals, so
  the final `roundPathData` changes nothing. Not inside echo copies (their ids must stay apart).
  A `plainGroup` (no transform, opacity, effects or skin) goes the usual way, so its children
  can still be merged (cleaning a whole group would stop `mergeSiblings`). `roundPathData` keeps
  compact numbers compact (`.3`, a space where a sign or dot was the separator); data without
  them comes out exactly as before.
- **Draw-on at 0** (every writer): a stroke drawn on to nothing (`draw` < 0.0005, which rounds
  to 0) is hidden with `stroke-opacity="0"` (SceneSvg: `strokeOpacity: 0`, so it stays
  clickable), not written as a `0 1` dash: a zero-length dash with round or square ends draws a
  dot. An animated draw-on at exactly 0 (dash offset 1) shows no dot, so CSS keyframes are
  unchanged. FoxPack and Lottie trim the stroke and never drew one.
- Checked on every example: still SVG at 6 moments within 0.01 % of pixels, animated SVG paused
  at 5 moments identical; with the option off the
  output is byte-for-byte as before.

## Optimize, suggestions, visual check

- `core/optimize.ts`: safe changes only (exact or within 0.02 px), one undo step: redundant keys,
  constant tracks, invisible layers, empty groups, points that add nothing.
- `core/suggest.ts`: "Where the bytes go" and changes that need the user's say (light draw-on,
  rectangle morph → Width/Height, simplify, line up keys, fewer keyframes via
  `core/keyReduce.ts`), each measurable before applying.
- Flashing: the Export window lists fast flashing first (`flashFindings` from `core/motionCheck.ts`,
  see [motion-scripts](motion-scripts.md) → Motion check), for every moving format.
- Visual check (`core/visualCheck.ts` + `ui/visualCheck.ts`): renders before/after at chosen
  moments and compares pixels, ignoring anti-aliased edge noise. Optimize and suggestion
  previews run it; "checked, not trusted" is the principle.

## Performance notes

- **Many layers (the editor canvas).** `NodeView`, `WithEchoes` and `NodeList` in
  `ui/SceneSvg.tsx` are memoised: a layer is redrawn only when its node object, how it is drawn
  (ghost, prefix, fps) or the time changes, and the time only counts when something inside it
  moves (`timeless`: no track with 2+ keys, no smear, no pouch; cached per node object). Text
  along a path depends on another layer, so anything containing it is always redrawn
  (`followsPath`). This works because edits keep untouched layers the same objects
  (`core/share.ts`, see [architecture](architecture.md)). Hidden seams (`closeSeams`) make new
  copies of fill-only shapes each render, so those still redraw.
- **Long lists.** Layers and the Timeline draw only the rows in view once there are more than
  150 (Layers: fixed 30 px rows, `ROW_H`; Timeline: each row's height is worked out first, the
  bars cached per node object in `rowCache`, then only rows within 600 px of the view are
  drawn). Both scroll containers have `overflow-anchor: none` (spacers must not make the view
  jump). Selecting a layer elsewhere scrolls its row into view. Timeline Shift-click ranges read
  the drawn keys, so a range between keys far apart in a long list misses the rows not drawn.
- **Drags** edit with `only` (see [architecture](architecture.md)): just the dragged layers are
  copied. Snapping (`buildSnapper` in `ui/snapping.ts`) indexes the layer elements once and
  measures only layers on screen (the pointer is on screen).
- **Drawing previews** (Pencil, Pen and shape drafts, the eraser trail and cursor, the area
  lasso being drawn) are in their own `svg.artboard-draft` over the artboard (same transform,
  size and viewBox, `pointer-events: none`, its own layer), so drawing repaints only that layer,
  not the artwork under the stroke. It has its own copy of the drawing-area clip
  (`kf-area-clip-draft`). Pencil at 10,701 paths: 5.7 → 4.8 ms per event (paint 264 → 125 ms).
- **Big groups as pictures** (50+ layers, still, no blend modes inside; inside an entered group, the layers around it too): drawn as one
  bitmap while nothing is done inside them; see [plans/group-images.md](plans/group-images.md)
  for the rules (what keeps a group live, resize, measuring). At 10,701 paths a drag's paint went
  from 350 to 88 ms (60 events), a pan's from 229 to 37 ms.
- **Panning** moves the artboard with a CSS transform rounded to whole device pixels. It gets
  its own GPU layer (`will-change: transform`, class `view-moving`) only while the view moves
  (`viewMoves` in `Canvas.tsx`, until 250 ms after the last pan or zoom), so the GPU slides the
  picture already drawn; at rest it is drawn normally. A layer kept all the time, or placed at a
  fraction of a pixel, made lines soft (resampled).
- **Per render**, work that walks every layer is cached by the layer list (edits make a new one):
  the Layers / Timeline rows (`flattenForPanel`), layer names and masks, mask outlines, the
  smear check (`trailNodesAt` returns the same list when nothing smears), lesson checks
  (`allNodes`, `totalKeys`), and `lookupNode` lookups.
- **Measured** (production build, 60 events at mouse speed, main-thread time per event; groups
  open):

  | | 7 layers | 1,189 paths: first → now | 10,701 paths: first → now |
  |---|---|---|---|
  | Pan | 2.4 ms | 10.9 → 3.2 ms | 10.8 → 8.8 ms (raster 787 → 48 ms in all) |
  | Pencil | 2.9 ms | 6.3 → 3.4 ms | 6.3 → 5.7 ms |
  | Drag | 3.3 ms | 16.2 → 4.7 ms | 76.8 → 16.5 ms |
  | Select a layer | 15 ms | 61 → 15 ms | 30 ms |

  If projects get much bigger still, the next step is a canvas bitmap for the layers not being
  edited (drawn from the draw list), with the edited ones and the overlays as SVG on top.

- The Export dialog computes the animated SVG size live. Anything slow per frame blocks the UI
  there, so heavy per-frame work must be cached and pre-computed in slices
  (`warmPouches` in `ui/exporter.ts` makes all pouch skins first, yielding every ~24 ms).
- Smear echoes draw the whole layer again at earlier times: everything under an echoed group
  is computed up to 1 + echoes times per frame. Echo times with whole-frame gaps are snapped
  to frames (`echoTime` in `core/smear.ts`) so playback reuses earlier frames' caches; exports
  render whole frames anyway, so they are unchanged.
- Pouch skins have their own quality (`setPouchQuality`: 0.6 playing, 1 idle, 1.6 export,
  1.3 animated SVG) and caches; see [shape-pouch.md](shape-pouch.md).
- FoxPack caches each asset's draw list per moment (`assetFrame` in `core/scene.ts`) and the
  renderer caches triangles per draw item.
