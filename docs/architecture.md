# Architecture

How Keyfox is put together: the data model, the store, the draw path and storage.
Update this file when any of these change. (Index: [CLAUDE.md](../CLAUDE.md).)

## Two apps, one code base

- `index.html` → `src/main.tsx` → `src/App.tsx`: **Keyfox**, the editor.
- `foxpack/index.html` → `src/foxpack/main.tsx`: **FoxPack**, the scene / video editor ([foxpack.md](foxpack.md)).
- `foxpack/parity.html` → `src/foxpack/dev/parity.ts`: a developer page comparing FoxPack's WebGL drawing with SVG.
- `vite.config.ts` builds all three as separate entry points.

Both apps share `src/core` (model, geometry, renderers' draw list) and the browser library in
IndexedDB (`src/state/library.ts`, `src/state/imageStore.ts`).

## The project model (`src/core/types.ts`)

Core rule: **everything that moves is a keyframe.** Presets, effects, loop tools and bends only
write keyframes.

- `Project`: `format: 'keyfox'`, `version`, `name`, `width`, `height`, `fps`, `duration` (s),
  `background`, `nodes` (the layer tree, top of the list = front), `generators` (§ Generators), plus editor extras: `guides`,
  `references` (reference images; never exported), `assistants` (drawing assistants; never
  exported), `clips` (named stretches of the timeline), `seams` (hide seams between touching shapes).
- `SceneNode` (a layer): `id`, `name`, `type` (`group`, `path`, `rect`, `ellipse`, `text`),
  `base` (static values of animatable properties: x, y, rotation, scale, opacity, fill, stroke,
  strokeWidth, draw, fillOpacity, reveal, dashOffset, stretch / stretchAngle (optional:
  missing = 0, see `core/stretch.ts`), …), `anchor` (pivot, local coords), `geom`
  (the outline: points, rect/ellipse sizes, text), `tracks` (keyframes per property), `children`.
  Optional features hang off the node: `effects` (effect clips = bars on the timeline), `mask`,
  `autoOrient`, `strokeStyle`, `widthProfile`, `smear`, `pouch` / `pouchContent`, low-poly
  `meshRole` / `bend` / `autoFill`, `hidden`, `locked`, `driven` (props a generator writes).
- `Keyframe`: `time`, `value`, `easing` (named or a custom cubic curve), and for motion paths the
  curve handles (`pathIn` / `pathOut`, see `core/motion.ts`).
- Values at a time: `core/interpolate.ts` (`valueAt`, `resolveProps`) evaluates tracks with their
  easing; outlines blend through `core/morph.ts`; size tracks through `core/size.ts`.
- Files: `core/projectFile.ts` (`parseProject` / `serializeProject`, `.keyfox.json`). The parser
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
  (unless `history: false`) and schedules autosave. Projects are small; cloning is fine.
- Drags: call `beginGesture()` once at the start (one undo step), then `edit(…, { history: false })`
  on every move. `holdHistory(true)` suppresses undo steps from code that would add them (the
  tablet slider uses it to apply fields that commit through their own handlers).
- `setUi(patch)`: selection and other non-project state (no undo).
- Generators (below) run inside `edit()`: `toInputView` before `fn`, `fromInputView` after it.
- `src/state/actions.ts`: every editing command the UI calls (add layers, group, align, morph,
  mask, effects, retime, clips, low-poly, pouch, Use in FoxPack, …). Put new commands here,
  with the geometry itself in `core`.

## Generators (`core/generators.ts`)

Stored settings that write keys: physics, pins, look at, hold, springs, skins (plan:
[plans/physics-and-ik.md](plans/physics-and-ik.md)). Everything stays keyframes:

- `Project.generators`: `{ id, kind, label, from, to, settings, off? }`. Each kind registers a
  `GeneratorImpl` (`rank` = run order between kinds, `writes`, `reads`, `run`, optional
  `cacheKey` and `remapTimes`).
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
  and their parents).
- `off` shows the input; `removeGenerator` restores it; `makeEditable` writes the result as
  plain keys and drops the generator. A kind this build doesn't know (a newer file) is
  *frozen*: its props are left exactly as they are.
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
- Reference images and FoxPack media are stored as blobs (`state/imageStore.ts`, `idb*` helpers).

## The draw path (summary; details in [rendering-and-export.md](rendering-and-export.md))

```
project + time ──► core/drawList.ts ──► draw items (layers, shapes, text, fades, masks)
                                         ├─► svgExport.staticSvg ─► PNG / GIF / WebP / APNG / video / thumbnails
                                         └─► FoxPack GL renderer (via core/scene.ts)
project + time ──► ui/SceneSvg.tsx (React SVG: the editor canvas, with ids for picking and editing)
project ─────────► svgExport.animatedSvg (CSS @keyframes + SMIL, the animated SVG file)
```

The still frame from `staticSvg` mirrors `SceneSvg` exactly; the two must be changed together.
