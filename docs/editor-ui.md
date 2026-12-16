# menagori editor UI

Where the editor's parts live and how they behave. Update this file when tools, panels,
overlays, shortcuts or tablet mode change. (Index: [CLAUDE.md](../CLAUDE.md).)

User-facing descriptions of every feature are in [features.md](features.md); keep both in step.

## Layout (`src/App.tsx`)

Top bar (`TopBar.tsx`: the logo opens the app menu `AppMenu` with Learn, Projects, New,
Open…, Save, Add animation / Make still…; the lesson count sits on the logo. Then project name,
the **Draw | Animate** switch (animated projects), tools, undo/redo, tablet mode, full screen,
Add animation (stills), Import SVG, Use in FoxPack (Animate; in Draw when Settings turn it on), Export). The bar fits narrow windows: below 1500 px the tool buttons are 30 px wide, below
1400 px the logo loses its name and Import SVG its label (`.btn-label`); the project name's width
follows the window (`clamp`). The name field is as wide as the name (`ch`, at most min(240 px,
18vw)); the top bar is never wider than the window (`max-width: 100vw`, even below the app's
minimum width). When the tools still don't fit, the toolbar measures the room the rest of the
top bar *needs* (a `ResizeObserver`; the name area grows to fill spare room, so its contents are
measured, not its box) and
`core/toolbarLayout.ts` decides: first your polish tools (after Polish, 2 or more) fold into one
button (`.tool-group`: it shows the one in use, or the first; its list has their names and ⇧
keys), then the toolbar wraps onto rows of equal length (`.toolbar.rows`; the top bar gets
`.toolbar-rows` and grows). Below the app's minimum width (1100 px) the panels scroll sideways, the top bar
stays on screen. · Tools (`Tools.tsx`, left) · Layers (`LayersPanel.tsx`) · Canvas (`Canvas.tsx`) ·
Properties (`PropertiesPanel.tsx`, right) · Timeline (`Timeline.tsx`, bottom; `GraphEditor.tsx`
when switched to Curves).

## Tool bar hints

The tool options bar (`ToolOptionsBar` in `Tools.tsx`) shows controls only. How-to text goes in
`<Hint>`: an ⓘ whose bubble (`.opt-info-pop`, fixed to the window because the bar scrolls
sideways) shows on hover or focus. Short status that matters (points selected, the assistant
limit) stays visible as `.opt-editing` text.

## Draw and Animate (`EditorState.phase`)

- An animated project has two views; a still is always in Draw. Read the view with
  `phaseOf(s)`, switch with `setPhase()` (top bar `.phase-switch`, ⇧Tab; ⇧Tab does nothing on a
  still). Remembered per project id in `localStorage` (`menagori.ui.phase.v1`); default Animate;
  Add animation opens Animate.
- **Animate** works as menagori always has: edits key the playhead.
- **Draw** (animated project): switching to it from Animate opens a question under the switch
  (`ScopeQuestion` in `TopBar.tsx`, `EditorState.scopeAsk`, set by `setPhase('draw')`; clicking
  Draw again reopens it): **The whole animation** or **Only this moment**
  (`toolOptions.drawScope`, default whole; `editScope()` returns it, or null outside Draw). It
  is not in the tool bar (it was, and got in the way); the toast after each edit still offers
  the other way.
  *Use in FoxPack* is hidden unless Settings turn it on for Draw. The Select tool's own
  *Whole animation* chip is hidden there (the scope replaces it).
- **How edits are scoped** (`state/store.ts`): tools are unchanged and edit at the playhead.
  `edit()` with history spreads at once; a drag (`beginGesture` + `history: false`, or
  `holdHistory`) is spread when it ends (`finishScopedEdit`, run after every pointerup /
  pointercancel / keyup, and before the next undoable edit or `beginGesture`). `applyScope`
  calls `core/spreadEdit.ts`, keeps the spread result (whole) or the raw one (key), and shows a
  toast with **Only this key instead / Whole animation instead** (`swapScope`: swaps the
  project without a new undo step, only while nothing else changed). Undo, redo and a view
  switch drop that toast and any unfinished drag.
- `spreadEdit(before, after, t)`: per layer and property, only "edits at the playhead" are
  spread (the key at t changed, or one key added at t, everything else identical, and the
  value at t different). Numbers: the difference is added to every key (clamped: opacity,
  fill opacity, draw, reveal 0–1; widths ≥ 0). Strings (colours…): set on every key. Outlines:
  `spreadShape`: same point count → each point (and handle, radius, closed) changes like its
  partner in keys with the same points, keys with other counts move by the change at the same
  place along the outline; points added or removed → matched by position (longest common run),
  new points on a segment between two kept neighbours split that segment in each key at the
  same place (`insertPointAt`), others go next to their nearest kept neighbour; needs every key
  to have the same points, else the edit stays at the playhead's key and the toast says so. A
  property that was not animated but got one key at t with a new value (moving a layer keys
  X and Y together) becomes a change of its fixed value. Timeline edits (deleting, moving,
  retiming keys, ◇ adding a key with the current value) are left as they are. Generator-driven
  properties are skipped. Dragging a key that sits on the playhead in the graph editor while
  in Draw counts as an edit at the playhead.

## Groups to draw into (Enter group)

- **Empty groups**: `newGroup()` (Layers header button, ⌘G with nothing selected) makes
  `core/groups.emptyGroup` on top of where you are, pivot at the artboard centre. It draws
  nothing anywhere; Layers tags it *empty*. Tested in `core/groups.test.ts` (static and animated
  SVG).
- **Enter group**: `EditorState.insideGroup` (UI only; read with `insideGroupOf()`, which is null
  when an undo removed the group). `enterGroup(id)` from double-click on the canvas (Select
  tool: the selected group is entered and the layer under the pointer selected) or the ⤵ button
  on a group row. `leaveGroup(all?)`: Esc when nothing is selected (one level up; the group gets
  selected), the canvas breadcrumb (`.group-crumbs`, replaces the size line), ⤴ on the entered
  row. Selecting a layer outside the group (Layers panel) leaves it. Opening a project leaves it.

## History tab (`ui/HistoryPanel.tsx`)

- The left panel has two tabs, **Layers** and **History** (`EditorState.leftTab`; ⌥⌘Z switches,
  matched on `e.code` since ⌥ changes `e.key` on a Mac). The Effects panel shows under Layers only.
- One row per undo step, newest at the top, with its time; the current one is marked, undone ones
  are greyed and struck through until something new is done (which drops them). A click jumps to
  just after that step (`jumpToStep`), the *Start* row to before them all. *Clear* (with a
  confirm) forgets the steps, not the drawing.
- Names: the action's own (`nameNextStep` / `label`), else `describeChange` worked out in idle
  time (newest first, ≤ 8 ms a slice) and cached in a `WeakMap` by the version before the change
  (checked against the version after: a Draw-view scope swap changes it). A row shows *…* until
  its name is ready.
- While inside: `Canvas.tsx` fades every sibling of the group and of each group around it with
  generated CSS on `[data-node-id]` (opacity 0.22, no pointer events), so the renderers are
  unchanged; `resolveClick` and box select stay inside it; Layers dims rows outside
  (`.outside`) and marks the entered one (`.entered`).
- **New layers go in**: `addNode` → `core/groups.addInto(project, insideGroupOf(), nodes, t)`,
  which puts them on top inside the group with `placeInside` (the layer's own position, turn and
  scale changed by the inverse of the group's matrix at the playhead, so it shows where it was
  drawn; exact for groups that move, turn and scale evenly). Used by every creator through
  `addNode` (Pen, Pencil, Shapes, Text), SVG import, new low-poly meshes, shape builder results
  and paste with nothing selected (paste next to a selection keeps going next to it).

## Copy, paste and files coming in

- **Copied layers carry where they were**: `copySelectedLayers` stores each layer's parent matrix
  (`rigSpace.parentMatrix` at the playhead) with it, in the tab's clipboard and in the clipboard
  text (`layersToClipboardText(nodes, parents)`, read back by `clipboardLayers`; text without
  them still pastes as before). `pasteLayers(text, { inPlace })` moves each copy from that parent
  into where it lands (`core/groups.moveBetween`: next to the selection, else into the entered
  group, else on top), so it looks the same on the artboard. Next to its original (still in the
  project) it is offset by `PASTE_OFFSET` (10 px right and down, one ⇧-arrow nudge, so ⇧← ⇧↑
  puts it back; ⌘D uses it too) on the artboard, unless in place. `moveBetween` moves
  position keys too when the two places only differ by a move; otherwise only the base position,
  turn and size change (as `placeInside`, which is built on it).
