# Plan: Low-poly tool without guessing (Connect / Move)

Status: **All phases built** (2026-11-26). Phase 1: no automatic tidying, no
grow-by-click, *Tidy triangles* in the bar and *Tidy* for picked faces (next to *Make part*,
since the picks live in the overlay). Phase 2: Connect / Move, lines (triangle, knife, fill),
side dragging; see [low-poly.md](../low-poly.md) → The tool. Decided while building phase 2:
the pen button toggles the mode through the tool's own switch (like Extend ⇄ Shorten) instead
of flipping it while held; the fill limit applies to the way round that stays outside the mesh
(the other way can be shorter but would cover it); a knife's bigger half keeps the layer; two
outline sides that meet at a corner close the triangle between them; Alt-drag on a point moves
it in Connect mode too. The lesson was updated with phase 2 (Connect and Move steps), and so
was the README.
Phase 3: outlines are one shape, *Fill with triangles* (bar) and *Triangles* (picked faces), the
kernel check for clicks inside a face. Decided while building phase 3: colour sampling had to
change (`averageColor` fanned from the first corner, wrong for concave faces); FoxPack lighting
needed nothing (Newell's normal); a face whose ear clipping would drop a corner stays a polygon.
Phase 4 (docs, lesson, README) was done along with each phase.

## Why

The tool decides too much by itself, so building a mesh by hand feels random:

- **Delaunay over the whole mesh** runs after every added point, every removed point and when a
  dragged point is let go (`delaunay()` in `core/mesh.ts`, called from `addPoint`,
  `removeVertex`, `addOutline`, `meshFromOutline` and the drag's `up` in
  `ui/LowPolyOverlay.tsx`). Edges far from the click flip, and an edge you flipped with Alt is
  flipped back by the next click. *Keep my triangles* turns it off, but it is off by default
  and hard to find.
- **Growing picks an edge for you**: a click outside the mesh grows a triangle from the boundary
  edge whose *midpoint* is nearest (`growFrom`). Near a corner, two edges are about as near,
  and a few pixels decide.
- **Outlines are cut into triangles by ear clipping** (`triangulate`): the diagonals depend on
  the order of the points, then Delaunay reshuffles them.

The goal: **the mesh only changes where you point, in the way the preview shows.** Tidying is
something you ask for.

## Decided with the owner

- Connecting is done by **drawing a line**: from a point to a triangle's side makes the
  triangle; from point to point makes an edge.
- **A Connect / Move switch** in the tool's bar (option *b*). It decides what a drag from a
  point does: Connect draws a line from the point, Move drags the point. Nothing else depends
  on it.
- **Move mode drags sides too**: dragging a side moves both its ends together. Every face on
  them follows, and corners joined to other layers (parts) follow as well (`moveJoinedArt` for
  each end). Clicking a side without dragging still splits it. To place a new point on a side,
  click to add it, then drag it (two gestures instead of one).
- **No pending points**: every line ends on something that already exists, or makes its new
  corner at once.

## Proposed (check with the owner before building)

- **Connect is the default.** Pressing **L** again while the tool is on switches the mode
  (every letter key is already a tool). The tablet pen's upper button flips it while held, like
  Extend / Shorten (`PenUi.penUndo`).
- **Inside the mesh, a line is a knife** (as in Blender): it adds a point wherever it crosses
  an edge and splits each face it crosses along the line. No other edge changes. The halves can
  be quads or other polygons, and that is fine (faces already may have more than 3 corners:
  `mergeFlat` makes them, and `splitEdge` keeps them).
- **Outside the mesh, a line fills**: the new face is exactly what the line closes, never a
  guess.
- **Outlines stay one shape** (phase 3). **Fill with triangles** cuts a shape into triangles
  when you ask for it.
- *Keep my triangles* goes away. In its place, a **Tidy triangles** button runs Delaunay on the
  picked faces (Shift-click or lasso), or on the whole mesh when none are picked.

## Gestures

What gets hit, in this order: point (vertex) > side (edge) > inside a face > outside the mesh.
Line ends snap to points and sides within `HIT` (8 screen px). ⌘/Ctrl turns off snapping to the
reference image, as now.

| Press on | Let go on | Connect mode | Move mode |
|---|---|---|---|
| a point | (no drag) | a hinge pick, when faces are picked (as now) | the same |
| a point | another point | **an edge**: a knife cut inside the mesh, a fill outside | the point moves |
| a point | a side | **knife** to a new point on that side (inside); **triangle** from the point to the side's two ends (outside) | the point moves |
| a point | empty space | nothing, shown in red: "End on a point or a side" | the point moves |
| an outline side | empty space | **a triangle** on that side, its new corner where you let go | **the side moves** (both ends) |
| an outline side | a point / side | a knife from a new point on the side | the side moves |
| an inner side | anywhere | a knife from a new point on the side | the side moves |
| a side | (no drag) | the side splits (as now) | the same |
| inside a face | (drag or not) | a new point splits the face; the drag places it (as now) | the same |
| empty space | a side | **a triangle**: the new corner where you pressed, joined to the side's ends | a new outline starts |
| empty space | (no drag) | a new outline starts (or another mesh is picked, as now) | the same |

Kept as they are: Alt-click an edge to flip it, Backspace, Shift-click or lasso to pick faces,
Make part, Esc, Enter or a click on the first point to close an outline.

Removed: growing a triangle from a click just outside the mesh. *Press on a side and drag out*
does that, and you pick the side yourself.

**Preview while dragging**: the line in the accent colour, the point or side it will snap to
lit up, the faces it will make drawn dashed (`lp-preview`). When the line can't connect: a red
line and a few words by the pointer, for example:

- "End on a point or a side"
- "This crosses the outline: end it inside or outside"
- "These points are already joined"

## Core (`core/mesh.ts`, pure, tested)

- `type Anchor = { kind: 'vertex'; v: number } | { kind: 'edge'; a: number; b: number; t: number } | { kind: 'free'; p: MVec }`
- `anchorAt(mesh, p, tol): Anchor`: the hit order above. It reuses `nearestVertex`,
  `nearestEdge` and the 0.02–0.98 `t` limits from `addPoint`.
- `connect(mesh, from, to, tol): { mesh; how: 'triangle' | 'knife' | 'fill' | 'none'; reason?: string; faces: number[] }`.
  The preview calls the same function, so it always shows what the drop will do.
  - **triangle**: one end free or a vertex, the other an *outline* edge a–b, and the end on
    the outside of that edge (the side test in `growFrom`). The new triangle must cross no edge
    and contain no vertex: the same clash test as `growFrom`, moved into a helper
    `triangleFits`.
  - **knife**: the segment from → to lies inside the mesh. Walk the faces it crosses, add a
    vertex at each edge crossing (`splitEdge`, but with no fan into triangles: a new
    `insertOnEdge` keeps polygons as they are), then split each crossed face into two polygons
    along the cut. The half that holds the face's first corner keeps its `id`, fill and
    `auto`. The other gets the same fill and a new layer.
  - **fill** (vertex to vertex, outside): both are outline vertices, and the segment runs
    outside the mesh. The new face is the line plus the *shorter* outline chain between them.
    It is refused when the face would cross an edge, hold a vertex, or have more than 8
    corners ("Too far round: draw it in steps").
  - **none**: a line that is partly inside and partly outside, a free end with no edge,
    vertex to the same vertex, an edge that already exists.
- `delaunay(mesh, only?: Set<number>)`: flips only edges whose two faces are both in `only`.
  This is used for *Tidy triangles* on picked faces, for *Fill with triangles*, and to tidy
  the faces that refill the hole after `removeVertex`, so nothing outside the hole changes.
- `addPoint` loses `reach` and the grow case. It no longer runs Delaunay (`keep` goes away).
- `splitFace` on a polygon with more than 3 corners: allowed only when every corner can be seen
  from the point (star-shaped from p). Otherwise it is refused with "Cut this shape with a line
  first". Triangles and convex polygons always pass.

Tests (`core/mesh.test.ts`):

- connect point → outline side makes one triangle, and every other face is unchanged (compare
  verts and faces by id);
- side → free makes a triangle on that side;
- a knife across 3 triangles adds 2 vertices, ends with 6 faces, and every face's id is kept on
  one half;
- a knife from a vertex to the opposite side of a triangle splits it into two triangles;
- fill closes a notch (3 outline vertices) with one triangle, and a refused fill returns
  `how: 'none'` with a reason;
- a line partly outside is refused;
- addPoint and moveVertex never change faces away from the point (no global Delaunay);
- `delaunay(m, only)` leaves faces outside `only` alone;
- `splitFace` refuses a concave polygon that isn't star-shaped from p.

## UI

- `ui/Tools.tsx`, Low-poly bar: a two-button segment **Connect | Move** (same look as
  `PointMode`). Tooltips:
  - "Connect: drag from a point or a side to draw a line that joins them (press L to switch)"
  - "Move: drag points or sides to place them (press L to switch)"
  
  *Keep my triangles* is replaced by a **Tidy triangles** chip: "Evens out thin triangles. Runs
  on the picked faces, or on the whole mesh if none are picked".
- `toolOptions.lpMode: 'connect' | 'move'` (default `'connect'`). `lpKeep` is dropped: old saved
  options with it are ignored.
- `ui/LowPolyOverlay.tsx`: `onDown` chooses between a **line gesture** (Connect mode, pressing
  on a vertex or a side, or pressing outside and letting go on a side) and the existing point
  gesture. A plain click with no drag behaves the same in both modes. The line commits on
  pointer up through one `editMesh` call: one undo step, no `beginGesture` needed. Shift and
  Alt keep their current meaning in both modes. The drag's `up` no longer runs `delaunay`.
- Key **L** while the tool is on: toggle `lpMode`, and show a toast "Connect" / "Move" the
  first time it is used.
- Cursor: a small line glyph in Connect mode when over a point or a side.

## Phases

### Phase 1: Stop the reshuffling (small, ships alone)

- Stop running Delaunay by itself: in `addPoint` and on drag release. `removeVertex` tidies
  only the faces that refill its hole. Outlines tidy only their own new faces.
- Remove grow-by-click (a click outside starts an outline; Alt-click outside is no longer
  needed for that).
- *Keep my triangles* → **Tidy triangles** button, with `delaunay(m, only)`.
- Tests: no face away from the edit changes, for add, move and remove.

### Phase 2: Connect / Move and lines

- `Anchor`, `anchorAt`, `connect` (triangle, knife, fill), `insertOnEdge`, `triangleFits`, with
  tests.
- The mode switch, the L key and the pen button, the line gesture, the preview and the red
  refusals.
- Move mode: dragging a side moves both ends. In core, `moveEdge(mesh, a, b, delta)` with a
  test that only faces on a or b change.

### Phase 3: Outlines as one shape

- `meshFromOutline` / `addOutline` make one polygon face (no `triangulate`). The tool colours it
  from the reference as one face.
- **Fill with triangles** (chip, picked faces or all): `triangulate` plus
  `delaunay(m, only = new faces)`, then the picked colouring.
- The star-shaped check in `splitFace`.
- Check that polygons with more than 3 corners (often concave) work in:
  - `planPart` and joint caps (`clipConvex` clips a concave subject by a convex disc, which
    should be fine; test it);
  - `bakeBend` (fold warnings use face area, which works for polygons);
  - `averageColor`, `mergeFlat`, Recolour;
  - FoxPack heights and lighting, behind the flag: a polygon whose corners have different
    heights isn't flat. Either Generate heights runs Fill with triangles first, or lighting
    splits polygons into a fan. Decide while building.

### Phase 4: Docs, lesson, README

- `docs/low-poly.md`: the tool section (modes, gestures, no automatic tidying), core
  functions; `docs/editor-ui.md`: L toggles the mode; header comment of `LowPolyOverlay.tsx`.
- `src/learn/lessons.ts`, lesson `lowpoly`:
  - the outline step: "it becomes one shape: cut it with lines, or press **Fill with
    triangles**" (`done` still counts meshes);
  - a new step: "In **Connect**, drag from a corner to a side: a triangle joins them. Drag
    across the shape to cut it", with `done` at 2 or more new faces;
  - the drag step: "switch to **Move** (L) and drag a point";
  - replace mentions of the dashed grow preview.
  
  A tip the first time a line is refused: "Lines join points and sides: end on one."
- `README.md`: the Low-poly feature line and the shortcuts (L twice).
- `examples/13-low-poly-joints` must load and animate unchanged (meshes are just paths: nothing
  to migrate).

- **A fill has at most 8 corners.** A fill takes the shorter way round the outline between
  the two points. When the points are far apart along the outline, that way is still long, and
  the face would wrap round a big part of the figure, which is almost always a slip. Such a
  fill is refused: "Too far round: draw it in steps".
