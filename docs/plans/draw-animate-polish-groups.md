# Plan: Draw / Animate, still projects, view settings, polish lasso, groups

Status: **All phases built** (2026-11-23). Phase 1: still / animated projects, Add animation, Make still
(`flattenAt`), still exports, the Projects / FoxPack labels, lessons with `animated: true`
([architecture.md](../architecture.md) → Still or animated). Decided while building: Make still on
a shape key keeps that key's own points (the morph resamples them by up to ¼ px); *Use in
FoxPack* is hidden on stills until the Settings item (Phase 3) exists; showcase files are not
regenerated (their mode is derived when opened). **Phase 2 built** (2026-11-23): Draw / Animate
(`phase`, ⇧Tab), the *Whole animation / This key* scope with `core/spreadEdit.ts`, the swap toast,
lessons ([editor-ui.md](../editor-ui.md) → Draw and Animate). Decided while building: the scope
switch is always in the Draw bar (not only when the selection is animated, since any edit may
touch an animated layer); a property the edit starts at the playhead (X when moving a layer whose
Y is animated) becomes a change of its fixed value, so Whole animation never adds keys; the
toast shows after every edit that changed an animated value. **Phase 3 built** (2026-11-23):
Settings window with presets ([editor-ui.md](../editor-ui.md) → View settings). Decided while
building: while a lesson runs everything is shown (simpler and safer than showing one step's
target); Select can't be hidden; the Effects panel is a Settings item too. **Phase 4 built**
(2026-11-23): empty groups, Enter group, new layers go in ([editor-ui.md](../editor-ui.md) →
Groups to draw into). Decided while building: Esc deselects first and leaves on the next press;
selecting a layer outside the group (Layers) leaves it; outside layers are faded with CSS on the
canvas (no renderer changes); paste goes into the group only when nothing is selected; shape
builder results inside a group stay in it (on top). **Phase 5 built** (2026-11-23): the Polish
tool (Q) with all 11 scripts, the Ask menu with previews, Run again, example 22 and a lesson
([polish.md](../polish.md)). Decided while building: scripts are grouped by kind in four files
(not one file each) with one test file (`core/polish.test.ts`, since tests run from
`src/core/*.test.ts`); only editable paths are polished (rectangles, ellipses and imported path
data are skipped, the toast says so); pieces cut by Remove duplicates are clones of their source
with a still outline; Join ends and Close corners join each path once per run; Smooth and Lines
& arcs redraw one run per closed path per run. **Phase 6 done** (2026-11-23): every lesson's
first step checked on a still and an animated project (Playwright); Draw and Animate lesson got a
Make still step, a tip on first entering Draw; example `23-still-illustration`; examples 22–23 on
the FoxPack parity page (0.09 % / 0.04 % differ; `07-title-card`'s 1.3–1.4 % text difference was
there before this plan); `spreadEdit` under 2 ms on every example; FoxPack lists stills. **All
phases built.** All four parts are wanted for the first
public release. When a phase ships, move what it built into the area docs
(`architecture.md`, `editor-ui.md`, `rendering-and-export.md`, a new `polish.md`) and mark the
phase done here.

Decisions made with the owner:

| Question | Decision |
|---|---|
| Project types | Every project starts as a **still**. **Add animation** (one step, undoable) makes it animated. Stills are a light project type: no timeline, still exports only (SVG, PNG, and DXF / plotter SVG through Export → *For a plotter or cutter*) |
| Back to still | **Make still** keeps the picture at the playhead and removes keys, effects and clips. It asks for confirmation first and is one undo step |
| Views | An animated project has two views, **Draw** and **Animate**, which you can switch between. A still has only Draw |
| Timeline in Draw | Hidden for stills. **Shown** in the Draw view of an animated project (onion skins and picking a frame help while drawing) |
| Use in FoxPack | Shown in Animate. In Draw (including stills, which only have Draw) it is an item in Settings, **off by default**; turned on, it shows in the Draw view and a still goes to FoxPack as a static asset |
| Drawing on an animated layer | **Ask per edit**, as a toggle in the Draw bar (*This key* / *Whole animation*) set once. After an edit on an animated layer, a toast names the scope used, with *Do the other instead* |
| Which tools and panels each view shows | Everything is shown in both views by default. A **Settings** window lets you change it: tools and Properties sections per view. **Per device**, with **presets** |
| Polish lasso flow | **Both**: the bar has a script picker. On *Ask* (the default), a menu pops up at the lasso; a chosen script runs on every lasso |
| Polish scope | Only the **parts inside** the lasso change; the rest of every path stays exactly as it was |
| Corner fix with 3+ ends | **Close corners** keeps every direction and joins pairs only; leftover ends go onto the nearest line (a T). A second script, **Meet at one point**, moves a cluster of ends to the best common point |
| Duplicate strokes | **Keep the longer one**: the shorter duplicate, or just its duplicated stretch, is removed |
| Groups | **Empty groups** can be made. **Enter group** (isolation, like Illustrator): everything new goes into the entered group |
| Shortcut of a hidden tool | Does nothing |
| Draw / Animate shortcut | **⇧Tab** switches views in an animated project only. On a still it does nothing (it never adds animation; that is only the *Add animation* button) |
| *Whole animation* for numbers | The difference is **added** to every key (opacity, stroke width, position, rotation, scale) |
| Remove duplicates | **Strokes only** in v1; filled shapes are left alone |

