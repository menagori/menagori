# Plan: big groups drawn as images

Status: **proposed** (nothing built yet). Step 1 (drawing previews on their own layer) is done;
see [rendering-and-export.md](../rendering-and-export.md) → Performance notes.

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
2. Group pictures: eligibility, making the bitmap, swapping, going live; the Settings switch.
3. Resize and snapping on pictures (per the answers above).
4. Inside a group: the two outside pictures.
5. Text as outlines in pictures (so groups with text qualify).
