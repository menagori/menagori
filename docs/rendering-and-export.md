# Rendering and export

How pictures are made from a project, and every export format. Update this file when a
renderer, an export format, the optimizer or a per-frame cache changes.
(Index: [CLAUDE.md](../CLAUDE.md).)

## Three code paths that must agree

| Path | File | Used by |
|---|---|---|
| Draw list | `core/drawList.ts` (`drawList`, `nodeItems`, `layerItem`) | `staticSvg` (PNG, GIF, WebP, APNG, sprite sheet, video frames, thumbnails, visual check), FoxPack's WebGL renderer |
| Editor SVG | `ui/SceneSvg.tsx` (`NodeView`) | The Velori canvas, onion skins, effect previews |
| Animated SVG | `core/svgExport.ts` (`animatedSvg`, `animatedNode`, `clipsSvg`) | The `.svg` export: CSS `@keyframes` (works in `<img>`), SMIL where CSS can't (morphs, motion paths, pouch skins) |

**A new visual feature needs all three**, plus a FoxPack check (the WebGL renderer draws draw-list
items; new item kinds or paint need support in `foxpack/gl/renderer.ts` and
`core/drawGeometry.ts`). Draw items: `layer` (transform + opacity around contents), `shape`
(a node with resolved props), `text`, `fade` (echo copies), `masked`.

**Layer transforms** are built in one place, `core/stretch.ts`: `layerAffine` (matrix: draw
list `layerMatrix`, smears, `meshGroup.ownMatrix`, FoxPack), `layerTransformSvg` (SceneSvg and
`staticSvg`; without a stretch the string is exactly as before), `stretchSvg` / `stretchCss`.
Order: `translate(x y) translate(a) [stretch] rotate(r) scale(k) translate(−a)`; the stretch
(`rotate(θ) scale(1+s, 1/(1+s)) rotate(−θ)`) sits outside the rotation. The animated SVG writes an
animated stretch as stops sampled at the frames where a straight CSS blend would be off
(`stretchStops`: 0.002 in scale, 0.1°), so holds cost two stops. Curve detail under a transform
uses `maxAxisScale` (largest axis), not `sqrt(|det|)`, which a stretch leaves unchanged.
Stretched layers are never merged into one path (`mergeShapes`).

Feature hooks inside the draw list: width profiles become filled outlines
(`widthStroke.ts`), inside/outside strokes a masked pair (`strokes.ts`), smear echoes and trails
(`smear.ts`), masks (`masks.ts`), pouch skins (`pouchItems`, see [shape-pouch.md](shape-pouch.md)).

## Export formats (`ui/exporter.ts`, dialog `ui/ExportDialog.tsx`)

- **Animated SVG**: `animatedSvg`. Identical animations shared, transforms with the same timing
  merged, path decimals from `pathDecimals` (Auto / High), neighbouring same-paint layers merged
  into one path (`core/mergeShapes.ts`). **Clips**: one file per clip or one switchable SVG
  (`clipsSvg`, `data-clip` / `svg.kfPlay()`; a small script only when SMIL needs restarting).
- **For a plotter or cutter** (`ui/PlotWizard.tsx`, `core/plot/plot.ts`): a question wizard that turns the frame at the playhead into lines in mm (plotter SVG with a layer per pen, or DXF for laser cutters and CAD), running the polish scripts on a copy; for cutting it offers stencil letters and bridges across holes. See [polish.md](polish.md) → Plot / cut export.
- **Still projects** offer only **SVG** (`svg-still`: `staticSvg(project, t)`, the plain
  picture), **PNG** and **For a plotter or cutter** (plotter SVG or DXF). Animated projects get *Still SVG* too (the frame at the
  playhead). A still's files are named without a time.
- **Still and frame formats**: frames are `staticSvg(project, t)` drawn into a canvas, then
  encoded: PNG, PNG sequence (`zip.ts`), GIF (`gif.ts`), animated WebP (`webpAnim.ts`), APNG
  (`apng.ts`), sprite sheet (`spriteSheet.ts`).
- **Video**: WebCodecs (`ui/videoEncode.ts`) muxed by Velori's own writers: MP4 / H.264
  (`core/mp4.ts`), WebM / VP9 with optional alpha (`core/webm.ts`); audio tracks for FoxPack.
- Options: scale or custom width, transparent background, loop / once, selected layers only,
  clips. `exportCheck` warns about things viewers may lack (fonts…).

## Optimize, suggestions, visual check

- `core/optimize.ts`: safe changes only (exact or within 0.02 px), one undo step: redundant keys,
  constant tracks, invisible layers, empty groups, points that add nothing.
- `core/suggest.ts`: "Where the bytes go" and changes that need the user's say (light draw-on,
  rectangle morph → Width/Height, simplify, line up keys, fewer keyframes via
  `core/keyReduce.ts`), each measurable before applying.
- Visual check (`core/visualCheck.ts` + `ui/visualCheck.ts`): renders before/after at chosen
  moments and compares pixels, ignoring anti-aliased edge noise. Optimize and suggestion
  previews run it; "checked, not trusted" is the principle.

## Performance notes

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
