# Keyfox

A friendly, no-code animation editor for SVG. Import artwork, add keyframes or one-click effects on a timeline, and play it back. Everything runs in your browser.

> **Status: 0.14 (drawing tools, full timeline, effects, text, export, morphing, shape builder, resize/rotate handles, rulers/guides/snapping, reference images, motion paths, masks, onion skin, graph editor, stroke styles, width tool, WebP/APNG/sprite/transparent video export, lessons).** See the roadmap below.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install     # once
npm run dev     # opens Keyfox in your browser
```

Works best in Chrome or Edge.

## What works today

- **Sample project:** a fox logo intro loads on first start, so you can press play right away.
- **Import SVG:** paths, rectangles, circles, ellipses, lines, polygons, text and groups, with stroke ends, corners and dashes. Drawings that fit the artboard keep their size; bigger ones are scaled to fit. Gradients, images and `<use>` are skipped for now, and Keyfox tells you which.
- **Import animated SVG:** the animation comes in as keyframes you can edit: CSS `@keyframes` (read through the browser, so any way of writing them works) and SMIL (`<animate>`, `<animateTransform>`, `<animateMotion>`, `<set>`). Moves, turns and scales (around their transform origin), opacity, fill and stroke colours, stroke width, fill opacity, dash offset and Keyfox-style draw-on, morphing path data (blended point by point, as SVG does), sizes of rectangles and circles (as Width / Height, growing around the right pivot) and motion along a path (with its curves and turning along it) are all read, with their easing, delays, repeats and *alternate*. Loops that run forever are repeated to fill the project; when they have different lengths the project becomes a length they all fit into whole times (1 s, 1.5 s and 2 s loops → 6 s), so the result loops seamlessly. The project gets longer if the animation needs it. Masks come in as Keyfox masks (a mask layer next to the masked one, in a group; inverted masks too). Paths with several parts that animate keep their path data as **Outline** keyframes: they play, blend where the parts match and export again, but can't be edited as points. Letter-by-letter text reveals come back as Text reveal (typewriter or fade). What can't be brought in exactly (stretching or skewing, colours animated on a group, event-started animations, masks with grey parts) is listed when you import. Keyfox's own animated SVG exports come back as they were: every example, checked frame by frame (the light draw-on and the fading subtitle within a few anti-aliased pixels).
- **Layers:** select, rename (double-click), hide, fold groups, delete (⌫). **Reorder** by dragging rows in the panel (a line shows where they land; drop on the middle of a group to put them inside it), with the four arrow buttons above the list, or with ⌘] / ⌘[ (forward / backward) and ⇧⌘] / ⇧⌘[ (front / back). The top row is the front-most layer. **Group** the selected layers with ⌘G or the group button (they must be in the same group or all at the top level); **ungroup** with ⇧⌘G. A group that was only moved can be ungrouped; one that is rotated, scaled, faded, animated, masked or has effects is kept, because its layers would look different without it. ⌘X cuts layers. **Clicking** a layer on the canvas selects its outermost group; **double-click** goes one level inside, and while something inside a group is selected, clicks pick its neighbours in that group directly. **Lock** a layer with the padlock on its row (or ⌘L): it cannot be clicked, boxed or moved on the canvas until unlocked. **Flip** the selection with ⇧H (left-right) and ⇧V (up-down). **Right-click** a layer on the canvas or in the panel for a menu with all of these.
- **Zoom and pan:** pinch or ⌘ + scroll to zoom at the pointer; scroll, Space + drag or middle-mouse drag to pan. ⌘+ / ⌘− zoom, ⌘0 fits the artboard, ⌘1 is 100%. The zoom badge in the corner has − / + and a menu.
- **Canvas:** click to select, Shift-click to select several, or drag a **selection box** on empty canvas: every layer it touches is selected (Shift adds to the selection; with Point select the box selects points of the selected path). Then drag to move (Shift locks the direction). Dragging anywhere inside the selection frame moves the selection, so hidden mask layers and layers behind others can be moved too; a click there without dragging selects what is under the pointer. Smart guides snap to the artboard and other layers while you drag (hold ⌘/Ctrl to turn snapping off).
- **Resize and rotate:** the square handles around a selection resize the outline itself (Scale stays 100%, stroke width and corner radii keep their size). Shift keeps proportions, Alt resizes from the centre; several layers resize together. The round knob rotates (Shift: 15° steps): one layer turns around its pivot, several turn around their common centre. A rotated layer gets a rotated frame. Animated outlines and rotation get keyed like any other change.
- **Motion paths:** keying X also keys Y (and the other way round), and moving an animated layer keys both, so position keyframes line up into a path. With the Select tool, the selected layer's route shows as a dotted line with a ◆ at every position keyframe: drag a ◆ to move that keyframe, Alt-drag it to pull out curve handles, drag the handles to bend the curve (Alt-drag a handle for a corner), double-click a ◆ to smooth or straighten it, click it to jump to its time. Speed along a curve follows the keyframe's easing, measured along the curve so it does not rush through bends. **Motion path** in Properties has **Auto-orient** (the layer turns to face where it is going, on top of its own rotation), **Smooth curve** and **Straight lines**. Curves and auto-orient export to every format; in animated SVG they are written as one keyframe per frame.
- **Width and height** (Properties → Shape, for rectangles, ellipses and paths): animatable like everything else, and the simple way to grow a shape, much simpler than a morph. The size changes around the **pivot**: put the pivot on the left edge and a bar grows to the right (a progress bar), leave it in the middle and it grows both ways. Unlike Scale, corner radii and the stroke stay as they are, so a rounded bar stays a rounded bar. A size of 0 is fine (the outline is kept, so it can grow back). The animated SVG animates the shape's own geometry (SMIL on `width` / `x`, `rx` / `cx`, or the path data), a few hundred bytes. A shape is either size-animated or morphed, not both, and while its size is animated its points can't be edited with Point select.
- **Stroke styles** (Appearance → Stroke style, for shapes and paths): dashes (solid, dashed, dotted, dash-dot, or a custom pattern like `12 4 2 4`), line ends (flat, round, square), corners (sharp, round, bevel), and position (inside, centred, outside; inside/outside need a closed shape). **Dash offset** is animatable: key it and change it later for marching ants or flowing lines. While **Draw** is below 100% the dash style waits (Draw uses the dash pattern itself). Everything exports as it looks; inside/outside strokes are written as a doubled stroke masked to the shape.
- **Width tool (W):** make a stroke thicker or thinner along its length. Hover a line to see its width there; drag away from it to set the width at that spot (the ends keep the normal width, the line tapers smoothly between width points). Drag a ◆ along the line to move a width point, double-click it to remove it. The options bar has ready-made profiles: uniform, taper both ends, taper the start, taper the end, bulge, pinch. Works on paths, lines and shapes; **Draw** still works with it, round line ends stay round. Exported as a filled outline (SVG has no variable-width strokes), so it looks the same everywhere; if stroke width, Draw or the shape animates, animated SVG redraws the outline every frame. While the width varies, dashes and inside/outside are not used. Width profiles are not animated yet.
- **Graph editor:** switch the timeline from **Bars** to **Curves** (or press G) to see the selected layer's animated numbers as curves. Tick properties on and off on the left; **Fit each** stretches every curve to the full height, unticked they share one value scale with labels. Drag a keyframe up/down to change its value and sideways to change its time (snaps to frames; hold Shift after you start for one direction; X and Y keys at the same moment move together). Click a keyframe to show the easing handles of its segments and drag them: the easing becomes a custom curve (also editable in Properties). Click the background to move the playhead.
- **Masks:** a layer (or group) can show only inside another layer of the same group, or, inverted, only outside it. Select two layers and press **Use the front layer as a mask**, or pick the mask under **Mask** in Properties. The mask layer is not drawn itself (tagged *mask* in Layers, dashed outline while selected); move, resize, morph or animate it for wipes and reveals, and its opacity makes soft masks. Masks export to every format (SVG `<mask>`).
- **Onion skin:** **Onion** in the timeline (or O) shows faint orange copies of earlier moments and blue copies of later ones under the current frame. How many copies and how many frames apart is in the View menu. Never exported.
- **Rulers, guides, grid:** the View button (bottom right of the canvas) turns on rulers (⇧R) and a grid (⌘', size adjustable; shared with the pencil grid). Drag from a ruler to make a guide; drag guides to move them (Shift: on the grid), drag one back onto its ruler or double-click it to remove it. Guides are saved in the project.
- **Snapping:** moving, resizing, drawing shapes, pen points and editing points snap to guides, the grid, the artboard and other layers' edges, centres and points; a pink line shows what snapped. Each kind can be switched off in View; hold ⌘/Ctrl while dragging to snap nothing.
- **Reference images:** add PNG/JPG/WebP images to trace or time against (Project properties → Reference images → Add image, or drop the file on the canvas). They are locked at 50% opacity by default, can be hidden and put behind or in front of the layers. To move or resize one, unlock it: with the Select tool drag it to move it, and drag its corner handles to resize (proportions kept; Shift resizes freely, Alt from the centre). The Size % field resizes it too. They are saved inside the project file but never exported. Large images are scaled down to 2400 px.
- **Duplicate, copy, paste:** ⌘D duplicates the selected layers with their animation and effects. ⌘C / ⌘V copy and paste layers, also into another project or another Keyfox tab (keyframes still copy the same way when keyframes are selected).
- **Drawing tools:**
  - **Shapes (R):** rectangle, ellipse, polygon, star, line and arrow. Shift keeps equal sides or 45° angles, Alt draws from the centre. Rectangles, polygons and stars get a corner radius. The last one in the row is the **Keyfox logo**: it comes as a group of five layers (two ears, the head, two eyes), so each part can be coloured and animated on its own; Shift keeps its proportions.
  - **Pen (P):** click for rounded corner points (set the radius in the options bar), drag for Bézier handles, click the first point to close, Enter to finish. On the selected path: click one of its ends to **continue** it (click its other end to close it), click a line to **add a point**, click a point to **remove** it. A label at the pointer says which will happen; hold Alt to start a separate path.
  - **Pencil (N):** draw freehand. It becomes smooth curves or points with radius (your choice), with a smoothing slider. Or pick **Lines & arcs**: every stroke becomes straight lines and circular arcs only, at any angle, like drawing assistants found from the stroke itself. Sharp turns become corners, a lap becomes a circle and a rough square a clean one. It follows a few rules: almost horizontal or vertical lines become exactly so; two arcs bending the same way become one arc (opposite ways stay, as an S); and a line running into an arc is its tangent, so an arc between two parallel lines is a half circle exactly as wide as the gap. Also, the **Tidiness** slider sets how far the result may stray from what you drew, and you see the result while drawing. Turn on **Grid** for regular shapes: points snap to the grid (size adjustable), lines go only horizontal, vertical or at 45°/135°, with a live preview and guide lines while you draw. In “points with radius” mode the corners are rounded. While drawing (button held): **Space** places a point where the pencil is, **⌫** removes the last point, **Esc** cancels the stroke. A drawing stays open for editing (it stays selected, its ends are marked) until you press **Done** or Enter/Esc: a stroke that starts at one of its ends **continues** it (ending on the other end closes it; pressure and width profiles carry on), and a stroke that starts anywhere else on it **redraws that part** — ending back on the drawing replaces the stretch in between (on a closed shape, the side your stroke runs along), ending off it replaces everything from there to the end you headed for. A stroke that ends where it started is closed, like clicking the first point with the Pen, and **Close path** joins the ends of an open drawing. Labels at the pointer say what will happen. Hold Alt to start a separate drawing.
  - **Assistant (K):** drawing assistants, like Krita's. Drag to place an **infinite ruler** through two points, or pick **Circle** and drag from a centre outwards. A Pencil stroke that starts near one follows it exactly: a ruler gives one perfectly straight line, a circle an exact arc, or a whole circle if you go all the way round. In one stroke you can switch: move the pen away from the assistant and it lets go (you draw freely from there); run along another one for a moment and the stroke picks it up; turning from one onto another where they cross makes a clean corner exactly at the crossing. Hold ⌘/Ctrl to draw freely for as long as you hold it. Pen points and shape corners snap to them too. Drag the dots to adjust, drag the line to move it, Backspace deletes the selected one. **Snap drawing** and **Show** turn them off; they are saved in the project and never exported.
  - **Point select (A):** move points (hold Shift while dragging to move only horizontally or vertically; Shift on a handle keeps it at 45° steps), Shift-click several, set their radius, Alt-drag for Bézier handles, double-click a point to switch corner ⇄ smooth, double-click a line to add a point, ⌫ to delete points. **Arcs stay arcs:** a segment that is a circular arc (from Lines & arcs, Simplify, the shape builder, circles, or an imported SVG's `A` commands) stays round when you move its points: an end that joins a line or curve smoothly stays tangent to it, otherwise the arc keeps its bend, and arcs on one circle move as one (dragging a point inside them keeps one arc through it). Hold ⌘/Ctrl while dragging to move points freely, as plain curves. **Drag a segment** to bend it: a line or arc becomes a circular arc through the pointer, snapping to straight and to tangent with its neighbours (so a half circle between two parallel sides is one drag), with its centre and radius shown; a free curve bends by its handles. Hover a segment to see what it is (line, arc with its radius, or curve). Arrow keys move the selected points (Shift: 10 px). **Simplify to lines & arcs** (also *Simplify* in Properties → Shape) rebuilds the selected paths from straight lines and circular arcs only, with the same rules as the Pencil's Lines & arcs: sharp corners stay, wobbly stretches become clean lines and arcs, and extra points go. **Tidiness** sets how far the result may stray; it works on several selected layers and on groups, and is one undo step. **Cut at point** opens a closed path at the selected point, or splits an open path into two layers there. **Join paths** (⌘J or the right-click menu) makes one path of two selected open paths, connecting their nearest ends. **Outline stroke** (Properties → Shape, or the right-click menu) turns a stroke into a filled, editable shape as it looks at the playhead, with its width, width profile, line ends and corners; dashes are not kept. Imported rectangles and simple paths become editable automatically.
- **Align:** six align buttons plus distribute, to the artboard or the selection.
- **Shape builder (M):** select two or more overlapping shapes, press M, and the overlaps become regions. Drag across regions to join them into one shape, Alt-drag to remove them, click one to split it off. The rest stays with the shape that was on top. (Results are new, still shapes, rebuilt from straight lines and arcs: straight sides stay straight, round parts become real arcs and corners stay sharp, so a rectangle merged with a circle has a handful of points.)
- **Morphing:** select two shapes (the one that changes first, then its target) and press **Morph** in Properties: the first turns into the second over the time you set, colour included, and the target is hidden. Or key the outline with the ◇ next to **Shape**, move the playhead and change points with Point select: a shape keyframe is added. Any point counts work; if a morph twists, select a shape keyframe and move its **Start point** with ◀ ▶.
- **Morph pins:** to choose which points meet, pick a point with Point select (A) and give it a letter under **Morph pin** in the options bar (a small badge appears). Give the matching point on the other shape the same letter. Pinned points travel to their partners, and the stretches between pins are matched separately. Pins set before **Morph** carry over; on an existing morph, put the playhead on a shape keyframe to change them. The Shape panel says whether the pins match; if a letter is missing or the order differs, Keyfox falls back to automatic matching. Morphs export to animated SVG (no scripts, also in `<img>`), video, GIF and PNG.
- **Properties:** position, rotation, scale, opacity, fill, fill opacity, stroke, stroke width, **draw** (how much of the outline is drawn) and **text reveal**. Drag a field's label sideways to scrub the value.
- **Keyframes:** click the ◇ next to a property to key it at the playhead. Once a property is animated, changing it adds or updates a keyframe automatically.
- **Timeline:** play/pause, loop, scrub, seconds/frames toggle, zoom. Expand a layer to see its keyframes, drag them to retime, click one to set its easing (linear, ease in/out, overshoot, hold). Drag a layer's bar to move its whole animation, a group's dashed bar to move everything inside it, or the line between keyframes to move one property. Shift-click keyframes or drag a box on empty track space to select several, then drag any of them to move them all, set their easing together, or delete them.
- **Text tool (T):** click to add text, type it in Properties; font, size, weight, spacing and alignment. Double-click a text to edit it.
- **Effect library** (hover any effect to preview it):
  - *Entrances:* Fade in, Slide up/down/left/right, Zoom in, Pop, Spin in, Draw on, Fill reveal
  - *Exits:* Fade out, Zoom out, Slide out
  - *Emphasis:* Pulse, Shake, Bounce
  - *Loops* (repeat to the end): Wiggle, Float, Spin, Breathe, Blink
  - *Text:* Typewriter, Letters fade in
- **Stagger:** select several layers, set a stagger time and order (left → right, top → bottom, or layer order), and one click gives each layer the effect a little later than the previous. Draw on and Fill reveal on a group go onto every shape inside, staggered.
- **Effects** start at the playhead and show up as a **bar** on the layer's timeline row (overlapping effects stack on separate lanes). Drag a bar to move the effect, drag its edges to make it faster or slower, click it to select it, ⌫ to remove it. The **Applied effects** list in Properties shows them too. Underneath they are ordinary keyframes you can still edit one by one.
- **Easing curve editor:** select one or more keyframes (or an effect) and drag the two handles to make a custom curve; go above the top line for overshoot.
- **Snapping:** timeline drags snap to the playhead and other keyframes (pink line). Toggle with the Snap button, or hold Alt while dragging.
- **Copy / paste keyframes:** ⌘C, then ⌘V pastes at the playhead onto the selected layer.
- **Export (⌘E):**
  - **Animated SVG:** one small file, pure CSS (no scripts), plays in any browser, even inside an `<img>` tag. Loop or play once, optional transparent background. The dialog shows the file size (and gzipped, as web servers usually send it). Identical animations are written once and shared, moves, turns and scales that share their timing go into one animation, and path data uses only the decimals the artboard needs (**Precision: Auto**, far below a pixel even zoomed in 4×; **High** keeps three). **Optimize** makes the safe changes that leave the animation looking the same, as one undo step, and lists them: keyframes that change nothing (a value held between equal keys, keys on a straight line with linear easing), properties that hold one value (become plain values), motion path curves that are really straight (no longer written frame by frame), layers that are never visible (fully transparent, no fill and no stroke: hidden, so they are not exported; mask layers are left alone), empty groups, and path points that add nothing (duplicates, points on straight lines, tiny handles; on a morph only those that can go from every keyframe). Below it, **Where the bytes go** lists the biggest layers (click one to select it), and **Suggestions** lists changes that need your say, each with what it saves and **Apply** / **Select** / **Ignore** (or **Apply all**; every apply is one undo step): a variable-width stroke drawn on frame by frame → **light draw-on** (the finished stroke revealed through a moving mask: a fraction of the size, the tip is round while it draws; also a checkbox under the stroke settings), a rectangle morph that only resizes → **Width / Height** keyframes (the pivot moves to where it grows from), a path with many points → **Simplify** (within 1 px), and Width and Height keyed at different times → **line up keyframes**. **Checked, not trusted:** after Optimize, Keyfox compares the animation before and after, frame by frame (every keyframe, the middle of each stretch between keyframes, and an even spread; anti-aliased edge pixels that moved by a hair don't count), and says *Looks the same (44 frames checked)*, or where it differs. Each suggestion has **Preview**, which does the same comparison before you apply it and shows the frame that changes most: before, after, and the changed pixels in red, with **Show at …** to jump there. Curved motion paths and turning along a path are written as one native SVG motion path (`<animateMotion>`) instead of a move per frame, and outlines that change every frame keep only the frames that differ. Neighbouring layers painted the same way (same fill, stroke and style, fully opaque, no masks) are written as one path, with their position, turn and scale worked into the outline; layers with exactly the same animation and pivot share it the same way. Overlapping fills stay filled (every outline goes the same way round); layers with both fill and stroke only merge when they don't overlap, so no stroke ends up under a different fill. A merge is only kept when it is clearly smaller (a generated confetti scene: 141 shapes → 26 paths, 45 → 23 KB). Your layers are not changed.
  - **MP4** (H.264) and **WebM** (VP9) video, encoded in the browser faster than real time. **WebM can be transparent** (plays with transparency in Chrome, Edge and Firefox; Safari shows black). Videos can be seeked.
  - **Animated WebP** (full colour, transparency, quality slider up to lossless) and **Animated PNG / APNG** (full quality, transparency, big files): both loop or play once.
  - **GIF** (looping), **PNG** of the frame at the playhead, **PNG sequence** as a .zip.
  - **Sprite sheet:** every frame on one PNG in a grid (columns automatic or set), plus a JSON file with each frame's rectangle and time, zipped together.
  - **Size:** 0.5×–4× or any custom width (height follows); for animated SVG it sets the display size. **Transparent background** for SVG, PNG, PNG sequence, WebM, WebP, APNG and sprite sheets. An export check warns about things like fonts that viewers may not have.
- **Projects:** every project autosaves in the browser. **Projects** (top bar) shows them all with a picture, size and when they were last changed: open, duplicate or delete them, or start a new one. **New** keeps the current project in the list. The open project is remembered across reloads.
- **Artboard** (click an empty spot to see project settings): size presets (HD, square, 4:5 portrait, story, social card, icon, banner…) or any width × height, ⇄ Rotate to swap them, *Keep content centred* (otherwise content stays put from the top-left), frame rate, and background colour.
- **Undo/redo** for every change, and **project files** (`.keyfox.json`) to back up or share with friends: Save downloads one, Open loads one (and adds it to Projects).

## Showcase projects

The `examples/` folder has nine ready-made projects. Open one with **Open…** in the top bar:

| File | Shows |
|---|---|
| `01-morph-with-pins` | Circle → star → diamond → blob morph, with pins A and B keeping the top and bottom matched |
| `02-paper-plane-motion-path` | A curved motion path with auto-orient, a dotted trail and floating clouds |
| `03-masks-wipe-and-spotlight` | A title wiped in by a mask, and an inverted mask used as a moving spotlight |
| `04-stroke-styles` | Marching ants (animated dash offset), a dotted ring, a dash-dot line, inside/centre/outside strokes |
| `05-brush-strokes-width-tool` | Width profiles: a tapered signature and brush strokes drawing on |
| `06-loaders` | Loops: bouncing dots, a spinner arc, a progress bar, a breathing dot |
| `07-title-card` | Typewriter title, letter-by-letter subtitle, staggered pops, a tapered underline |
| `08-tap-hand` | A tap icon: the hand (one path) draws itself on in one stroke, taps, and the ripple circle appears (the original icon is inside as a hidden reference image) |
| `09-rigged-figure` | A figure rigged with nested groups and pivots at the joints: it waves from the shoulder and elbow, tilts its head and bobs |
| `10-smears` | Smears on a moving ball and a turning bar: echoes, streaks, halfway, blob, plain stretch with echoes |

They are generated by `src/showcases/makeShowcases.ts`; run `npm run showcases` to rebuild them.

## Pivots and rigging

Every layer and group turns and scales around its **pivot**. With the Select tool, the selected layer shows it as a **⊕**: drag it anywhere, even outside the layer, and the layer stays where it is. It snaps to the layer's corners, edge middles and centre, to its own points, and to other layers' pivots (so joints line up); Alt drags freely. **Properties → Transform → Pivot** has X / Y fields (on the artboard) and a 3 × 3 picker for the corners, edges and centre. The pen bar's **Pivot** button makes the marker bigger for the pen.

If rotation or scale is already animated, moving the pivot keeps the layer exactly in place at the playhead and shifts its position keyframes by the same amount; at other moments it now turns around the new pivot. It is easiest to set pivots before animating.

**Rigging a figure:** put each lower part in a group with the part it hangs from, and give every group its pivot at the joint: the lower arm and hand in a group pivoting at the elbow, that inside the upper-arm group pivoting at the shoulder. Turning the shoulder carries the elbow and hand along; turning the elbow bends the arm. `examples/09-rigged-figure` is a whole waving figure built this way, and the *Pivots and rigging a figure* lesson walks through it.

## More everyday tools

- **Colours:** each colour field has an eyedropper (Chrome and Edge) that picks a colour from anywhere on the screen, a *none* swatch, and your eight most recent colours.
- **Smear** (Properties → Smear): two effects that work on any animation, because both only ask where the layer was a moment ago. **Echoes** are fading copies that trail behind (count and spacing in frames); they work on every layer, including text and groups, and follow the layer's own animation and everything inside it. In the animated SVG an echo is the same element playing the shared keyframes a little late, so it costs little. **Trail** draws the shape itself out backwards (closed shapes): every spot on the trailing side is put where it was up to *Trail* frames ago, along its own real path, so faster parts get longer trails (a turning bar smears most at its tip, along the arc) and the trail grows and shrinks with easing. Motion of the groups around the layer counts. **Streaks** cuts the trail into that many streaks (0 = one plain stretch), and the **Blob ↔ Streaks** slider goes from one continuous mass to separate, pointed streaks. Trails only appear while the layer moves; in the animated SVG the outline is written frame by frame for those frames (a few KB per smeared move). See `examples/10-smears.keyfox.json`.
- **Close shape:** an open path shows a **Close shape** button in Properties → Shape. It joins the last point to the first (in every shape keyframe too; two ends on the same spot become one point), for all selected open paths at once.
- **Properties panel:** sections fold (click the title); a folded section shows a one-line summary (*Stroke · #000 · 2 px · dashed*, *Smear · 3 echoes*). Drag a section by the grip at its left (or Alt + ↑ / ↓ on its title) to reorder; folded state and order are remembered, and *Reset panel layout* at the bottom restores the defaults. Order by default: Transform, Shape (size, corners, morph, and the Close shape / Simplify / Outline stroke actions), Fill, Stroke, Opacity, then Motion path, Mask, Morph, Smear and Applied effects, folded. Settings appear only when they apply: stroke width, draw and stroke style once the stroke has a colour; echo spacing once there are echoes; streaks and the blob slider once there is a trail. Help sits behind the ⓘ of a section. **Align and distribute** are in the bar above the canvas while the Select tool has something selected.
- **Several layers at once:** with more than one layer selected, Properties edits all of them: rotation, scale, opacity, fill, stroke, stroke width and style, draw, dash offset. A field shows *Mixed* when they differ; typing sets the value on all of them, dragging the label (or the tablet slider) changes each by the same amount, and the keyframe button keys them all (or removes the key from all when every one has it). One undo step each.
- **Replace a colour everywhere:** Properties → **Colours** (with nothing selected) shows every colour in the project, most used first. Click one, choose the new colour, **Replace all**: fills, strokes and their keyframes (and the background) change at once, as one undo step. With layers or a group selected, the same list covers only them and what's inside.
- **Play range:** press **[** and **]** (or the two buttons next to Loop) to play and loop only the part of the timeline between them; × clears it. The **speed** menu plays at ¼×, ½×, 1× or 2×. Both only affect the editor, never exports.
- **Export only the selection:** tick *Selected layers only* in the Export dialog. The groups around the layers and the layers that mask them come along, so they look the same; the artboard size stays.

## Shortcuts

| Key | Action |
| --- | --- |
| V / A / P / N / W / R / T / M / K | Select, Point select, Pen, Pencil, Width, Shapes, Text, Shape builder, Assistant |
| Space | Play / pause (tap) · pan (hold and drag) |
| ⌘+ / ⌘− / ⌘0 / ⌘1 | Zoom in / out / fit / 100% |
| ← → ↑ ↓ | With layers selected: move them 1 px (Shift: 10 px). With nothing selected: ← / → step one frame |
| , / . | Step one frame back / forward, also while layers are selected (Shift: ten) |
| Home | Go to start |
| ⌘Z / ⇧⌘Z | Undo / redo |
| ⇧-click / drag a box | Select several keyframes |
| ⌘A | Select all keyframes |
| ⌫ | Delete selected keyframes, else selected layer |
| ⇧R / ⌘' | Rulers and guides / grid |
| ⇧H / ⇧V | Flip the selected layers horizontally / vertically |
| ⌘L | Lock / unlock the selected layers |
| ⌘J | Join two selected open paths |
| [ / ] | Start / end of the play range at the playhead |
| ⌘G / ⇧⌘G | Group the selected layers / ungroup |
| ⌘X | Cut the selected layers |
| ⌘] / ⌘[ | Bring the selected layers forward / send them backward; with ⇧ to the front / back |
| ⇧X | Swap fill and stroke colours of the selected layers (keyframes too; also ⇄ in Appearance) |
| ⌘D | Duplicate selected layers |
| ⌘C / ⌘V | Copy / paste keyframes (if selected), else layers |
| ⌘S | Save project file |
| ⌘E | Export |
| F | Full screen (Esc or F to leave) |
| O | Onion skin on / off |
| G | Timeline: bars ⇄ curves (graph editor) |
| `\` | Collapse / expand the timeline (or the arrow at the right end of its toolbar) |
| Esc | Deselect |

## Learn (built-in lessons)

Press **Learn** in the top bar for nineteen short, hands-on lessons (basics, resize/rotate/duplicate, keyframes, motion paths, effects, timeline, graph editor, pen and points, pencil and grid, drawing assistants, stroke styles, width tool, morph and pins, masks and onion skin, shape builder, align, rulers/guides/grid/references, export, pen tablet). Each step asks you to do something in the real editor, highlights where, and moves on by itself once you have done it. Keyfox also suggests the matching lesson the first time you try something new (the Pencil, two shapes selected, your first keyframe…); turn that off in the Learn window. Lessons work on your current project, so undo takes anything back.

## Tablet mode (pen tablets such as Wacom One)

Turn it on with the tablet button in the top bar (next to full screen); it stays on until you turn it off.

| Pen | Action |
| --- | --- |
| Lower side button | Opens a round quick menu at the pen tip: all tools, play / pause, redo, fit to screen. Press it again (or tap outside) to close. **While drawing with the Pencil** it places a point instead, like Space. |
| Upper side button | Click: undo (while drawing a Pen path it removes the last point). Hold and move: pans the canvas. **While drawing with the Pencil** it removes the last placed point, like Backspace, and never pans. |
| Number fields | Tap a number field and a **slider** appears under it: drag along it with the pen (the further, the faster), or tap − / + for single steps. Each drag is one undo step. |
| Pressure | With the Pencil, pressing harder draws a wider line: the new path gets a width profile, which you can still change with the Width tool. Turn it off with **Pressure** in the Pencil options; **Width** there sets the normal line width. |

The **pen bar** at the bottom left of the canvas has big buttons for undo, redo, delete, play, timeline and full screen, a **zoom slider** (with *Fit*), a **rotate slider** that turns the canvas like a sheet of paper (with *Reset*), and with the Pen tool *Remove last* and *Finish*. Rotation is only a view: it is never exported, and snapping and rulers are off while the canvas is turned. Close the bar with ×; the small tablet button brings it back.

Keyfox sees the side buttons as a right-click (lower) and a middle-click (upper). If they do something else, set them that way for your browser in Wacom Center (Pen → side buttons → "Right click" and "Middle click").

## How it's built

- **Everything is keyframes.** Effects just write keyframes, so they stay editable and every future export handles them the same way.
- **One "scene at time t" function** (`src/ui/SceneSvg.tsx` + `src/core/interpolate.ts`) draws the preview, the scrubbing and, later, the exports.
- `src/core/`: the model, easing, interpolation, keyframe edits, effects, SVG import and project files. It's plain TypeScript, tested with `npm test`.
- `src/state/`: a small store with undo/redo and autosave.
- `src/ui/`: React components for the top bar, layers, canvas, properties and timeline.

## Roadmap

1. ~~Editor + drawing~~ (done, apart from text editing and better gradient/mask import)
2. ~~Full timeline~~ (done)
3. ~~More effects~~ (done)
4. ~~Morphing + shape builder~~ (done)
5. ~~Export~~ (done)
6. ~~Extras: morph pins, tablet mode, built-in lessons, full screen, collapsible timeline~~ (done)
7. ~~Resize and rotate handles, duplicate, copy and paste layers~~ (done)
8. ~~Rulers, guides, grid and snapping; reference images~~ (done)
9. ~~Motion paths (curved position keyframes, auto-orient)~~ (done)
10. ~~Masks (inside / inverted) and onion skinning~~ (done)
11. ~~Graph editor (timeline toggle)~~ (done)
12. ~~Strokes: dashes, line ends and corners, inside/outside, animated dash offset~~ (done)
13. ~~Width tool: variable stroke width along a path (width points, profiles)~~ (done; animated width profiles later)
14. ~~Export: animated WebP, APNG, transparent WebM, size/scale, sprite sheet~~ (done)
- Later, low priority: typing text on the canvas, static gradients

## License

MIT
