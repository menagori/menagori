# Plan: everyday essentials

Status: **Phases 1–9 built** (2026-11-24). Phase 9 (blend, shadow and blur, slant): see [rendering-and-export.md](../rendering-and-export.md) → Blur, shadows, blend modes, slant. Decided while building: the shadow is fixed (not animatable) and its offset is in the parent's coordinates; Lottie gets the slant only (an export note for the rest); the Blend and Slant rows show in every preset (only the Shadow and blur section is hidden in *Simple drawing*); no ⌘-drag on side handles to slant (the Slant field only). Phase 8: Phase 8 (circles; Extend / Shorten into Point select): see [editor-ui.md](../editor-ui.md) → Circles. Decided with the owner: in Point select; only existing arcs and rounded corners (no circles on sharp corners); Extend / Shorten is a mode of Point select, not a tool of its own (E still goes straight to it); the rest as recommended. Decided while building: an arc between parallel lines (a slot's end) grows round its centre (one circle can't touch both lines at another size); moving a rounded corner's circle skews the sides that meet there. Phase 7: Phase 7 (Repeat): see [editor-ui.md](../editor-ui.md) → Repeat. Decided while building: the panel opens at the canvas's top right (not at the pointer) so the preview isn't hidden; Round puts the centre below the selection (Radius away); along a path the selection itself moves to the path's start; turned copies are wrapped in a turned group so their animation stays exact. Phase 6: Phase 6 (Drawing area): see [editor-ui.md](../editor-ui.md) → Erase and Mirror. Decided while building: dragging the area to move it is left out (draw it again; Shift / Alt add and cut out); continuing an existing Pencil drawing is not limited, only new layers are cut; overlapping add rings show their overlap as a hole in the ants and preview clip (even-odd) but count as inside for the tools. Phase 5: Phase 5 (Erase, Mirror): see [editor-ui.md](../editor-ui.md) → Erase and Mirror. Decided while building: the mirror is stored as `project.mirror`, not as an `Assistant` (it appears in the Assistant tool's kinds, but snapping, numbering and the active slot stay as they were); round a centre turns copies (no reflections); erased lines lose their width profile; text and mask layers are not erased; a pen's eraser end erases with the Pencil or the Pen. Phase 4: Phase 4 (text): see [editor-ui.md](../editor-ui.md) → Text and [rendering-and-export.md](../rendering-and-export.md) → Text along a path. Decided while building: text stays one line (Enter finishes, as the model has one line); letters are placed one by one (per-letter x / y / rotate) instead of SVG `<textPath>`, so every renderer agrees and Lottie can do it (a text layer per letter); the text follows its path and moving the text layer itself does not take it off; text along a path is edited in Properties, not on the canvas; Esc keeps what was typed (like Enter). Phase 3: Phase 3 (animatable gradients): see [architecture.md](../architecture.md) → Gradient fills, [rendering-and-export.md](../rendering-and-export.md) and [editor-ui.md](../editor-ui.md) → Gradient fills. Decided while building: the gradient is a text value of a new `fillGradient` property (not an object), so keys, copy, storage, spreading and Optimize work unchanged and nothing that expects outlines from object values is touched; one kind per layer (switching Linear ⇄ Radial changes every key); in Draw with *Whole animation* a gradient edit is set on every key (like a colour), not per part; gradients on text are not offered; Width / Height animation does not move the gradient line; effects that animate the fill colour are not greyed out (they change the fallback colour only). Phase 2: Phase 2 (combine buttons, Grow / shrink): see [editor-ui.md](../editor-ui.md) → Combine and Grow / shrink. Decided while building: Grow / shrink is a small floating panel (opened from the Shape section chip or the right-click menu) so it also works with several layers selected, which have no Shape section; it previews by really applying (one undo step); a shrink in place that splits a shape makes separate layers; with sharp corners a shrink leaves a small mitred bump where a neck was (as other editors do). Phase 1: see [editor-ui.md](../editor-ui.md) → Select tool bar, selection and style. Decided while building: the copied style stays in memory in the tab (not on the system clipboard); right-click with nothing selected shows a short canvas menu (Paste, Select all) instead of a list of greyed-out items; no Copy style tip (the *two shapes selected* tip already fires then), a step in *Resize, rotate and duplicate* instead; no turn buttons in the tablet pen bar (no room; the Select bar works in tablet mode).

