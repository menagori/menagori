# Plan: paste in place, drop and paste, Erase and Style tools, polish recipes, custom scripts, history and versions, pen buttons

Status: **All phases built** (2026-11-25). Phase 6: see [polish.md](../polish.md) → Custom scripts. Phase 4: see
[polish.md](../polish.md) → Groups and recipes. Decided while building phase 4: recipes are kept in
`localStorage` like the layout (small; no IndexedDB store needed); rows move with ▲ ▼ (not
dragging); recipe steps can be removed and added but their settings are not edited (a step takes
the script's settings when added); recipes are not in the Polish bar's *Script* choice yet; names
are asked with the browser's prompt. Phase 7: see
[editor-ui.md](../editor-ui.md) → Tablet mode. Decided while building phase 7: *Hold for Select*
and *Right-click menu* are left out (browsers don't report a barrel button held while the pen
hovers reliably); Settings got two tabs (*What the views show*, *Pen buttons*); the defaults show
as per-tool choices (Extend, and the eraser end on Pencil / Pen / Erase); the eraser end set to
*Erase* works with every tool except Low-poly, Pose and Polish (their overlays take the pointer).
Also fixed: the Layers / History tabs and the layer buttons no longer fit on one line, so the
buttons sit under the tabs. Phase 3: see
[architecture.md](../architecture.md) → Undo steps and [editor-ui.md](../editor-ui.md) → History
tab. Decided while building phase 3: names are given with `nameNextStep(label)` before an action's
`edit` (one line per action) where the action works in several places; a *Start* row jumps to
before every step; the Effects panel hides while History is open; a tip, not a lesson step, the
first time History opens. Phase 2: see
[editor-ui.md](../editor-ui.md) → Copy / Paste style, Style tool, and Erase and Mirror. Decided while
building phase 2: the Style chips are Fill, Stroke, Width profile, Opacity and Effects (Effects =
blend, shadow, blur, now part of a copied style; off by default so ⌥⌘V behaves as before), and
⌥⌘V follows the same chips; the Style tool takes the look of the exact shape clicked (not its
group); a click on empty canvas does nothing; no hover preview and no swatch of the picked style
in the bar (left out for now); the Erase bar has no *Lines only / Everything* choice (left out:
Erase already treats lines and filled shapes each the right way). Decisions below are agreed with the
owner (see *Decided with the owner* at the end). Phase 1: see [editor-ui.md](../editor-ui.md) →
Copy, paste and files coming in. Decided while building: *every* paste (not only in place) keeps
layers where they were on the artboard when they land in another group or project; several
dropped files cascade from the drop point (their sizes aren't known before import) instead of a
row; a dropped `.menagori.json` opens without asking (the open project is saved to Projects first,
so nothing is lost; to add another project's layers, copy and paste them across tabs); Paste in
place is not in the pen bar (no room; it is in the right-click menu); a picture or SVG copied in
another app wins over layers copied earlier in the tab.

## What exists today (starting points)

| Area | Today | Code |
|---|---|---|
| Copy / paste layers | ⌘V pastes above the selection, **offset by `PASTE_OFFSET`** when the originals are still in the project; ⌘D duplicates with the same offset | `pasteLayers`, `duplicateSelection` in `state/actions.ts` |
| Dropping files | On the canvas only: `.svg` → `importSvgFile` (into the open group, **not at the drop point**), PNG / JPEG / WebP / GIF → `addReferenceImage` at the drop point; anything else a toast. A drop elsewhere in the window is not handled | `Canvas.tsx` `onDrop` |
| Pasting from the system clipboard | Text only (menagori layers or keys); a copied image or SVG markup does nothing | `App.tsx` `onPaste` |
| Copy style | An action: ⌥⌘C / ⌥⌘V and the right-click menu; the style stays in memory in the tab | `copyStyle`, `pasteStyle` in `state/actions.ts` |
| Erase | An **Erase chip in the Pencil bar** (a pen's eraser end switches to it); erases lines and filled shapes | essentials plan, phase 5 |
| Polish menu | A fixed list; sections "For plotters" / "For cutters" come from hard-coded sets (`PLOTTER_SCRIPTS`, `CUTTER_SCRIPTS`); `polishLast` remembers the last script | `ui/PolishOverlay.tsx`, `state/polish.ts` |
| Running scripts in a row | `runPolishChain(steps)` runs scripts one after another on the whole drawing as **one undo step** (used by the plot wizard) | `state/polish.ts` |
| Undo | `past` / `future` arrays of whole `Project` snapshots, `HISTORY_LIMIT = 200`, **no names on the steps**, lost on reload; ~130 `edit(` calls | `state/store.ts` |
| Pen buttons (tablet mode) | Fixed: **upper** button click = undo (Pen: remove its last point; Extend: switch Extend ⇄ Shorten), upper drag over the canvas = pan; **lower** button = the round quick menu; mid Pencil stroke lower = place a corner, upper = remove the last point; the **eraser end** erases with the Pencil, the Pen and Erase | `useTabletButtons`, `startUpperButton`, `penUndo` in `ui/PenUi.tsx`; the eraser end in `Canvas.tsx` |
| Library | IndexedDB `projects` + `projectMeta` (name, updated, thumb); one copy per project, overwritten by autosave | `state/library.ts`, `state/imageStore.ts` |

Free single-key shortcuts: B, C, H, I, S, U, X, Y, Z (E is Extend, D the drawing area).

## Decisions (recommended)

| Topic | Recommendation |
|---|---|
| Paste in place | **⇧⌘V** pastes at exactly the copied position (world position kept even when pasted into another group or project). ⌘V and ⌘D keep their offset (that is how you see a copy appear). Also in the right-click menu and the pen bar's long-press on Paste |
| Duplicate in place | Not a new command: ⌘C then ⇧⌘V does it. (Alt-drag to duplicate where you drop does not exist yet: a small add-on to phase 1 if wanted) |
| Drop target | The **whole window** accepts drops (no more browser opening the file and leaving the app); the canvas places things at the drop point, elsewhere at the view centre |
| SVG drop / paste | Import **placed at the drop point** (its box centred there); several files land side by side. SVG markup pasted as text (from Figma, Illustrator, a code editor) imports the same way |
| Raster drop / paste | A reference image, as now; add AVIF and BMP; a copied image on the clipboard (screenshot) pastes as a reference image at the view centre |
| `.menagori.json` dropped | Asks: *Open as a project* / *Add its layers here* |
| Erase | Its own tool, **X** (rub out), in the toolbar after Pencil; the Pencil bar keeps a small Erase chip that just switches tool. A pen's eraser end still erases with any drawing tool |
| Copy style | A **Style tool, I**, working like a colour eyedropper: select the shapes to change, then with the Style tool **click the shape whose style they should take**; the selected shapes get it at once (one undo step) and stay selected, so another click tries another look. With nothing selected, a click only picks the style (for ⌥⌘V). Chips in the bar choose what is carried: Fill, Stroke, Width profile, Effects (blend / shadow / blur). The ⌥⌘C / ⌥⌘V actions stay and share the same stored style |
| Action history | A **History panel** (a tab beside Layers, plus ⌥⌘Z opens it): one row per undo step with a plain name ("Moved Circle", "Polish: Join ends", "Pasted 3 layers"), click a row to jump there (undo / redo several steps). Steps get names by `edit(fn, { label })`; without a label a cheap diff names it ("Changed Star", "Changed 4 layers") |
| History across reloads | No: undo history stays in memory (snapshots are large). Versions cover "go back to yesterday" |
| File history | **Versions**, stored per project in IndexedDB: automatic snapshots plus named ones you save. Linear, no branches. Restoring is one undo step, or *Open as a copy* |
| Polish groups | Groups become data: built-in groups (Tidy up, Lines, For plotters, For cutters) are the defaults; you can rename, reorder, move scripts between groups, hide scripts, add groups. Stored app-wide (not in the project), with *Reset to default* |
| Recipes | A recipe is a named list of steps `{ script, settings }` that runs as one undo step on the lasso, selection or whole drawing. Made three ways: **Record** (runs while recording become steps), **from History** (select polish rows → *Make recipe*), or by hand (add steps in the recipe editor). Recipes show in the menu like scripts, in any group |
| Pen buttons | **Settings → Pen buttons**: what the upper button (click, and drag), the lower button and the eraser end do, as one *All tools* row plus a row per tool that can override it (*Same as all tools* by default). Stored per device (pens differ), with *Reset*. The defaults are exactly today's behaviour |
| Custom scripts | Last phase and only after a sandbox spike passes (see phase 6). Your own scripts run with a warning on first use; imported ones show their code and ask before the first run |

## Phases

### Phase 1: paste in place, drop and paste (built)

- `pasteLayers(text, { inPlace })`: no offset; when the target parent differs from the source
  parent, keep the world position (store each copied node's world matrix in the clipboard text;
  on paste compensate with the new parent's inverse). Same for pasting into another project.
- Shortcut ⇧⌘V in `App.tsx` (the paste event gives no modifier: set a flag on the keydown
  before it), right-click menu item *Paste in place*.
- Drop: move the handler from `Canvas.tsx` to a window-level hook (`ui/useFileDrop.ts`) with a
  drop highlight; `importSvgFile(file, at?)` centres the imported node's box on `at`. Several
  files: lay them out in a row from `at`.
- Paste: `onPaste` also reads `clipboardData.files` / `items` (images → reference image) and
  text starting with `<svg` or `<?xml` (→ the SVG import, a `importSvgText` split out of
  `importSvgFile`).
- Core: the placement helper (box centring, row layout) in core with tests.
- Docs: editor-ui (Select tool bar / shortcuts), README shortcuts, a step in the *Import* lesson
  (drop an SVG on the canvas) if one exists, else a tip the first time a file is dropped.

### Phase 2: Erase and Style tools (built)

- **Erase (X):** a `tool: 'erase'` using the existing erase code path from the Pencil; the
  Pencil bar's chip becomes a switch to the tool. Bar: size, *Lines only* / *Everything*
  (filled shapes). The pen's eraser end keeps working from any drawing tool. Lesson steps that
  talk about the Erase chip are updated (`src/learn/lessons.ts`).
- **Style (I):** `tool: 'style'`, an eyedropper. A click on a layer copies its style
  (`copyStyle`) and, when layers are selected, gives it to them in the same step (one undo step);
  the click does not change the selection (clicking a selected layer does nothing). Hover shows
  a preview of the selected shapes in the hovered shape's style. What is carried is chosen by
  chips; the pure "apply these parts of a style" goes in core with tests (it already exists in
  part for `pasteStyle`: split it out). Animated layers follow the Draw / Animate scope rules
  like `pasteStyle` does. Selecting other shapes still works with ⌘-click / Shift-click while
  in the tool, or by switching to Select (V).
- Docs: editor-ui (tools), README, lessons: a step in the drawing lesson for Erase, a tip for
  the Style tool the first time Copy style is used from the menu.

### Phase 3: action history (foundation for recording) (built)

- `EditOptions.label?: string` and `EditOptions.meta?` (e.g. `{ kind: 'polish', steps: [...] }`).
  `past` / `future` become `{ project, label, meta, at }`. `beginGesture(label?)` likewise.
- Labels for the common actions first (move, scale, rotate, paste, duplicate, delete, style,
  polish, import, keys); the diff fallback (`core/historyLabel.ts`, tested) names the rest by
  which layers changed and whether keys, shape or style changed.
- History panel (`ui/HistoryPanel.tsx`): newest at the top, the current step marked, future steps
  greyed; click jumps; *Clear history* (with a confirm). Performance: the diff runs lazily for the
  visible rows only and is cached per step.
- Docs: architecture (store and undo: the step record), editor-ui (panel), README.

### Phase 4: polish groups and recipes (built)

- **Layout data:** `PolishLayout = { groups: { id, name, items: (scriptId | recipeId)[], collapsed }[], hidden: string[] }`
  in app settings (localStorage, next to the other UI prefs). The built-in default replaces
  `PLOTTER_SCRIPTS` / `CUTTER_SCRIPTS` (the plot wizard keeps its own fixed script list).
  Scripts not in any group (new built-in ones after an update) land in their default group.
- **Edit mode** in the menu header (*Edit list*): drag rows between groups, rename and add
  groups, an eye per row to hide it, *Reset*. Hidden scripts are still listed (dimmed) in edit
  mode so they can be brought back.
- **Recipes:** `PolishRecipe = { id, name, steps: { script, values }[] }`, stored app-wide in
  IndexedDB (`polishRecipes`). `runPolishChain` grows a `lasso` / scope argument so recipes run
  on the lasso or selection like single scripts; ids that a step removed are simply missing for
  the next step (targets are collected again each step, as today). Preview on hover runs the
  chain on a copy, through the existing slow-script ("Run to see") path when it takes too long.
- **Record:** a ● Record button in the menu header; while on, each `runPolish` also appends its
  `{ script, values }` to the draft recipe (a counter shows on the button); Stop asks for a name.
- **From history:** history rows carry `meta.kind = 'polish'`; select consecutive rows → *Make
  recipe*.
- **Share:** export / import a recipe as `.menagori-recipe.json` (only script ids and settings, no
  code: safe to share). Unknown script ids (a newer version, a custom script you don't have)
  are listed and skipped.
- Docs: polish.md (groups, recipes, record), README, lessons: a step in the Polish lesson for
  Record, a tip for *Edit list*.

### Phase 5: versions (file history) (built)

As built: stores `versions` + `versionMeta` (DB version 5); images are never deleted from the
`images` store, so no use counting was needed. The list is a *Versions* window (menu, ⌥⌘S
saves a named one, a clock button on each card in Projects; other projects: *Open as a copy*
only) with the chosen version's picture beside *Now*. The "save dialog" choice is a per-device
checkbox in the Versions window (*Put versions in saved project files*, on by default), also in
the menagori menu under Save as *Include versions* (2026-12-10); ⌘S stays one keystroke. There is no Bake action to hook; restore keeps the project's current name.
Original plan:


- IndexedDB store `versions` (bump the DB version in `imageStore.ts`): `{ projectId, id, at,
  name?, auto, project, thumb }`. Reference images are already stored once by id; deleting a
  project or a version must not delete an image another version still uses (count uses before
  deleting).
- **Automatic:** when a project is opened (if changed since the last version), every 10 minutes
  of editing with changes, and before big one-shot changes (Polish on the whole drawing, import,
  Bake physics, Optimize, recipe runs). **Named:** *Save version…* (⌥⌘S) with a name.
- **Keeping:** named versions forever; automatic ones: all from the last day, then one per day
  for 30 days, then none; a size cap per project with the oldest automatic ones dropped first.
  Pruning runs after a save, sliced with `await` breaks.
- **UI:** a *Versions* list in the Projects dialog and from the title menu: thumbnail, time,
  name; *Restore* (replaces the open project as one undo step, after saving the current state
  as an automatic version) or *Open as a copy*. A side-by-side thumbnail compare.
- **In the project file:** *Save project file* includes the versions (an optional `versions`
  array in the `.menagori.json`, each a full project; `core/projectFile.ts` reads files without
  it as before). A choice in the save dialog leaves them out for a small file; opening a file
  with versions puts them back in the library. Examples and showcases are saved without.
- Docs: architecture (library and autosave), README, a tip the first time a version is restored.

### Phase 6: custom polish scripts (only if the sandbox holds) (built)

As built: the spike went straight to the fallback, a sandboxed iframe (opaque origin, its own
CSP) hosting the workers, because the app has no CSP of its own, so a worker on the app's origin
could still `import()` from anywhere and open IndexedDB. The spike's checks all passed (see
polish.md). Scripts are stored in localStorage, not IndexedDB, so they load before the menu
layout (an async load would drop them from their groups); the code is capped at 100,000
characters. Own scripts need no warning (saving approves them); imported ones open read-only
with a warning until *Trust*. Recipes with custom steps have no hover preview. Original plan:


A custom script is the same contract as a built-in one: settings (`SettingSpec[]`, so the menu
draws its controls) and `run(input) → result`, written in JavaScript.

**Safety:** the code must not reach the page, the project library, other tabs or the network,
and must not freeze the editor.
- Run it in a **Web Worker** made from a blob, so it is off the main thread and can be
  **terminated** on a time limit (e.g. 3 s for a run, 300 ms for a hover preview).
- **Network:** the app's Content-Security-Policy (`connect-src 'self'`, no remote
  `script-src`) also covers blob workers; the worker's prelude removes `fetch`,
  `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `indexedDB` and `caches` from
  the global scope and its prototype before the user code runs. The spike must show these can
  not be got back (e.g. through `Object.getPrototypeOf(self)` or a nested worker); if they can,
  fall back to a sandboxed `<iframe sandbox="allow-scripts">` (opaque origin, its own CSP
  `default-src 'none'`) that hosts the worker.
- **Data in / out:** only structured-clone data crosses (`PolishInput` in, `PolishResult` out);
  the result is validated in core (`core/polish/validate.ts`, tested): known ids only, finite
  numbers, point counts under a cap; anything else is rejected with a plain message.
- Helpers (`core/polish/geometry.ts`) are bundled into the worker as an API object, so scripts
  are short.
- **Editor:** a small code editor dialog (textarea with line numbers; no new heavy dependency)
  with *Test on the lasso* (preview) and errors with line numbers. Scripts are stored app-wide in
  IndexedDB, can be put in groups and used in recipes.
- **Sharing:** `.menagori-script.json`; on import show the code and *This runs code you got from
  someone else* before the first run.
- Not run during export or by the plot wizard unless picked there.

Spike before building (a day): worker + prelude, try the known ways out, measure the round
trip for a 5,000-point drawing (the structured clone of targets must not make hover previews
sluggish).

### Phase 7: pen buttons per tool (Settings) (built)

- **What can be set**, per button: *upper click*, *upper drag*, *lower click*, *eraser end*.
- **Actions** (a short fixed list, plain words): Undo, Redo, Quick menu, Pan (drag), Zoom
  (drag up / down), Erase (eraser end: erase with any tool, or *Nothing*), Switch to the Pencil
  ⇄ Erase, Tool's own switch (Extend ⇄ Shorten, Pen: remove last point, Polish: run again),
  Hold for Select (the Select tool while the button is down), Previous tool, Delete selection,
  Right-click menu, Nothing. Drag slots offer only the drag actions (Pan, Zoom, Nothing).
  Added 2026-11-25: *Next* / *Previous assistant* (step through the drawing assistants, then none).
- **Model:** `core/penButtons.ts` (pure, tested): `PenButtonMap = { all: Slots, tools:
  Partial<Record<ToolId, Partial<Slots>>> }`, `penAction(map, tool, slot)` resolves a tool's
  own choice, else *All tools*, else the built-in default. The defaults reproduce today's
  behaviour, including *Undo* meaning "the tool's own undo" (Pen point, Extend switch).
- **Using it:** `useTabletButtons` and `startUpperButton` ask `penAction` instead of their fixed
  branches; the eraser-end check in `Canvas.tsx` asks it too. Mid-Pencil-stroke corner / remove
  point was fixed at first; since 2026-11-25 it is its own row (`map.stroke`: corner, take back,
  next assistant, nothing).
- **Settings UI:** a *Pen buttons* section in `SettingsDialog.tsx`: a small table, rows = *All
  tools* + each tool shown in the toolbar, columns = the four slots, each a select; a tool row's
  choices start as *Same as all tools*. Stored in `localStorage` (`menagori.ui.penButtons.v1`)
  next to the view settings, with *Reset to default*. A note says the buttons only reach menagori
  in tablet mode and when the pen's driver sends them as middle / right clicks (Wacom and others
  can remap them first).
- **Lessons:** the tablet lesson steps that say what a button does (`kp(…)` texts) read the
  current mapping (`penAction`) so they stay true after a change; a tip in Settings the first
  time a button is changed. Docs: editor-ui (tablet mode), README (tablet mode, Settings).

## Docs, lessons, README per phase

Every phase updates its area doc (editor-ui, polish, architecture), README (features,
shortcuts) and lessons as listed above, and this plan's status line.

## Decided with the owner (2026-11-24)

1. Shortcuts: **X** Erase, **I** Style, **⇧⌘V** Paste in place.
2. The Style tool works like a colour eyedropper: the **selected** shapes take the style of the
   shape you click (no drag-to-apply).
3. ⌘D (and ⌘V next to the originals) keep their offset.
4. History is a **tab beside Layers**.
5. Versions: all from the last day, one per day for 30 days, a size cap per project; versions
   **are included** in the saved project file (with a choice to leave them out).
6. Polish groups, layout and recipes are stored **for the whole app**, not in the project.
7. Custom scripts: imported scripts are allowed; showing the code and a warning before the first
   run is enough.
8. Pen buttons per tool live in Settings (added 2026-11-24; phase 7), stored per device; the
   mid-Pencil-stroke buttons were fixed at first, and got their own settable row on 2026-11-25; phase 7 is built before
   phase 4.
