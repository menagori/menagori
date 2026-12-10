# Architecture

How Velori is put together: the data model, the store, the draw path and storage.
Update this file when any of these change. (Index: [CLAUDE.md](../CLAUDE.md).)

## Two apps, one code base

- `index.html` → `src/main.tsx` → `src/App.tsx`: **Velori**, the editor.
- `foxpack/index.html` → `src/foxpack/main.tsx`: **FoxPack**, the scene / video editor ([foxpack.md](foxpack.md)).
- `foxpack/parity.html` → `src/foxpack/dev/parity.ts`: a developer page comparing FoxPack's WebGL drawing with SVG.
- `vite.config.ts` builds all three as separate entry points.

Both apps share `src/core` (model, geometry, renderers' draw list) and the browser library in
IndexedDB (`src/state/library.ts`, `src/state/imageStore.ts`).

## The project model (`src/core/types.ts`)

Core rule: **everything that moves is a keyframe.** Presets, effects, loop tools and bends only
write keyframes.

- `Project`: `format: 'velori'`, `version`, `name`, `width`, `height`, `fps`, `duration` (s),
  `background`, `nodes` (the layer tree, top of the list = front), `generators` (§ Generators), plus editor extras: `guides`,
  `references` (reference images; never exported), `assistants` (drawing assistants; never
  exported), `clips` (named stretches of the timeline), `seams` (hide seams between touching shapes).
- **Shapes with holes or several parts** are paths with path data (`geom.d`, no `geom.points`),
  made by the shape builder, combine, Erase, Grow / shrink and SVG import. Every renderer fills
  them by the **nonzero** rule: a hole is a ring running the other way. SVG import turns paths
  with `fill-rule="evenodd"` (own or inherited) into the same picture under nonzero by turning
  rings round by how deeply they are nested (`core/fillRule.ts` `evenOddAsNonzero`; the data is
  left exactly as it was when nothing needs turning). Rings that cross each other can't be
  matched that way and stay as they are. Polish: [polish.md](polish.md) → Shapes with several
  parts or holes. They can't be edited point by point, but they resize, turn, flip and mirror:
  `transformGeometry` moves every point and handle of every part (`transformD` in
  `core/transformGeom.ts`; animated *Outline* keys too), so they stay path data. **Separate
  parts** (right-click menu, `separatePartsSelection` in `state/actions.ts`) makes one layer per
  piece (`splitPieces` in `core/shapeBuilder.ts`: each outside with the holes inside it); a piece
  of one part becomes points. Width / Height (Properties) stay off for them. Plan and what is
  left: [plans/compound-paths.md](plans/compound-paths.md).
- **Still or animated** (`Project.mode`, `core/projectMode.ts`). New projects are **stills**
  (`emptyProject()`); the first-run sample is animated. Read the mode with `projectMode(p)` /
  `isStill(p)`: files saved before modes existed have none, and count as animated when
  `hasAnimation(p)` (any keys, effects, smear, bend, driven props, clips or generators).
  `parseProject` fills the mode in. A still is the same model with the same renderers: the UI
  hides what needs a timeline (`ui/viewItems.ts`: `TIME_ONLY_TOOLS`, `TIME_ONLY_SECTIONS`, key
  buttons, the timeline, effects, *Use in FoxPack*, and in tablet mode the pen bar's Play and timeline
  buttons and the quick menu's Play); `togglePlay` and `stepFrames` do nothing.
  **Add animation** (`addAnimation()`) only sets the mode. **Make still** (`makeStill()`, asks
  first) replaces the project with `flattenAt(project, playhead)`: every property fixed at its
  value then (`resolveProps`, so motion paths and auto-orient are included; animated sizes are
  baked into the outline; a morph keeps the key's own points on a key, the exact morph outline
  between keys), and keys, effects, smear, bend, driven props, clips and generators removed.
  Both are one undo step. `projectMode.test.ts` checks for every example that the still draws
  the frame it was made from (outlines within ¼ px: on a key the still keeps the drawn key,
  which the morph resamples slightly; smears are left out, they only exist in motion).
- `SceneNode` (a layer): `id`, `name`, `type` (`group`, `path`, `rect`, `ellipse`, `text`),
  `base` (static values of animatable properties: x, y, rotation, scale, opacity, fill, stroke,
  strokeWidth, draw, fillOpacity, reveal, dashOffset, stretch / stretchAngle (optional:
  missing = 0, see `core/stretch.ts`), …), `anchor` (pivot, local coords), `geom`
  (the outline: points, rect/ellipse sizes, text), `tracks` (keyframes per property), `children`.
  Optional features hang off the node: `effects` (effect clips = bars on the timeline), `mask`,
  `autoOrient`, `strokeStyle`, `widthProfile`, `smear`, `pouch` / `pouchContent`, low-poly
  `meshRole` / `bend` / `autoFill`, `hidden`, `locked`, `driven` (props a generator writes).
- `SceneNode.named`: the name is the user's (set by `renameNode`, and by SVG import when the
  file named the element), not one Velori made up (`Rectangle 3`, `path-12`). Copies, splits and
  outlines keep it (they spread the node); Auto-rig's part groups take it from their layer. Only
  named layers will go into an exported SVG's ids (see
  [plans/svg-names-and-clean-export.md](plans/svg-names-and-clean-export.md)). Old projects have
  no named layers until something is renamed.