- **⇧⌘V** sets a flag on keydown that the following `paste` event reads, so paste in place also
  takes layers from other tabs where the browser sends that event. Chrome takes ⇧⌘V as *Paste and
  match style* and sends no `paste` outside a text field: when none comes within 120 ms, the
  keydown handler's timer calls `pasteInPlace()` (the layers last copied in this tab). *Paste in place* is in both
  right-click menus (`pasteInPlace`). Not in the pen bar (no room).
- **Paste order** (`App.tsx` `onPaste`): copied keyframes; menagori layer text; then files on the
  clipboard (pictures, SVG files) and SVG markup (`ui/fileDrop.looksLikeSvg`); only then the
  layers last copied in this tab, so something copied in another app since wins.
- **Drop and paste of files** (`ui/fileDrop.ts`, `handleFiles(files, at?)`): SVG → `importSvgFile`
  (centred on the point with `core/placement.centreOn`), pictures (PNG, JPEG, WebP, GIF, AVIF,
  BMP) → `addReferenceImage`, a `.json` project → `openProjectFile` (the open project is saved to
  Projects first, so nothing is asked). Several files cascade from the point (`dropSpot`). The
  canvas drops at the pointer; `useFileDrop` (in `App`) takes drops anywhere else in the window
  (it skips drops a component already handled: `defaultPrevented`) and places them in the middle
  of the view (`viewCentre`); while files are dragged over the window `.app` has `file-over` and
  the canvas shows a dashed frame.

## View settings (`ui/viewItems.ts`, `ui/SettingsDialog.tsx`)

- menagori menu → **Settings…** (`EditorState.settingsOpen`, tab in `settingsTab`: *What the views
  show*, *Pen buttons*, *Polish scripts* (the Polish menu's list, recipes and own scripts; see
  [polish](polish.md) → Groups and recipes)). What the views show: per device (`localStorage`
  `menagori.ui.views.v1`), a Draw and an Animate column of checkboxes for every tool
  (`tool:<id>`), Properties section (`sec:<Sec id>`, names in `SECTION_LABELS`; a new `Sec` needs
  an entry there) and other item (`OTHER_ITEMS`: `effectsPanel`, `foxpack`). Stills use the Draw
  column. Select can't be hidden.
- **Presets** (`PRESETS`): *Everything* (default), *Simple animation* (`starter`: Draw as
  *Simple drawing*; Animate leaves out Width, Low-poly, Pose, Assistant, Drawing area and the Smear,
  Physics, Force point, Joint, Bend, Heights and Pouch sections; picked by *Animations* on first
  run), *Simple drawing* (Draw: basic tools and
  sections only), *Animator* (Draw: no animation sections, no Pose, no effects). *Use in FoxPack*
  is off in Draw in every preset (turn it on to send a still or the Draw view to FoxPack). Any
  change makes the preset *Custom*.
- **The rule** (`itemShown(key, s)` / `useShown(key)`): a still never shows time-only items
  (`TIME_ONLY_TOOLS`, `TIME_ONLY_SECTIONS`, `effectsPanel`); otherwise the view's hidden list
  applies, except **while a lesson runs, when everything is shown** (so no step points at
  something hidden). Used by `Sec` (`PanelSection.tsx`), the Effects panel and *Use in FoxPack*.
