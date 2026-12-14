# Plan: paths of several parts (any SVG)

Most SVGs drawn elsewhere (icons, Inkscape and Illustrator drawings) are paths of several parts:
pieces side by side, holes, or both, in one `<path d>`. menagori keeps them as path data
(`geom.d`) because a points layer (`geom.points`) holds one outline. Until this plan they could
not be resized, and the shape builder read them as one outline (the browser's
`getPointAtLength` walking every part in a row), which joined the parts with stray lines and
gave odd or very slow results.

## Levels

1. **Transform as a whole** (done). `transformGeometry` moves every point and handle of every
   part (`transformD` in `core/transformGeom.ts`), base and animated *Outline* keys
   (`tracks.pathData`), so resize handles, Turn, Flip and the Mirror work. Open parts stay open.
2. **Tools take every part** (in progress).
   - Shape builder and the combine buttons (done): `core/shapeBuilder.ts` on the
     [path-bool](https://github.com/r-flash/PathBool.js) library. Shapes go in as path data,
     every part and hole; regions and results are real curves (no polygon and no refit), so a
     rectangle joined with a circle keeps its round side exactly. See
     [editor-ui](../editor-ui.md) → Combine and Grow / shrink.
   - **Separate parts** (done): right-click menu; one layer per piece, holes stay with their
     piece, a piece of one part becomes points (`splitPieces`). The way to point-edit an icon.
   - **Grow / shrink** (done, on polygons): every part grows, holes shrink, results are joined
     (`offsetParts` in `core/combine.ts`).
   - Still on the polygon arrangement (`core/arrangement.ts`): Erase, the drawing area, bridges,
     Grow / shrink. Candidates for path-bool next: Erase (difference by the eraser's outline)
     and the drawing area (intersection); bridges and Grow / shrink need lines and offsets,
     which path-bool doesn't do.
   - Polish scripts already take parts (`core/polish/compound.ts`).
3. **Edit and animate the points of every part** (not started, large). A points layer with
   several parts (`geom.parts`?) touches point select, shape keys and morphs, interpolation,
   the draw list, SceneSvg, the animated SVG, Lottie and FoxPack. Wait until it is needed:
   Separate parts covers most cases.

## Decisions

- path-bool **pinned exactly** (`1.0.4`): which inputs cover a face is read from its internal
  face flags (not public API); `shapeBuilder.test.ts` checks them. It adds about 41 kB
  (14 kB gzipped) to the menagori bundle.
- Every input part is closed for the builder (a filled part closes by itself). Open outlines
  take part only when filled (`takesPart` in `ui/builder.ts`): Pencil drawings with a fill have
  no Z, and leaving them out made the builder and Join refuse them.
- Results: holes run against their outsides (`evenOddAsNonzero`), because every renderer fills
  by the nonzero rule.
- Width / Height in Properties stay off for path data (animated size goes through
  `drawnGeom` in every renderer); resize handles cover the static case.

## Import gaps (separate from this plan)

Skipped by `core/importSvg.ts`: `<use>` / `<symbol>` (small: copy in place), `clipPath`
(medium: onto masks), `<image>`, patterns, filters (no layer for them).
