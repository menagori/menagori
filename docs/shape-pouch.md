# Shape Pouch

A group that wraps one organic skin round its children (a body with legs, a cell with bubbles).
Update this file when the pouch's field, settings, rendering, caches or UI change.
(Index: [CLAUDE.md](../CLAUDE.md).)

**Target:** a natural, blobby skin that follows animated shapes, pinches off cleanly (never a
one-frame pop), never moves the shapes, and stays fast enough for playback with smear echoes.

## Settings (`PouchSettings` in `core/pouch.ts`, on `SceneNode.pouch` of a group)

`mode` (blob / polygon, `detail` for polygon sides), `use` (skin behind / clip the shapes /
both), `anchor` ('auto' or a child id), `tension` 0–1, `reach` (null = no limit) and `letGo`,
`padding`, `holes`, `fill` / `stroke` / `strokeWidth` (`'none'` allowed). A child with
`pouchContent` is drawn and clipped but does not shape the skin. UI: Pouch section in
`ui/PropertiesPanel.tsx`, `ui/PouchOverlay.tsx` (Reach circle, drag handle), context menu
"Wrap in a pouch", actions `makePouch` / `setPouch` / `setPouchContent`.

## How the skin is made (`core/pouch.ts`)

1. **Shapes**: `drawList.pouchShapes` collects each child's outlines at time t (through layers
   and masks; closed fills as loops, others as lines; half the stroke width as `grow`).
2. **Field**: signed distance per shape (`shapeDistance`), blended with an exponential smooth
   minimum (`smin`); blend width `k = 2 + 75·min(1, t/0.6)`. Above 60 % tension the field morphs
   into the convex hull's distance (exact shrink-wrap at 100 %).
3. **Bridges (necks)**: every held shape grows its own neck to the hub, the anchor's shape (the
   nucleus, or with Auto the shape the middle point falls in). With no shape at the middle (a
   ring) shapes chain to their nearest neighbour instead. A neck flares out of each end
   (Gaussian, about the end's size) and settles to its middle width (`1 + 6·tension`), capped by
   the taper between the two ends; joined with `smin(k = min(10, 1.5r))`. The distance is
   divided by the slope of its curved side only (round ends and the cap have none), so it stays
   a true distance away from the neck.
4. **Reach and letting go**: a shape's hold goes 1 → 0 (smoothstep) over `letGo` before
   `reach`. While letting go its neck keeps the width it had at the start of the band (measured
   on the real, clamped skin with the shape put back there) times the hold, so it thins
   steadily and parts at zero width. Released shapes keep a droplet (skin) or vanish (clip).
5. **Closing clamp**: the smooth blend also pushes the skin outward on convex edges. The final
   field is `max(blend, min(plain distance, closing))`, where the closing (radius `R = 0.75k`)
   is computed on a grid (`closingField`: quadtree classification + exact distance transform,
   half a cell of bias). So Padding 0 touches outer edges, and tension only fills dips and gaps.
6. **Outline**: oriented marching squares, coarse-to-fine (the field is Lipschitz 1); holes
   filled unless kept. Blob: Chaikin + simplify + cubic curves with per-segment handle lengths
   (no hooks at corners). Polygon: Douglas–Peucker with `detail`.

## Invariants (tests in `core/pouch.test.ts`, `core/pouchDraw.test.ts`)

- No pops: moving a shape out through Reach in 2-unit steps never changes the area by more
  than a few % per step.
- Padding 0: the skin never sits outside a shape's outer edge (tolerance 0.6 px), at any tension.
- Tension widens monotonically; 100 % is close to the hull; holes only when asked.
- Every held shape is joined to the hub directly, not via neighbours.

## Rendering

- Draw list: `pouchItems` adds the skin node (`${id}-pouch`, "Pouch skin") behind the children,
  and/or a clip (`DrawMasked`, id `kfp-…`). Editor: `SceneSvg.tsx` group case. Animated SVG:
  `pouchMarkup` in `core/svgExport.ts`: blob skins morph between keys about every 0.1 s
  (resampled loops with aligned starts, duplicate key times for piece-count jumps), polygon
  skins step per frame.
- Quality (`setPouchQuality`): 0.6 while playing, 1 idle, 1.6 for exports, 1.3 animated SVG.

## Performance (keep it fast)

- `pouchSkinCached` (drawList) caches skins (path + loops) by pouch, outlines and settings
  (LRU 1500); echoes and exports reuse earlier frames.
- Per-shape distance grids (`distGrid`): a shape's distance kept on a grid in its own
  coordinates, built on its second sighting and reused while it only moves (rigid shapes);
  exact distance within 2.5 cells of the outline.
- Letting-go necks build a local closing grid each; they are the most expensive case.
- Animated SVG and the Export dialog pre-compute skins in slices (`pouchWarmSteps` +
  `warmPouches`).
- Rough costs: ~15–20 ms per new skin for a few shapes; ~100 shapes would need more work.

Example: `examples/14-shape-pouch.keyfox.json`. Lesson: `pouch` (tip shown on the first pouch).