- **Tools follow their own rule**: a hidden tool is not gone, it waits under **More tools**.
  `toolUsable(id)` (false only for a time-only tool on a still) decides whether its key, the
  tablet quick menu and ⌘K offer it; `toolKept(id)` (usable and not in the view's hidden list;
  lessons don't change it) whether it has a button of its own. If the current tool can't be used
  any more (a still, a view switch), the editor goes back to Select.

## First run, your tools, More…, search (for people new to tools like this)

- **First run** (`WelcomeCard` in `learn/LearnLayer.tsx`): on a first visit (`learnStore`:
  not `welcomed`, no lesson done, not `asked`) a card asks *What would you like to make?*:
  **Drawings** → preset *Simple drawing*, **Animations** → *Simple animation* (and Add animation
  on a still), **Everything** → *Everything*. The second step, *Your tools*, is the tool
  showcase with Keep / Hide already set by that preset (Back, Done; Esc = Done). *Skip* / Esc on
  the first step keeps the preset. `finishWelcome` stores `asked` in `menagori.learn.v1` and offers
  the basics lesson, as the old first-visit offer did.
- **Tools you keep** (`core/toolbarItems.ts`, tested): every person uses different tools, so
  there are no fixed groups. The tools kept in this view (`toolKept`) get a button each, in
  `TOOLBAR_ORDER` (your polish tools after Polish); every other usable tool goes into one
  **More tools** button at the end (`.tool-group`, ▾, a grid icon, or the tool in use when it is
  one of them), whose list (`.tool-group-list.with-tips`) shows name, `tip` (`ToolDef.tip`, also
  used by ⌘K and the showcase) and key. No More button when everything is kept. Every toolbar
  button carries `data-tools` (its tool id, or all of More's ids): lessons target
  `.toolbar button[data-tools~="<id>"]`, so a step about a hidden tool rings More tools, and the
  lesson card adds "It is under **More tools**…" by itself (`CoachCard`). A new tool needs a place
  in `TOOLBAR_ORDER` (else it goes after the others), a `tip` and a demo in `ToolDemo.tsx`.
- **Tool showcase** (`ui/ToolShowcase.tsx`, demos in `ui/ToolDemo.tsx`): a card per built-in tool
  with a 3 s looping SVG demo (SMIL, no script; paused on a result frame with *reduce motion*),
  name, key, `tip`, and **Keep / Hide** for Draw and for Animate (`setItemShown(view, toolKey(id))`;
  time-only tools say *animations only* under Draw; Select is always kept). Shown in Settings →
  What the views show (in place of the old tool ticks, between the presets and the section ticks)
  and as the first-run *Your tools* step. Demo mask and clip ids are fixed: one showcase at a time.
  Every `animateMotion` there sets `calcMode="linear"` (the default, paced, ignores `keyTimes`, so
  the pointer drifted out of step with what it draws); a pointer that draws a curve moves along
  that same path (`<Cursor path from to>`), so it stays on the line's tip.
  Demos use `maskUnits="userSpaceOnUse"` (a flat line's box has no height).
- **Optional Properties sections** (`PanelSection.tsx`): `Sec` with `optional` shows only while
  `inUse` (the layer has a shadow or blur, a mask or is one, a smear, a physics body, a pouch:
  `optionalInUse` in `PropertiesPanel.tsx`), after it was added from **+ More…** for this
  selection (`addSection(id)`: also unfolds it and scrolls to it), while a lesson runs, or with
  *Always show every section* (`showAll` in `menagori.ui.panel.v1`). `MoreSections` at the foot of
  the panel lists the optional sections that apply (`ids`), are not in use and that the view
  shows (`itemShown`). Optional now: Shadow and blur, Mask, Smear, Physics, Pouch
  (`OPTIONAL_SECTIONS`). Joint, Force point, Bend, Motion path and Morph were already shown only
  when they apply.
- **Search (⌘K)** (`ui/CommandPalette.tsx`, matching in `core/commandSearch.ts`, tested):
  ⌘K (also while typing in a field); no button in the top bar, listed under Project →
  Shortcuts. `buildCommands(state)` lists,
  when it opens: every usable tool (with `tip`, *under More tools* when not kept, everyday words in
  `TOOL_WORDS`), edit actions, the optional sections (`addSection`), every effect preset
  (`applyPresetToSelection`), animation and view switches, project actions and project sections
  (deselects, then `addSection` on the project panel), Settings pages and view presets, and every
  lesson. A command that can't run now has `why` (greyed, the reason as its second line). Every
  typed word must be in the name or `keywords`; names and word starts rank first. With nothing
  typed it shows `STARTERS`. Esc, a click outside or ⌘K closes it; the App's key handler ignores
  keys while it is open. A new user-facing action should get a command here.

## Tools (`ToolId` in `state/store.ts`, buttons in `ui/Tools.tsx`)

| Key | Tool | Main code |
|---|---|---|
| V | Select: click, box, move, resize/rotate handles, pivot. Moving an animated layer keys the playhead; `toolOptions.moveWhole` (*Whole animation* in the bar; Alt + arrows reverse it) shifts the whole animation (`measure.moveByScreen(…, whole)` → `shiftPosition`). **Alt-drag moves a copy**, and Alt counts whenever it goes down or up during the drag (also with the pointer still: a window key listener; a lone Alt's keyup is prevented so Windows doesn't open the menu bar): `setCopying` puts the project back as the drag began (`restoreDuringGesture(startProject)`; the drag keeps its own snapshot because any keyup runs `finishScopedEdit`, which clears `gestureBefore`), then either makes copies on the same spot with `duplicateInPlace()` (unlocked, selected) or reselects the originals, and moves them the whole way from the start. All one undo step. Copies move with their whole animation, converting the move through the originals' elements (`moves[].via`, as the copies aren't drawn yet). **Alt on the rotate knob turns a copy** the same way (`startRotate` in `transformHandles.ts`: its own `setCopying`, then each move puts back the turning layers as they were and turns them from there; the label says *copy*) | `Canvas.tsx`, `transformHandles.ts`, `snapping.ts`, `measure.ts` |
| A | Point select: points, handles, arcs, bend segments, morph pins, joints | `Canvas.tsx`, `core/arcEdit.ts`, `core/joints.ts` |
| P | Pen | `Canvas.tsx`, `PenUi.tsx` |
| A again | Extend / Shorten (a mode of Point select; A in Point select switches to it and back, `App.tsx`, key repeat ignored: `TOOLS` entry with `modeOf: 'direct'`, no toolbar button; `PointMode` in both bars switches; its visibility follows Point select through `toolKey`): click an open line's end to grow it to the next crossing (other layers, itself, ruler/circle assistants, artboard edge) or cut it back to the nearest one (a line that *ends* on it, a T junction, counts too). `Obstacles.touch` (≈1.5 screen px, from the overlay) is how near counts as touching: open obstacle lines reach that much further at their ends when shortening, and extending skips anything that near (the end is already on it). Without it, stems that stop a hair short (2-decimal rounding, layer transforms) were missed. `toolOptions.extendMode`; Alt held flips; tablet upper button flips (`PenUi.penUndo`). Edits via `editShape` at the playhead | `ExtendToolOverlay.tsx`, `core/extendTrim.ts` |
| N | Pencil (smooth curves, points with radius, Lines & arcs, snap to grid, pressure, close within). See *Pencil* below | `core/curveFit.ts`, `core/lineArcFit.ts`, `core/pathPoints.pencilToPath` / `gridPath` |
| E | Erase (`tool: 'erase'`), see *Erase and Mirror* below | `Canvas.tsx`, `core/erase.ts` |
| B | Fill (`tool: 'fill'`): a paint bucket that works like a brush, see *Fill* below. Its overlay takes the pointer (`Canvas` returns early) | `FillOverlay.tsx`, `state/fill.ts`, `core/fillArea.ts` |
| I | Style: an eyedropper for looks, see *Copy / Paste style* below | `Canvas.tsx` (`tool === 'style'`), `styleFromLayer` in `state/actions.ts` |
| W | Width tool | `WidthToolOverlay.tsx`, `core/widthStroke.ts` |
| R | Shapes (rect, ellipse, polygon, star, line, arrow, menagori logo) | `core/shapes.ts` |
| T | Text | `Canvas.tsx`, Text section |
| M | Shape builder: drag across regions, or the one-click combine buttons in its bar (see below) | `ui/builder.ts`, `core/shapeBuilder.ts` (path-bool), `core/combine.ts` |
| L | Low-poly. **L again** switches Connect ⇄ Move (`toolOptions.lpMode`, handled in the overlay's capture key listener before the tool keys) | `LowPolyOverlay.tsx`, see [low-poly.md](low-poly.md) |
| ⇧1 … ⇧5 | Polish tools: a script or recipe as a tool of its own (`ptool1`…`ptool5`, after Polish; `useAllTools()`), see [polish.md](polish.md) → Polish tools | `state/polishTools.ts`, `PolishOverlay.tsx` |
| Q | Polish: lasso + clean-up scripts, see [polish.md](polish.md) | `PolishOverlay.tsx`, `state/polish.ts`, `core/polish/` |
| D | Drawing area: a lasso (free hand or polygon) the Pencil, Pen, Shapes and Erase stay inside, see *Erase and Mirror* below | `Canvas.tsx`, `core/drawArea.ts` |
| J | Pose (skeleton, IK, joint limits; P pins the selected hand or foot; Look at…, Springy, Add bones) | `PoseOverlay.tsx`, `state/pose.ts`, `state/constraints.ts`, see [rigging.md](rigging.md) |
| ⇧N | Motion pencil (`tool: 'motion'`, Animate view only: `TIME_ONLY_TOOLS`; read in `App.tsx` before the plain letters): draw the path the selected layers follow, with the drawn timing. Its own layer takes the pointer (`Canvas` returns early); the motion path of a single selected layer shows (not draggable) so the result is seen at once. See [animation-features](animation-features.md) → Motion pencil | `MotionSketchOverlay.tsx`, `core/motionSketch.ts` |
| ⇧Q | Motion tool (`tool: 'motiontool'`, Animate view only): the time lasso in the timeline (`startTimeLasso` in `Timeline.tsx`), the Motion menu and its ghost preview; a canvas click only selects (for *Selection*). See [motion-scripts](motion-scripts.md) | `MotionOverlay.tsx`, `state/motion.ts`, `core/motionScripts/` |
| K | Drawing assistants (ruler, parallel, circle, concentric, vanishing point), see below | `AssistantsLayer.tsx`, `core/assistants.ts` |

## Fill (B)

A paint bucket that works like a brush (like a colorize mask): the stroke says which areas, the
lines say where the edges are. Plan and decisions: [plans/fill-tool](plans/fill-tool.md).

- **Areas** (`state/fill.ts` → `fillSceneNow()`): `sceneLinesWithIds` at the playhead (only
  layers inside the entered group, if any), minus fills the tool made (`bucketFill`: they are
  fills, not borders), through `buildFillAreas` (`core/fillArea.ts`) with the artboard edge as a
  line. Cached per project object, time, group, *Close gaps* and *Skip small bits*; hovering and
  dragging only look areas up (`at`, and `along` between pointer samples, so a fast drag doesn't
  jump over a narrow area). Two open ends that almost meet are bridged to each other before
  anything else; a thin bay that a bridge cut off (a hanging branch's tip near the outline) goes
  with the area it opens onto: the preview and the fill take `areas.expand(picked)`.
- **Overlay** (`ui/FillOverlay.tsx`, `.fill-layer` over the canvas, bucket cursor): hover tints
  the area under the pointer in the tool's colour: the raw area rings (`evenodd`) at once, then,
  after the pointer rests 60 ms on it, **the exact shape a click makes** (`fillShapeOf`, kept per
  scene and reused by `makeFill`, so the preview and the result can't differ), with an orange
  mark on each gap bridge near it; *Reaches the edge. Too much? Make Close gaps bigger.* when the
  area runs along the artboard's edge. A drag adds every area it passes through and shows the
  stroke dashed; Esc drops it. On letting go `makeFill(picked)`: `fillShape` (merged, tucked
  0.5 px, curves fitted without smoothing so they never bulge past the lines) becomes one path
  layer named *Fill* (`bucketFill: true`, fill = the
  tool's colour, no stroke; one part → points, several → `geom.d`), placed by `fillPlacement`
  (deepest group of its lines, just below the lowest of them; `placeInside` for the group's
  coordinates). One undo step labelled *Fill*; the colour goes into the recent colours.
- **Click on a fill the tool made** (a press that moves under 4 screen px, and the topmost filled
  layer there is a `bucketFill`, `bucketFillAt`): `recolourFill` gives it the tool's colour (any
  fill keys are dropped). **⌥-click** samples the drawing under the pointer (`canvasSampler`)
  into `toolOptions.fillToolColor`. With a pen, the upper button is *Hold as Alt* for Fill by
  default (`DEFAULT_PEN_BUTTONS.tools.fill`).
- **Bar**: `ColorInput` (`fillToolColor`, else the project's fill colour) and up to 6 recent
  colours as round swatches (`recentColors` without the current one), **Close gaps**
  (`fillGap`, 0–20, default 4) and **Skip small bits** (`fillSkip`, 0–50, default 6), both
  artboard px; session settings like the Eraser's size.
- Nothing new to render: the fill is an ordinary path layer. It is a still shape (no keys); it
  moves with its lines because it is in their group.

## Select tool bar, selection and style

- `AlignOptions` (`Tools.tsx`, Select tool with a selection): align, distribute, *to*, then the
  `.opt-turn` group: **Turn left / right 90°** (`turnSelection(deg)` in `ui/measure.ts`: one layer
  turns around its pivot, several around the middle of their screen box, the same math as the
  round knob; rotation and position keyed at the playhead) and **Flip** (`flipSelection`, ⇧H / ⇧V).
- **⌘A** (`App.tsx`) follows the view: `phaseOf(s) === 'draw'` (stills too) → `selectAllLayers()`,
  Animate → `selectAllKeys()`. Uses `e.key` (keyboard layouts); ⌥⌘C / ⌥⌘V use `e.code`, since ⌥
  changes `e.key` on a Mac, and are handled before ⌘C / ⌘V, which go through the browser's copy
  and paste events.
- Selection helpers are pure in `core/selection.ts`: `selectableIds(level)` and
  `invertIds(level, selected)` work on one level (the entered group's children or the artboard's
  layers; hidden and locked layers, and groups holding a selected layer, are skipped);
  `sameLookIds(scope, refs, t, 'fill' | 'stroke')` compares drawn layers inside groups too
  (colours normalised by `sameColorKey`, stroke = colour + width). Actions: `selectAllLayers`,
  `invertSelection`, `selectSame` in `state/actions.ts`.
- **Copy / Paste style** (`core/style.ts`: `styleOf(node, t)`, `applyStyle(node, style, t)`):
  fill, fill opacity, stroke, stroke width, opacity (set with `setPropValue` at the playhead, so
  animated ones get a key and Draw's scope spreads them), stroke style and width profile (static,
  replaced or removed; text never gets a profile; removing a profile also drops `widthDraw`).
  The copied style lives in memory in this tab (`styleClipboard`), not on the system clipboard.
  A group's style is its first drawn layer's; pasting on a group styles everything inside.
  Effects (blend, shadow, blur) are part of the style too. **Parts** (`StylePart`: fill, stroke,
  width, opacity, effects; `applyStyle(node, style, t, parts)`): what a paste carries, chosen by
  the Style tool's chips (`toolOptions.styleParts`, default `DEFAULT_STYLE_PARTS`: everything but
  effects, so ⌥⌘V behaves as before); ⌥⌘V uses the same choice.
- **Style tool (I)**: a click (in `onPointerDown`, before the Select logic) calls
  `styleFromLayer(leafId)`: the style of the very shape under the pointer (not its outer group)
  goes to `styleClipboard` and, when other layers are selected, onto them in one `edit`. The
  selection stays, so clicking another shape tries another look. ⌘ / Shift-click toggles the
  selection (`resolveClick`, like Select); a click on empty canvas does nothing (a near miss must
  not drop the selection). Cursor: an eyedropper (`.canvas.style-tool`).
- **Right-click** (`ContextMenu.tsx`): with nothing selected, only *Paste*, *Paste in place* and *Select all*
  (`aria-label` *Canvas menu*); otherwise the layer menu. To keep that menu short:
  - **only what applies is listed**, nothing greyed out: *Ungroup* with a group selected, *Join
    paths* with two layers, *Outline stroke* when something has a stroke, *Separate parts* for
    path data with several parts, the mask items when they would work;
  - related actions share one compact row (`{ row, buttons }` items, `.ctx-row`; with no `row`
    name the buttons take the whole width, `.ctx-row-full`): Cut / Copy / Paste / In place,
    *Style* (Copy, Paste), *Order* (front, forward, backward, back: `ICONS.order*`), *Turn, flip*
    (four icons) and *Select* (Same fill, Same stroke, Invert). Shortcuts are in their tooltips;
  - **Rig & physics** (`{ more, open, toggle }`, `.ctx-more`) opens and closes the occasional
    ones in place: Wrap in a pouch, Make rig, Pin, Add bones, Bind to bones, Look at…, Look at a
    spot…, Hold…, Make physical / Remove physics, Add force point. It stays open or closed as
    you left it while menagori is open (`rigOpenNow`). Every one of them also has a button
    elsewhere: Properties (Pouch, Physics) or the Pose tool's bar.

  The menu scrolls when the window is shorter than it. Add new actions to a row where they fit,
  or under *Rig & physics* when they are occasional.

## Combine and Grow / shrink

- **Combine buttons** (`CombineButtons` in `Tools.tsx`, Shape builder bar): Join, Cut away, Keep
  overlap, Remove overlap, Split into pieces (`CombineOp`). Enabled with two or more shapes
  that take part (`builderLayers()` in `ui/builder.ts`: the selected shapes and the shapes inside
  selected groups, at any depth; `takesPart()`: visible, not text, and closed or filled. A filled
  open outline counts, closed as SVG fills it; the Pencil leaves filled drawings open). A
  selected group that a combine leaves empty is removed with its shapes. Hover / focus sets `EditorState.combinePreview`; `Canvas.tsx` then
  marks the builder's regions `.keep` / `.drop` from `keptRegions()`. A click runs
  `combineSelection(op)` (`ui/builder.ts`): `computeBuilder()` (the same regions as the drag
  builder), `core/combine.combinePieces(regions, order, op)` (pure, tested: which regions make
  each result and whose look it takes), then `replaceShapes()`, shared with the drag builder
  (one undo step, results where the lowest original was or inside the entered group, still
  shapes made at the playhead, toast when animations are lost). Results with holes or several
  parts are one compound path (`geom.d`), like the drag builder's.
- **Shape builder geometry** (`core/shapeBuilder.ts`) runs on the
  [path-bool](https://github.com/r-flash/PathBool.js) library, on real curves: `computeBuilder()`
  reads each selected shape's outline as the canvas draws it (`<path d>`, or a `<rect>` /
  `<ellipse>` / `<circle>` written as path data), every part and hole, moved onto the artboard
  with its screen matrix (`transformD`, all parts closed, so filled open outlines go in as they
  look), and `arrange(shapes)` cuts them into
  faces (`Face`: path data, `members`, `area`; slivers under 0.5 units² left out). `merge(indexes)`
  joins faces into one outline (holes run against their outsides, so the nonzero rule shows them).
  Results keep the curves: a rectangle joined with a circle keeps a round side, exactly. A result
  of one part becomes a points path; several parts stay path data. Which inputs cover a face
  comes from the library's internal face flags: the version is **pinned exactly** (`1.0.4`), and
  `shapeBuilder.test.ts` fails if an upgrade changes them. If the library throws, the bar says it
  could not work the shapes out. Erase, the drawing area, bridges and Grow / shrink still use the
  polygon arrangement in `core/arrangement.ts` (they cut with lines and offsets). It compares
  segments through a uniform grid (`overlappingPairs`, near linear for line art) and traces faces
  with integer vertex and half-edge ids (half-edge `2·e` is edge e forwards, `2·e + 1` backwards);
  `cutLines` / `edgeRegions` give the Fill tool its areas with holes and the lines each runs along.
- **Grow / shrink** (`ui/GrowPanel.tsx`, opened by `openGrow()` from the `#grow-shrink` chip in
  Properties → Shape or the right-click menu; `EditorState.growOpen` is where it shows). Every
  change calls `growPreview(opts)` (`state/actions.ts`): the first call is `beginGesture()`, each
  one rebuilds from the project as it was when the panel opened, so the preview is the real
  result in every renderer. `growFinish(true)` keeps it (Apply, Enter, a click outside);
  `growFinish(false)` undoes it (Cancel, Esc, ⌘Z). Geometry: `core/combine.offsetParts(parts, d,
  corners, filled)` takes every part of the outline (`growParts`: the editable outline, or each
  part of path data with several parts). `filled` (the fill shows at the playhead): open parts
  count as closed (a filled Pencil drawing has no Z; before this it grew as a band, like a line)
  and parts winding against the biggest one are holes, offset by −d; the grown outsides are
  joined and the holes cut out (`buildRegions` with each piece's own holes as `<id>h`). One part
  goes straight to `offsetOutline(shape, d, corners)`, which uses the stroke edges of `strokeSides()` (`core/outlineStroke.ts`, width 2|d|), picks
  the grown or shrunk edge by area, cleans folds with `buildRegions` + `mergeRegions`, and for a
  shrink drops bits closer than |d| to the original outline (thin parts vanish; a neck splits a
  shape in two). `ringsToPieces` sorts the rings into pieces with their holes; `tidyRing`
  (moved here from the builder) rebuilds lines and arcs. The distance is in artboard px (divided
  by the layer's own Scale). In place, one plain piece replaces the outline at the playhead
  (`withShapeAt`); several pieces or holes replace the layer with new ones (the first keeps its
  id). Known limit: in Draw with *Whole animation*, an in-place change of a morphing outline is
  spread by the first pointer-up inside the panel only.

## Outline text (Properties → Text)

- **Outline text** (`#outline-text`) runs `outlineTextSelection()` (`state/actions.ts`, async):
  the selected texts (and texts in selected groups) become path layers in place, keeping their
  id, colours, stroke, effects and transform keys; `reveal` / `textStart` keys go (Reveal is set
  to 1, so the whole text shows). Along a path, the letters are placed as at the playhead.
- Core has no font outlines, so `core/textOutline.ts` traces them: `rasterText(node, along)`
  (browser only, waits for the font through `document.fonts.load` first) draws the letters on a
  canvas at about 200 px per em (at most 16 M pixels), the same way as FoxPack's text
  (`letterSpacing`, alignment, letters placed one by one along a path); `traceRaster` runs Shape
  Pouch's marching squares (`pouchLoops`, step 1 on pixel centres) and fits curves to each loop
  (`fitCurves`, 0.6 px; small round loops such as the dot of an i are fitted again finer, and
  may stay as two curved points); `outlineGeom` makes one loop editable `points`, several one
  compound `geom.d`. Holes run against their letter (nonzero fill). Kerning is the browser's,
  like the other renderers; tested in `textOutline.test.ts` on drawn rasters.

## Gradient fills (Properties → Fill)

- `GradientEditor` (`ui/GradientEditor.tsx`) in the Fill section (not for text): **Paint** is
  Solid / Linear / Radial (`#fill-kind`, `setFillKind`), with the ◇ for `fillGradient`. With a
  gradient: the stop bar (`.grad-bar`: click adds a stop with the colour already there, drag
  moves, drag 40 px down removes when more than two), the chosen stop's colour and opacity, and
  ×. While a gradient shows, the plain Fill colour row is hidden (it is only the fallback).
- Edits go through `state/gradient.ts` (`setFillGradient(id, g, history)`): at the playhead, a
  key when `fillGradient` is animated; *Solid* on an animated gradient writes a one-colour key
  (so it still blends); a new gradient spans the layer's box (`defaultGradient`, fill colour →
  lighter), and sets the fill colour to its middle colour.
- `GradientOverlay` (`ui/GradientOverlay.tsx`, mounted in `Canvas.tsx`): while the editor is open
  (`EditorState.gradientHandles`) and the Select tool has that one layer, the line, its stop dots
  and square ends (radial: centre, edge and a dashed ring) are drawn in screen space through the
  shape element's CTM. Only the handles take the pointer. Drags are one undo step
  (`beginGesture` + `history: false`); Shift keeps the line at 45° steps.

## Canvas overlays (drawn over the artboard, never exported)

Big groups are pictures on the canvas (`ui/pictures.ts`, View menu → *Big groups as pictures*),
see [plans/group-images.md](plans/group-images.md). Drawing previews are in `svg.artboard-draft`
over the artboard.

`CanvasAids.tsx` (rulers, guides, grid, View menu, reference images; solid guides show even with
rulers off, right-click toggles solid) · `PhysicsOverlay.tsx` (throw arrow, path dots) · `PoseOverlay.tsx` (skeleton, Pose tool) · `MotionPathOverlay.tsx`
· `OnionSkins.tsx` · `WidthToolOverlay.tsx` · `ExtendToolOverlay.tsx` · `LowPolyOverlay.tsx` · `PouchOverlay.tsx` (Reach
circle and handle) · `AssistantsLayer.tsx` · `ContextMenu.tsx` (right-click).

## Drawing assistants

- Kinds (`Assistant.kind`): `line` (ruler) and `circle` sit in one place; `parallel` (a→b is a
  direction), `concentric` (centre a) and `vanishing` (vanishing point a, b on its horizon) are
  families (`!isFixed`): `guideFor(as, anchor)` turns them into the line / circle through
  `anchor` (the stroke's start, or the previous pen point); for `vanishing` the line from a
  through `anchor`. Projection and drawing treat `parallel` and `vanishing` as straight (the
  vanishing point's own line is its horizon, a→b) and `concentric` as round (`isStraight`).
  `AssistantsLayer` marks a vanishing point with an ✕ and a faint fan of rays every 15°. Everything
  written below for "parallel/concentric" (whole stroke held, ⌘/Ctrl lets go, preview, grid
  start, pen anchor) applies to vanishing points too.
- **One active assistant** (`EditorState.activeAssistant`, UI state, not in undo; read it with
  `activeAssistantOf(s)`, which also returns null when assistants are hidden or the id was undone
  away). Keys 1–9 / 0 → `pickAssistant(n)` (`App.tsx`); new ones become active; opening a project
  picks its first. At most `MAX_ASSISTANTS` (9). The old `toolOptions.assistSnap` is gone: the
  Snap chip is `toggleAssistSnap()` (same as 0, and back to the last one).
- `assistTracker(active, start, unit)` follows only that one guide: rulers/circles start near,
  let go when the pen moves away, catch again when run along; parallel/concentric hold the whole
  stroke (only ⌘/Ctrl lets go). There is no automatic hand-over between assistants, but the
  active one can change mid-stroke: `push(q, free, activeNow)` switches when it differs (corner
  at the last place on the old guide; on a nearby crossing for two rulers/circles; 0 → free).
  The Canvas also applies a key press while the pen is held still (`assistSwitchRef`, run when
  `activeAssistant` changes). A parallel/concentric assistant picked twice in one stroke gets a
  second guide id (`p~1`). `assistedPath(segments, tracker.guides, …)`.
- Pencil with **Snap to grid and an assistant**: the stroke follows the assistant and only its
  ends go to the grid (`snapStrokeEnds`: an end on a guide moves along it to the nearest grid-line
  crossing, `gridCrossingOn`; a free end to the nearest grid point). A parallel / concentric
  stroke is anchored on the grid point nearest the pen (the hover preview shows it there). A
  stroke that never got on an assistant (`usedAssist` false) is a grid stroke (`gridPath`) as
  before; the grid's live preview is shown only while no sample is on an assistant.
- Pen and point snapping (`snapping.ts`, `Snapper.point(x, y, anchor)`): only the active one;
  parallel/concentric need the anchor (previous pen point) and pull from 4× the snap distance.
- `AssistantsLayer` draws numbers (badges), the active one in pink, the guide being followed, and
  a dashed preview of the parallel/concentric guide under the pointer (Pencil, Pen).

## Pencil

- **Smooth curves** (`pencilMode: 'curves'`) fits cubic Béziers to the stroke (`core/curveFit.fitCurves`,
  Schneider's least-squares fit with Newton reparameterisation, split at the worst sample). Smoothing
  is the error tolerance **in screen pixels** (`curveTolerance(s)`: 1…12 px, quadratic), converted
  with `unit = 1 / zoom`, so the pencil feels the same at any zoom. Before fitting, sharp turns are
  found (`findCorners`: the direction over `reach` before vs after a sample turns more than 65°,
  sharpest in its neighbourhood) and each stretch between them is fitted on its own; a light [1 2 1]
  smoothing (1–4 passes, more at higher smoothing) removes hand jitter (`smooth: false` skips
  it for exact outlines, as the Fill tool's). Nearly straight pieces lose their handles. A loop
  without corners is one fit with a shared tangent across the seam; a loop
  with corners starts at one.
- **Lines & arcs output** (`fitLinesAndArcs`): an arc piece whose ends (nearly) meet, such as the
  outside edge of a ring from Outline stroke (`core/outlineStroke.ts`: outside edge, seam, inside
  edge, seam), is written as two half arcs: three points can't say which way a full turn goes, and
  one arc from a point to itself would draw nothing.
- The three outputs are icon buttons in the bar (`ICONS.pencilCurves`, `pencilRadius`,
  `pencilLinesArcs`); their names and what they do are in the tooltips (`aria-label` too, for
  lessons and screen readers). They are two-tone: `Icon`'s `helper` prop draws the helper shapes
  (`PENCIL_HELPERS`: Bezier handles, the sharp corners behind the rounded ones, the arc's circle and
  centre) thinner and in the accent colour (`--icon-helper`), under the main line. The Pencil tool's icon is a pencil; the Pen's is a nib (`ICONS.toolPen`).
- **Points with radius** thins the stroke (Douglas–Peucker, tolerance in screen px) and rounds the points.
- Corners from the fit (and Space-placed points) keep a handle on each side that do not line up.
  Point select keeps them that way: dragging a handle turns the opposite one only if the two were
  in line (within ~10°) when the drag started (Alt: never).
- **Closing** is decided once in `Canvas.tsx` (pointer up) and passed to every fitter as an explicit
  flag (`pencilToPath(…, { close })`, `fitLinesAndArcs(…, close)`, `gridPath(…, close)`):
  a new drawing closes when it ends within `pencilCloseDist(toolOptions)` screen px of its start
  (`toolOptions.pencilClose`, default 8; 0 = never; *Close within* in the bar). Alt pressed while
  drawing (not held from the start, since Alt at the start means "separate drawing") flips it when
  you let go. Closed by Alt far from the start, Lines & arcs gets a straight segment back
  (`'corner'` + the start point); the curve fitter bridges the gap itself. Continuing a path uses
  the same distance (and Alt) for "ends on the other end". The core functions still auto-close
  when `close` is left out (12 units), for other callers and tests.
- Bar: Pressure, Snap to grid (`#pencil-grid`) and the assistant are icon toggles (`btn-chip
  icon-chip`); the assistant chip shows the active number. *Snap to grid* uses the project grid
  (`canvasPrefs.grid`, size `toolOptions.gridSize` in the View menu): `pencilOnGrid(s)` =
  `toolOptions.pencilGrid` && grid shown; turning it on shows the grid.
- *Redraw* (`#pencil-redraw`, `toolOptions.pencilRedraw`, default on, not saved): on, a stroke
  that starts on the selected drawing away from its ends redraws that part (`redrawFrom` in
  `Canvas.tsx`, hint *Redraw from here*); off, it starts a new drawing (ends still continue it).
- Width, Pressure, the assistant chosen and the grid (shown, size, snap, the Pencil's *Snap to
  grid*) are saved with the project (`project.drawing`, see
  [architecture.md](architecture.md) → Drawing settings kept with the project); other Pencil
  options are for the session.

## Key names on Windows and Linux (`ui/platformKeys.ts`, `core/keyNames.ts`)

UI text (labels, tooltips, toasts, lessons, the Shortcuts list) is written with the Mac symbols
⌘ ⌥ ⇧. Everywhere but a Mac, `showPlatformKeyNames()` (called in both apps' `main.tsx`) shows
them the PC way with `pcKeys`: `⇧⌘D` → `Ctrl+Shift+D`, `⌥⌘V` → `Ctrl+Alt+V`, `⌘-click` →
`Ctrl-click`, `⌘+` → `Ctrl+Plus`, `⌘↵` → `Ctrl+Enter`, and text that already names both
(`⌘/Ctrl`, `⌘ (Ctrl on Windows)`, `Alt (⌥)`) → just the PC name. A `MutationObserver` rewrites
text nodes and `title` / `aria-label` / `placeholder` as React writes them (before paint). It
leaves alone what people make or type: SVG content (the artboard, thumbnails; `<title>`
tooltips are still converted), inputs, text areas, editable text and `[data-keep-keys]`. So:
**write new UI text with ⌘ ⌥ ⇧ and nothing else**, and keep a shortcut in one text node
(`{`⇧${n}`}`, not `⇧{n}`). The shortcuts themselves check `metaKey || ctrlKey` (Ctrl-click and
⌘-click both add to a selection); `IS_MAC` is exported from `platformKeys.ts`.

## Properties panel (`ui/PropertiesPanel.tsx`)

Transform has X / Y / R / S, then Stretch, Direction and Slant (one per row), then the pivot, with a **⊕ Show on canvas** chip (`canvasPrefs.showPivot`, off by default and saved on the device): the ⊕ to drag on the canvas only shows when it is on, as it was easy to grab instead of the layer. Opacity has a Blend row (`node.blend`). **Shadow and blur** (`ShadowSection`, folded by default, hidden in *Simple drawing*): Blur (animatable) and a Drop shadow (`node.shadow`: colour, X, Y, softness, opacity).
Sections (`<Sec id=…>`, foldable with a one-line summary, reorderable, layout remembered:
`PanelSection.tsx`). **A new section id goes into `DEFAULT_ORDER`** (and `SECTION_LABELS` in `viewItems.ts`); one that is missing sorts after the known ones (it used to jump to the top: Heights did). For layers: Transform, Shape, Morph, Motion path, Appearance / Fill /
Stroke / Opacity, Text, Mask, Smear, Physics, Joint (groups in a rig), Timing, Applied effects, Bend, Heights, Pouch. With nothing
selected: Artboard, Style defaults, Animation, Clips, Shortcuts, Colours, Reference images.

**Style defaults** (`StyleDefaultsSection`, id `p-style`): how new things look in this project:
Line width (0.25 steps), Line colour, Fill colour, Shapes (Fill / Outline / Both), Corner radius.
They live in `toolOptions` (`lineWidth`, `lineColor`, `fillColor`, `shapeLook`, `cornerRadius`)
and are kept with the project (`project.drawing`, no undo step, see architecture → Drawing
settings). Every way of making a line reads them: Pencil, Pen (and their previews), Line /
Arrow and shapes (`makeShape` takes them through `ShapeOptions`), text (`makeText` colour), ⇧X
(`swapFillStroke`: a stroke that is new gets the width) and a stroke colour given to a layer
without one (`setPropOn`). The **Width** in the Pencil, Pen and Shapes bars (`LineWidthOption`)
is the same value. **Use … px on every line** (`useLineWidthEverywhere`) gives every stroke the
width as seen on the artboard (divided by the layer's world scale), skipping locked layers and
animated widths; one undo step. Width fields are on 0.25 steps everywhere: `NumberField`'s label
scrub moves by the field's step (< 1) per pixel, Shift 10×.

**Artboard → Fit to content** (`fitArtboardToContent(margin)` in `state/actions.ts`; Margin
remembered in `localStorage` `menagori.artboard.fitMargin`): `core/contentBox.ts` measures what the
draw list draws (so pouch skins, width strokes, smears and masks count) at every keyframe, the
middle between keys, an even spread and the very end (`contentBox`; a still: t = 0). Curves are
flattened finely (their real extremes, not their handles); strokes grow by half their width
(square caps by √2 of it, mitred corners up to SVG's limit of 4), blur by 1.5 × its radius,
shadows add the layer moved by their offset and softened; masks clip to the mask's box; text is
measured with `letterAdvances` (ascent 0.95, descent 0.3 of the size); pieces with no size are
left out (a width stroke barely drawn on leaves one at 0,0) unless round or square ends make
them a dot. `fitPlan` rounds out to whole pixels, adds the margin, keeps 16 to 8192 px
(centring content smaller than 16). `resizeArtboard(w, h, dx, dy)` (also behind
`setArtboardSize`) moves layers with their position keys, guides, references, assistants, the
drawing area and the mirror line, in one undo step named *Fit to content*. Toasts: nothing to
fit, already fits, the new size. Checked on every example against the drawn pixels: never cuts
anything off (within the check's one-pixel sampling), usually within a few px; gradients and
masks are generous.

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
Over 150 layer rows, only the rows in view are drawn (see
[rendering-and-export.md](rendering-and-export.md) → Performance notes); the same goes for the
Layers panel.

## Tablet mode

**Pen buttons** (`core/penButtons.ts`, `ui/penButtonPrefs.ts`, Settings → *Pen buttons*): four
slots (`upperClick`, `upperDrag`, `lowerClick`, `eraser`), an *All tools* row and per-tool
overrides (`penAction(map, tool, slot)`: the tool's own, else All tools). `DEFAULT_PEN_BUTTONS`
is the old fixed behaviour (Extend's upper click is `toolSwitch`; the eraser end erases only with
the Pencil, the Pen and Erase), and the stored map starts as a copy of it, so default per-tool
choices show in their rows. Saved per device (`menagori.ui.penButtons.v1`, read with
`readPenButtons`, which drops anything unknown). `PenUi.runPenAction` runs click actions;
`startUpperButton` pans or zooms (×2 per 150 px up, round where the drag began) as set; the
eraser end is checked first in `Canvas.onPointerDown`: *Erase* erases whatever tool is picked
(except Low-poly, Pose and Polish, whose overlays take the pointer), any other action runs as a
click. The side buttons in the middle of a Pencil stroke have their own row, `map.stroke`
(`upper` / `lower`: *Place a corner*, *Take back a corner*, *Next* / *Previous assistant*, *Nothing*; by
default lower = corner, upper = take back). `Canvas.strokeButton(slot)` runs it, ignoring a
repeat of the same button within 150 ms (the pen can send a press twice); `useTabletButtons`
hands mid-stroke presses to it through `canvasCommands.strokeButton`. *Next assistant* mid-stroke
switches with a sharp corner right where the pen is, like the number keys. Gotcha: many pen drivers lift the
tip (a `pointerup`) and only then send the side button as a press of its own, which found no
stroke and panned. So a stroke stays open (for any pointer type: Chrome on macOS reports a Wacom
pen as a mouse) for `STROKE_HOLD_MS` (150 ms) after its pointerup
(`strokeHoldRef`): a side press in that time is a mid-stroke press, the tip coming down again
after it carries on with the same stroke (`resume`), and otherwise the stroke is finished as
usual. A side button set to *Pan / scroll* in the Wacom driver sends wheel events instead of a
press: mid-stroke the wheel never moves the view, and a new burst (250 ms apart) counts as the
upper button (`wheelInStroke`). `prevTool` (set by
`setTool`) is what *Previous tool* goes back to. *Next* / *Previous assistant* call `nextAssistant()` / `previousAssistant()`
(`state/actions.ts`): 1 → 2 → … → the last → none → 1 (and back the other way), through
`pickAssistant`, so they toast like the number keys.
*Hold as Shift / Alt / ⌘* (side buttons only; `modifierOf`) hands the press to
`ui/penModifiers.ts` (`startModifierHold`) instead of `startUpperButton`, so *Upper, held* is
not used then. While held, a window capture listener redefines `shiftKey` / `altKey` /
`metaKey` (Ctrl off the Mac) on every pointer, mouse and wheel event, so every handler that reads
the key from its event works unchanged (React reads the native event after window capture).
Gotchas: a tip touching down while a side button is held is a *chord* (a `pointermove` whose
`buttons` gain bit 1), so it is turned into a synthetic `pointerdown` (and lifting it into
`pointerup` plus a `click` for a tap) on the element under the pen; and since the Wacom driver can
let go of the side button just before the tip touches, the key stays held 200 ms after the button
is let go, and to the end of a tip press that began then. `PenModifierChip` (App) shows the
held key. The tablet lesson's button texts read the map
(`quickButton`, `penDoes` in `learn/lessons.ts`).

**Quick menu** (the round menu at the pen tip, `QuickMenu` in `PenUi.tsx`): the items fixed in
**Settings → Pen buttons → Quick menu** (`QuickMenuSettings` in `SettingsDialog.tsx`, at the top of the tab, above the buttons table: up to
`MAX_FIXED` = 6, tools or the actions in `QUICK_ACTIONS` / `QUICK_ACTION_ITEMS`: Play, Undo,
Redo, Duplicate, Delete, Fit), in the order picked, then the `recent` (0–`MAX_RECENT` = 8)
tools used last that are not fixed; until enough tools were used, the toolbar's order fills
in (`quickMenuIds` in `core/quickMenu.ts`). Items that don't exist now are left out (Play in a
still, tools hidden in this view). Every tool picked counts as used (`noteToolUsed`, from an
effect in `QuickMenu`, which is always mounted; a mode counts as its tool, Extend → Point
select). Both are saved on this device (`ui/quickMenuPrefs.ts`: `menagori.ui.quickMenu.v1`,
`menagori.ui.recentTools.v1`). Default: Select, Play, Redo, Fit + 5 last used tools.

`PenUi.tsx` (side buttons, quick menu, pen bar with zoom/rotate sliders) and `TabletSlider.tsx`
(a slider under any tapped number field). Fields that commit on blur get their value applied
live during a slider drag (synthetic input + blur under `holdHistory`), and a drag is one undo
step. Every value the slider makes is snapped to the target's `step` and clamped to `min` / `max`
live (not after the field commits): registered fields pass them (`FieldDef.step`: 1 by default,
0.25 for stroke width); other fields give `min` / `max` / `step` attributes, or `data-min` …
on `inputMode="decimal"` text fields. Without a step, `type="number"` counts in whole numbers
and decimal text fields in 0.1. A new number field should set its limits and step. The slider
sits above every popup (`z-index: 100`; menus portalled to `<body>` use 90), and a popup that
closes on a press outside must ignore presses on it: `if (onTabletSlider(e)) return;` in its
`pointerdown` handler, or tapping − / + closes the popup that holds the field. `dragGuard.ts` ends drags whose pointer-up the browser lost.

## Width graph

`ui/WidthProfileEditor.tsx`, in the Width tool's bar (compact) and in Properties → Stroke
(`StrokeStyleFields`, every single path / shape with a stroke style): the profile as the stroke
straightened out (sampled with `widthAt`, so it is the same smooth curve the renderers draw),
start on the left. ◆ on the top edge: drag along / up and down (down to the middle = 0; Shift:
5 % and ×0.25 steps), press the graph to add a point there (already dragging), double-click to
remove (a profile left all ×1 becomes Uniform). Edits through `setWidthProfile` under
`beginGesture` + `holdHistory`, so a drag is one undo step. A uniform line shows two ◆ at ×1;
dragging one makes a profile. With several layers selected (Width bar, or the multi-selection Appearance section) it edits all of them (`ids`): the graph shows the first one's profile, *Mixed* when they differ, and a change gives them all the same.

## Point select bar

`case 'direct'` in `Tools.tsx`: **Points | Extend / Shorten** (`PointMode`), **Circles**, the
joined-points chip (`#join-points`, `toolOptions.joinPoints`), then only while points are
selected: Point radius, Height (low-poly faces, or points that have one), Morph pin (morphing
outlines: `tracks.shape`), Cut at point (one point). Simplify is not in
the bar (Properties → Shape, the right-click menu, or Polish → Lines & arcs with its own
Tidiness): the bar was too crowded.

## Circles (Point select)

- `toolOptions.showCircles` (`#circles-chip` in the Point select bar). `ui/CircleEditOverlay.tsx`
  draws `core/circleEdit.ts` `circlesOf(shape)` for the selected path at the playhead: existing
  arcs (`arcEdit` runs; a closed outline that is one circle is one item, `whole`) and rounded
  corners (fillet circles from `corners()`; sharp corners get none). Screen mapping through the
  path element's CTM. Dashed ring + centre dot (move), knob from `knobOf` (resize), radius label.
  A drag starts `beginGesture`, then `editShape(…, false)` with `moveCircle` / `resizeCircle`
  from the shape as it was when the drag began, so it is one undo step and keys the playhead.
- `resizeCircle`: corner → `radius` (clamped to what fits: `max`); arc → if the segments before /
  after are straight lines it is tangent to (`tangentLine`, within 3°), the new centre is found
  on their offset lines (`centreBetween` for two, `centreLinePoint` for one, the other end kept);
  otherwise (parallel lines, curves, corners) it grows round its centre. `layArc` re-lays the
  same points on the new circle with arc handles. `moveCircle`: corner → moves the corner point
  until its fillet centre is at the target (a few steps); arc → moves its points with handles.

## Repeat

- `ui/RepeatPanel.tsx` (right-click → *Repeat…*, ⇧⌘D; `EditorState.repeatOpen`, opened at the
  canvas's top right so the preview shows): Grid / Round / Along a path, Delay each (animated
  projects). The selection's box is measured once on screen and taken into its parent's
  coordinates. Every change calls `repeatPreview` (`state/actions.ts`): the first call
  `beginGesture()`, each one rebuilds from the project as it was (like Grow / shrink), so the
  preview is real; `repeatFinish` keeps it (selects the new group) or undoes it. Layers in
  different groups are not repeated together. Core: `core/repeat.ts` (`repeatPlacements`,
  `buildRepeat`, `pathPolyline`; tested): copies are `cloneWithNewIds` moved with
  `shiftPosition`; a copy that turns is wrapped in a group turned round its point (its own
  animation stays exact); Delay shifts copy k's keys by k × delay (`applyShift`). Along a path the
  selection itself moves to the path's start.

## Erase and Mirror

- **Erase** (`tool: 'erase'`, key E; `toolOptions.eraseSize`; the Pencil bar's `#pencil-erase`
  chip switches to the tool, the Erase bar's `#erase-off` chip back to the Pencil): `Canvas.tsx` collects the sweep in artboard coordinates (radius
  = Size / 2 screen px, × 0.5–1.5 with pen pressure; a pen's eraser end, button 5 / buttons 32,
  erases with the Pencil, the Pen or the Erase tool, so it gets past the "main button
  only" check), shows it as a red band (`.erase-trail`) and a size circle while hovering, and on
  release calls `eraseSweep` (`state/actions.ts`): `core/erase.ts` `eraseAlong` on a copy of the
  tree (each layer in its own coordinates through `insideMatrix`), then one edit only when
  something changed. Lines: samples within the radius (plus half the stroke width) go, the kept
  runs are cut out exactly with polish `piece` (a closed outline's two end runs are joined).
  Filled shapes: `buildRegions` of the outline and the swept band (`outlineStroke`, round), the
  regions only inside the shape kept (`ringsToPieces`, `tidyRing`). The first piece keeps the
  layer (a shape key at the playhead when its outline is animated); the others are static copies.
  Width profiles are dropped on erased lines. Entered group: only its layers.
- **Mirror** (`project.mirror = { a, b, copies, off? }`, editor only, read by `parseProject`):
  placed with the Assistant tool when its kind is *Mirror* (`toolOptions.assistKind`; not an
  `Assistant`, so it never takes the active slot and works with any of them), drawn by
  `AssistantsLayer` (`MirrorMark`: dashed teal line, or spokes round a centre; dots
  `data-mirror-handle`, line `data-mirror`). New layers from the Pencil, Pen and Shapes go through
  `addDrawn(node, near)`, which adds `core/mirror.ts` `mirrorDrawing` results in one edit (`near`:
  the Pencil's Close within, else 8 screen px). Hidden with **Show** (assistants) or `off`.
  `MirrorChip` (Pencil, Pen, Shapes bars) toggles `off`.

- **Drawing area** (tool D, `project.drawArea = { add, sub, outside?, off? }` on the artboard,
  editor only, read by `parseProject`; `setDrawArea`, `activeArea` in `state/actions.ts`).
  `Canvas.tsx`: free hand collects a ring while dragging; polygon (`toolOptions.areaMode`) adds a
  corner per click and closes on the first corner (9 screen px), a double-click or Enter
  (Backspace / Esc in the canvas key handler); Shift / Alt at the start add / cut out, otherwise
  the ring replaces the area; tiny rings are ignored (`finishArea`). Drawn in the artboard SVG
  (`areaView`): marching ants, the rest dimmed while the Pencil, Pen, Shapes or the tool itself
  is in use, and `#kf-area-clip` round `draftView` so the preview shows only what is kept.
  `core/drawArea.ts`: `inArea` (in an add ring and not a sub ring; `outside` turns it round),
  `clipLine` (erase's `cutLine`, so kept stretches are exact), `clipFill` (regions of the outline
  and the area rings whose inside point is in the area), `clipToArea` for a freshly drawn layer.
  `addDrawn` cuts to the area first, then mirrors (copies are not cut); `eraseSweep` passes the
  area to `eraseAlong` (only regions / samples in it go). Overlapping add rings draw their
  overlap as a hole in the ants and clip (even-odd) but still count as inside for the tools.
  Continuing an existing Pencil drawing is not limited (only new layers are cut).
- `polish/geometry.ts piece` fixed while building this: two cuts on one segment found the second
  by `a.t / b.t`, wrong because a segment's t is not even along it; it now finds it by place.

## Text: typing on the canvas, along a path

- **Typing** (`ui/TextEditOverlay.tsx`, mounted in `Canvas.tsx`; `EditorState.textEdit = { id,
  fresh }`): the Text tool's click (a new text: `fresh`, its placeholder selected; or a text it
  hits) and a Select double-click on a text open it. An `<input>` sits in the text's own
  coordinates (a wrapper with the text element's screen CTM as a CSS matrix: font size, spacing,
  turn and scale match), placed from `geom.x / y`, the anchor and the measured width
  (`letterAdvances`); the SVG text is hidden by a generated style while it shows. The first
  change is `beginGesture()`, every key `editNode(…, false)`, so the edit is one undo step.
  Enter, Esc, blur finish; an empty text is removed. Text stays one line (newlines become
  spaces), as in the model. Text along a path still jumps to Properties (`menagori:edit-text`).
- **Along a path** (Properties → Text: `#text-path` *Along*, `TEXT_START` *Start %* with its ◇,
  *Other side*): `geom.onPath = { id, flip }`, candidates from `pathCandidates` (every layer with
  an outline). See [rendering-and-export.md](rendering-and-export.md) → Text along a path.

## Popups and the colour picker

- **Every popup stays on screen**: `ui/fitOnScreen.ts`. `useFitOnScreen(ref, open)` (after each
  render and on resize) or the `keepOnScreen` ref callback (popups that never change while open)
  move a popup inside `visibleBounds` (the window, cut down by every ancestor that clips) and,
  if it is still too tall, give it a smaller height so it scrolls. Used by the right-click menu,
  the app menu, the Draw scope question, tool hints, the Polish menu, the Grow / shrink panel,
  the colour picker, and the View and Zoom menus. **A new popup must use it.**
- Popups inside the canvas (View, Zoom) are put on the page itself (`createPortal` to
  `document.body`, placed with `aboveButton(button)`), because the canvas clips what sticks out:
  a short window used to cut the View menu off. **A portaled popup must spread `portalEvents`**
  on its outer element: React still passes its events up to the components it is written in, and
  the canvas would start a drag on pointer-down and take the pointer, so no click arrived.
- **Colour picker** (`ui/ColorPicker.tsx` + `ui/colorPicker.css`, no editor state, so FoxPack
  uses it too): a button (`swatch-hit` fills a `.swatch`; `swatch-btn` is its own swatch) that
  opens a panel with a saturation / brightness square, a hue strip (both work with the arrow
  keys; Shift: bigger steps), the hex code, an eyedropper, recent colours and a palette. Esc or
  a press outside closes it. **Eyedropper**: the app can give its own (`setScreenPicker`); menagori
  does (`ui/canvasPick.ts`, loaded by `ColorInput`), so it works in every browser: the pointer
  becomes a crosshair with a loupe showing the colour under it, a click on the canvas picks it,
  Esc or a click outside the canvas cancels (the panel stays open; while picking it ignores its
  own Esc and outside clicks). It samples the picture, not the screen (`canvasSampler`): the
  background, reference images behind, the layers at the playhead (`staticSvg`) and reference
  images in front, drawn once at the screen's scale (at most 4096 px a side); reference images
  count at full strength (their Opacity is a tracing aid), so a pick gives the picture's real
  colour; where nothing is drawn nothing is picked. FoxPack sets none and keeps the browser's
  EyeDropper (Chrome, Edge). It is the same in every browser (the
  browser's own picker differed a lot). menagori uses it through `ui/ColorInput.tsx`: a drag in
  the square or strip is one undo step (`beginGesture`, then the live changes under
  `holdHistory`), a single pick is its own step, and picked colours go into the recent colours.
  FoxPack's `FpColor` does the same with its own `beginGesture` / `endGesture`.
- **Class names**: the ⌘K command palette owns `.palette*`; Properties → Colours lists its
  swatches in `.used-colors` (it was `.palette`, which picked up the command palette's box). Don't add
  `<input type="color">`: use `ColorInput` (menagori) or `ColorPicker` (FoxPack).

## UI rules

- Plain, short wording; tooltips say what a setting does and what its extremes look like.
- Every action undoable (one step per user action; drags use `beginGesture`).
- The selected option of a choice must be visible (segmented `.seg` buttons with `.on`, not
  look-alike plain buttons).
- Narrow panel: one setting per row when labels and values would not fit; units next to numbers.
- Shortcuts are listed in [features.md](features.md) and the Shortcuts section; update both.
