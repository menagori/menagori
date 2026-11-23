# Keyfox editor UI

Where the editor's parts live and how they behave. Update this file when tools, panels,
overlays, shortcuts or tablet mode change. (Index: [CLAUDE.md](../CLAUDE.md).)

User-facing descriptions of every feature are in `README.md`; keep both in step.

## Layout (`src/App.tsx`)

Top bar (`TopBar.tsx`: the logo opens the app menu `AppMenu` with Learn, Projects, New,
Open…, Save; the lesson count sits on the logo. Then project name, tools, undo/redo, tablet
mode, full screen, Import SVG, Use in FoxPack, Export) · Tools (`Tools.tsx`, left) · Layers (`LayersPanel.tsx`) · Canvas (`Canvas.tsx`) ·
Properties (`PropertiesPanel.tsx`, right) · Timeline (`Timeline.tsx`, bottom; `GraphEditor.tsx`
when switched to Curves).

## Tools (`ToolId` in `state/store.ts`, buttons in `ui/Tools.tsx`)

| Key | Tool | Main code |
|---|---|---|
| V | Select: click, box, move, resize/rotate handles, pivot. Moving an animated layer keys the playhead; Alt (or `toolOptions.moveWhole`, *Whole animation* in the bar; Alt reverses it) shifts the whole animation (`measure.moveByScreen(…, whole)` → `shiftPosition`) | `Canvas.tsx`, `transformHandles.ts`, `snapping.ts`, `measure.ts` |
| A | Point select: points, handles, arcs, bend segments, morph pins, joints | `Canvas.tsx`, `core/arcEdit.ts`, `core/joints.ts` |
| P | Pen | `Canvas.tsx`, `PenUi.tsx` |
| N | Pencil (smooth, points with radius, Lines & arcs, grid, pressure) | `core/lineArcFit.ts` |
| W | Width tool | `WidthToolOverlay.tsx`, `core/widthStroke.ts` |
| R | Shapes (rect, ellipse, polygon, star, line, arrow, Keyfox logo) | `core/shapes.ts` |
| T | Text | `Canvas.tsx`, Text section |
| M | Shape builder | `ui/builder.ts`, `core/arrangement.ts` |
| L | Low-poly | `LowPolyOverlay.tsx`, see [low-poly.md](low-poly.md) |
| J | Pose (skeleton, IK, joint limits) | `PoseOverlay.tsx`, `state/pose.ts`, see [rigging.md](rigging.md) |
| K | Drawing assistants (rulers, circles) | `AssistantsLayer.tsx`, `core/assistants.ts` |

## Canvas overlays (drawn over the artboard, never exported)

`CanvasAids.tsx` (rulers, guides, grid, View menu, reference images; solid guides show even with
rulers off, right-click toggles solid) · `PhysicsOverlay.tsx` (throw arrow, path dots) · `PoseOverlay.tsx` (skeleton, Pose tool) · `MotionPathOverlay.tsx`
· `OnionSkins.tsx` · `WidthToolOverlay.tsx` · `LowPolyOverlay.tsx` · `PouchOverlay.tsx` (Reach
circle and handle) · `AssistantsLayer.tsx` · `ContextMenu.tsx` (right-click).

## Properties panel (`ui/PropertiesPanel.tsx`)

Transform has X / Y / R / S, then Stretch and Direction (one per row), then the pivot.
Sections (`<Sec id=…>`, foldable with a one-line summary, reorderable, layout remembered:
`PanelSection.tsx`). For layers: Transform, Shape, Morph, Motion path, Appearance / Fill /
Stroke / Opacity, Text, Mask, Smear, Physics, Joint (groups in a rig), Timing, Applied effects, Bend, Heights, Pouch. With nothing
selected: Artboard, Animation, Clips, Shortcuts, Colours, Reference images.

Field components: `NumberField` (label drag to scrub, keyframe ◇, tablet slider registration
via `sliderRef`), `PlainNumber` (static numbers; commits on blur/Enter, only when changed),
`ColorField` (picker, hex, eyedropper, none, recent colours). Multi-selection edits all layers
(`MultiProperties`).

## Timeline (`ui/Timeline.tsx`, `ui/GraphEditor.tsx`, `ui/CurveEditor.tsx`)

Layer rows with keyframes, effect bars (`core/effects.ts`), group bars, clip bars, play range,
speed, onion toggle, snap; Curves view for values; easing curve editor for selected keys.
Key selection: click (sets the range anchor), Shift-click (`keysBetween`: every rendered key
inside the time × row rectangle from the anchor, read from the DOM like the selection box, so
closed layer rows' dots count too), ⌘/Ctrl-click toggles one. A drag on empty lane space draws
a box; bars cover the space between keys, so a box has to start outside them.
Time moves: `core/shift.ts`, `core/retime.ts`, `core/multiKey.ts`, `core/clipboard.ts`.
Generators get a bar on their layer rows (`.span-bar.gen`, read from the result, with faint dots
for their keys; click selects the layer, it can't be dragged).
The timeline and graph editor show `inputView(project)`: on a track a generator writes, the
diamonds are the user's own keys (what dragging and editing change).

## Tablet mode

`PenUi.tsx` (side buttons, quick menu, pen bar with zoom/rotate sliders) and `TabletSlider.tsx`
(a slider under any tapped number field). Fields that commit on blur get their value applied
live during a slider drag (synthetic input + blur under `holdHistory`), and a drag is one undo
step. `dragGuard.ts` ends drags whose pointer-up the browser lost.

## UI rules

- Plain, short wording; tooltips say what a setting does and what its extremes look like.
- Every action undoable (one step per user action; drags use `beginGesture`).
- The selected option of a choice must be visible (segmented `.seg` buttons with `.on`, not
  look-alike plain buttons).
- Narrow panel: one setting per row when labels and values would not fit; units next to numbers.
- Shortcuts are listed in `README.md` and the Shortcuts section; update both.