- `Keyframe`: `time`, `value`, `easing` (named or a custom cubic curve), and for motion paths the
  curve handles (`pathIn` / `pathOut`, see `core/motion.ts`).
- Values at a time: `core/interpolate.ts` (`valueAt`, `resolveProps`) evaluates tracks with their
  easing; outlines blend through `core/morph.ts`; size tracks through `core/size.ts`; gradient
  fills through `core/gradient.ts` (`lerpGradient`).
- Layer look: `base.blur` and `base.skew` (animatable), `node.blend` and `node.shadow` (fixed); see [rendering-and-export.md](rendering-and-export.md) → Blur, shadows, blend modes, slant.
- `Project.mirror` (mirror drawing, editor only, like `assistants`): see [editor-ui.md](editor-ui.md) → Erase and Mirror.
- `Project.drawing` (`DrawingSettings`, editor only): the style defaults (`lineWidth`, on 0.25
  steps; older files' `pencilWidth` is read as it; `lineColor`, `fillColor`, `shapeLook`
  fill / outline / both, `cornerRadius`), the pencil's pressure and assistant
  (`assistant`: an id, or null for none; missing means the first) and the grid (`grid`,
  `gridSize`, `snapGrid`, `pencilGrid`), so a project opens the way it was drawn. Checked by
  `projectFile.cleanDrawing`. See Editor state → Drawing settings.
- **Text along a path**: `geom.onPath = { id, flip? }` names any layer with an outline; the
  animatable `textStart` (% of its length) says where. See `core/textPath.ts`.
- **Gradient fills** (`fillGradient`, `core/gradient.ts`): a text value, so it keys, copies,
  stores and spreads like a colour: `"linear x1 y1 x2 y2|at #rrggbb opacity|…"` or `"radial cx cy
  ex ey|…"` (centre and a point on the edge). Points are in the layer's own (outline) coordinates.
  Empty or missing = the plain fill colour. It paints only while `fill` is on; `fill` stays the
  fallback colour (plotter, colour lists), set to the middle colour by the editor. Keys with
  different stop counts blend (`withStopsAt` adds the missing stops where the other key has them,
  which does not change how a gradient looks); different kinds hold, so the editor keeps one kind
  per layer (`setFillKind` converts every key). Anything that moves an outline must move the
  gradient too: `transformGeometry` maps it (base and keys); the shape builder / combine map it by
  the shape's matrix; Copy style stores it as fractions of the layer's box (`outlineBox`).
