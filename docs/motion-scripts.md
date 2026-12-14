# Motion tool (⇧Q) and motion scripts

One-click changes to animation, the way polish scripts change drawings: drag across layers and a
stretch of time in the timeline (the **time lasso**), then pick a script: 15 of them in three
groups (Tidy up, Feel alive, Many layers). **Check** looks the whole animation over for
problems, each with a fix (§ Motion check). Every script writes ordinary keyframes, so every output (draw list,
SceneSvg, animated SVG, Lottie, FoxPack) needs nothing new. Example: `34-motion-scripts` (each
script on the same move). The plan and what comes next (more scripts, Save as effect, Motion
check, recipes, custom scripts and generators): [plans/motion-pencil-and-scripts.md](plans/motion-pencil-and-scripts.md).

## Files

| File | What |
|---|---|
| `core/motionScripts/types.ts` | `MotionScript` (id, name, tip, `settings: SettingSpec[]` (the polish spec), pure `run`), `MotionInput` (range, fps, duration, targets, values), `MotionTarget` (id, name, a copy of the layer `node` with its own tracks split at the edges, `tracks`, `order` in the Layers panel (top first), `at`: its pivot on the artboard at the start, `parent`: its parent's matrix to the artboard then), `MotionResult` (`set`: whole new tracks, `duration`, `note`) |
| `core/motionScripts/run.ts` | `motionTargets` (the input: each layer copied, `splitNodeAt` at both edges), `computeMotion` (runs a script; keeps only tracks that really change, compared without key ids), `runMotionScript` (the same on a copy of the project: previews), `writeResult` (sorted tracks, an empty list removes one, a longer duration rounded up to 0.1 s) |
| `core/motionScripts/scripts.ts` | Smooth motion, Stagger, Overshoot, On twos, and the helpers the others use (`numberTracks`, `sampler`, `frames`, `seeded`, `num` / `str`) |
| `core/motionScripts/more.ts` | Fix pops (and `popIndices`, shared with the check), Snap to frames, Even speed, Fewer keyframes, Soften flashing, Anticipation, Arcs, Exaggerate, Moving hold, Mirror motion, Desync |
| `core/motionScripts/burst.ts` | Burst (and Assemble, its reverse): § The scripts |
| `core/motionScripts/walk.ts` | Walk cycle and `findLimbs` (a rig's legs and arms): § The scripts |
| `core/motionRecipes.ts` | Motion recipes: the step model, `READY_MADE`, `runRecipeOn` (§ Recipes), `pickPart` |
| `state/motionRecipes.ts` | `runMotionRecipe(id)`: a recipe on a copy, then one `edit` |
| `core/motionCheck.ts` | The Motion check: `checkMotion(project, { loops })`, `flashFindings` (the Export window), `luminance`, `busiestFlashes` |
| `core/contentBox.ts` (`layerBoxes`) | Every layer's box on the artboard at a moment (off-artboard and flash-size checks) |
| `core/motionScripts/sandboxApi.ts` | `motionSandboxApi()`: the helpers custom motion scripts get as `h` (§ Custom motion scripts). Copied into the sandbox as source text: self-contained |
| `core/motionScripts/validate.ts` | Custom motion scripts: `toSandboxInput` (plain data in), `cleanMotionResult` (nothing coming back is trusted), `fewerInside` |
| `core/motionScripts/template.ts` | `MOTION_SCRIPT_TEMPLATE`: what a new custom motion script starts as (Shake) |
| `core/motionScripts/index.ts` | `MOTION_SCRIPTS`, `MOTION_GROUPS` (the menu: Tidy up, Feel alive, Many layers (with Burst); the *Ready-made* recipes come after them; the order in each is the menu's), `motionScript(id)`, `motionSettingValue` / `motionValues` (stored values, clamped, over defaults) |
| `state/motion.ts` | `motionScope()` (ids + range from the scope), `runMotion(id)` (one `edit`, labelled with the script's name; a toast with its note), `previewMotion(id)` (ghosts: `motionPreview`), recent scripts (`menagori.ui.motionRecent.v1`), `setMotionValue`, `motionScopeText` |
| `core/liveScripts.ts` | Live scripts (§ Live scripts): the `'script'` generator, `liveSettings`, `liveKey`, `putLiveResult` / `liveError` / `liveHas`, `setLiveRequester`, `seedLive` |
| `state/liveScripts.ts` | `keepLive(id)`, the sandbox runner for live scripts (one run at a time each, newest waiting), `liveSettled()` (exports wait), `scriptsChanged()`, `setLiveValue` / `setLiveRange` / `setLiveOff` / `makeLiveEditable` / `removeLive`, `liveOn` |
| `ui/MotionOverlay.tsx` | `MotionMenu` (the menu), `MotionSettings` (a script's inputs), `MotionPreviewGhosts` (in the artboard, under the scene) |
| `ui/SettingInputs.tsx` | A script's settings as inputs; shared with the Polish menu (`PolishSettings` uses it) |
| `ui/Timeline.tsx` (`startTimeLasso`) | The time lasso; `data-row-node` on layer and property rows says which layer a row is |
| `ui/Tools.tsx` (`case 'motiontool'`) | The bar |

## Using it

- **⇧Q** or the toolbar picks the tool (`tool: 'motiontool'`, Animate view only: `TIME_ONLY_TOOLS`).
- **Scope** (`toolOptions.motionScope`): **Range** (the time lasso), **Selection** (the selected layers, over the
  play range, else the whole animation; a click on the canvas only selects with this tool, and a
  box dragged on empty canvas selects every layer it touches, as the Select tool's box does:
  `selectByBox` in `ui/Canvas.tsx`; with a time lasso in the timeline, the box's layers become
  its layers too, over the same stretch of time), **Whole animation** (every animated layer,
  0 → duration).
- **Time lasso:** with the tool on, a drag in the timeline's lanes takes the rows it crosses
  (layer rows and their property rows count for their layer) and the time it spans, on frames.
  Shift-drag adds rows (the time grows to cover both), Alt-drag takes rows away. A click lets go
  and moves the playhead. Shown as a purple band on each row (`.tl-motion-lasso`). Letting go
  opens the menu above its right end. Esc closes the menu, then lets go of the lasso; leaving the
  tool lets go of both (`setTool`).
- **Bar:** the scope, *Script* (*Ask*: the menu; or always one script, with its settings in the
  bar), **Run** / **Run again** (the last one run: `motionLast`), **Scripts…** (the menu).
- **Menu:** *Find a script…* (Enter runs the first match), Recent (last 5 run), the groups
  (open and close on a click of their name; which are open is kept on this device,
  `menagori.ui.motionOpenGroups.v1`; until then, as the Polish menu: the first one, or none when
  Recent shows: `openGroupIds`), a row's ▸ shows what it does and its settings,
  **Run**. Hovering a row previews it.
- **Preview:** green ghosts of the layers the script changes (`pruned`: only those, inside the
  groups they are in), drawn under the scene (the current frame stays on top) at the moments the
  script puts keys inside the range (an overshoot's peak) plus six even steps, at most 12, at
  least a frame apart (`previewTimes`). A preview that takes more than 80 ms is not shown
  again for that script while the menu is open ("Run to see"). A script that would change
  nothing shows its note at the bottom of the menu. **Graph editor** (Curves): when the selected
  layer is one the hovered script changes, its curves as they are now go dashed and faint, and
  the script's curves are drawn over them (`.graph-curve.old` / `.after`, from the preview's
  layers in `motionPreview.nodes`; a property the script adds shows too).

## The rule that keeps the rest as it was

`motionTargets` copies each layer and splits every track exactly at the range's start and end
(`retime.splitNodeAt`: easing split, motion path curves split), so keys on the edges exist.
Scripts then rewrite only keys inside the range and copy the rest (with their ids: an effect bar
owns key ids). Only tracks that end up different are written, so the edge keys don't appear on
tracks a script left alone. Scripts read values with `positionAt` (X and Y along a curved path)
or `valueAt`; they must not change the copy they read from (X then Y read the same curve).

## The scripts

| Script | What it does | Settings |
|---|---|---|
| Smooth motion | Every number track with 3+ keys in range: sampled at max(fps, 60), Gaussian-smoothed (σ = 0.01 + 0.15 s × Smoothing / 100; near the ends blended back so the ends stay exactly), then *Fewer keyframes* (`reduceTrack`, closeness 0.5) | Smoothing 50 |
| Overshoot | Stops: a key in range reached by a change (not from a hold) and followed by the same value, a hold or nothing. Found per layer, so X and Y stop together. The stop key arrives on time with *ease out*, then `bounces` swings (Amount % of the move that led there, × −0.4 each) evenly over *Settle* (shortened to 90 % of the room before the next key), resting on the stop value. Tracks that didn't move into that stop get the keys too, holding. Only X, Y, Rotation, Scale | Amount 12 %, Bounces 1, Settle 0.35 s |
| On twos | Every number track with a key in range: hold keys every 2 / 3 / 4 frames from the start (each step computed from the start, rounded to 6 decimals like the playhead), the value read along the path; the end key keeps its way out | Every 2 frames |
| Fix pops | A key strictly inside where the speed jumps (in and out speed, from the easings' slopes, differ by more than *Only jumps over* % of the faster) gets the two easings around it rewritten as custom curves with the same speed through it: the average move around it, or 0 where it turns back or rests. Keys don't move. X / Y on a curved path are left out (their speed is along the curve) | Only jumps over 35 % |
| Snap to frames | Keys strictly inside go to the nearest frame or beat (1/12, 1/8, 1/4 s), every track; edge keys stay; two on one moment: the one that was nearer keeps it | Onto Frames |
| Even speed | Per layer: the moments X or Y is keyed in range get new times by distance travelled along the real path (sampled), first and last kept; X / Y keys there get linear easing (a curve's speed is along its length, so it is steady) | — |
| Fewer keyframes | `reduceTrack` on each track's keys in range (both edges kept); tracks with motion path handles left out | Closeness 0.2 px |
| Anticipation | Starts: a key in range after which a track changes, having rested (or a hold, or nothing before). Found per layer. The rest key eases in and out to a wind-up key *Length* later (at most 40 % of the move) at −Amount % of the move; the move then goes on from there to its original end. X, Y, Rotation, Scale | Amount 10 %, Length 0.25 s |
| Arcs | X / Y segments in range keyed together at both ends with no handles and nothing between: handles a third of the way along, pushed sideways so the middle is *Bend* % of the length off the line (`h = bend · len / 0.75`), upwards (a vertical move: to the right), downwards, or back and forth | Bend 12 %, Which way Up |
| Exaggerate | Keys strictly inside: value = start value + (value − start value) × Amount; handles scale too; opacity-like props stay 0…1, scale ≥ 0 | Amount 130 % |
| Moving hold | A rest (two keys with one value, at least *Holds from* long, reached by a move) in range: its end key drifts on by Drift % of that move and the rest eases out. X, Y, Rotation, Scale | Drift 4 %, Holds from 0.4 s |
| Mirror motion | The top layer (first in Layers order) is the source; the others take its moves from the range's start (their own start value + its change), flipped (left ↔ right: X and Rotation; up ↔ down: Y and Rotation) and *Later by* seconds, going round the range (keys either side of the wrap point) | Flip No, Later by 0 |
| Desync | Per layer (seeded): a time warp `t + dt · sin(π (t − start) / span)` (dt at most Timing either way, and at most 0.3 span / π so keys can't cross) and moves scaled from the start value by 1 ± Amount; edges stay | Timing 0.12 s, Amount 10 %, Variation |
| Soften flashing | Opacity and fill opacity in range: a Gaussian average (σ 0.12 s, sampled at half frames, reading past the range) on every frame, eased back to the exact values over 0.1 s at both edges. A full on / off swing at 3 flashes a second keeps under 8 % of its size, so nothing counts as a flash any more | — |
| Burst | The middle of the box round every layer's pivot is the centre. Each layer goes out from it (a layer right on it any way), its direction turned up to ±17° and its reach Distance × 0.7–1.3 × (0.6 + 0.4 × how far out it is), the move turned into its parent's x / y (`MotionTarget.parent`), so it is as far on the artboard inside a scaled or turned group. It turns ±Spin × 0.5–1.5, fades to 0 (*Fade*). Middle layers go first, the outer ones up to Ripple % × 0.6 × Length later; the move eases out (fast first), opacity eases in. It starts at the range's start whatever the range's end, lasts *Length*, and makes the animation that long (`result.duration`). Keys before its start stay; X, Y, Rotation and Opacity keys from the start on are replaced. **Assemble**: the same in reverse, away and hidden at the start, landing (easing out) where the layer is at the start, later for the middle ones; keys after its end stay | Distance 300, Spin 120°, Fade on, Ripple 30, Length 1.2 s, Assemble off, Variation |
| Walk cycle (`walk.ts`) | Selected rigs only (a group with bones). Limbs (`findLimbs`): chains of bones from a hub down to the end of the line, hanging within ~50° of down at the range's start; the two with the lowest tops are legs, the next two arms, each pair ordered by x. A whole number of cycles (two steps) fits the range. Legs: hip −dir·Stride·sin φ (the second half a cycle later), knee dir·1.6·Stride·max(0, cos φ) (bent as it passes forward), a third bone −0.4× that; arms against the leg on their side, elbow −dir·0.8·Arm swing·max(0, sin). Added to each bone's own Rotation (split at the edges, keys on frames, then `fewerInside`). The rig dips Bounce·sin² φ (lowest as a foot lands) and, with *Moves along*, goes forward 2·leg·sin(Stride) a step (in its parent's space; keys after the range move along). Over the whole animation it loops seamlessly; otherwise it eases in and out over a quarter cycle at each edge. Facing right (dir 1), forward is a negative turn | Steps 2 /s, Stride 25°, Arm swing 20°, Bounce 4 px, Walks to the Right, Moves along off |
| Stagger | Orders the layers (Layers order, left to right, top to bottom, from the middle out, random with a seed) and moves each one's keys from the range's start on by i × Gap, with a copy of its start key left in place so it waits there; the animation grows to fit (`result.duration`) | Gap 0.1 s, Order, Variation |

## Recipes

Several steps in a row, as one undo step: the Motion menu's **Ready-made** group (built in,
read-only: *Duplicate* makes your own copy) and **My recipes** (yours). Plan:
[plans/motion-recipes.md](plans/motion-recipes.md). A recipe's steps (`core/motionRecipes.ts`):

- **motion** (`{ script, values }`): a motion script on the current layers over the scope's time.
- **polish** (`{ kind: 'polish', script, values, asked? }`): a polish script on the current layers (and
  what is inside them) at the scope's start (`polishStepOn` in `state/polish.ts`: shapes with holes
  as the script takes them, custom scripts in their sandbox), or one of your **polish recipes**
  (`script` = its id; its steps in a row, each on what the one before made; core knows them
  through `setKnownRecipes` in `core/polish/recipes.ts`, set by `ui/polishPrefs.ts`). A script
  with **asks** ([polish.md](polish.md) → Asks) asks them at this step ("1 of 2", the steps before
  shown, earlier answers drawn), except those the step hands in (`asked`, or `line: 'asked'` for
  its first line ask); run without an asker, its optional asks are skipped and the others stop
  the recipe.
- **physics** (`{ kind: 'physics', op }`, `core/physics/edit.ts`): `body` makes the current
  layers physical from the start with `values` (body settings; `at` from the start) and an
  optional `stagger` (their starts spread over seconds by height, from the middle out or at random,
  by the middle of each layer's drawing); `force` adds a force point set to a preset at the middle
  of the layers' drawing (or a share of the box round it, `where: { x, y }`), which a select
  step can pick (`made`) but which is not handed on as a layer to work on; `world` sets only what
  it names (gravity, backwards, floor, walls, `length`: physics runs that long from the start and
  the animation gets that long). Physics already in the project stays as it was. A still project
  becomes animated.
- **select** (`{ kind: 'select', what: 'made' | 'changed' | 'start', part? }`): which layers the
  next step gets. `made`: what the **last step that made layers** made (a physics body step in
  between doesn't clear it, so *select lower → solid → select upper* works); `changed`: what the
  step before changed; `start`: the scope's layers. `part` (`pickPart`) narrows to the layers
  whose drawing's middle (the average of its points: two halves of a corner-to-corner cut share a
  box, not a middle; and not the pivot, which Shatter's pieces share) is above / below / left /
  right of the average of all their middles, the lowest / highest one, or the largest / smallest
  by box. `invert`: every layer in the set but that part (*everything but the lowest*).
- **ask** (`{ kind: 'ask', ask, key? }`): stops and waits for the user. With a `key` the answer
  is kept by name: a polish step's `asked: { scriptKey: key }` hands it to its script's ask, a
  force point's `where: { asked: key }` stands there (the first of several points). `settings` shows chosen settings
  of later steps (`fields: [{ step, key, label }]`, `step` = index in the recipe; their specs come
  from the step's polish or motion script) and writes the answers into a copy of the steps (the
  recipe itself is never changed). `point` is used by a force step with `where: 'asked'`;
  `line` by a polish step with `line: 'asked'` (it gets `lines`, "ax ay bx by;…", and the first
  also as `ax`, `ay`, `bx`, `by`: Slice cuts along them); with `many: true` each drag adds a cut
  (*Remove last cut* takes one back); `layers` makes the clicked layers the current ones. Run without an asker (`runRecipeOn`'s
  `ask` left out: tests, preview pictures), settings asks keep the recipe's values and the
  others stop the recipe.
- **Asking in the editor** (`state/motionRecipes.ts`, `ui/RecipeAsk.tsx`): `EditorState.recipeAsk`
  holds the question and the answer so far; `RecipeAskPanel` (top right of the canvas: the text,
  the settings through `SettingInputs`, Continue / Cancel; Enter and Esc caught before the
  editor's keys) and `RecipeAskLayer` (over the canvas for a point or a line: a click, a drag;
  the point and the dashed line drawn in screen space from the artboard's CTM). For `layers`
  the current layers are selected first and the canvas's own clicks change the selection. When
  steps before an ask changed something, their result is put in **for real as a gesture**
  (`beginGesture`, then edits with `history: false`), so the user sees the pieces; Continue ends
  with the final result in the same gesture (one undo step), Cancel (or a project changed
  meanwhile) undoes it. `answerRecipeAsk(answer | null)`, `draftRecipeAsk(patch)`.

Without a select step, a step gets what the step before **made** (`applyToProject` returns
`{ made, changed }`: new layers and pieces, not the groups holding them), else the layers it
worked on, minus those it removed. A step that changes nothing stops the recipe with its note
(Shatter on a line: "Lasso or select at least one filled or closed shape."), and nothing changes.

Running (`runMotionRecipe`, `state/motionRecipes.ts`): the Motion tool's scope. **Where it
starts**: with *Range*, at the start of the stretch dragged in the timeline (motion steps work in
that stretch); with *Selection*, at the **playhead** (the stretch runs from there to the end of
the play range). *Whole animation* doesn't run recipes (`RECIPES_NEED_LAYERS`, also shown in the
menu's Ready-made group): it is every layer that already moves, never a still logo, and Shatter
would cut them all. **How long**: each step says (Burst's *Length*, a world step's `length`);
the animation is made longer when a step runs past its end. Then a copy of the project in the generators' input view
(`toInputView`, like recipes with custom scripts), `runRecipeOn`, then **one `edit`** labelled
*Recipe: name* that puts the nodes, duration and mode in. A still project becomes animated (and
the view switches to Animate); the toast says so, and when the animation got longer. The layers
the last step worked on are selected. Recipes are not previewed on hover (running is as quick, and
⌘Z undoes it) and don't go in Recent.

### Your own recipes

- **Stored** (`ui/motionRecipePrefs.ts`): `menagori.motionRecipes.v1`, ids `mrecipe:my-…`, told to
  core with `setMyMotionRecipes` (so `motionRecipe(id)` finds them). Everything read back goes
  through `cleanMotionRecipe` / `cleanStep` (`core/motionRecipeFiles.ts`, tested): unknown steps
  dropped, values only numbers, toggles and short words, physics settings only known fields, at
  most 60 steps. While editing, name and tip are kept as typed (trimming would eat spaces).
- **Record** (Motion menu header, `state/motionRecording.ts`, `EditorState.motionRecording`): the
  motion scripts run from the menu or bar, polish scripts (the layers it worked on: the selection,
  or what it changed, removed or cut), *Make physical* (a body step, and a world step when it
  added a floor), *Add force point* (a Burst at the middle) and *Add floor* / *Add walls* (world
  steps) become steps. Between them `recordStep` adds a select step when a step worked on other
  layers than the recipe would: *made*, *start*, a part of them, or all but a part (tried in
  `selectFor`, position parts before sizes); anything else is recorded as *made* and the toast
  says it was a guess. Not recorded: slider changes to physics settings (set them on the step in
  Settings), recipes run while recording, ask steps (add them in Settings). Stop asks for a name.
- **History**: `StepMeta` has a `motion` kind (`{ steps: MotionRecipeStep[] }`), set by
  `runMotion`, the physics commands and recipe runs (`beginGesture` takes the meta too, for
  recipes that ask). *Make recipe* with a motion row ticked makes a motion recipe (polish rows
  become polish steps); with polish rows only, a polish recipe as before. No select steps are
  inferred there.
- **Settings → Motion scripts** (`ui/MotionRecipeSettings.tsx`; the tab was *Motion recipes*): My
  scripts (§ Custom motion scripts), Ready-made (Duplicate) and My
  recipes (name, tip, Share…, Duplicate, Delete; steps listed in plain words, `ui/recipeNames.ts`,
  shared with the menu). Each step: ↑ ↓ ✕ and an editor for its kind (script and its settings;
  *Along your lines* for polish steps; select's source, part and *All but that part*; body start,
  time, bounciness, friction, one after another; force point kind, where, time, strength; world
  gravity, length, backwards, floor, walls; ask question, *One or more lines* / *points*, *Keep the answer as* (its key), and
  for settings asks the later steps' settings to ask; a polish step whose script asks: each ask
  *Ask at this step* or *Use “key”*; a force point *At “key”*). *Add a step* offers every kind. *Import…*.
- **Files** (`.menagori-motion-recipe.json`, `motionRecipeToFile` / `motionRecipeFromFile`): name,
  tip, steps, and the code of your own polish and motion scripts it uses (`SharedScript.kind:
  'motion'` for a motion script's). On import those scripts come in
  untrusted (`importSharedScript` in `ui/polishPrefs.ts`) with new ids the steps are pointed to;
  the recipe stops at them with "read it and press Trust" until they are trusted.

### Preview pictures

A recipe can have a small **looping animated SVG** of what it does (`core/recipePreview.ts`),
shown in the menu when its row is opened and in Settings. No live preview: running is as quick,
and ⌘Z undoes it.

- **Made** by `recipePreviewSvg(recipe, project, polish)`: on a copy (the generators' input view),
  starting at 0.3 s so the drawing is seen whole first, at 15 fps, with **fixed answers** to ask
  steps (`sampleAsker`: the recipe's own settings, a point left of the middle, slanted cuts, the
  layers as they are), then the generators run (physics needs its engine registered), the end
  held 0.6 s, `animatedSvg(…, { loop: true })`. The **sample** (`sampleProject`): a ring with a
  hole and a rounded square on a 896 × 560 artboard (physics strengths are in px/s: on a tiny
  artboard a burst throws everything out of view).
- **Ready-made recipes** ship theirs as files, `public/recipe-previews/<id after mrecipe:>.svg`,
  made by `src/showcases/makeRecipePreviews.ts` (`npm run showcases:recipes`, with the simple
  `previewPolish` runner: built-in scripts, pieces as plain layers). A test fails when one is
  missing, so **run it after changing or adding a ready-made recipe**. They are loaded as images
  only when shown (not in the bundle): 15–170 KB each, physics ones the biggest (a key a step).
- **Your own** (`MotionRecipe.preview`, stored with the recipe and in share files):
  *Make preview picture* (`makeRecipePreview` in `state/motionRecipes.ts`: the selected layers,
  moved by `selectionProject` onto an artboard 40 px round them, else the sample; the real
  `polishStepOn`, so custom scripts work; nothing in the project changes), *SVG…* (a file) or
  *Remove picture*. *Duplicate* of a ready-made recipe fetches its file into the copy.
- **Untrusted**: `cleanPreviewSvg` (at most `PREVIEW_MAX` = 200,000 characters, `<svg>…</svg>`,
  no `<script>`, `foreignObject`, `iframe`, `object`, `embed`, `on…=` handlers, `javascript:`,
  `@import`, or `href` / `src` / `url()` to `http(s):`, `data:` or `//`) on load, import, *SVG…*
  and making; and `ui/RecipePicture.tsx` only ever shows a picture as an `<img>` (a blob URL for
  your own), where an SVG can't run scripts or load anything.

| Ready-made | Steps |
|---|---|
| Shatter & burst | Ask Pieces and Distance → Shatter (24, Shards) → Burst |
| Assemble | Shatter (24, Shards) → Burst (Assemble) |
| Crack & burst | Shatter (30, Cracked) → Burst (Ripple 80, Spin 60°, 1.6 s) |
| Shatter & burst (physics) | Shatter (24) → world: floor, 3 s → bodies (bounciness 0.4) → force point Burst at the middle |
| Assemble (physics) | Shatter (24) → world: backwards, no gravity, 2 s → bodies → force point Burst at the middle |
| Burst from a point | Ask a point → Shatter (24, Cracked) → world: floor, 3 s → bodies (bounciness 0.35) → force point Burst at the point |
| Slice & slide | Ask one or more lines → Slice along them → world: floor, 3.5 s → select the lowest part → solid (`start: 'never'`) → select all but the lowest → bodies (friction 0.1), one after another from the top over 1 s |
| Crumble | Shatter (30, Cracked) → world: floor, 3.5 s → bodies (bounciness 0.2) one after another from the top over 1.5 s |

The world step comes first, so a force point's end (*until*) is the physics' end. With physics
steps, the runner loads the engine (`ensurePhysics`) and says *working out the physics…* before the
one `edit`, which runs the simulation (generators run inside an edit): about 0.3–0.45 s for 24
pieces. The commit also puts the copy's generators and guides in.

## Custom motion scripts

The user's own motion scripts, in JavaScript: the same contract as the built-ins (`settings`, a
`SettingSpec[]` the menu draws, and `run(input, h)` returning `{ set, note?, duration? }`), run in
the same sandbox as custom polish scripts ([polish.md](polish.md) → Custom scripts: an iframe
with no access to the page and a worker stopped after 3 s, 600 ms for a hover preview) with
motion helpers instead of shape ones.

- **Kinds** (`ScriptKind` in `state/scriptSandbox.ts`): the worker's prelude injects
  `motionSandboxApi` for `'motion'`, `sandboxApi` for `'polish'`; `runInSandbox` and
  `describeInSandbox` take the kind, and the frame is told how many prelude lines each source has
  (they differ: error lines are shifted back by them).
- **Storage**: the same list as custom polish scripts (`StoredScript` in `ui/polishPrefs.ts`,
  `menagori.polishScripts.v1`) with `kind: 'motion'`; `register()` gives each registry its own
  (`setCustomScripts` polish, `setCustomMotionScripts` motion), so the Polish menu, its layout
  and tools never see motion scripts. Ids start with `custom:` as polish ones do (each registry
  looks up its own). Script files (`.menagori-script.json`) carry `kind: 'motion'`; older files
  have none and are polish scripts.
- **Input** (`toSandboxInput`): plain data: `range`, `fps`, `duration`, `values`, and per layer
  `id`, `name`, `type`, `order` (Layers, top first), `at` (pivot on the artboard at the start),
  `parent` (its parent's matrix then), `anchor`, `base` (resting numbers and colours) and `tracks`
  (its own keys, split at the range's edges, as built-in scripts get them; no outlines or path
  data), and `box` (`{ x, y, width, height }`: where its drawing is on the artboard at the range's
  start, `layerBoxes`; pieces cut from one shape share its pivot, so a script tells them apart by
  their boxes). The input is built from the generators' input view, so a script edits the user's own
  keys (`runMotionOn`).
- **Result** (`cleanMotionResult`, tested): only the targets it was given; numeric props
  (`NUMERIC_PROPS`) with finite numbers up to 1e7, `fill` / `stroke` with colour text (#hex,
  rgb()/rgba(), none); times 0 … 3600 s; easings by name (`custom` needs `bezier`); motion path
  handles on X kept; at most 5,000 keys a track, 1,000 tracks and 200,000 keys in all; `duration`
  up to 3600 s; `note` up to 300 characters. Anything else refuses the whole result naming the
  entry (`set[2].keys[5]: x needs a number`). A track marked `fewer` keeps only the keys needed
  inside the range (`fewerInside`: `reduceTrack` at Fewer keyframes' closeness; keys outside and
  on the edges untouched). Then `keepChanges` drops tracks that don't really change, as for
  built-ins.
- **Helpers** (`h`, `motionSandboxApi`): reading (`sample(target, prop, t)` as the editor plays it,
  `keys`, `valueOf`, `frames(input, step?)`), writing (`setKey`, `keysFrom`, `replace(keys, range,
  inside)` keeping keys outside the range, `between`, `set(out, target, prop, keys, { fewer })`),
  motion (`ease`, `follow(values, fps, stiffness?, wobble?)`: a spring chasing the values, damped
  by its own speed so it trails and doesn't overshoot without wobble; `noise(seed)`, `random(seed)`)
  and numbers (`lerp`, `clamp`, `round`). Its easing and sampling repeat `core/easing.ts` and
  `valueOf` (`interpolate.valueAt`) for numbers; a test checks they agree. Colours sample as the key
  before; X / Y follow keys in a straight line (a curved motion path's bend isn't followed).
  `MOTION_SCRIPT_TEMPLATE` lists every input field and helper with a line each (**a new helper
  goes there too**), then a working **Shake**.
- **Running** (`state/motion.ts`): `runMotion` sends a custom script to `runMotionCustom` (async:
  an untrusted one opens in the editor instead; if the project changed meanwhile it says so and
  does nothing; errors in a toast with the line and *Edit script*); `commit` writes the result as
  one undo step, labelled, recorded (Record, History) and in Recent, as for built-ins. Hover
  previews run it in the sandbox (`previewCustom`, 600 ms) and are dropped when another row is
  hovered or the project changed. `runMotionOn` runs either kind, and is the motion-step runner
  recipes get (`runRecipeOn`'s `motion` argument): without one, a recipe stops at a custom step.
  A motion step with `line: 'asked'` (*Along your line* in Settings) gets the first line asked
  before it (by an ask step, or by a polish script's own line ask at its step: a line asked there
  becomes the recipe's asked line from then on) as `ax`, `ay`, `bx`, `by` (all of them as `lines`) beside its settings, as polish steps
  do; a script reads them from `input.values`.
- **Menu**: *My scripts* after the built-in groups (`motionGroups()`), *not trusted* on imports,
  *Edit script* in a row (its own window). Not offered in the bar's *Script* picker.
- **Settings → Motion scripts**: My scripts (*+ Script* opens the editor on `'new-motion'`,
  *Import script…*, Edit / Read…, Share…, Delete), and recipe steps can pick your own scripts.
- **Editor** (`ui/ScriptEditor.tsx`): the polish editor, kind-aware (`motion` from the stored
  script or the `'new-motion'` id): the motion template, *Test* on the Motion tool's scope (time
  lasso, selection or whole animation: counts layers and tracks; changes nothing), and its labels.
- **Examples**: *Parallel slices* (`examples/scripts/parallel-slices.menagori-script.json`, a polish
  script: asks for a line and cuts the shapes into strips along it, one cut every *Spacing*, your
  line being one of them; holes too) and *Slide apart* (`slide-apart.menagori-script.json`, motion:
  the strips slide along their cuts, every other one the other way, hold and slide back; the cut
  direction from `ax` … `by` when the recipe step is *Along your line*, else guessed from the
  strips' boxes, right only for upright or level cuts). Made for a recipe: Parallel slices (asking its
  *Cut* at its step) → Slide apart (*Along your line*); no Ask step is needed. *Merge every nth*
  (`merge-every-nth.menagori-script.json`, polish) can go between them: it asks for a helper line,
  counts the shapes by where their box middles fall along it (or *Across* it, to reuse the cut
  line) and merges every Nth into one layer of several parts (Every 2: odd and even strips), so
  each set takes its own smear or effect. Tests run them on a slanted cut through a shape with a
  hole. And `examples/scripts/follow-through.menagori-script.json` (*Follow-through*: turns, and
  with *Moves too* moves, lag behind and swing past, more for each layer down the list, landing
  back on their own over the range's last fifth); `motionCustom.test.ts` runs it, and the
  template, through the real worker source.

## Live scripts

Any motion script, built-in or your own, can be kept on layers as a **generator** (motion plan
Phase 8, the plan's *custom generators*): open its row in the Motion menu and press **Keep live**.
It runs once on the Motion tool's scope (as Run does), then stays: whenever what it reads
changes, it runs again and its tracks are written over the layers' own keys, which stay
underneath (`driven`, [architecture.md](architecture.md) → Generators). Exports, FoxPack and
saved files only ever see keys.

- **Generator** `kind: 'script'`, rank 6 (after physics, constraints, springs and bends: it sees
  what they made). Settings (`LiveSettings`): `script` (id), `name` (for when it is missing),
  `layers`, `props` (what it wrote on them when kept; props a later run sets are added), `more`
  (`{ id, prop }` it writes on other layers, as Walk cycle turns a figure's bones: `withWrites`,
  `liveWrites`; they count in its key too), `values`. Its
  range is the generator's `from` / `to` (the scope's stretch; moved by time edits like any
  generator). A result's `duration` is ignored (a generator can't lengthen the animation).
- **What it reads** (`liveKey`): the script's id and code (hashed), range, settings (with
  defaults), fps, duration, and base / anchor / tracks / geom of its layers and their parents
  (`layersKey`). Not the drawings inside a group layer (the `box` a script gets): changing only
  those doesn't run it again.
- **Built-in scripts** run inside `run`, at once. **Custom scripts** run in the sandbox: `run`
  asks `state/liveScripts.ts` (`setLiveRequester`) and meanwhile gives the **last result** it
  has (never the bare keys once it has one), and its `cacheKey` ends in `#waiting<n>` so the
  runner calls it again when any answer comes. The runner runs one input per live script at a
  time; while it runs, only the newest waiting input is kept (a drag sends many). Each answer
  is checked (`cleanMotionResult`), kept (`putLiveResult`, up to 8 inputs per script, so undo
  and redo find theirs) and written by `refreshGenerators` (no undo step).
- **Seeding** (`seed`, through `seedGenerators`; `seedLive` is the same): opening a project, undo and redo, and loading or editing scripts
  take a custom live script's written tracks as the result for the inputs they have, so nothing
  runs until something changes. (The key is made on `inputView`; when another generator also
  writes one of its layers the keys differ and it runs once, harmlessly.)
- **Not runnable here**: the script isn't on this device, or is someone else's and not trusted:
  the generator is *frozen* (`ready` false): its keys stay exactly as saved; Properties says why;
  *Make editable* keeps them. Editing, trusting or adding the script runs it again
  (`scriptsChanged`, from `ui/polishPrefs.ts` when a motion script's code or trust changes).
- **Errors**: a failed run (or a refused result) keeps the last good result; Properties → Live
  scripts shows the error and its line.
- **Exports** wait for runs under way (`liveSettled()` in `ui/ExportDialog.tsx`).
- **UI**: Motion menu row → *Keep live* (one undo step, *Keep … live*); Properties → **Live
  scripts** on each of its layers: From / To, the script's settings (`SettingInputs`, each change
  one undo step), Turn off, Make editable, Edit script, Remove; its timeline bar points there.
  Tip `liveScript`; the *motion-scripts* lesson's last step mentions it.
- Tests: `core/liveScripts.test.ts` (a built-in kept live follows key edits, Make editable and
  Remove; a custom one through the real worker source: no result yet, the last result while
  waiting, settings, seeding; missing / untrusted scripts frozen; the code check).

## Motion check

**Check** in the bar (or `openMotionCheck`) runs `checkMotion` on the user's own keys
(`toInputView`: physics output bounces on purpose) and lists what it finds, risks first. Each
row: **Show** (`showFinding`: selects the layers, marks the stretch as the time lasso, puts the
playhead there) and, when there is one, its fix (`fixFinding`: the script on exactly those layers
and that stretch, with the script's default settings plus the finding's own, one undo step;
then the list is checked again).

| Finding | When | Fix |
|---|---|---|
| Flashing (warning) | A leaf layer with opacity, fill opacity or colour keys (on it or a group it is in) whose luminance against the background changes by 10 % or more, both ways, more than 3 times in any second (sampled at 60 fps; `busiestFlashes`), and covers at least 2.5 % of the artboard. WCAG 2.3.1, simply: red flashes are not checked apart | Soften flashing, from 0.2 s before the first change to 0.2 s after the last, on frames |
| Pops | `popIndices` at 60 % (Fix pops itself uses 35 %), not on curved motion paths, not on tracks keyed (nearly) every frame (`dense`: half the gaps are 2 frames or less), not at speeds under a quarter of the track's fastest | Fix pops, from the key before to the key after |
| Keys between frames | Two keys of a track less than a frame apart (but not on one moment: that is a jump) | Snap to frames, from the key before the pair to the key after |
| Same stop | 3+ top-level layers whose last change is on the same frame | Stagger (0.06 s, left to right) |
| Alike | Layers whose motion is the same apart from where it starts (times, changes from the first value, easings) | Desync, or Stagger (random) when they only have two keys a track |
| Loop jump | Only with the loop on (`EditorState.loop`): layers whose animated values differ at the start and the end | Make seamless (`loopSeamless`) |
| Leaves | A top-level layer on the artboard at some moment (every 0.1 s) but not at the end, and not after its last moment on it | Show only (it may be an exit) |

Fix ranges start and end on keys or frames, so the runner's edge split adds no key between
frames (a fix must not cause a new finding; a test checks Fix pops and Soften flashing). The
**Export window** lists flashing too (`flashFindings`, on the project as shown), first.

## Not here (on purpose)

- Blink, Breathe, Wiggle and Typewriter are one-click **effects** already (`core/presets.ts`);
  the plan's *Makers* group would only repeat them.
- Make seamless, Ping-pong and Play backwards stay in Properties → Timing (they work on the whole
  project or the play range, not on a lasso).
- Follow-through ships as an example custom script (`examples/scripts/follow-through.menagori-script.json`);
  for bones, *Springy* ([rigging.md](rigging.md) → Springy parts) does it as a generator. Walk
  cycle needs a design on top of the rig code and comes later.

## Gotchas

- The project keeps layers back to front; "Layers order" means the panel's order, top first
  (`layerOrder` walks each level backwards).
- Physics-driven tracks: `edit` runs on the user's own keys (`toInputView`), so a script changes
  those; the physics generator then writes its output over them as usual.
- Stagger changes timing after the range too (everything from the start on moves later); that is
  the point of it, and the only script that does.
