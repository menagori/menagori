# Plan: motion recipes (motion, polish, physics, select and ask steps)

Status: **Phases 1–6 built** (Phases 5 and 6 on 2026-12-02). Decided while building Phase 6:
- The ask machinery moved to `state/asking.ts` (`askUser`), shared by recipes and the Polish tool.
- The layers ask picks by clicking on the canvas (`elementsFromPoint`, the innermost layer), not
  through the selection, so it works under any tool (the Polish tool's lasso would take clicks).
  A recipe's layers ask starts with the layers being worked on chosen; a script's with none.
- Ask keys: a letter, then letters, digits or `_`, up to 30 (`_` allowed for `point_a`).
- A recipe run without an asker (tests, preview pictures) skips a script's optional asks and stops
  at the others.
- Each question gets its own copy of the earlier answers (`marks`), so a question never changes
  after it is shown (a test caught them sharing one growing list).

Decided while building Phase 5:
- Ready-made pictures are files in `public/recipe-previews/` (loaded as images when shown, not in
  the bundle), made by `npm run showcases:recipes`; a test checks every ready-made recipe has one.
- The sample is a ring with a hole and a rounded square on an everyday-size artboard (896 × 560):
  on a small one, physics bursts threw everything out of view.
- Pictures are made at 15 fps and held 0.6 s at the end before they loop; physics pictures stay
  the biggest (110–170 KB: the bake writes a key a step, not a frame).
- Pictures show when a menu row is opened (not on hover), so the menu doesn't load eight files.
- *Make preview picture* uses the selection when there is one (moved onto an artboard just round
  it), else the sample. A physics recipe on a small selection may throw pieces out of view. Decided while building Phase 4:
- Record catches the menu and bar runs, polish runs, *Make physical*, *Add force point* (always
  recorded at the middle), floor and walls; slider changes to physics settings are not recorded
  (set them on the step in Settings). Recipes run while recording are not recorded.
- Select steps are inferred only when recording (from the layers each step worked on); *Make
  recipe* from History adds none (History doesn't keep which layers a step worked on).
- The Settings tab is **Motion recipes** (not *Motion scripts*: there is nothing to arrange for
  the scripts themselves yet). Ask steps are added there, not recorded.
- Polish recipes as steps are run by `polishStepOn` (core knows them through
  `setKnownRecipes`).
- A shared recipe's custom scripts come in untrusted, with new ids; the recipe stops at them until
  they are trusted.

Phases 1, 2 and 3 built (2026-12-01), then two changes asked for after trying it
(before Phase 4):
- **Recipes start at the playhead** with *Selection* (not the play range's start); *Range* keeps
  the start of the stretch dragged. *Whole animation* doesn't run recipes (a note in the menu).
- **Slice & slide takes one or more cuts**: the line ask has `many`; Slice cuts along every line;
  select parts gained `lowest` / `highest` and `invert`. The bottom part stays solid, the rest
  slide off one after another from the top (chosen with the owner over "all at once" and "each
  cut on its own").

Decided while building Phase 3:
- Ask *settings* covers polish and motion script settings (their specs give the inputs); physics
  values (bounciness, strength) are not offered there yet.
- *Shatter & burst* asks Pieces and Distance first; *Burst from a point* (ask a point, physics)
  is a new ready-made recipe showing the point ask, and *Slice & slide* shows the line ask.
- `made` now means what the last step that made layers made, so *select lower → solid → select
  upper* works; parts go by the middle of each layer's drawn points (a corner-to-corner cut gives
  two triangles with the same box), split at the average of the middles.
- Slice's line comes as hidden values (`ax`, `ay`, `bx`, `by`), so the script also works on its
  own in the Polish tool with *Angle* and *Position*.
- *Slice & slide* picks the parts above and below by their middles, not by the side of the cut:
  fine for one shape; a group cut into several parts may sort a part to the other side.
- The ask panel sits at the canvas's top right (not beside the drawing), so it never covers what
  is being asked about.

Decided while building Phase 2:
- The editor's physics commands and the recipe steps share `core/physics/edit.ts` (moved out of
  `state/physics.ts`), so a recipe builds the same world the buttons do.
- A force point step's point is `made` but not handed on: the next step keeps working on the
  layers (a body step after a force step would otherwise get the empty group).
- The world step comes first in the ready-made recipes, so force points end with the physics.
- No time budget was needed yet: 24 pieces take 0.3–0.45 s in all; a note says *working out the
  physics…* while it runs.
- *Shatter & burst (physics)* adds a floor only; the pieces may fly past the sides (walls would
  pile them on screen instead; `walls: true` in a recipe of your own).

Phase 1 built (2026-12-01); see [motion-scripts.md](../motion-scripts.md) → Recipes,
→ The scripts (Burst), and [polish.md](../polish.md) (Shatter, packs). Decided while building
Phase 1:
- The third ready-made recipe is **Crack & burst** (Shatter, Cracked → Burst in a wave), not *Pop
  in one by one*: Stagger and Overshoot need motion that is already there, so on a still logo they
  change nothing. *Pop in* waits for effects as steps.
- Polish recipes as steps wait (they are stored with the UI's polish settings); polish scripts
  work, built-in and custom.
- Motion scripts get their parent's matrix (`MotionTarget.parent`), so Burst moves as far on the
  artboard inside a scaled or turned group.
- Shatter's single group is a **pack** (`added[].pack`): copies of their sources (look, effects,
  keys) in one plain group, so pieces stay exactly where they were. Select parts go by the middle
  of each piece's drawing, since the pieces share their source's pivot.
- A step that changes nothing stops the recipe (Burst on nothing, Shatter on a line), not only a
  step with no layers.
- Recipes are not previewed on hover and are not in Recent. This is Phase 6 of
[motion-pencil-and-scripts.md](motion-pencil-and-scripts.md) (motion recipes), widened. It builds
on polish recipes ([polish.md](../polish.md) → Groups and recipes), motion scripts
([motion-scripts.md](../motion-scripts.md)), physics and force points ([physics.md](../physics.md))
and History ([plans/workflow-and-history.md](workflow-and-history.md)).

**Target:** a non-animator selects a logo, opens the Motion menu, picks a ready-made recipe and
gets a good-looking animation with no manual steps between:
- **Shatter & burst**: cut into pieces that fly apart.
- **Assemble**: pieces fly in and land as the logo.
- **Crumble**: pieces fall away one after another.
- **Slice & slide**: drag a cut, and the top part slides off along it.

They record their own recipes the same way, and a recipe can stop and ask ("Drag where to cut").

## The idea

There is no new kind of recipe. **Motion recipes**, already planned, get five kinds of step:

| Kind | Does |
|---|---|
| motion | a motion script over a stretch of time (Burst, Stagger, Overshoot…) |
| polish | a polish script or a polish recipe (Shatter, Slice, Round corners…), at the start time |
| physics | makes layers physical (with body settings), adds a force point, sets the world |
| select | says which layers the next step works on |
| ask | stops and asks: some settings, a point, a line, or layers to click |

```
Shatter & burst:  Shatter  →  Burst
Slice & slide:    Ask a line  →  Slice  →  Select the lower part  →  Physics: solid
                  →  Select the upper part  →  Physics: physical  →  Physics: gravity
```

**Polish stays separate:** the Polish menu and polish recipes stay exactly as they are and keep
working on still pictures. Motion recipes are only in the Motion menu.

## Where things stand

- **Polish recipes** (`core/polish/recipes.ts`: `PolishRecipe { id, name, steps }`,
  `RecipeStep { script, values }`) run as one undo step. With custom scripts they run on a copy,
  then one `edit` (`runRecipeAsync`).
- **Motion scripts** run on a scope (`motionScope()` in `state/motion.ts`):
  - the time lasso: its layers and stretch of time;
  - *Selection*: the selected layers over the play range (the whole animation by default);
  - *Whole animation*: every layer that is already animated, so a still logo is never in it.

  `runMotion(id)` is one `edit` through `computeMotion` + `writeResult`.
- **Physics** (`state/physics.ts`):
  - `makePhysical(ids)`, `setBody(ids, patch)`, `addForcePoint(at?)`, `setForce`, `setWorld`,
    `addFloor` and `addWalls`.
  - Body settings include `start: 'time' | 'hit' | 'never'` (never: a solid obstacle), `at`,
    force, direction, spin, bounciness, friction and weight.
  - Force presets (`FORCES`): Burst, Shockwave, Heartbeat, Gather, Magnet, Black hole, Orbit,
    Blower, Bulldozer.
  - The world has gravity, *Backwards* and *Ends at*.
  - Physics is a generator: its result is baked keyframes. planck loads on demand
    (`ensurePhysics`).
- **The motion plan's Phase 6** planned motion recipes apart from polish recipes, with the step
  shape `{ script, values }`, a *My recipes* group in the Motion menu (`menagori.motionRecipes.v1`),
  Record and *Make recipe from History*. Not built, and there is no Motion scripts tab in
  Settings yet.
- **History** records what a step was only for polish (`StepMeta = { kind: 'polish', steps }`).
- **Shatter** exists only as a custom script (`examples/scripts/shatter.menagori-script.json`).
  There is no line cut, but `h.split` (`core/polish/sandboxApi.ts`) already cuts shapes, holes
  included, along a line.
- **The Grow / shrink panel** shows the pattern ask steps need: it previews by really applying
  (`beginGesture`, then edits without history), Apply keeps it as one undo step, and Cancel /
  Esc undoes it.
- **Nothing hands on "what was made"**: after a polish run the new layers are not selected. This
  is the main missing piece.

## Decisions

Decided with the owner (2026-12-01):
- Motion recipes are the only recipe kind that animates (no separate "actions").
- Ask steps that wait for input.
- Polish stays separate and works on still pictures.
- Shatter's pieces go in one new group.
- Physics steps included.

Recommended, to confirm:

1. **The model:**

   ```ts
   type Step =
     | { kind: 'motion'; script: string; values: Values }
     | { kind: 'polish'; script: string; values: Values }   // built-in, custom or a polish recipe
     | { kind: 'physics'; op: 'body'; values: Partial<BodySettings>; stagger?: Stagger }
     | { kind: 'physics'; op: 'force'; preset: string; values?: Partial<ForceSettings>; where: Where }
     | { kind: 'physics'; op: 'world'; values: { gravity?: number; backwards?: boolean; floor?: boolean; walls?: boolean; endsAt?: number } }
     | { kind: 'select'; what: 'made' | 'changed' | 'start'; part?: Part }
     | { kind: 'ask'; ask: 'settings'; fields: { step: number; key: string; label?: string }[]; text?: string }
     | { kind: 'ask'; ask: 'point' | 'line' | 'layers'; text: string };
   type Where = 'middle' | 'asked' | { x: number; y: number }        // { x, y }: share of the layers' box
   type Part = 'upper' | 'lower' | 'left' | 'right' | 'largest' | 'smallest';
   type Stagger = { by: 'top' | 'bottom' | 'middle' | 'random'; over: number }  // seconds
   ```

   `kind` defaults to `'motion'`, so the step shape the motion plan's Phase 6 planned (`{ script, values }`) still
   reads. Times (`at`, `endsAt`) are seconds from the recipe's start.
2. **Where it runs:** the Motion menu, on the Motion tool's scope (time lasso or *Selection*).
   The recipe starts at the scope's start time. Without layers the toast says "Select the layers
   first".
3. **Which layers each step gets:**
   - The first step gets the scope's layers.
   - After that, a step gets what the step before **made** (when it made layers), else the same
     layers as the step before.
   - A select step overrides this:
     - `what`: `made`, `changed`, or `start` (the scope's own layers again);
     - `part`: narrows that to the layers whose middles are in the upper / lower / left / right
       half of the set, or the largest or smallest.
   - Ask *layers* sets them by clicking.
4. **Time:**
   - Motion steps use the scope's stretch of time.
   - A motion script with its own *Length* (Burst) starts at the recipe's start.
   - Polish steps change outlines at the start time (in Draw following *whole animation / this
     moment*).
   - Physics times are from the start.
   - The animation is made longer when a step runs past its end, and a still becomes animated;
     the toast says both.
5. **One undo step:** steps run on a copy, then one `edit` labelled with the recipe's name. When
   the recipe has an ask step after other steps, the steps before it are applied for real as a
   gesture so you see the pieces you are asked about (the Grow / shrink pattern). *Continue*
   runs the rest, still one undo step; *Cancel* / Esc puts everything back.
6. **No live preview** (owner). Running is as slow as previewing would be, and ⌘Z undoes it.
   Instead a recipe can have a **preview picture**, a small animated SVG of what it does
   (Phase 5).
7. **Shatter and Slice become built-in polish scripts** (in core, tested), so ready-made recipes
   don't depend on custom scripts:
   - **Shatter** puts all the pieces of what it cut in **one new group** named after it (*Logo
     pieces*), with its pivot in the middle, so the result moves as one.
   - **Slice** cuts the shapes along a line: in the Polish tool from an *Angle* and *Position*
     setting; in a recipe from an ask *line* step. It uses the same split as `h.split`, so holes
     are handled.
8. **Physics steps only add or change what they name.** A world step sets the settings it lists
   and leaves the rest. Bodies and force points already in the project are left alone. A recipe's
   force point is an ordinary force point afterwards, so it can be moved and changed.

## "Made" layers (the plumbing)

- `applyToProject` (`state/polish.ts`) returns `{ made: string[]; changed: string[] }`: the ids of
  the clones, groups and new layers it inserted, and the layers whose outline or look changed.
  The existing callers ignore it.
- Motion steps make nothing; their `changed` is the layers `computeMotion` wrote tracks for.
- Physics `body` changes its layers; `force` makes the force point's empty group (`made`).
- Physics, polish and motion actions get variants that work on a given project copy
  (`makePhysicalIn(p, ids, at)`, `addForcePointIn(p, at)`…). The editor's buttons keep calling
  the existing functions, which use the same core.
- When the recipe is done, the layers the last step worked on are selected.
- A step with nothing to work on (Shatter made no pieces) stops the recipe with a plain note, and
  nothing changes.

## New motion script: Burst (`core/motionScripts`)

- **What it does:** each layer moves out from a centre (the middle of all of them), turns a
  little and fades out. The delay grows with distance from the centre, and *Variation* adds
  randomness.
- **Settings:** Distance, Spin, Fade, Ripple (delay by distance), Length (s), Variation.
- **Assemble** (a toggle) plays it in reverse: pieces fly in and land where they were drawn.
- It follows the motion script rules and has tests. It is the keyframes-only version of a
  burst: the same result every time, cheap, no physics.

## Ask steps

- **Settings:** a small panel at the canvas's top right lists chosen settings of later steps
  (Pieces, Strength…), filled in with the recipe's values. *Run* goes on. Settings asks before
  anything else are shown together, before the recipe starts.
- **Point:** "Click where the burst comes from". A force point or Burst with `where: 'asked'`
  uses it.
- **Line:** "Drag where to cut". Slice uses it.
- **Layers:** "Click the pieces that stay" (Shift adds), then *Continue*.
- **All of them** show the step's text and *Continue* / *Cancel*, and are drawn by an overlay
  like the Polish lasso. Ask steps can't be recorded; they are added in the recipe editor.

## Ready-made recipes

They go in a **Ready-made** group in the Motion menu, read-only; *Duplicate* makes your own copy
to change.

| Recipe | Steps |
|---|---|
| Shatter & burst | Ask settings (Pieces, Strength) → Shatter → Burst |
| Shatter & burst (physics) | Shatter → Physics body (bounciness 0.4) → Force point Burst at the middle, 0.2 s → World: floor |
| Assemble | Shatter → Burst (*Assemble* on) |
| Assemble (physics) | Shatter → Physics body → Force point Burst at the middle → World: backwards, no gravity |
| Crumble | Shatter (Cracked, many pieces) → Physics body, stagger from the top over 1.5 s → World: floor |
| Slice & slide | Ask line → Slice → Select lower → Physics body: solid (`start: 'never'`) → Select upper → Physics body (friction 0.1) → World: gravity |
| Pop in one by one | Stagger → Overshoot (any selected layers) |

## Preview pictures (animated SVG)

- **Ready-made recipes** ship one, made by a generator (`npm run showcases:recipes`). It runs
  each recipe on a small sample logo and exports `animatedSvg` small. Ask steps use fixed
  answers there. The files are checked in.
- **Your own**: *Make preview picture* runs the recipe in memory on a copy of the selection (or
  the sample logo), using the recipe's values as the answers to ask steps, and keeps the small
  animated SVG with it. *SVG…* loads one from a file.
- **Shown** in the menu on hover and in Settings, playing.
- **Safety**: a shared recipe's picture is untrusted.
  - It is only ever shown as an `<img>` from a blob URL: scripts don't run there and nothing
    outside loads.
  - It has a size limit (about 200 KB).
  - It gets a check in the spirit of `cleanIconSvg` (no `<script>`, `foreignObject` or outside
    `href`), and is refused when it fails.

## Recording and editing

- **Record** in the Motion menu records motion runs, polish runs, and *Make physical* / force
  point / world changes made while recording.
- **Select steps while recording:** between two steps, it adds *select made* when the next step
  ran on exactly what the step before made, and *select start* when it ran on the layers the
  recording started on. Any other selection is recorded as *select made* with the closest
  `part`, or left for the editor.
- **History**: `StepMeta` gets `motion` and `physics` kinds. *Make recipe* with motion or physics
  steps ticked makes a motion recipe, with any ticked polish steps in it; with polish steps only,
  a polish recipe, as now.
- **Settings → Motion scripts** (the tab the motion plan's Phase 6 needed anyway): the list, groups and recipes,
  like the Polish scripts tab. Each recipe's steps can be moved, removed and changed, and *Add
  step* offers all five kinds.
- **Files**: `.menagori-motion-recipe.json`. Polish steps that use your own scripts carry their
  code, which comes in untrusted until *Trust*, like imported scripts.

## Named asks in polish scripts (Phase 6)

**Why:** prompts are useful inside a polish script too, not only between recipe steps, and a
script may need several of a kind for different roles: a *from* and a *to* point, *cuts* and a
*guide* line, the pieces to *keep* and the ones to *throw*. So each ask has a **key**, and the
script gets its answers by key.

**Declaring them** (like `settings` and `parts`): a custom script writes a top-level `const asks`;
a built-in sets `PolishScript.asks`.

```js
const asks = [
  { key: 'from',  ask: 'point', label: 'Start', text: 'Click where the wave starts' },
  { key: 'to',    ask: 'point', label: 'End',   text: 'Click where it ends' },
  { key: 'cuts',  ask: 'line',  many: true, text: 'Drag where to cut; drag again for more' },
  { key: 'keep',  ask: 'layers', text: 'Click the pieces that stay', optional: true },
];

function run(input, h) {
  const { from, to, cuts, keep } = input.asked;
  // from, to: { x, y }   cuts: [[a, b], …]   keep: ['id', …] (or undefined: skipped)
}
```

- **Kinds**: `point` (`{ x, y }`; with `many`, a list), `line` (`[a, b]`; with `many`, a list),
  `layers` (ids). `label` names the marker on the canvas; `text` is the question.
- **`optional`**: the panel gets *Skip* and the key is left out of `input.asked`, so a script
  can fall back on its settings. Slice: `{ key: 'cuts', ask: 'line', many: true, optional: true }`,
  falling back on *Angle* and *Position*.
- **Checked like settings** (`cleanAsks` in `validate.ts`): at most 8 asks, keys of letters and
  digits (unique, at most 30), known kinds, text at most 300 characters. The worker's
  `describe` hands them back and they are stored with the script, as `parts` is. **Answers are
  checked too**: finite numbers in range; a `layers` answer only holds ids of the script's
  targets (clicks on other layers are ignored, and the panel says so).

**In the Polish tool**: pressing Run (or a polish tool, or Enter) on a script that asks opens the
ask panel: one question at a time, in order ("1 of 3"), each answer staying on the canvas with
its label while the next is asked. Then it runs, as one undo step; Cancel runs nothing. The lasso
or selection still decides which shapes it works on. Hover preview: a script with asks that
aren't optional shows *Asks first* instead of ghosts (it can't be previewed without answers).

**In motion recipes**: a polish step whose script asks **asks by itself** at that point (the same
panel, the steps before shown as now). Ask steps get an optional `key` too, so one answer can
serve several steps: a polish step's `asked: { cuts: 'myCuts' }` takes the recipe's answer
`myCuts` for the script's `cuts` (then it doesn't ask), and a force step's
`where: { asked: 'origin' }` uses the recipe's point `origin`. The old forms keep working:
`line: 'asked'` means "the recipe's lines for the script's first line ask", `where: 'asked'` "the
recipe's last point".

**In polish recipes**: a recipe step whose script asks asks when the recipe runs (Record keeps the
answers out: they are asked again each time).

**Steps**: `asks` on `PolishScript`, `cleanAsks`, the sandbox's describe, `StoredScript`; the ask
panel and canvas layer taking a list of asks (labels, *Skip*, "1 of 3"); `runPolish` and polish
tools asking first; `polishStepOn` asking through the recipe's asker; recipe answers by key;
Slice declaring its `cuts`; the script template's paragraph and `input.asked`; tests
(`cleanAsks`, answers checked, Slice with and without cuts, a recipe mapping a key); docs.

## Phases

1. **Engine, Burst and Shatter.**
   - Built: the motion, polish and select steps, the "made" plumbing, running on a copy as one
     undo step, the Burst motion script, built-in Shatter (pieces in one new group), and the
     ready-made *Shatter & burst*, *Assemble* and *Pop in one by one*.
   - Tests: made ids handed on, select steps and parts, one undo step, Length past the end making
     the animation longer, a still becoming animated, Burst and Assemble keys.
2. **Physics steps.**
   - Built: body (with stagger and solid), force point (at the middle or a share of the layers'
     box), and world, on a project copy; *Shatter & burst (physics)*, *Assemble (physics)* and
     *Crumble*.
   - A time budget and a progress note when the simulation is long.
   - Tests: bodies and force points made with the asked settings, existing physics left alone,
     baked keys present.
3. **Ask steps and Slice.**
   - Built: the settings panel, point / line / layers on the canvas, applying the steps before
     an ask as a gesture (Continue / Cancel), built-in Slice, and *Slice & slide*.
   - Tests: Cancel leaves the project as it was; Continue makes one undo step.
4. **Your own recipes:** Record (with select steps), *Make recipe* from History (`motion` and
   `physics` step kinds), Settings → Motion scripts with the step editor, share and import.
5. **Preview pictures:** the generator for the ready-made recipes, *Make preview picture* and
   *SVG…* for your own, the `<img>` display and the checks.
6. **Named asks in polish scripts** (§ above): scripts declare keyed asks (points, lines, layers;
   one or many; optional), asked in the Polish tool and in recipes, answers in `input.asked`.

Each phase updates [motion-scripts.md](../motion-scripts.md), [physics.md](../physics.md) (physics
steps), [polish.md](../polish.md) (Shatter and Slice), the README, and the lessons: a step in
*Polish the motion* about recipes, a step in the physics lesson about the physics recipes, and a
tip the first time a filled shape is selected in the Motion tool.

## Open questions

- **Effects as steps later:** effects (entrances, loops) as another step kind would make *Pop in*
  richer. Recommendation: only if recipes get used.
- **Recipes that run again:** running *Shatter & burst* on a logo that is already in pieces
  shatters every piece again. Should a recipe warn when its first polish step meets layers a
  recipe made? Recommendation: no warning; ⌘Z is one step.
- **Long simulations:** a *Crumble* of 200 pieces may take seconds. Should physics recipes cap
  the pieces they make physical, or only show progress? Recommendation: progress, and Shatter's
  ready-made settings kept modest (24–40 pieces).