- Files: `core/projectFile.ts` (`parseProject` / `serializeProject`, `.velori.json`). *Save*
  writes compact JSON (`serializeProject(p, false)`; indentation made files about 2.5× bigger);
  the showcase generators keep one value per line so git diffs of `examples/` stay readable. The parser
  copies top-level fields one by one: **a new top-level field must be added there** (generators
  once went missing this way).
  Old files must keep opening: add defaults when reading rather than changing old data.
- Tree helpers: `core/tree.ts` (`walk`, `findNode`, …). Ids: `core/ids.ts`.

## Editor state (`src/state/store.ts`)

One state object (`EditorState`): the `project`, selection (`selectedIds`, `selectedId`,
`selectedPoints`, `selectedKeys`, `selectedEffect`), `time`, `tool` and tool options, canvas
preferences, play state, tablet mode, recent colours, toasts…

- `useEditor()` subscribes React components; `getState()` reads outside React.
- `edit(fn, { history })` clones the project, lets `fn` mutate the clone, pushes an undo step
  (unless `history: false`) and schedules autosave. Then `shareUnchanged(prev, draft)`
  (`core/share.ts`) swaps every part that came out equal back to the object it was before
  (array items matched by `id`), so a change to one layer leaves every other layer the same
  object. The canvas, the Timeline's row cache and the Colors section rely on this (they skip by
  object). **Never mutate `state.project` (or anything from `getState()`) in place**: history
  steps and the current project now share objects. Cloning plus sharing costs ~4 ms on a
  1,200-layer project.
