# Low-poly tool, parts and bends

Building low-poly jointed figures over a reference image, and animating their parts. Update this
file when the Low-poly tool, meshes, parts, bends or heights change.
(Index: [CLAUDE.md](../CLAUDE.md).)

**Target:** make low-poly art and figures by hand over a reference picture (no automatic
image-to-mesh), with joints that stay together when animated.

## Model

- A **mesh** is a group of polygon paths (faces) whose corners coincide. It is not stored: it is
  read from the group's paths each time (`core/meshGroup.ts`: `readMesh` / `writeMesh` at a
  moment, through `insideMatrix`), so hand-made or edited meshes work the same. Corners on the
  same spot are one vertex.
- Mesh edits are pure (`core/mesh.ts`): `addPoint` (split a face or edge; outside the mesh it
  does nothing), `flip`, `delaunay(mesh, only?)`, `moveVertex`, `removeVertex`, `removeFace`,
  `mergeFlat`, `meshFromOutline` / `addOutline` (an outline is **one face**, as drawn),
  `fillWithTriangles` (faces with more than 3 corners → ear-clipping `triangulate`, then tidied
  within each face only, so drawn sides stay; a face whose triangles would drop a corner is
  left alone, to avoid a crack next door). Faces keep their layer id while they survive an
  edit, so colours and animation stay with them.
- Faces may have any number of corners and be concave. `addPoint` inside one fans triangles
  from the point only when every corner can be seen from it (`seesAll`, the point is in the
  face's kernel); otherwise it returns `blocked` and the tool says to cut the face first. The
  rest copes with polygons: `averageColor` tests pixels with an even-odd inside test (not a
  fan, which miscounts concave faces), `planPart` / `clipConvex` clip any subject by the convex
  disc, bend works on areas, and FoxPack lighting takes a face's normal with Newell's method
  (a face whose corners have different heights gets the average normal).
- **Nothing is tidied by itself** (invariant): an edit changes only the faces at the point you
  edit. `delaunay` runs over the whole mesh only from *Tidy triangles*. With `only` (face
  indices) it flips only edges between two of those faces: *Tidy* on picked faces, the faces
  refilling the hole after `removeVertex`, the new faces of `addOutline`. A flip keeps both
  faces at their index, so `only` stays valid while it runs.
- Colours from the reference (`core/lowPolyColor.ts`, pixels via `ui/lowPolyRef.ts`):
  `averageColor` under a face, `palette` (k-means), `edgeMap` (Sobel per RGB channel) and
  `snapToEdge` for placing points on edges. `autoFill` marks fills the tool may still recolour.

## The tool (`ui/LowPolyOverlay.tsx`, key L)

Click empty canvas (or outside the mesh) to start an outline; it becomes one shape, its
corners joined to the mesh's where they meet. **Fill with triangles** (bar: every face; next to
*Make part*: **Triangles** for picked faces) cuts shapes into triangles when you ask. Click in a
face or on an edge to split it (hold inside a face to place the point).
Alt-click an edge to flip it; Backspace removes the point or face under the pointer; Shift-click
or lasso faces, then **Make part** or **Tidy** (just those faces); ⌘/Ctrl places without edge
snapping. **Tidy triangles** in the bar evens out the whole mesh. A dashed preview shows what a
click would do.

**Connect / Move** (`toolOptions.lpMode`, default connect; **L** again, the bar's switch or the
pen's *tool's own switch* flips it, `toggleLowPolyMode`) decides only what a drag from a point or
a side does:

- **Connect**: a line (`lineGesture`). Its ends are `Anchor`s (`anchorAt`: point, else side, else
  free) and `connect(mesh, from, to)` says what letting go does; the preview calls the same
  function, so it always matches. Inside the mesh a line is a **knife** (a point where it
  crosses each side, `insertOnEdge`, then each face it runs through split in two; the bigger
  half keeps the layer). Outside, a free spot or a point joined to an outline side is a
  **triangle**, two sides meeting at a corner close the triangle between them, and two outline
  points **fill** the gap: the way round the outline that stays outside the mesh
  (`fitsOutside`), at most `FILL_MAX` (8) corners. Lines partly inside and partly outside, or
  ending nowhere, are refused with a reason (red line, the reason by the pointer, a toast on
  letting go). Pressing outside the mesh and letting go without a drag starts an outline.
- **Move**: drag a point (`pointGesture`, as before) or a side (`sideGesture`, `moveEdge`, both
  ends; joined corners of other layers follow through `moveJoinedArt`). A click on a side still
  splits it.

Alt-drag on a point moves it in either mode. A click without a drag does the same in both modes.
Faces may end up with more than 3 corners (a knife through a triangle leaves a quad, a fill can
be any polygon up to 8 corners); the outline walk for fills follows outline neighbours either
way round, because faces don't all run the same direction (flips can turn them).
Why it works this way: [plans/low-poly-connect.md](plans/low-poly-connect.md).

## Parts and joint caps (`core/meshParts.ts`, `meshGroup.makePart`)

`planPart` finds the corners a picked set of faces shares with the body, the hinge (pivot) and a
**joint cap**: the part's own faces clipped to a disc round the hinge (`clipConvex`), in the
body's colour, drawn behind the part to hide the gap a turn opens (`meshRole: 'cap'`).

## Bend (`core/bend.ts`, Properties → Bend)

Instead of turning as one piece, a part can bend: shared corners stay, the rest turns gradually
(`bendWeight`: smoothstep over distance from the joint, full turn from `zone` away), pivoting at
the inner end of the joint (`bendPivot`). SVG has no skinning, so `bakeBend` writes outline
keys on the part's faces, with in-between keys at most every 10° so long bends follow an arc;
it returns the smallest face-area ratio, used to warn when coarse meshes fold. A bent part's
triangles are set by the bend: mesh editing is refused until the bend is cleared.

## Heights for lighting (`core/heights.ts`, Properties → Heights)

Only shown with FoxPack's feature flag on (`src/features.ts`): heights are only for FoxPack's lighting.

Points can carry a height (`PathPoint.z`): generated rolling hills (`generateHeights`, joined
corners get the same height), set by hand (`setHeights`) or cleared. FoxPack's lighting shades
faces by how they turn towards the scene light ([foxpack.md](foxpack.md), `foxpack/lighting.ts`).

Example: `examples/13-low-poly-joints.menagori.json`. Lessons: `lowpoly`, `joints`, `rigging`.
