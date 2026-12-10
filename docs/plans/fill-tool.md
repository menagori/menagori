# Plan: Fill tool (paint bucket brush)

Status: **Phase 1 built** (2026-12-10): `core/fillArea.ts` (`gapBridges`, `buildFillAreas` with
`at` / `along`, `fillShape`, `fillPlacement`, `fillLinesFromScene`), `cutLines` / `edgeRegions`
and the segment grid in `core/arrangement.ts`, `sceneLinesWithIds` in `core/extendTrim.ts`, tests
in `core/fillArea.test.ts`.

**Phase 2 built** (2026-12-10): the tool (B), `state/fill.ts`, `ui/FillOverlay.tsx`, the bar,
recolour, ⌥-click colour, the lesson *Fill* (after *Pencil and grid*) and its tip, tool demo,
⌘K words, view presets (*Simple drawing* keeps it), pen buttons, docs and README. See
[editor UI](../editor-ui.md) → Fill. Decided while building phase 2:

- **Fills the tool made are not borders** for later fills: their tucked outline (0.5 px past
  the line's middle) would cut slivers between it and the line.
- **Recolour finds the fill geometrically** (the topmost filled layer whose outline holds the
  point) rather than from the screen, so it works in big groups drawn as pictures too; a filled
  layer above the fill there wins, and then a click makes a new fill instead.
- **The hover preview shows the exact result** (after a 60 ms rest; the raw areas before that
  and while dragging). At first it drew only the raw areas, and a fill could differ from it
  unseen: making the shape of a whole tree with 40 holes takes 65–110 ms, too slow per pointer
  move, so it is made once per area and kept (`fillShapeOf`).
- **A hole was lost when its circle fitted to two points** (found by the owner: one ornament
  of several of the same size was filled over). A small round part can fit to two points (two
  half circles), and `fillShape` dropped parts under three points. Which circles did depended
  on where their outline started: 53 of 225 test circles. Now such a part is fitted closer
  (tolerance / 4), else kept as a fine polygon, and never dropped.
- **Gaps and needles on open lines** (found by the owner on a coloring page: a fir tree drawn
  with open strokes, hanging branches and open ornaments). Three causes, three fixes:
  - *Bridges shot past the obvious gap.* The straight-on ray came first, so the two tops of the
    tree's legs, 10.6 px apart, each bridged to a candy cane 9 px away and left the cane's
    underside white. Now two open ends within *Close gaps* win unless a line is more than 1.5×
    nearer (`ENDS_WIN`). A line's own two ends pair up when it is at least 3× longer than the gap
    between them (`SELF_CLOSE`; before: only when longer than 4 × *Close gaps*, so with *Close
    gaps* 12 a 14 px ornament drawn with a gap could not close on itself and bridged to a branch).
  - *Bays.* A branch hanging from the outline with its tip a few px from it gets a bridge, which
    cuts off the wedge between them as an area of its own: a click on the tree left it white. Now
    an area closed off only by bridges, no thicker than *Close gaps* (2 · area / perimeter, loose
    ends left out), whose bridges' total length is at least twice that thickness and with one
    bigger area across all of them, goes with that area (`FillAreas.expand`: preview, click, drag
    and `fillShape` all use it; its bridges get no gap mark). A circle or candy cane drawn with a
    small gap has a narrow mouth for its size and stays a hole. A long slit whose mouth is as wide
    as the slit is not joined either (it looks just like a candy cane open at one end).
  - *Needles past the lines.* `fitCurves` is made for pointer strokes: it smooths first and looks
    for corners over 8 px, so on a jagged outline the curves bulged up to 1.6 px past the polygon,
    beyond the line's half width (0.875 px for a 1.75 px line), and the fill showed as thin green
    spikes outside the tips. The outline is now fitted without smoothing (`smooth: false`, new
    option), with corners at a quarter pixel (`unit: 0.25`) and points every pixel along long
    sides: it stays within 0.24 px of the polygon, with fewer points (245 instead of 311).
- **Pen upper button = Hold as Alt** with Fill, so a tap with it held takes a colour.
- Checked in a browser: click with a 3 px gap and a dot inside, a drag across three areas into a
  group, recolour, undo, ⌥-click, the edge hint, a fill inside a group's ring landing in that
  group below the ring, and the lesson end to end.

Found while building phase 1:

- **Measured** (10 000 segments, 2 400 areas; 5 000 segments, 576 areas): building took
  110 ms / 45 ms at first, most of it in face tracing (string keys for every vertex and
  half-edge, `atan2` inside the sort). With integer ids and angles worked out once it is about
  30 ms / 14–28 ms; a pick is 0.03 ms. The Shape builder, combine, Grow / shrink, bridges and
  low-poly share that code and gain the same; every existing test passes unchanged (same face
  order).
- **Two bridges for one gap**: both ends of a gap found something (one end's straight-on ray
  hits the other end's line). An open end right where a bridge lands is now counted as closed by
  it (`landed`), so a gap shows one mark.
- **The artboard edge closes gaps on it**: a gap lying on the artboard's edge is closed by the
  edge, whatever *Close gaps* says (as decided: the edge is a line).
- **A filled open line counts as closed** (`fillLinesFromScene`): its fill already reaches
  across the opening, so its ends are not gaps.

## What it does

Paint over a drawing and every area the stroke touches is filled with **one new shape** that
fits those areas exactly, in the colour you picked. It works like a colorize mask (Krita): the
stroke only says *which* areas; the lines decide *where the edges are*. A click is a tiny stroke
that crosses nothing, so it fills just the one area under the pointer. The result is a vector
shape that follows its neighbours.

- **Close gaps** (default 4 px): two lines that almost meet (a stem that stops 4 px short of the
  line it should join, two ends that don't quite touch) count as closed. The fill goes straight
  across the gap.
- **Skip small bits** (default 6 px): a little shape inside the area (a dot, a short scratch, a
  tiny circle) is filled over instead of cut out as a hole. Bigger shapes inside become holes.
- **Colour**: the bar shows the tool's colour and the last colours you used as swatches; the
  colour picked there is the one the next fill gets.

What the person sees: move over the drawing and a tinted preview of the area follows the
pointer, with small marks where a gap will be closed. Press and drag: every area the stroke
passes through lights up and joins the preview. Let go, and the shape is there, one undo step.

## Decided with the owner

1. **One stroke, one shape.** The areas a stroke touches are joined into a single path layer:
   the lines between them disappear from the outline (`mergeRegions` in `core/arrangement.ts`
   drops shared edges), what is left is one outside and its holes (`geom.d` with several parts,
   nonzero winding, like the compound paths in [compound-paths](compound-paths.md)). A click
   touches one area.
2. **The stroke has no width.** An area counts as touched when the stroke's path goes through it
   (also between pointer samples, so a fast drag doesn't jump over a narrow area). Strokes that
   only run along a line touch the areas on the side the samples land.
3. **The fill goes under its neighbours.** The arrangement is built from the *middle* of stroked
   lines, so the fill slides under half of each line, and it grows by a hair (0.5 px,
   `offsetParts`) so filled neighbours without a stroke leave no hairline seam (anti-aliasing).
   The lines it was dragged across stay visible on top.
4. **It lives with its lines.** The new layer goes into the deepest group that holds every layer
   bounding it (never above the current scope), just below the lowest of them. So a fill inside
   a character's arm lands in the arm's group and moves with it when the arm is animated or
   posed later. The intended order of work is: lines first, then fills, then animation.
5. **Neighbours are what you see**: every visible layer at the playhead in the current scope
   (`sceneLines` in `core/extendTrim.ts`, which already walks the draw list with transforms,
   masks, tints and blur). **Locked layers count** (locked line art is the common case);
   hidden layers, reference images and text don't (text: phase 3).
6. **The artboard edge is a border**: a click in the open space outside a drawing fills up to the
   artboard edge, around the drawing (a background in one click). Same as Extend, which stops at
   the artboard. Since nothing is ever open now, there is no "leak": an area whose lines don't
   close just runs on to the artboard edge, and the preview shows it. When the area touches the
   artboard edge, a small hint by the pointer says *Reaches the edge. Too much? Make Close gaps
   bigger.*
7. **A click on a fill the tool made recolours it** instead of stacking a second shape on it
   (layers get `bucketFill?: true`, like `autoFill` for low-poly faces; only for a click, and
   only while the topmost layer under the pointer is such a fill). A drag always makes a new fill.
8. **⌥-click takes the colour** from the canvas into the tool (`ui/canvasPick.ts`, the same
   sampling as the colour picker's eyedropper).
9. **Gap and skip sizes are in artboard pixels**, so the same picture fills the same way at any
   zoom; the preview marks make the result visible before letting go.
10. **The settings are in the tool's bar** (the bar at the top), not in the tablet's round menu.
    The tool itself is in the round menu like any tool.
11. **Key B** (free), tool id `fill`, label *Fill*, tip *Paint over areas to colour them in*.
    In the toolbar after Erase (`TOOLBAR_ORDER`). Draw and Animate views; not time-only.
12. **A still shape.** In the Animate view the fill is made at the playhead and has no keys. It
    doesn't refill when lines move; decision 4 makes it move with them instead.
13. **Nothing new to render**: the result is an ordinary path layer, so the draw list, SceneSvg,
    animated SVG, Lottie and FoxPack already draw it (rule 1 needs no new code path).

## How the areas are found (`core/fillArea.ts`, pure, tested)

Split in two so the brush is cheap: **build** once (lines → areas), then **pick** per pointer
sample (point → area).

`buildFillAreas(lines, { gap, skip, artboard })` → the areas (faces with holes, each with the
ids of the layers that bound it), the gap bridges (for the preview) and a lookup for points.
`fillShape(areas, picked)` → the merged rings and the bounding layer ids.

1. **Lines.** `sceneLines` gets a sibling that also returns each polyline's layer id
   (`sceneLinesWithIds`; `sceneLines` maps it). The artboard rectangle is added as a closed line.
   Curves are flattened at 0.25 artboard px.
2. **Close gaps.** For every *open end* (first or last point of an open line), in this order of
   preference, the first one within `gap`:
   - another open end: bridge end to end (two ends that don't quite meet), unless the ray below
     (or, without one, the nearest line) is more than 1.5× nearer; a line's own other end only
     when the line is at least 3× longer than the gap (a circle drawn with a gap, not a tick);
   - the line carried on along its last direction (a ray, as Extend casts it) hits another line
     or itself: bridge to that hit (the T junction case, looks the most natural);
   - the nearest point on any other line: bridge to it.
   Bays that a bridge cut off (thin, wide mouth, one area across) go with the area they open
   onto (`expand`), see the notes at the top.
   An end that already touches something (`Obstacles.touch`) gets no bridge. Each end gets at
   most one. Bridges are extra two-point lines. Near misses between two *closed* outlines (two
   circles 3 px apart) are not bridged (phase 3).
3. **Skip small bits.** Lines are grouped into connected pieces (they cross or touch, bridges
   included; union-find with box tests). A piece whose box is at most `skip` on its longer side
   is dropped: it neither bounds an area nor cuts a hole. It stays in a side list, so a click
   whose point is inside a small piece's box (an eye) is answered by an arrangement of that
   piece alone, and fills that little circle.
4. **Faces with holes.** Pieces and bridges go through the existing arrangement
   (`splitSegments` + `traceFaces` in `core/arrangement.ts`). `lineFaces` gives faces without
   holes today, so the hole ownership in `buildRegions` (`ownerFace`) is shared with a new
   `lineRegions(lines)` that returns faces with their holes. Loose ends (same face on both
   sides) drop out by themselves.
5. **Pick**: the smallest face that holds the point and not inside one of its holes. A point
   exactly on a line picks nothing (the next sample will). Between two samples, the segment
   from the last one is walked: every face edge it crosses adds the face on the other side.
6. **Clean outline**: picked faces merged (`mergeRegions`), `simplifyRing`, the 0.5 px grow,
   then curves fitted back (`core/curveFit.ts`, 0.25 px, no smoothing, corners at 0.25 px, the
   ring resampled every pixel) so round neighbours give a few smooth points, not hundreds of
   corners, and nothing bulges past the lines. Written as path data in the target
   group's coordinates (inverse of its matrix at the playhead).

### Performance

Line art can have thousands of segments; `splitSegments` compares pairs with a box test, which
is O(n²). Plan:

- A **uniform grid** for segments in `splitSegments` (cell ≈ average segment length), so only
  neighbours are compared. The Shape builder uses the same code and gains from it too.
- The **areas are cached** in the overlay per (project object, time, scope, gap, skip): built on
  the first hover after a change, then hovering and dragging only pick (step 5), with a grid of
  face boxes for the lookup. The colour is not part of the key.
- The **preview during a drag** draws the picked faces as they are, one path each; the merge and
  curve fit run once, on letting go.
- Budget: building 5 000 segments under 30 ms, a pick under 1 ms. Measured before and after with
  a test that builds a big line-art scene (rule 6). If building is over budget, it moves off the
  first hover into an idle callback, with the preview waiting for it.

## UI

**Tool bar** (`ToolOptionsBar` in `ui/Tools.tsx`, `tool === 'fill'`), left to right:

- **Colour**: `ColorInput` with the tool's colour (`toolOptions.fillToolColor`, starts as the
  project's fill colour), then the **last 6 used colours** as round swatches
  (`state.recentColors`, already kept by `rememberColor` in `state/store.ts`); the one in use is
  ringed; a click picks it. Every fill made calls `rememberColor`, so the row is the colours
  you really used.
- **Close gaps** `NumberOption` 0–20 px, default 4. Tooltip: *Lines that almost meet count as
  closed if the gap is this small or smaller. 0: only lines that really touch.*
- **Skip small bits** `NumberOption` 0–50 px, default 6. Tooltip: *Little shapes inside the
  area up to this size are filled over instead of cut out. 0: every shape inside makes a hole.*

**Canvas** (`ui/FillOverlay.tsx`, like `ExtendToolOverlay.tsx`): takes the pointer while the
tool is on; bucket cursor; hover preview (the area tinted with the colour at about 40 %, a thin
outline, a dot on each bridge); while dragging, every touched area joins the preview and the
stroke shows as a thin line. Let go: `edit()` once (add the layer, place it, name *Fill*, keep
the tool, don't change the selection). Esc during a drag drops it. ⌥-click: take colour.

**Tablet**: the tool is in the round quick menu like any tool (`quickMenuIds`); the bar works
with a pen as the other bars do. The pen's upper button = ⌥ (take colour), set in
`core/penButtons.ts`.

**Everything else a new tool needs** (from [editor UI](../editor-ui.md)): `ToolId` and
`ToolOptions` in `state/store.ts`, `TOOLS` entry and icon (`ICONS.toolFill`, a bucket), a place
in `TOOLBAR_ORDER`, a demo in `ui/ToolDemo.tsx` (a click fills one area, then a drag fills
three), ⌘K words in `TOOL_WORDS` (*bucket, paint, colour in, flood*), the key in `App.tsx`,
presets in `ui/viewItems.ts` (*Simple drawing* keeps it), `historyLabel` (*Fill*).

## Phases

1. **Core** (`core/fillArea.ts`, `lineRegions` in `core/arrangement.ts`,
   `sceneLinesWithIds`, the grid in `splitSegments`): gap bridges, skip small, faces with holes,
   artboard border, picking by point and by segment, merging, target group, clean outline. Tests
   (`core/fillArea.test.ts`): a closed square fills; a square with a 3 px gap fills with gap 4
   and runs on to the artboard edge with gap 2; a T whose stem stops short; a dot inside is
   filled over below *skip* and is a hole above it; a click inside a small circle fills the
   circle; rings inside rings give holes; open space fills to the artboard edge around the
   drawing; a stroke across three areas gives one shape without the lines between them; a fast
   stroke doesn't skip a narrow area; the fill goes into the group of its lines; transformed and
   nested layers; curves come back as few smooth points; the big-scene timing test (and the
   Shape builder's tests still pass with the grid).
2. **Tool**: store, bar (colour with recent swatches, Close gaps, Skip small bits), overlay with
   hover and drag preview and the edge hint, placement, recolour a bucket fill, ⌥-click colour,
   one undo step, the cache, measured. Docs (editor UI section, this plan's status), README
   (feature list, shortcut B), a lesson step (draw a closed doodle with a small gap, click to
   fill it, then drag across two areas) and a tip (*Fill runs out to the edge? Make Close gaps
   bigger*), tool demo.
3. **Nice to have**: text as borders (outlines from `core/textOutline.ts`); bridges between
   near-missing closed outlines.

Not planned: fills that refill as lines move. Lines first, then fills, then animation, and the
fill rides along in its lines' group (decision 4).