---

## 1. Principles

1. **One model, two modes.** A still is an ordinary `Project` with `mode: 'still'`: same file
   format, same draw list, same renderers. "Light" means less UI and a smaller file, not a
   second code path. Rule 1 of CLAUDE.md still holds: anything visual works in the draw list,
   SceneSvg and the animated SVG.
2. **Views are UI, modes are data.** `project.mode` is saved (and undoable). The current
   view (`draw` / `animate`) is editor state, like the tool, and not in undo.
3. **Every tool keeps editing at the playhead; "whole animation" is a step after it.** Tools do
   not need two versions. In *Whole animation* scope, the edit is made as it is today, then at
   the end of the gesture the difference is spread to every key (§3.3). Swapping scope from the
   toast is undo, then redo with the other scope.
4. **Polish scripts are pure core functions** (`src/core/polish/`): data in, data out, unit
   tested, one undo step, and they respect the edit scope like any other edit.
5. **Hidden is not gone.** Hiding a tool or section in Settings only changes what is shown. The
   project, lessons and shortcuts keep working (§4.3).

---

## 2. Phase 1: still and animated projects (core and file)

### 2.1 Model
- `Project.mode?: 'still' | 'animated'` in `core/types.ts`.
- `projectMode(p)` in core. An explicit `mode` wins. Otherwise (older files) the project is
  animated if any node has track keys, effects, a motion path, smear or echoes, physics or a
  generator, or if it has clips; else it is a still. So existing files and `examples/` open as
  they were.
- `newProject()` makes a still. Showcases and examples with motion keep `mode: 'animated'` (set
  it in `makeShowcases.ts` and regenerate).
- Saving a still leaves out the empty animation fields it does not need (clips, generators).
  `fps` and `duration` stay, so the format stays `version: 1` and FoxPack keeps reading it.

### 2.2 Add animation / Make still
- **Add animation** (`addAnimation()` in `state/actions.ts`): sets `mode: 'animated'` and
  switches to the Animate view. One undo step. Where: a button in the top bar, in place of the
  timeline toggle while the project is a still, and in the menagori menu.
- **Make still** (`makeStill(t)`): a confirmation dialog says what goes (keys, effects, clips,
  physics, motion paths) and that the picture at the playhead stays. The core function
  `flattenAt(project, t)` writes every resolved property at `t` into `base` / `geom`, clears
  `tracks`, and removes the time-only settings (effects, generators, clips, smear, echoes, bend
  keys, motion paths, morph pins). Then `mode: 'still'`. One undo step.
- **Invariant test:** for every example, `drawList(flattenAt(p, t), 0)` draws the same as
  `drawList(p, t)` (compare the item lists; time-only items such as echoes and smears are the
  known exceptions and are listed in the test).

### 2.3 Exports for stills
- The export dialog shows only still formats for a still: **SVG** (`staticSvg`, which already
  exists) and **PNG**. DXF came with the plot / cut export (see plotter.md). An animated project keeps every format and also
  gets a **Still SVG** entry (the frame at the playhead).
- `Projects` dialog: a small "Still" / "Animated" badge on each card.

### 2.4 FoxPack
- FoxPack's asset picker lists stills too (backgrounds and props), drawn at time 0 with no
  timing of their own.
- *Use in FoxPack* in menagori: always in the Animate view. In the Draw view it is a Settings item
  (`foxpack` in `ui/viewItems.ts`, off by default); turned on, it shows in the top bar in Draw,
  for stills too (a still has no Animate view, so this is its only way). `sendToFoxPack` accepts a
  still and FoxPack places it as a static instance.