The basic operations people expect from any vector or animation editor, added without making
the editor feel busier. When a phase ships, move what it built into the area docs
(`editor-ui.md`, `animation-features.md`, `rendering-and-export.md`, `architecture.md`) and mark
the phase done here.

Decisions made with the owner:

| Question | Decision |
|---|---|
| ⌘A | **By view:** Draw (and every still) selects layers on the canvas; Animate selects keyframes |
| Gradients | **Animatable** from the start (stops, colours and the gradient line are keyframes) |
| Picture layers | **Not needed**; dropped from this plan |
| Eraser | Works on **filled shapes too**, not only lines |
| One-click combine | **Only in the Shape builder bar**; add it to the right-click menu later only if people miss it |
| Mirror assistant | Works **alongside** the active assistant (it does not take the active slot) |
| Repeat | Makes **plain copies** in a group (not a live repeat); undo and repeat again to change it |
| Drawing area | **A tool of its own** (key D), not an Assistant kind: it works too differently. Cut to the area: filled shapes too; mirror copies not cut; an *Outside* option; obeyed by Pencil, Pen, Shapes and Erase; built before Repeat |
| Circles and Extend / Shorten | Circles in **Point select**, for **existing** arcs and rounded corners only; **Extend / Shorten** moves into Point select as a mode (no tool of its own) |
| Phase order | As below: quick wins first, then combine, gradients, text, eraser and mirror, drawing area, repeat, the circle editor for arcs and rounded corners, blend / shadow / slant |

## The placement rule

**No new tool buttons in the left toolbar, and no new section that is open by default.** Every
feature goes into a place that already exists and already shows only when it applies:

