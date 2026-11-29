# Plan: big groups drawn as images

Status: steps 1–5 **built** (drawing previews on their own layer; group pictures; resize and
snapping on pictures; the layers outside an entered group; text).  Code: `ui/pictures.ts`, `GroupPicture` in
`ui/SceneSvg.tsx`, the picture settings from `Canvas.tsx` (`PictureCtx`), `screenBox` /
`measureFrame` / `startResize` for pictures. See also
[rendering-and-export.md](../rendering-and-export.md) → Performance notes.

## Why

With a few thousand paths the JavaScript per event is small now (see the measurements in
Performance notes); what is left is the browser rasterizing paths. Moving a big group re-rasters
all its paths every frame, and anything drawn over dense artwork re-rasters what is under it.
SVG content can't be put on GPU layers of its own, so the way to make a big group cheap is to
show it as one bitmap.

## What

1. **A big group becomes a picture.** A group with 50+ layers inside, that is
   - not entered (Enter group) and has nothing inside it selected,
   - still (`timeless` in `ui/SceneSvg.tsx`: no keys that move, no smear, no pouch),
   - free of text (an SVG shown as an image can't load web fonts; later: text as outlines,
     `core/textOutline.ts`) and of blend modes inside it (a picture blends as one),
   - drawn normally (not a ghost: onion skins, echoes, mask contents stay live),

   is drawn as one `<image>` inside its own `<g>` (the group keeps its `data-node-id`, transform,
   opacity, blur, shadow and blend, so selecting, moving, rotating and measuring the group work
   as now).
2. **How the picture is made.** The group is drawn live once; then its rendered children
   (`innerHTML`, with the mask filters it uses) go into an SVG blob, drawn into a canvas at the
   current zoom × device pixel ratio, saved as PNG (`toBlob`) and shown through a blob URL. A
   bitmap, not an SVG image: Chrome redraws SVG images from vectors, which is the cost we avoid.
   The live drawing is the same renderer, so the picture matches it exactly.
3. **When it goes live again.** Double-click (Enter group), selecting a layer inside it (Layers
   panel), a change to anything inside it, and while a tool that works on the layers inside is
   in use (Point select, Erase, Polish, Shape builder, Low-poly, Pose, Width, Extend). Going live
   doesn't have to be instant.
4. **Zoom.** The picture is stretched while zooming and redrawn sharp ~150 ms after the zoom
   stops (bitmaps are made at the zoom they are seen at).
5. **Inside a group (Enter group): everything else is two pictures.** The entered group's
   contents are one run in paint order, so everything drawn before it is one picture (under it)
   and everything after it another (over it), both shown faded as now. Not when a group around
   the entered one has opacity, a mask, blur or a blend mode (they act on inside and outside
   together); then the outside stays live.
6. **A switch** in Settings (on by default once it is solid), to compare and as a way out.

## Decisions (built)

- **Resize**: (b). While dragging, the selected elements get a temporary `transform` (no edits,
  no live layers); on letting go the attribute is restored, the groups are drawn live at once
  (`flushSync(() => forceLive(ids))`), the layers inside are measured and changed once (one
  undo step), and the picture is made again from the new layers.
- **Snapping** to a picture: its box (edges and centre); points inside only when it is live.
- **Box selection** (Select tool, drag on empty canvas) takes a picture as one thing: its box,
  resolved like a click (the group, or the outermost group around it). The walk builds the
  element map once and finds groups through a cached parent map (`parentMapOf` in
  `Canvas.tsx`, also used by `chainOf`), so it doesn't slow down with thousands of layers.
- **Measuring**: a picture has a margin for strokes, blur and shadows (`pictureMargin`), so its
  `<image>` carries the outlines' box in `data-picture-box`; `screenBox` and `measureFrame` use
  that box, so the selection frame and alignment are as tight as for the live group.
- **Pictures are kept by the group's children list**: moving or turning the group (a new group
  object, the same children) keeps its picture; a change inside makes a new one (drawn live once,
  then captured with `XMLSerializer`, then rasterized). Zooming re-rasterizes from the kept
  markup ~160 ms after it stops (when the scale differs by more than ~25%).