---

## 3. Phase 2: Draw and Animate views

### 3.1 State and switching
- `EditorState.view: 'draw' | 'animate'`. A still is always `draw`. When an animated project
  opens, it uses the view it was last in on this device (stored per project id).
- Switch: a segmented **Draw | Animate** control in the top bar (only for animated projects),
  and **⇧Tab**. On a still, ⇧Tab does nothing: no toast and no conversion. Adding animation is
  only ever the *Add animation* button. Check that ⇧Tab is free in `App.tsx`; call
  `preventDefault` only when focus is not in a text field, so form navigation keeps working.

### 3.2 What each view shows (defaults)
| | Still | Draw (animated) | Animate |
|---|---|---|---|
| Tools | all drawing tools; time-only tools hidden (Pose) | all (Settings can hide) | all (Settings can hide) |
| Properties | time-only sections hidden: Animation, Clips, Timing, Motion path, Morph, Smear, Physics, Joint, Applied effects | all (Settings can hide) | all |
| Timeline | hidden | shown | shown |
| Use in FoxPack | Settings item, off by default | Settings item, off by default | shown |
| Edit scope toggle | none | *This key / Whole animation* | none (edits key the playhead, as today) |

Every tool and section gets a tag in one table (`ui/viewItems.ts`): id, label, and
`needsTime` (hidden in stills whatever the Settings say). Settings and the views read only
this table.

### 3.3 Edit scope: *This key* / *Whole animation*
- `toolOptions.drawScope: 'key' | 'whole'` (default `whole`), shown in the Draw view's bar
  next to the tool options while the selection is animated.
- **Mechanism:** before a gesture, `beginGesture()` keeps a copy of the touched nodes, as
  undo already does. At the end, `spreadEdit(before, after)` (core, tested) turns the change
  of the playhead state into a change of every key:
  - **Move / rotate / scale / opacity / stroke width / any number:** the difference is
    **added** to every key of that track, clamped to the property's range (opacity 0–1, width
    ≥ 0). `shiftPosition` already does this for position; it is made general (`offsetTrack`).
  - **Colours, stroke style, fill on/off:** the new value replaces every key.
  - **Shape, same point count:** each point's and handle's movement is added to the same
    point in every shape key.
  - **Shape, points added or removed** (Pen, pencil continue or redraw, Extend / Shorten,
    polish): matched by position along the path (`insertPointAt` in each key at the same
    relative length; removed points are removed by index, morph pins kept). Where no match can
    be made (a key with a different point count), that key is left alone and the toast says so.
  - A key that the tool created at the playhead (`withShapeAt` / `upsertKey`) is removed
    again, so *Whole animation* never adds keys.
- **Toast:** after the first edit of a gesture on an animated layer: "Changed the whole
  animation · *Only this key instead*" (or the other way round). The button undoes, flips the
  scope for that one edit and replays the end state with `spreadEdit`. It does not change the
  bar toggle.
- In the Animate view, edits key the playhead as today. The existing *Whole animation* button
  on the Select tool (`moveWhole`) stays there.

### 3.4 Other view rules
- *Use in FoxPack*: shown in Animate; in Draw only when turned on in Settings (§2.4).
- Onion skins, frame stepping and the playhead work in Draw for animated projects. Playing is
  allowed, and an edit while playing pauses first (as today).

---

## 4. Phase 3: view settings and presets

### 4.1 Settings window
- menagori menu → **Settings…** New `ui/SettingsDialog.tsx`, saved in `localStorage`
  (`menagori.ui.views.v1`) by `state/viewPrefs.ts`, which works like `PanelSection.tsx`'s prefs.
- Two columns (**Draw**, **Animate**), two groups (**Tools**, **Properties sections**), with a
  checkbox per item from `ui/viewItems.ts`. Items with `needsTime` are greyed out in Draw with
  "only in animated projects".
- **Presets:** *Everything* (the default), *Simple drawing* (Select, Point select, Pen, Pencil,
  Shapes, Text, Polish; basic sections), *Animator* (Draw lean, Animate full), and *Custom*
  (any change you make). *Reset* goes back to *Everything*.

### 4.2 Where it applies
`Tools.tsx` (tool list and tablet quick menu), `PropertiesPanel.tsx` (sections, through
`Sec` / `PanelSection`) and the shortcuts in `App.tsx`.