- `edit(fn, { only: ids })`: the edit changes only those layers (and what is inside them).
  Only they are copied (`copyLayers` in `core/share.ts`, with the groups around them as new
  objects); everything else, including the project's other fields, is shared, so `fn` must not
  touch anything else. Drags use it (`editNode`, `setProp`, `setPropEach`, `editShape`,
  `moveByScreen`, the resize / rotate handles' `liveEdit`, key moves and joined points), so a
  drag costs the same in a project of ten layers or ten thousand. Projects with generators take
  the full path (they rewrite other layers).
- `lookupNode(nodes, id)` (`core/tree.ts`): `findNode` through an id index made once per layer
  list. For lists from the state (never changed afterwards); UI code reading the state uses it.
  Inside `edit()` callbacks use `findNode` (a draft changes after its first lookup).
- `useEditor()` re-renders on every change; `useEditorPick([...keys])` only when one of those
  keys changes (LayersPanel and Timeline use it, so panning or a toast doesn't redraw them).
- Drags: call `beginGesture()` once at the start (one undo step), then `edit(…, { history: false })`
  on every move. `holdHistory(true)` suppresses undo steps from code that would add them (the
  tablet slider uses it to apply fields that commit through their own handlers).
- **Undo steps** are `{ project, label?, meta?, at }` (`past`: the project before each change;
  `future`: the project after each undone change). Name a step with `edit(fn, { label })`,
  `beginGesture(label)` or, for an action that does some work first, `nameNextStep(label)` just
  before its `edit` (it names the next step made in the same task and is forgotten at its end).
  Unnamed steps are named in the History panel by comparing the two versions
  (`core/historyLabel.describeChange`: "Moved Box", "Recoloured 3 layers", "Deleted Star, added
  Copy"). `meta: { kind: 'polish', steps }` marks polish runs (script ids and settings) so they
  can become recipes. `historyRows()` lists every step (done, then undone), `jumpToStep(n)` goes
  to just after the first n, `clearHistory()` forgets them. History is not kept across reloads
  (versions are for that). `HISTORY_LIMIT` steps are kept.
- `setUi(patch)`: selection and other non-project state (no undo).
- **Drawing settings kept with the project**: the live values stay in `toolOptions`
  (`lineWidth`, `lineColor`, `fillColor`, `shapeLook`, `cornerRadius`, `pencilPressure`,
  `gridSize`, `pencilGrid`), `canvasPrefs` (`grid`, `snapGrid`)
  and `activeAssistant`, so nothing that reads them changed. A `setUi` patch touching any of those
  three calls `syncDrawing()`, which copies them into `project.drawing` (no undo step) and
  autosaves. `replaceProject` and the first load apply `drawingPatch(project)`: stored values over
  the current ones (a project without them keeps what the editor has; its assistant is the first).
  Undo, redo, History jumps and restoring a version keep the open project's `drawing`
  (`keepDrawing`), so going back in time never changes the pencil or the grid. The device-wide
  `velori.ui.canvas` still remembers the grid, as the start for projects without settings.
- Draw / Animate (`phase`, `phaseOf`, `setPhase`, `editScope`) and how edits in Draw are spread
  to the whole animation: see [editor-ui.md](editor-ui.md) → Draw and Animate.
- Generators (below) run inside `edit()`: `toInputView` before `fn`, `fromInputView` after it.
- `src/state/actions.ts`: every editing command the UI calls (add layers, group, align, morph,
  mask, effects, retime, clips, low-poly, pouch, Use in FoxPack, …). Put new commands here,
  with the geometry itself in `core`.

## Generators (`core/generators.ts`)

Stored settings that write keys: physics, pins, look at, hold, springs, skins, live scripts
(plans: [plans/physics-and-ik.md](plans/physics-and-ik.md), motion plan Phase 8). Everything
stays keyframes:

- `Project.generators`: `{ id, kind, label, from, to, settings, off? }`. Built: physics
  (`core/physics/generator.ts`, loaded lazily with planck) the constraints pin / look at / hold
  (`core/constraints.ts`), springs (`core/springs.ts`), skins (`core/skin.ts`) and live scripts
  (`core/liveScripts.ts`, [motion-scripts.md](motion-scripts.md) → Live scripts), all registered
  by `state/store.ts`; see [rigging.md](rigging.md). Run order (rank): hold 1, pin 2, look at 3,
  spring 3.5, physics 4, skin 5, live script 6. Each kind registers a
  `GeneratorImpl` (`rank` = run order between kinds, `writes`, `reads`, `run`, optional
  `cacheKey`, `remapTimes` and `ready`).
- **`run` is synchronous; an answer that comes later** (a custom live script in the sandbox)
  is handled by the kind: `run` gives the last result it has and asks for a run; `cacheKey`
  says the result isn't there yet, so the runner calls `run` again once it is; the store's
  `refreshGenerators(fn?)` runs the generators again without an undo step (and without the
  Draw view's spreading) when the answer comes. Such a kind also has `seed`: opening a project,
  undo and redo call `seedGenerators`, which hands each the project and its input view so it can
  take the tracks it wrote as its result for those inputs (nothing runs until something
  changes). Live scripts (custom) and big physics worlds (a Web Worker) work this way.
- `SceneNode.driven[prop] = { by, input }`: `tracks[prop]` holds the **result** (what every
  renderer, export and FoxPack reads); `input` holds the **user's own keys** under it.
- **Editing sees the input.** `edit()` calls `toInputView(draft)` (driven tracks show their
  input), runs `fn`, then `fromInputView(draft)` (what `fn` left becomes the input, and
  `runGenerators` writes the results again). So no action needs to know about generators, and
  undo snapshots hold results. The editing UI (timeline, graph editor, key buttons, key
  selection, undo's `liveRefs`, ⌘A) reads keys from `inputView(project)`: a memoized,
  structurally shared copy that is the project itself when nothing is driven. The canvas and
  the Properties values read the project (the result).
- `runGenerators`: removes generators with nothing left to write (their layers deleted), keeps
  `driven` entries exactly in step with what is written (new ones take the keys there as input,
  dropped ones get their input back), then runs each in order (`rank`, then parents first),
  each seeing the tracks as the ones before left them. Results are cached per generator by an
  input key (the generator, and base / anchor / tracks / geom of every layer it reads or writes
  and their parents: `layersKey`).
- `off` shows the input; `removeGenerator` restores it; `makeEditable` writes the result as
  plain keys and drops the generator. A kind this build doesn't know (a newer file), or one
  whose `ready(g)` is false (a live script whose script isn't on this device or isn't trusted),
  is *frozen*: its props are left exactly as they are (`isFrozen`), and `makeEditable` keeps
  them as the keys.
- Copies (`cloneWithNewIds`: duplicate, paste) drop `driven`: generators aren't copied.
- Time edits move generator ranges with the timeline (`remapGenerators`, called from
  `remapClips`).
- Coordinates for generators: `core/rigSpace.ts` (`worldMatrix`, `parentMatrix`, `worldPivot`,
  `worldAngle`, `toParentProps`: exact under stretched parents, `unwrapAngles`). Sampled motion
  becomes keys through `core/bake.ts` (`samplesToKeys`: cut at events, each piece fitted by
  `keyReduce`; a free flight is about one key per bounce).

## Storage

- **Library** (`state/library.ts`): every project autosaves into IndexedDB with name, last change
  and an SVG thumbnail. The Projects window lists them; FoxPack reads assets from here.
- Autosave of the open project is debounced; the library copy is written a little later
  (`saveCurrentToLibrary`, called directly before switching projects or sending to FoxPack).
- **Versions** (`state/versions.ts`, rules in `core/versions.ts`): per library project, IndexedDB
  stores `versionMeta` (list: time, name, reason, size, hash, thumb) and `versions` (the project
  with references as `idb:<id>`; the `images` store keeps each image once and never deletes, so
  versions share them). Automatic versions on open, every 10 minutes of editing
  (`startAutoVersions`, started in `main.tsx`) and before big one-shot changes (`versionBefore`:
  Polish / recipes on the whole drawing, imports, Optimize, the plot tidy-up; at most one per two
  minutes). An unchanged project (same hash as the newest version) is not saved again. Named
  versions (⌥⌘S, *Save version…*) are kept until deleted; automatic ones are pruned after each
  save by `versionsToPrune` (all from the last day, then the last of each day for 30 days, then a
  size cap, oldest first). *Restore* is one undo step (`replaceAsStep` in the store) after saving
  the current state as *Before restoring*; *Open as a copy* opens a new project. Deleting a
  project deletes its versions. *Save project file* writes them as an optional `versions` array
  (plus `versionImages` for images the project itself lacks) unless *Include versions*
  (Velori menu, under Save; the same switch as *Put versions in saved project files* in the
  Versions window) is off (per device); `parseProject` ignores both, `openProjectFile` puts them
  back into the library (`versionsFromFile`).
- Reference images and FoxPack media are stored as blobs (`state/imageStore.ts`, `idb*` helpers).
- **Renamed from Keyfox**: the app was called Keyfox. Old data still opens: `parseProject`,
  autosave and `loadFromLibrary` accept format `"keyfox"` (`withCurrentFormat`); the IndexedDB
  database `keyfox` is copied into `velori` once (`moveLegacy` in `imageStore.ts`); and
  `state/legacyNames.ts`, imported first by both apps, moves `keyfox.*` localStorage keys to
  `velori.*`. These are the only places the old name should appear.

## The draw path (summary; details in [rendering-and-export.md](rendering-and-export.md))

```
project + time ──► core/drawList.ts ──► draw items (layers, shapes, text, fades, masks)
                                         ├─► svgExport.staticSvg ─► PNG / GIF / WebP / APNG / video / thumbnails
                                         └─► FoxPack GL renderer (via core/scene.ts)
project + time ──► ui/SceneSvg.tsx (React SVG: the editor canvas, with ids for picking and editing)
project ─────────► svgExport.animatedSvg (CSS @keyframes + SMIL, the animated SVG file)
```

The still frame from `staticSvg` mirrors `SceneSvg` exactly; the two must be changed together.
