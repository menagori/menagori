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
"Wrap in a pouch", actions `makePouch` / `setPouch` / `setPouchContent` / `extractPouchSkin`.

## How the skin is made (`core/pouch.ts`)

1. **Shapes**: `drawList.pouchShapes` collects each child's outlines at time t (through layers
   and masks; closed fills as loops, others as lines; half the stroke width as `grow`).
2. **Field: a closing, not a blend.** The skin is the *closing* of the shapes plus their necks
   with a disc of radius `R = 0.4·k`, `k = 2 + 75·min(1, t/0.6)`: everything a disc of radius R
   cannot reach without touching a shape. Inside corners and gaps narrower than about that get a
   true round fillet that meets the shapes tangentially; outer edges are left exactly as they
   are (Padding 0 touches them). `skinValue(d, c, R)` combines the plain distance d with the
   closing c. Above 60 % tension the field morphs into the convex hull's distance (exact
   shrink-wrap at 100 %).
   `skinValue = min(d, c + max(0, d − R))`: one formula, continuous everywhere (choosing between
   two formulas jumped wherever the grid put c a hair under R).
   *Why not a smooth minimum / rounded union?* They also bulge a thin shape when another sits
   within the blend range behind it (stick-figure limbs), and trimming that bulge with a hard
   limit leaves notches and bumps wherever the two outlines cross. One operator, no crossings.
3. **The closing grid** (`closingField`): squares are classified where the disc fits (plain ≥ R)
   by quadtree (plain is Lipschitz 1); cells within 1.25 cells of that edge are seeds carrying
   the *true edge point* (stepped along plain's slope by the gap left), cells where the disc fits
   count as distance 0; a nearest-seed transform (rows, then columns) plus the 3×3 neighbours'
   seeds gives each node its distance to the edge. Accurate between cells, so a coarse grid
   (diagonal / 80) is smooth. Skipped when R is under 3 cells (the plain shapes are then close
   enough).
4. **Bridges (necks)**: every held shape grows its own neck to the hub, the anchor's shape (the
   nucleus, or with Auto the shape the middle point falls in). With no shape at the middle (a
   ring) shapes chain to their nearest neighbour instead. A neck runs between the **closest
   points of the two shapes** (`neckEnds`), never from a box centre: a bent shape's box centre
   lies outside it, and a neck from there stuck out past the shape (the hooks and notches seen on
   a walking stick figure). It is an **outline** (`neckOutline`): width r in the middle, flaring
   to about 0.6 of the thinner shape's thickness (`thickness`, measured along the neck) with a
   curved Gaussian profile, ends buried only as deep as the shape plus padding can cover, round
   caps. Its distance is the exact distance to that outline (no slope corrections, which made
   the field jump).
5. **Reach and letting go**: a shape's hold goes 1 → 0 (smoothstep) over `letGo` before
   `reach`. As it lets go, the closing sees it (and its neck) recede by up to 2R (`distances`:
   `held` vs `own`), so its fillets fade smoothly, while the shape and its neck themselves stay
   part of the skin. Its neck keeps the width it had at the start of the band (measured on the
   real skin with the shape put back there) times the hold, so it thins steadily and parts at
   zero width. Released shapes keep a droplet (skin) or vanish (clip). Even a hair-thin neck
   would hold a web of fillets (a disc cannot cross a line), hence the fading.
6. **Outline**: oriented marching squares, coarse-to-fine (the field is Lipschitz 1); holes
   filled unless kept. Blob: Chaikin + simplify + cubic curves with per-segment handle lengths
   (no hooks at corners). Polygon: Douglas–Peucker with `detail`.

## Invariants (tests in `core/pouch.test.ts`, `core/pouchDraw.test.ts`)

How to check a change here: sample `f.at` on a fine grid and look for places where it changes
faster than one unit per unit moved (any real jump is a bug), and check that the outline
tracer's coarse shortcut never puts a point on the wrong side; then render a walking figure
across many frames. Shortcuts that skip work must be true lower bounds: a box distance bounds a
shape's distance only outside the box.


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

## Extract as layer (`core/pouchExtract.ts`, `actions.extractPouchSkin`, Pouch section)

The skin becomes ordinary layers and the pouch is removed (one undo step): the skin made at
export quality (1.6) at every frame, written as held keys only where it changes: outline keys
(editable points) when it is one loop on every frame, else path data keys (pinched-off parts,
holes: they play and export exactly but aren't point-editable). Frames without a skin hide the
layer (opacity keys). *Skin*: a "Pouch skin" layer first in the group (lists draw in order, so
it is behind). *Clip*: a "Pouch mask" layer that every shape uses as its mask (masks aren't
drawn; shapes that already have a mask keep theirs). *Both*: both layers. Children lose
`pouchContent`. Identical at whole frames (checked pixel for pixel on example 14); between
frames the layer holds the frame's skin, as frame-by-frame layers do (every export renders whole
frames). Tests: `core/pouchExtract.test.ts`.

## Performance (keep it fast)

- `pouchSkinCached` (drawList) caches skins (path + loops) by pouch, outlines and settings
  (LRU 1500); echoes and exports reuse earlier frames.
- Per-shape distance grids (`distGrid`): a shape's distance kept on a grid in its own
  coordinates, built on its second sighting and reused while it only moves (rigid shapes);
  exact distance within 2.5 cells of the outline.
- Letting-go necks build a local closing grid each; they are the most expensive case.
- Rough costs on a small project: ~20 ms per new skin; playback with 4 echoes ~23 ms per frame.
- Animated SVG and the Export dialog pre-compute skins in slices (`pouchWarmSteps` +
  `warmPouches`).
- ~100 shapes would need more work.

Example: `examples/14-shape-pouch.menagori.json`. Lesson: `pouch` (tip shown on the first pouch).