- **Sharp at every zoom**: a picture is reused only when it is at least as sharp as the screen
  needs (made at ≥ 97% and ≤ 200% of the current scale); otherwise a new one is made 160 ms
  after the zoom stops. When a sharp bitmap would be bigger than 8,192 px a side or 24 million
  pixels (`fitsAt`), the layers are drawn live instead (deep zoom: only a little of them is on
  screen); groups inside them can still be pictures. Earlier, bitmaps were capped and came out
  coarser than the screen (blocky edges at deep zoom).
- **Live**: the entered group and the groups around it, the groups around the selection
  (a selected group itself stays a picture), groups a gesture forces live, and everything while
  Point select, Extend, Erase, Width, Shape builder, Style, Low-poly, Pose, Polish (and polish
  tools) or Text is the tool. Double-click on a picture enters the group (drawn live at once) and
  selects the layer under the pointer.
- **Switch**: View menu → *Big groups as pictures (faster)* (`canvasPrefs.pictures`, on unless
  false).

- **Inside a group** (step 4): at each level of the tree, the layers before the group you are
  in (or the group around it) are one picture under it and the layers after it one over it
  (`NodeListView` with `ChainCtx`, keys `r:under:<id>` / `r:over:<id>`), shown at
  `OUTSIDE_FADE` (the same fade as `fadeCss`) without taking the pointer. Per level rather than
  two for the whole drawing: the groups around the entered one stay live, so their opacity,
  masks, blur and blend apply as before (no exception needed). Lists with masks stay live; a run
  must pass the same rules as a group (`pictureableRun`). Snapping doesn't see layers in these
  pictures (they had no fade-free hit area before either; their boxes are not snap targets).
- **Text** (step 5): installed fonts work in a picture as they are; the app's web font (Inter,
  loaded by `styles.css`) is fetched once from the same Google Fonts URL, turned into data URLs
  (Latin and Latin Extended) and embedded as `@font-face` in pictures whose markup uses it
  (`interFontCss` in `ui/pictures.ts`). Exact, unlike tracing outlines (`core/textOutline.ts`
  is an approximation). Offline (the fetch fails) no picture is made, so the layers stay live;
  it is tried again next time. Only blend modes inside keep a group live now.
- **A picture is made with everything inside it live** (`PictureCtx` with `on: false` while
  capturing): a picture inside a picture would be blank, since an SVG drawn as an image can't
  load other images (blob URLs).
- Pictures are kept by key (`getPicture` / `putPicture` in `ui/pictures.ts`), valid while their
  layers are the same objects; at most 150 are kept, older bitmaps are freed.

## Open questions

- **Resize.** Resizing changes the outline of every layer inside (`startResize` in
  `ui/transformHandles.ts`; it also measures each child's element at the start). Options:
  (a) the group goes live for a resize (slow on huge groups, but correct);
  (b) while dragging, stretch the picture, and change the layers inside once at the end;
  (c) resize big groups through the group's own scale (Scale field) instead of their outlines.
  Proposal: (b).
- **Snapping** to layers inside a picture: from the layer data instead of the DOM
  (`buildSnapper`), or only to the picture's box. Proposal: the picture's box (edges and
  centre), points only for live layers.
- **Clicking** a picture hits its whole box, also empty gaps between the paths (an `<image>` is
  hit as a rectangle). It selects the group, as a click on one of its paths does now.
- **Threshold**: 50 layers inside, or by area / path length? Start with 50.
- **Memory**: one bitmap per big group at screen size; dropped when the group goes live or is
  deleted (revoke the blob URL).

## Steps

1. ~~Drawing previews on their own layer~~ (done).
2. ~~Group pictures: eligibility, making the bitmap, swapping, going live; the switch~~ (done).
3. ~~Resize and snapping on pictures~~ (done).
4. ~~Inside a group: the layers outside as pictures~~ (done; per level, see Decisions).
5. ~~Text in pictures~~ (done: the web font is embedded instead of turning text into outlines; see Decisions).