| Place | Shows when | What it gets |
|---|---|---|
| Select tool bar (`AlignOptions` in `Tools.tsx`) | Select tool, something selected | Flip and turn buttons, as a second small icon group after Align |
| Shape builder bar (`case 'builder'` in `ToolOptionsBar`) | Shape builder (M) | The one-click combine buttons (the shape builder's "presets") |
| Pencil bar | Pencil (N) | An **Erase** chip (the pen's eraser end switches to it by itself) |
| Assistant picker (K) | Assistant tool | A new kind: **Mirror** |
| Toolbar | Always | **One new tool: Drawing area (D)**, the owner's call (see Phase 6) |
| Point select bar | Point select (A), a path selected | A **Circles** chip: the circle editor for arcs and rounded corners (Phase 8) |
| Pencil, Pen and Shapes bars | Those tools | The mirror chip; an **Area** chip (on / off) when there is a drawing area |
| Fill section → colour field | A layer is selected | **Solid / Linear / Radial** choice inside the colour popup |
| Shape section action row (Close shape, Simplify, Outline stroke) | A path is selected | **Grow / shrink** |
| Opacity section | A layer is selected | One **Blend** row (dropdown) |
| Transform section | A layer is selected | One **Slant** row |
| Text section and the canvas | A text layer | Typing on the canvas; **Along a path** |
| Right-click menus (`ContextMenu.tsx`) | Right-click | Rotate 90°, Copy / Paste style, Select same, Repeat…, and on empty canvas Select all / Invert |
| New folded section **Shadow and blur** | A layer is selected; folded, summary *off* | Shadow and blur |

Each new Properties section or tool option gets a Settings item (`viewItems.ts`), so the
*Simple drawing* preset can hide it. Shadow and blur, Blend and Slant are hidden in *Simple
drawing* by default.

---

## Phase 1: quick wins (selection, flip, turn, style) (built)

**Flip and turn buttons.** In the Select tool bar, after Align: a divider, then four icon buttons:
*Turn left 90°*, *Turn right 90°*, *Flip horizontal* (⇧H), *Flip vertical* (⇧V). Flip already
exists (`flipSelection`, `ui/measure.ts`); turning reuses the multi-layer rotate of the round
knob (several layers turn around their common centre). Add *Turn left / right 90°* to the
right-click menu next to Flip and to the tablet pen bar's overflow if there is room; no new
shortcuts. The bar already scrolls sideways when narrow; check it at 1280 px wide.

**⌘A follows the view.** Today ⌘A always selects keyframes. New rule (`App.tsx`, read with
`phaseOf(s)`): in **Draw**, and always on a still, ⌘A selects **layers** (every visible, unlocked
layer at the current level; inside an entered group, its children); in **Animate** it selects
**keyframes** (`selectAllKeys`, as today). Typing in a field keeps the browser's own select-all.
Update the Shortcuts table, the Shortcuts section and the README (*⌘A: Draw: all layers ·
Animate: all keyframes*).

**Select same and Invert.** Layer right-click menu: *Select same fill*, *Select same stroke*
(colour + width). Empty-canvas right-click (new, small): *Select all*, *Invert selection*,
*Paste*. Same level and same rules as ⌘A. Pure helper in core (`core/selectSame.ts`) with tests.

**Copy / paste style.** ⌥⌘C / ⌥⌘V and in the layer right-click menu. Style = fill, fill
opacity, stroke, stroke width, stroke style (dashes, ends, corners, inside / outside), width
profile, opacity, and later gradient, blend, shadow and blur. Kept in memory (and as text on
the clipboard, like keys). Pasting is an ordinary edit at the playhead, so in Animate it keys
animated properties, and in Draw it follows the *Whole animation / Only this moment* scope. One
undo step. Check first that ⌥⌘C / ⌥⌘V are free in `App.tsx`.

Lessons: add steps for turning and flipping to *Resize, rotate and duplicate*; add a tip for
Copy / Paste style the first time two layers are selected with different colours.

## Phase 2: combine shapes and grow / shrink (built)

**One-click combine (Shape builder bar).** With two or more closed shapes selected, the bar shows
five icon buttons before the hint, styled like the shape picker:

| Button | Does | Look of the result |
|---|---|---|
| **Join** | One shape covering all of them | Top shape |
| **Cut away** | The shapes in front cut out of the one at the back | Back shape |
| **Keep overlap** | Only where they all overlap | Top shape |
| **Remove overlap** | Everything except where an even number overlap | Top shape |
| **Split into pieces** | Every region becomes its own layer | Each piece gets the topmost shape over it |

Disabled with a tooltip (*Select two or more closed shapes*) otherwise. **Hovering a button
previews the result** in the builder overlay (the regions that stay are highlighted, the rest
fade), the same way polish scripts preview. The core already has everything needed:
`core/arrangement.buildRegions` returns regions with their `members`. Each operation is a filter
on regions followed by `mergeRegions`, so put the filters in `core/combine.ts` (pure, tested),
and have `ui/builder.ts` call them like `applyBuilder`. Results follow the builder's rules
(rebuilt from lines and arcs, still shapes, made at the playhead, stay inside an entered group).
Animated inputs: the toast says *Made from this moment*.

**Grow / shrink outline.** A *Grow / shrink…* chip in the Shape section's action row and in the
right-click menu. It opens a small popover under the chip: *Distance* (px, negative shrinks),
*Corners* (round / sharp), *As a new layer* (on by default, placed behind: sticker outlines, cut
margins). Live preview while the popover is open; *Apply* is one undo step. Reuse
`core/outlineStroke.ts` (an offset is one side of a stroke's outline) and clean up with
`buildRegions` + `mergeRegions` so overlaps don't leave loops. Open paths: grows into a filled
band (same as Outline stroke at twice the distance).

Lessons: *Shape builder* gets a last step: *Try the quick buttons in the bar*.

## Phase 3: gradients (animatable) (built)

**Where:** the Fill colour popup gets a three-way switch at its top: **Solid | Linear | Radial**.
With a gradient it shows a stop bar (click to add a stop, drag to move, drag off to remove, each
stop's colour picked with the same picker below). The Fill section's ◇ keys the whole gradient,
like any property. No new section.

**On the canvas:** while a gradient fill is open in Properties and the Select tool is active, a
`GradientOverlay.tsx` draws the gradient line (start and end dots, stop dots) on the selected
layer. Drag to aim it; in Animate that keys the playhead like any edit. It is never exported.

**Model** (`core/types.ts`): a new `PropName` `'fillGradient'` whose value is
`Gradient = { kind: 'linear' | 'radial'; a: Vec; b: Vec; stops: { at: number; color: string;
opacity?: number }[] }` (added to `PropValue`), in the layer's local coordinates (it moves, turns
and scales with the layer). `base.fillGradient` for a fixed gradient, `tracks.fillGradient` for
an animated one, so it is ordinary keyframes (rule 2): easing, the timeline, the graph editor
(one diamond row, like Outline), copy and paste keys, loops and retiming all work unchanged.
`fill` stays as the fallback colour (plotter, low-poly, the colour list), set to the gradient's
middle colour.

**Blending two keys** (`core/gradient.ts`, pure, tested): same kind → the line ends, stop
positions, colours and opacities blend; different stop counts are matched first by inserting the
missing stops where the other key has them (their colour read from their own gradient at that
place), so a 2-stop → 3-stop key grows the middle stop smoothly. Linear ↔ radial: holds (switches
at the next key). **Solid ↔ gradient**: a solid colour counts as a gradient whose stops all have
that colour, so a fill can fade from flat into a gradient; *Solid* on a key of an animated
gradient writes that uniform gradient.

**Renderers (rule 1):** draw list (`createLinearGradient` / `createRadialGradient` per frame),
`SceneSvg` (`<defs>`), animated SVG (`<defs>`, shared when identical; animated ones with SMIL
`<animate>` on `x1 y1 x2 y2` / `cx cy r` and each stop's `offset` / `stop-color` /
`stop-opacity`, which plays inside `<img>` like the existing size animations; all keys written
with one stop count), Lottie (`gf`, animated `s` / `e` / `g.k` with one stop count; colour and
opacity stops as Lottie wants them), FoxPack (parity page), SVG import (read `linearGradient` /
`radialGradient` with `gradientTransform` and `href`, and their SMIL animations, instead of
flattening; this closes the roadmap item *better gradient import*).

**Draw view (`spreadEdit`):** a gradient edit at the playhead spreads like a colour (strings),
but per part: a changed stop colour or position, or a moved line end, is applied to that part in
every key with the same stop count; adding or removing a stop stays on the playhead's key and the
toast says so (as outlines with different point counts do).

**Gotchas to handle:** resize handles change the outline, not Scale, so `a` / `b` (in every key)
must be mapped by the same resize. Optimize: keys that change nothing go like other keys; layers
with different gradients are never merged. *Replace a colour everywhere* includes stop colours
in every key. *Make still* keeps the gradient at the playhead; the shape builder and combine
buttons keep the gradient of the shape they take their look from. Effects that animate `fill`
(colour pulses) leave a gradient fill alone; the Effects panel greys them out with a tooltip.
Stroke gradients come later.

Example `24-gradients.menagori.json` (a sky that goes from day to sunset: animated stops and
line), added to the parity list. Lesson: a short *Gradients* lesson (make one, aim it, key a
second look).

## Phase 4: text (built)

**Typing on the canvas.** Text tool click, or double-click a text layer with Select: an editor
(a `textarea` overlay matched to the layer's font, size, line height and transform) opens right
on the canvas. Enter adds a line, Esc or a click outside finishes. One undo step per editing
session (`beginGesture` when it opens). The Properties text field stays and shows the same text.
Update the Text tool hint and the README roadmap line.

**Text along a path.** Text section: *Along a path* with a layer picker (open or closed paths)
and *Start* (%, animatable, so text can run along the line). The path layer keeps drawing
unless you hide it. Renderers: `<textPath>` in `SceneSvg` and the animated SVG; per-letter
placement in the draw list (letter widths are already measured for Text reveal; check
`drawList.ts`). Lottie: Lottie has no text on a path, so export it as per-letter positions.

## Phase 5: eraser and mirror drawing (built)

**Eraser.** An **Erase** chip in the Pencil bar (and a pen's eraser end switches to it while that
end touches the tablet). *Size* in screen px (pressure makes it bigger); a circle under the
pointer shows it. It erases **everything under it, lines and filled shapes**:

- **Open lines** (no fill): the parts under the eraser go; a line cut in the middle becomes two
  layers (same look, same animation). Reuse the polish code that changes only the parts inside a
  region (`core/polish/targets.ts`), so untouched stretches keep their exact points and curves.
- **Filled shapes:** the swept area (the eraser's path outlined at its size, with
  `core/outlineStroke.ts`, round ends) is cut out of the shape with Cut away from
  `core/combine.ts` (Phase 2). The new edges get the shape's stroke, as in other editors. A
  shape erased in two becomes separate layers; a hole becomes a real hole; a shape erased
  completely is deleted. Only shapes the eraser touched change; their outline is rebuilt from
  lines and arcs like shape builder results (check that curves away from the cut keep their
  look within the builder's tolerance; if not, keep untouched segments as they were).
- Rectangles and ellipses become paths when erased. Text, groups as a whole, masks' own mask
  layers and locked or hidden layers are skipped.

The work is done once on pen-up (a live preview fades what will go while dragging, cheap: the
swept area drawn as a mask over the canvas), so the drag stays smooth on big drawings (rule 6:
measure on example 23). One undo step per stroke. Edits happen at the playhead like Extend /
Shorten: in Animate the outline gets a shape key; in Draw with *Whole animation*, `spreadShape`
spreads it when the point counts allow, otherwise it stays on the playhead's key and the toast
says so. Morphing shapes: erased at their key only.

Lessons and README call it *Erase* (not *Eraser tool*): *drag over anything to rub it out, lines
and shapes*.

**Mirror assistant (K).** A sixth assistant kind, **Mirror**: drag out the mirror line (or pick
*Around a centre* with a number of copies, 2–12). While it is shown, every Pencil, Pen and Shape
stroke also draws its mirrored copies. Unlike the other kinds, it does **not** take the active
slot, so it works together with a ruler (1–9 / 0 still pick the snapping assistant). At most
one mirror. A stroke whose ends both touch the line within the close distance is joined with
its copy into one path, so a half-heart becomes a heart. Otherwise copies are separate layers
next to the original. Drawn by `AssistantsLayer` with a dashed line, never exported.

Lessons: one step each in *Pencil and grid* (Erase) and *Drawing assistants* (Mirror).

## Phase 6: drawing area (a lasso that limits the drawing tools) (built)

Asked for after Phase 5. Like a selection in a paint program: draw an area once, and the drawing
tools only work inside it, so a stroke can't go over the edge.

**Where:** a tool of its own, **Drawing area (D)** (the owner's call: it is a kind of
assistant, but it works too differently to sit with them). Its bar: **Free hand | Polygon**,
*Outside* (protect the area instead: tools work everywhere except inside it), **On**, **Clear
area**.
- **Free hand:** drag a lasso; it closes by itself when you let go.
- **Polygon:** click corner points; click the first point, double-click or press Enter to close;
  Backspace removes the last point, Esc cancels.
- In both, Shift adds another piece to the area and Alt cuts a piece out of it (as the Polish
  lasso does), so an area can have several parts and holes.
- Drag the area to move it; with the Assistant tool, its points can be dragged like other
  assistants' dots.

**On the canvas:** marching ants round the area; outside it is dimmed a little while a drawing
tool is in use (only then, so it doesn't get in the way of anything else). Never exported.

**Model:** `project.drawArea = { add: Vec[][], sub: Vec[][], outside?: boolean, off?: boolean }`
on the artboard (the polish `Lasso` shape plus two flags), editor only like `assistants` and
`mirror`, saved with the project (added to `parseProject`).

**What it does to each tool** (pure functions in `core/drawArea.ts`, with tests; the clipping is
done once, when the stroke or shape is finished):
- **Pencil and Pen:** the finished line is cut at the area's edge and only the parts inside are
  kept (a stroke that leaves and comes back becomes several layers). Uses the same exact cutting
  as Erase (`piece`), so curves inside are untouched. While drawing, the preview is clipped to the
  area, so what you see is what you get. Continuing an existing drawing keeps the added stretch up
  to the edge.
- **Shapes and closed, filled drawings:** cut to the area (Keep overlap with the area), so a
  rectangle dragged half outside comes out as the part inside.
- **Erase:** only rubs out inside the area (the swept band is cut to it first).
- **Mirror together with an area:** the drawing is cut to the area first, then mirrored; the
  copies are not cut (recommended; see the questions below).
- Tools it does not affect in v1: Select, Point select, Extend / Shorten, Width, Polish (has its
  own lasso), Low-poly, Shape builder.

**Performance:** cutting happens on release only; the dimmed outside and the clipped preview are
an SVG clip path, so drawing stays as smooth as without an area.

Lessons: two steps at the end of *Drawing assistants* (draw an area, then draw across its edge);
a tip the first time an area is made.

Decided with the owner: a tool of its own; the other questions as recommended (cut filled shapes to the area, mirror copies not cut, *Outside* included, Pencil / Pen / Shapes / Erase obey it, before Repeat).

## Phase 7: repeat (built)

**Repeat…** in the layer right-click menu, right under Duplicate, and ⇧⌘D. A popover with a live
preview: **Grid** (columns, rows, gap), **Around a centre** (count, angle, turn the copies) or
**Along a path** (count, pick a path). Plus, on animated projects, **Delay each copy by** (s),
which gives the classic staggered animation in one step. *Apply* makes a group of ordinary
copies (each copy's keys shifted by its delay, `core/shift.ts`), so everything stays
keyframes. Not live after applying: undo and repeat again. Pure layout in `core/repeat.ts` with
tests.

## Phase 8: circle editor for arcs and rounded corners (built)

Asked for after Phase 7. Round parts of an outline are hard to change through points and handles.
Show each one as the circle it is part of, and let the circle be moved and resized; the outline
follows.

**What gets a circle** (on the selected path, at the playhead):
- every **arc**: a segment whose handles describe a circular arc (`core/arcEdit.ts`
  `segmentArc`; neighbouring arcs on the same circle are one, `arcRun`), as Lines & arcs,
  Simplify, the shape builder, circles and imported `A` commands make them;
- every **rounded corner**: a point with a `radius` (its fillet circle, touching both sides);
- every **sharp corner** gets a small circle of radius 0 at the corner, so it can be rounded by
  dragging (see below).

**Where:** in Point select (A), a **Circles** chip in its bar turns them on (remembered; a hint
says what they do). They are drawn over the path in their own overlay (`CircleEditOverlay`),
light and dashed, the one under the pointer stronger, with its radius shown.

**Handles on each circle:**
- **Move**: drag the circle (its middle or its dashed line). Its radius stays.
- **Resize**: drag the round knob on its rim (or its rim). Its centre stays where it can.
- Shift: radius in whole pixels and the move straight across, down or at 45°; ⌘/Ctrl: no
  snapping. The centre snaps to points, guides and the grid like other points.
- Double-click a corner's circle: back to a sharp corner (radius 0).

**How the outline follows:**
- **Rounded corner, resize:** sets the point's `radius` (clamped so it fits between its
  neighbours; it shows the largest that fits when it is clamped). Dragging out from a sharp
  corner's small circle rounds it.
- **Rounded corner, move:** the corner point moves so that its fillet circle ends up where it is
  dragged (the two sides turn round their other ends; the radius stays).
- **Arc, resize:** the arc stays tangent to the lines or curves it runs smoothly into: its ends
  slide along them as the circle grows or shrinks (a slot's round end grows the slot's width
  with it). An end that meets its neighbour at a corner stays where it is and the arc keeps its
  centre line instead.
- **Arc, move:** the arc moves as a whole; the segments next to it follow their joined ends (a
  straight line stretches and turns, a curve keeps its far handle), so nothing comes apart.
- Several arcs on one circle (a full circle made of arcs, a pill's two ends drawn as one circle
  each) move and resize together.
- Each drag is one undo step and edits the playhead like other point edits: a shape key when the
  outline is animated, spread by *Whole animation* in Draw when the point counts allow.

**Core** (pure, tested): `core/circleEdit.ts`: `circlesOf(shape)` (the arcs and corners with
their circles), `resizeCircle`, `moveCircle`, `roundCorner`, built on `arcEdit` (`arcCenter`,
`arcHandles`, `reshapeArcs`) so arcs stay exact arcs and export as they do now.

Lessons: a step in *Pen and points* (turn on Circles, drag a circle's knob); README and
[editor-ui.md](../editor-ui.md).

Decided with the owner: in Point select (A); only existing arcs and rounded corners; Extend / Shorten becomes a mode of Point select too; the other questions as recommended.

## Phase 9: blend, shadow and blur, slant (built)

**Blend** row in the Opacity section: Normal, Multiply, Screen, Overlay, Darken, Lighten, Colour
dodge, Colour burn, Difference (the set that canvas 2D, SVG `mix-blend-mode` and Lottie `bm`
share). Static.

**Shadow and blur** section (new, folded, *off*): *Blur* (px, animatable: focus pulls), *Shadow*
(colour, X, Y, softness; static in v1). New `PropName` `blur`. Renderers: canvas 2D `filter` /
`shadow*`, SVG filters (shared in `<defs>`), Lottie effects where they exist (Gaussian blur, drop
shadow) with an export-check note otherwise. FoxPack: the WebGL renderer needs a blur pass;
check the parity page before shipping, because this is the most expensive feature here
(rule 6: measure).

**Slant** row in Transform (degrees, animatable, around the pivot; new `PropName` `skew`). Every
matrix path gets it (draw list, `SceneSvg`, animated SVG, Lottie `sk`, FoxPack). SVG import
then reads skews instead of listing them as unsupported. On the canvas: ⌘-drag a side handle
slants.

## Phase 10: sweep

Every lesson's first step on a still and an animated project; README feature list, shortcuts
and examples table; Settings items for every new section and option; parity page for examples
24+; `npm run typecheck` and `npm test`; measure examples with many layers before and after
(gradients, blur).