### 4.3 Hidden items and lessons
- The shortcut of a hidden tool does nothing (decided). Switching views keeps the tool if it is
  shown in the new view, else falls back to Select.
- A lesson step whose target is hidden shows it for the length of that lesson, with a small
  "shown for this lesson" note (`LearnLayer.tsx`). Lessons never fail because of Settings.

---

## 5. Phase 4: empty groups and Enter group

### 5.1 Empty groups
- **New group**: a button in the Layers panel header, the context menu, and ⌘G when nothing
  is selected (⌘G with a selection still groups it). It is placed at the top of the current
  level (the entered group, or the top level), anchored at the artboard centre, and named
  "Group n".
- An empty group draws nothing anywhere (draw list, SceneSvg, animated SVG, FoxPack). Test that
  all of them, and every export, accept a group with no children. It has no bounding box: no
  transform handles, and the Layers panel shows "empty".

### 5.2 Enter group (isolation)
- `EditorState.insideGroup: string | null`. **Enter:** double-click a group on the canvas.
  Today this selects one level down, so it changes. Or click the enter arrow on a group row in
  the Layers panel; double-clicking a row still renames. **Leave:** Esc when nothing is in
  progress, double-click outside, or the breadcrumb.
- The canvas fades everything outside the group (about 30% opacity, not clickable). A
  breadcrumb above the canvas ("Artboard › Head › Eyes", each part clickable) shows where you
  are. Selection, select-all and box select stay inside the group; a group inside it is
  selected as one, and double-clicking it goes deeper.
- **New layers go in:** `addNode(node)` becomes `addNode(node, parent = insideGroup)`. The
  node's artboard coordinates are mapped into the group's space with the inverse of the
  group's world matrix at the playhead (`layerMatrix` / `invertMat`). Every creator uses it:
  Pen, Pencil, Shapes, Text, Low-poly, Shape builder results, paste, SVG import, Outline
  stroke, Cut at point (pieces stay beside the original), and polish scripts that add layers.
- Undo: entering and leaving is UI state. If an undo removes the group, the editor leaves it.
- The group panel, lessons and FoxPack are unaffected (FoxPack draws the project as a whole).

---

## 6. Phase 5: polish lasso and scripts

