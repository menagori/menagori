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
- Mesh edits are pure (`core/mesh.ts`): `addPoint` (split a face or edge, or grow a triangle from
  the nearest edge), `flip`, `delaunay`, `moveVertex`, `removeVertex`, `removeFace`, `mergeFlat`,
  `meshFromOutline` / `addOutline` (ear-clipping `triangulate`). Faces keep their layer id while
  they survive an edit, so colours and animation stay with them.
- Colours from the reference (`core/lowPolyColor.ts`, pixels via `ui/lowPolyRef.ts`):
  `averageColor` under a face, `palette` (k-means), `edgeMap` (Sobel per RGB channel) and
  `snapToEdge` for placing points on edges. `autoFill` marks fills the tool may still recolour.

## The tool (`ui/LowPolyOverlay.tsx`, key L)

Click empty canvas to start an outline; click in a face or on an edge to split; click just
outside to grow a triangle; drag points (joined faces follow); Alt-click an edge to flip;
Backspace removes the point or face under the pointer; Shift-click or lasso faces, then **Make
part**; ⌘/Ctrl places without edge snapping. A dashed preview shows what a click would do.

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

Example: `examples/13-low-poly-joints.velori.json`. Lessons: `lowpoly`, `joints`, `rigging`.