### 6.1 Tool
- **Polish (Q)** (Q is free; it is Illustrator's lasso key). Drag a freehand lasso; it closes
  itself. Shift adds to the lasso, Alt takes away. The lasso stays (dashed) after a script runs,
  so several scripts can run on it; Esc or a click outside clears it.
- **Bar:** *Script* picker (**Ask** or one script) plus that script's settings, and **Run
  again** (the last script, same settings, same lasso).
- **Ask:** after the lasso, a small menu at its edge lists the scripts. Each row has its
  settings inline and a *Run* button. Hovering a row previews the result (removed parts in red,
  new in green) when the script is fast enough (§6.4).
- Skips locked and hidden layers. Works inside an entered group (only its layers). In an
  animated project it follows the edit scope (§3.3); in Animate it keys the playhead.

### 6.2 Framework (`src/core/polish/`)
```ts
interface PolishScript {
  id: string; name: string; tip: string;          // plain words (CLAUDE.md rule 5)
  settings: SettingSpec[];                       // number (px/°), toggle, choice
  run(input: PolishInput): PolishResult;          // pure
}
interface PolishInput {
  lasso: Vec[];                                   // artboard units, closed
  targets: { id: string; shape: ShapeValue; style: StrokeInfo; world: Mat2D }[];
  values: Record<string, number | boolean | string>;
  unit: number;                                   // artboard units per screen px
}
interface PolishResult { changed: { id: string; shape: ShapeValue }[]; removed: string[]; added: SceneNode[]; note?: string }
```
- Shared helpers in `polish/inside.ts`: point in lasso, **split at the lasso edge** (inserts
  points where segments cross the lasso, with `insertPointAt`, so the shape does not change),
  runs of segments inside, and ends inside. Shapes are processed in artboard space and mapped
  back with the inverse matrix, as `extendTrim.ts` does.
- Rectangles and ellipses are turned into paths only if a script changes them.
- Registry `polish/index.ts`. Each script has its own file and test file.

### 6.3 Default scripts (v1)
| Script | What it does | Settings |
|---|---|---|
| **Close corners** | Pairs of open ends inside the lasso, within *Gap* of each other: both ends go to the crossing of their lines, **without changing either line's direction** (a straight end moves along its own line; a curved end moves along its end tangent and keeps the handle direction). Ends left over (a third end, or parallel lines) are moved onto the nearest line as a T. Uses `extendTrim.ts` and its `touch` | Gap (px, 12), Join into one path (off) |
| **Meet at one point** | A cluster of 2+ ends within *Gap* moves to the point nearest all their lines (least squares; the cluster's centre when the lines are nearly parallel). End segments turn by the least amount | Gap (px, 12) |
| **Remove duplicates** | **Strokes only** (paths without a fill; filled shapes are left alone in v1). Strokes, or stretches of them, that lie within *Distance* of another for at least *Length*: the shorter one, or just its duplicated stretch, is removed (the rest of it stays as its own piece). Also a stroke that goes back over itself. Uses a spatial grid, so it is not n² | Distance (px, 3), Length (px, 10) |
| **Remove Béziers** | Curved segments inside become straight lines | Only nearly straight (off) + tolerance |
| **Round corners** | Sharp corner points inside get a corner radius (`PathPoint.radius`) | Radius (px, 8), Only sharper than (°, 150) |
| **Sharpen corners** | Removes corner radii and turns smooth points inside into corners | — |
| **Smooth** | Refits the stretch inside with the pencil's curve fit (`curveFit.ts`) | Smoothing |
| **Lines & arcs** | Rebuilds the stretch inside with `simplifyToLinesAndArcs` | Tidiness |
| **Straighten** | Nearly straight stretches become one line; nearly horizontal or vertical ones exactly so | Tolerance (px), Level (on) |
| **Clean up** | Deletes tiny stray strokes, zero-length segments and doubled points | Shorter than (px, 4) |
| **Join ends** | Open ends that touch become one path (same style); a path whose own ends touch is closed | Gap (px, 2) |

Later candidates: Snap points to grid, Even out stroke widths, Make parallel, Equal spacing.

### 6.4 Performance
Scripts run on the lasso's paths only, with a bounding-box prefilter. Hover previews run only
under a time budget (about 8 ms, measured), and fall back to "Run to see" when over it.
Remove duplicates and Close corners use spatial hashing. Measure on a 500-stroke sketch before
and after (CLAUDE.md rule 6).

---

## 7. Lessons, docs, examples (every phase)

- **Lessons** (`src/learn/lessons.ts`): new projects are stills now, so every lesson that uses
  keys, the timeline, effects, clips or physics needs a first step, *Add animation*
  (auto-done if the project is already animated). New lessons: *Draw and animate* (views,
  scope toggle, Make still), *Polish* (lasso, Ask menu, three scripts), *Groups* (new
  group, enter, draw inside, leave). Tips: the first edit on an animated layer in Draw;
  the first lasso.
- **Docs:** `architecture.md` (mode, `flattenAt`, `spreadEdit`), `editor-ui.md` (views,
  Settings, isolation, Polish tool), `rendering-and-export.md` (still exports), a new
  `docs/polish.md` linked from CLAUDE.md, and the README feature list and shortcuts (Q, ⇧Tab).
- **Examples:** a still example (a clean illustration), and a "sketch to polish" example with
  gaps, duplicates and wobbly corners, which the polish tests also load.

---

## 8. Order and size

| Phase | Depends on | Size | Risk |
|---|---|---|---|
| 1. Still / animated (model, Add animation, Make still, exports) | — | M | `flattenAt` parity with every time-only feature |
| 2. Draw / Animate views, scope toggle, `spreadEdit` | 1 | L | Spreading shape edits with point-count changes and morph pins |
| 3. Settings and presets | 2 (the views) | S–M | Lessons and shortcuts on hidden items |
| 4. Empty groups and Enter group | — (can run alongside 1–3) | M | Every creator going through `addNode(…, parent)` with the right matrix |
| 5. Polish lasso and scripts | 2 (scope), 4 (inside groups) | L | Remove duplicates' quality, preview speed |
| 6. Lessons, docs, examples sweep, release check | all | M | — |

Each phase ends with `npm run typecheck`, `npm test`, a browser check of the touched views, and
the parity page for anything that draws.

## 9. Open questions

None at the moment. Resolved on 2026-11-23: *Use in FoxPack* for stills (a Draw Settings item),
hidden tools' shortcuts (do nothing), ⇧Tab (animated projects only, never converts), numbers in
*Whole animation* (added), Remove duplicates (strokes only). All are in the decisions table.
