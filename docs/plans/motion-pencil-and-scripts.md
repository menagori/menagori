# Plan: Motion pencil and motion scripts

Status: **All phases built** (Phase 8, live scripts, on 2026-12-09); **Phases 1 to 5 built** (2026-11-30; Phase 5: see [motion-scripts.md](../motion-scripts.md) → Motion check; Phase 4: see [animation-features.md](../animation-features.md) → My effects and my curves; Phase 2: see [motion-scripts.md](../motion-scripts.md); see [animation-features.md](../animation-features.md) →
Motion pencil). Decided with the owner: the Motion pencil is **its own tool** on **⇧N**, not a
Pencil mode; recording past the end **extends the animation**; motion scripts get **a separate
Motion tool** on **⇧Q** with its own menu, not a side of the Polish menu. Decided while building
Phase 1: the rest of the animation always plays while you draw (no *Play along* switch);
*Follow the leader* became **One after another** (each layer runs the same path relative to its
own start, a gap later, rather than jumping onto the leader's path); the parent's matrix is
taken once at the start (a parent moving during the stroke is not followed); a gap with no
pointer samples for 0.12 s counts as a hold whatever the next sample's distance (pointers only
report moves); a longer animation is rounded up to a tenth of a second; labels were shortened
to fit the bar (*Eased*, *Start on move*, *Turn along*); physical layers are not handled yet
(§2.5). Decided while building Phase 1b: pressure sets Size or Opacity only (Stretch left
out: it needs a direction); a medium press keeps the layer as it is; pen settings are one *Pen*
choice shown in Tablet mode (the bar is too long otherwise); *Timing* became a dropdown and
*Opacity* is *Fade* on the Record switch, for the same reason; recorded values become few keys
through *Fewer keyframes*. Decided while building Phase 2: the Motion menu is its own small
menu (groups, Recent, search, hover preview) with the Polish menu's look and its pure helpers
(`matchesSearch`, `pushRecent`); making `PolishMenuList`, the layout editing in Settings and
recipes generic waits for Phase 6 (motion recipes), so there is no Motion scripts tab in
Settings yet; only the settings inputs are shared now (`ui/SettingInputs.tsx`); scripts return
whole tracks (§3.1 said "keys in range") and the runner writes only tracks that really change;
Stagger moves everything from the range's start on (not only inside it); the preview is green
ghosts under the scene at the script's key moments, not old / new motion paths (the graph
editor's dashed old curve under the new one came later, 2026-12-09); the canvas lasso to pick layers became a box (as the Select tool's, 2026-12-09; it also gives a time lasso its layers); a canvas
click selects, for *Selection* (the label was *Selected layers*, shortened to fit the bar).
Decided while building Phase 3: ten scripts (Fix pops, Snap to frames, Even speed, Fewer
keyframes, Anticipation, Arcs, Exaggerate, Moving hold, Mirror motion, Desync); the *Makers*
group is dropped (Blink, Breathe, Wiggle and Typewriter are effects already); Make seamless,
Ping-pong and Play backwards stay in Timing; Follow-through and Walk cycle wait for a design on
top of the rig code (Walk cycle built 2026-12-09, in *Feel alive*: legs and arms found from the rig's shape, a seamless loop over the whole animation, eased in and out over part of it; Follow-through is an example custom script); Mirror motion copies the top layer to the others and goes round the range
when later; Fix pops leaves curved motion paths alone.
Decided while building Phase 4: effects are relative to the layer's resting look (its values
with no animation), not to where it starts, so a saved entrance lands any layer in its own
place; Length / Distance / Strength / Flip are one set of settings for the whole Mine tab (not
per effect); a rest of 0 keeps a factor property as an offset; outlines and gradients are not
saved; curves and effects are shared as two separate file kinds.
Decided while building Phase 5: the check lives in the Motion tool's bar (**Check**) and the
Export window warns about flashing; flashing gets its own fix script, **Soften flashing** (Smooth
motion keeps its edges too exactly to stop it), and flashing is judged by opacity and colour keys
against the background, not by rendering; fix ranges run from key to key or frame to frame so a
fix never adds keys between frames; pops are not looked for on tracks keyed every frame; red
flashes are not checked apart. When a phase ships, move what it built into
[animation-features.md](../animation-features.md) (and [editor-ui.md](../editor-ui.md) for the
tool and the timeline), and mark the phase done here.
**Phase 7 built** (2026-12-09): custom motion scripts ([motion-scripts.md](../motion-scripts.md) →
Custom motion scripts). Decided while building: one list of custom scripts with a `kind`, not a
second store (one editor, file format, trust flow and recipe sharing); the sandbox injects the
helpers by kind; scripts may set numbers and fill / stroke colours, not outlines or path data;
`h.follow` is damped by its own speed (it trails; with no wobble it never overshoots); a `fewer`
flag lets a script write a key every frame and leave the thinning to menagori; the Settings tab is
now *Motion scripts*; Follow-through ships as an example custom script
(`examples/scripts/follow-through.menagori-script.json`) rather than a built-in, since *Springy*
covers bones; `h.spring` became `h.follow`, and the key fits are the `fewer` flag. Not built:
scripts reading outlines or setting shapes, a sample of curved motion paths in `h.sample`.
(Index: [CLAUDE.md](../../CLAUDE.md). Builds on [polish.md](../polish.md): the same contract,
menu, recipes and sandbox, used for motion instead of outlines.)

**Target:** a non-animator draws how something should move, with the pen, *at the speed it should
move*, and gets an ordinary motion path with keys. Afterwards, one-click **motion scripts** fix and
improve animation the way polish scripts fix drawings: smooth a shaky move, add overshoot, stagger
twenty layers, put it on twos. Users can chain them into recipes and write their own.

---

## 1. Principles

1. **Everything is keyframes.** The Motion pencil and every motion script write ordinary keys
   (`x` / `y` with `pathIn` / `pathOut` handles, custom `bezier` easing, other props). Draw list,
   SceneSvg, the animated SVG and FoxPack need nothing new.
2. **Same contract as polish, its own tool.** A motion script has settings (`SettingSpec[]`)
   and a pure `run(input) → result`. It lives in the **Motion tool**'s own menu, with its own
   groups, Recent, search and recipes. The code behind those (menu list, layout, recipes,
   setting controls, sandbox) is shared with polish, not copied.
3. **Outside the range, nothing changes.** Polish adds points where the lasso crosses a line so
   the parts outside stay the same. Motion scripts add keys at the edges of the time range for
   the same reason.
4. **Preview before you commit.** Hovering a script shows the result as ghosts and as the
   before / after motion path. Running it is one undo step.
5. **Plain words.** *Overshoot*, *Stagger*, *On twos*, *Follow the leader*, never "secondary
   action", "phase offset" or "temporal resampling".

---

## 2. Motion pencil (Phase 1)

### 2.1 What the user does

1. Select one or more layers.
2. Pick **Motion pencil** (**⇧N**, the Pencil for motion; its own tool, shown in the Animate view).
3. Press anywhere on the canvas and draw. While you draw:
   - the selected layer follows the pen live, keeping its offset from where you pressed (it does
     not jump to the pen);
   - the playhead runs from where it was, in real time (× *Speed*, below);
   - with *Play along* on (the default), the rest of the animation plays too, so you can time the
     move against it ("the ball rolls in as the door opens").
4. Hold the pen still and the layer holds still. That pause is kept as a hold.
5. Let go: the drawn path is fitted into a few keys with a curved motion path and easing that
   keep the drawn timing. It's one undo step.
6. Draw again over the same stretch of time to replace it. Keys before and after stay.

### 2.2 Bar settings (`toolOptions.motionPencil*`)

| Setting | What it does | Default |
|---|---|---|
| **Smoothing** | How closely the path follows your hand. Low keeps every wobble; high gives a clean curve | 50 (the Pencil's slider, `curveTolerance`) |
| **Timing** | *As drawn* (your speed, pauses included), *Even speed* (keep the path, steady speed), *Ease in and out* (keep the path and its total time, start and stop softly) | As drawn |
| **Speed** | Recording speed. *½×*: draw slowly and it plays twice as fast. *2×*: a long move drawn quickly | 1× |
| **Starts when you move** | Time starts at the first movement, not at the press, so a hesitation at the start isn't recorded | On |
| **Turn along the path** | Sets `autoOrient` on the layer | Off |
| **Loop** | If the end lands near the start, close the path and make the loop seamless (`retime` make seamless) | Off |
| **Play along** | Play the rest of the animation while you draw | On |

With **several layers selected**, *Together* (one move for all of them, the default) or
*Follow the leader*: each one runs along the same path, a *Gap* later than the one before (in
Layers order, or nearest the start first). Good for conga lines, snakes and trails of dots.

### 2.3 How the stroke becomes keys (`core/motionSketch.ts`, pure, tested)

Input: samples `{ x, y, t, pressure? }` in artboard coordinates. Use
`PointerEvent.getCoalescedEvents()` for the full rate and `event.timeStamp` for time.

1. **Clean the samples.** Drop repeats and samples under half a pixel apart. Divide time by
   *Speed*. Start at the first movement if *Starts when you move* is on.
2. **Find holds.** Stretches where the pen stays within ~2 screen px for more than ~0.12 s become
   a hold: two keys on the same spot, the first with `hold` easing.
3. **Fit the path.** Each moving stretch goes through `curveFit.fitCurves` (the Pencil's fit,
   tolerance from *Smoothing*). Its points become the X / Y keys and its handles become `pathIn` /
   `pathOut` on the X keys, as the motion path editor stores them. Corners (`findCorners`) are kept
   as sharp turns.
4. **Fit the timing.** Each key's time is the time the pen passed that point. Between two keys,
   the drawn distance-over-time is fitted with one custom `bezier` (the same fit as
   `keyReduce`'s custom curves). If one curve can't follow the drawn speed within the tolerance
   (for example, speeding up then slowing down twice within one segment), split the segment at
   the worst point and fit again. *Even speed* and *Ease in and out* skip this step and use
   `linear` / `easeInOut` over the stretch's total time.
5. **Into the layer's space.** Map to the parent's coordinates with the inverse of the parent
   matrix (`rigSpace` / `layerMatrices`), and keep the offset from the press, so the layer starts
   where it was at the playhead.
6. **Write into the range.** Remove the layer's X / Y keys inside the recorded time range. Add a
   key at each edge if the motion there doesn't already continue (the time-lasso rule, §3.2).
   Insert the new keys.

The result is ordinary keys: they can be dragged, eased and simplified (*Fewer keyframes*), and
they show on the motion path overlay.

### 2.4 Live preview and undo

- `beginGesture()` at the press. During the drag, once per animation frame, `edit(…, { history:
  false })` writes the raw samples so far as linear keys (cheap, and true to every output). At
  the release, step 2.3 replaces them with the fitted keys. One undo step.
- *Alternative considered:* a temporary offset drawn only by SceneSvg, written on release. It
  would be cheaper per frame but adds a second way of drawing the layer. Rejected unless step 1
  measures too slow with many layers (per CLAUDE.md rule 6, measure first).
- The drawn stroke shows as a thin dashed line that fades after the release. The fitted motion
  path replaces it.

### 2.5 Edge cases

- **Physical layers.** Physics writes their keys from its start time on. Recording into that
  stretch shows a toast: "Physics moves this layer from 1.2 s. Draw before that, or turn physics
  off." Recording before the start works as usual.
- **Rigged / posed layers** (inside a rig): the layer moves its own position. Moving a hand
  through IK is the Pose tool's job, not this one (a later idea: §6, *Record with Pose*).
- **Locked or hidden layers:** skipped, as in Select.
- **Nothing selected:** the bar says "Select what should move, then draw its path".
- **Past the end:** if you keep drawing after the animation's end, the duration grows with the
  recording (the timeline extends live). A toast says "Made the animation 1.4 s longer"; undo
  takes back the recording and the extra time together, since both are in the one gesture.

### 2.6 Later in this tool (Phase 1b)

- **Pressure to a property:** *Pressure sets: nothing / size / opacity / stretch*. For example, a
  firm press makes the ball bigger. **Tilt to turn** with a tilting pen.
- **Record a value:** in the bar, pick a property (Rotation, Opacity, Scale, …). Dragging up and
  down records that value over time instead of a path. This is a performance slider and uses the
  same steps 4 and 6.

---

## 3. Motion scripts (Phase 2 onwards)

### 3.1 Contract (`core/motionScripts/types.ts`)

```ts
interface MotionScript {
  id: string; name: string; tip: string;
  settings: SettingSpec[];          // same specs as polish: the menu draws the controls
  makes?: boolean;                  // writes motion from nothing (Blink, Walk cycle)
  run(input: MotionInput): MotionResult;
  custom?: { code: string; approved: boolean; imported?: boolean };
}
interface MotionInput {
  range: { start: number; end: number };   // seconds
  fps: number;
  targets: MotionTarget[];  // per layer: id, tracks (only keys in range + one each side),
                            // parent id, rig chain, pivot, bbox at range.start
  values: Record<string, unknown>;
  sample(id: string, prop: PropName, t: number): PropValue;  // the layer as drawn at t
}
interface MotionResult {
  set: { id: string; prop: PropName; keys: Keyframe[] }[];   // replaces keys in range
  shift?: { id: string; by: number }[];                      // moves a layer's keys in range
  note?: string;
}
```

`applyMotion(project, input, result)` (core, tested) applies the edges rule, replaces keys in range
and keeps effect clips (`EffectClip.keys`) pointing at keys that still exist.

### 3.2 Scope: the time lasso

- With the Motion tool on, **drag across layer rows and a stretch of time** in the timeline. It
  shows as a shaded box. Shift adds, Alt takes away, Esc drops it, like the polish lasso. A
  lasso on the canvas picks the layers (their rows, over the play range).
- The scopes are **Range / Selected layers (play range) / Whole animation**
  (`toolOptions.motionScope`), the same three choices as Polish.
- **Edges rule:** before a run, a key is added at each edge of the range on every track the
  script touches, with the value and easing split exactly (`retime`'s split). Anything outside
  the range stays as it was.

### 3.3 Where it lives in the UI

A **Motion tool** of its own (**⇧Q**, Polish for motion), shown in the Animate view. Its bar mirrors the Polish
bar: **Range / Selected layers / Whole animation**, *Script* (Ask or one script), its settings,
**Run again**, **Scripts…**. Letting go of a time lasso opens the **Motion menu** (`ui/MotionOverlay.tsx`,
`state/motion.ts`), which has the same parts as the Polish menu: groups, Recent, *Find a
script…*, hover preview, Enter runs.

Separate data, shared code:

- The layout, recipes, Recent and open groups are stored on their own
  (`menagori.ui.motionLayout.v1`, `menagori.motionRecipes.v1`, `menagori.ui.motionRecent.v1`), with
  their own default groups (Tidy up, Feel alive, Many layers, Makers, My recipes).
- Settings gets a **Motion scripts** tab next to *Polish scripts*.
- `PolishMenuList`, `core/polish/recipes.ts` (layout and recipe functions), the setting controls
  and the sandbox are made generic over the script kind rather than copied, so a fix to one menu
  fixes both.

### 3.4 Preview

- **Canvas:** onion-skin ghosts of the result (`OnionSkins.tsx`) every few frames. Old motion
  path in red, new in green, as in polish.
- **Graph editor:** the old curve dashed under the new one.
- Budget: 8 ms for a range, 80 ms for the whole animation (as polish), otherwise "Run to see".

### 3.5 Built-in scripts

**Tidy up** (fix without changing what you meant)

| Script | What it does | Settings |
|---|---|---|
| Smooth motion | Takes the shake out of hand-made motion (Pose tool, Motion pencil, many keys): fits each track again with fewer, smoother keys | Smoothing 50 |
| Fix pops | Finds sudden jumps in speed or direction at a key and eases into and out of them | Only sharper than |
| Snap to frames | Moves keys onto whole frames (or a beat grid: *Every* 1/12 s, 1/8 s …) | Every |
| Even speed | Constant speed along a motion path, total time kept | — |
| Fewer keyframes | `keyReduce` as a script | Closeness |
| Make seamless, Play backwards, Ping-pong | The existing `retime` commands as scripts | — |

**Make it feel alive** (animation principles as buttons)

| Script | What it does | Settings |
|---|---|---|
| Anticipation | Before a big move, a small move the other way | Amount, Length |
| Overshoot | At a stop, go past and spring back | Amount, Bounces, Stiffness |
| Follow-through | In a rig chain, each child's rotation lags its parent and settles after | Lag, Settle |
| Arcs | Straight moves get a slight curve (motion path handles) | Bend, Which way |
| Exaggerate | Pushes every pose further from the rest pose (or tones it down below 100 %) | Amount % |
| Moving hold | Holds get a tiny drift so the drawing doesn't look dead | Amount |
| On twos / threes | Stepped timing for a hand-drawn feel (`hold` keys every 2 or 3 frames) | Twos / Threes |

**Many layers**

| Script | What it does | Settings |
|---|---|---|
| Stagger | Offsets each layer's motion: by Layers order, left to right, outward from a point (like force points' *Spreads at*) or at random | Gap, Order, Variation |
| Mirror motion | Copies one layer's motion to another, mirrored and optionally half a cycle later (walk cycles) | Mirror, Later by |
| Desync | Small random changes in timing and amount, so a row of the same thing stops moving in lockstep | Amount, Variation |

**Makers** (`makes: true`, like Patterns)

Blink (every few seconds, seeded), Breathing, Wiggle, Typewriter (text), Walk cycle (on a rig made
with *Make rig*). Random ones take a *Variation* seed so the preview is what *Run* makes.

---

## 4. Save as effect (Phase 4)

- Select a layer (or keys in the timeline), then **Save as effect…**. The keys become a user
  preset, stored *relative* to the layer (position as an offset from where it starts, scale and
  opacity as multipliers), so it works on any layer.
- Effect settings can be offered as **Duration**, **Distance**, **Direction** and **Strength**,
  which scale the stored offsets and times.
- It shows in the Effects panel under *My effects*, applies like any preset (an `EffectClip`
  bar), and can be shared as `.menagori-effect.json`. Like recipes, the file is data only, so it
  is safe to share.
- Same for **easing curves**: *Save this curve* in the curve editor, a *My curves* row, and
  import / export.

---

## 5. Motion check (Phase 5)

A list like Optimize's suggestions, each finding with a **Fix** button that runs the matching
script on just that range:

| Finding | Fix |
|---|---|
| A sudden jump in speed or direction | Fix pops |
| Keys less than a frame apart | Snap to frames |
| A layer leaves the artboard and never comes back | (select it) |
| Everything stops on the same frame | Stagger the ends |
| Two limbs move exactly alike | Mirror motion (half a cycle later) or Desync |
| The loop's end doesn't match its start | Make seamless |
| **Flashes faster than 3 times a second** (light / dark or red, a seizure risk; WCAG 2.3.1) | Slow down / soften |

---

## 6. Customization (Phases 6–8)

- **Recipes** (Phase 6): planned in detail in [motion-recipes.md](motion-recipes.md). Motion
  recipes stay apart from polish recipes, with the same step shape `{ script, values }` (for
  example, *Stagger → Overshoot → On twos*), run as one undo step and are shared as
  `.menagori-motion-recipe.json`. Widened (2026-12-01): they may also hold polish, physics, select
  and ask steps; select steps hand on the layers a step made (*Shatter → Burst*,
  *Slice → physics*). Record and *Make
  recipe from History* work as they do for polish. Recipes or scripts as tools of their own
  (like polish's ⇧1 … ⇧5) wait until someone asks.
- **Custom motion scripts** (Phase 7): the same sandbox (`state/scriptSandbox.ts`), editor and
  trust flow. The helper object `h` gains `sample`, `setKey`, the easings, `noise` (seeded),
  `spring` and the curve / key fits. Results are checked like polish results: known props,
  values in range, at most N keys per track.
- **Custom generators** (Phase 8, the most ambitious): a script set on a layer as a *generator*
  (`core/generators.ts`). It re-runs when its inputs change, the way springs and physics do, and
  its output is baked keys under the user's own. That gives much of what After Effects
  expressions do without breaking "everything is keyframes": exports only ever see keys.
  `cacheKey` = code hash + settings + input tracks. Runs in the sandbox, so it is async: the
  canvas shows the last result until the new one arrives.
  **Built** (2026-12-09) as **live scripts** ([motion-scripts.md](../motion-scripts.md) → Live
  scripts). Decided while building: not a new kind of script but any motion script, built-in
  or custom, kept live (*Keep live* in the Motion menu), with the same input and result as Run,
  over the scope's stretch of time; the props it writes are the ones its first run set (more are
  added when later runs set them); it reads only its own layers and their parents (no other
  layers yet); a custom run that is under way shows the last result, never the bare keys;
  results are kept per input so undo needs no run; a missing or untrusted script freezes it.
- **Rules** (idea, not planned): "every layer named `eye*` gets Blink", kept in the project and
  re-run on change. Powerful, but hard to keep easy to understand and to undo.
- **Record with Pose** (idea): the Motion pencil's recording, but dragging a hand with the Pose
  tool, so IK writes rotation keys at the speed you moved.

---

## 7. Phases

| Phase | What | Docs, lessons, examples |
|---|---|---|
| 1 ✓ | **Motion pencil** (built): tool, bar, `core/motionSketch.ts` (+ tests: holds, timing fit within tolerance, edges rule, parent space), live preview, *Follow the leader* | animation-features, editor-ui, README (tool, key); lesson "Draw how it moves"; tip on *Speed ½×*; example 33 (a bee loops in, rests on a flower, flies off; dots one after another) |
| 1b ✓ | Pressure / tilt to a property, *Record a value* (built) | same |
| 2 ✓ | (built) Motion tool, time lasso, `MotionScript` contract, `applyMotion`, preview, the Motion menu (shared menu code made generic); scripts Smooth motion, Stagger, Overshoot, On twos | new `docs/motion-scripts.md`; README (tool, key); lesson "Polish the motion"; example 34 (before / after) |
| 3 ✓ | (built) The rest of §3.5, but Makers, Follow-through, Walk cycle and the Timing commands (see status) | motion-scripts.md |
| 4 ✓ | (built) Save as effect, My curves | animation-features, lessons tip |
| 5 ✓ | (built) Motion check | rendering-and-export (next to Optimize) |
| 6 ✓ | (built, as [motion-recipes.md](motion-recipes.md)) Motion recipes, Record, from History | motion-scripts.md |
| 7 ✓ | (built) Custom motion scripts | motion-scripts.md |
| 8 ✓ | (built, as *live scripts*) Custom generators | architecture (generators), motion-scripts.md → Live scripts |

Phase 1 doesn't depend on any later phase. Phases 2 → 3 → 6 → 7 → 8 build on each other. 4 and
5 can go any time after 2 (5's fixes are scripts).

---

## 8. Open questions

Decided (2026-11-29): the Motion pencil is its own tool on **⇧N**; recording past the end
extends the duration; motion scripts get a separate Motion tool and menu on **⇧Q** (§3.3). Both
are the ⇧ versions of their drawing tools, and the only tools on ⇧ letters (`App.tsx` reads them
before the plain letters, next to ⇧H / ⇧V / ⇧X). At the same time Erase moved to **E** and
Extend / Shorten to **A again** (built), so X is free.

1. **Follow the leader order.** Layers order, or nearest the stroke's start first? Proposal:
   nearest the start, since that is what a trail looks like.
2. **Holds threshold.** Fixed (~0.12 s, ~2 px), or a *Pauses* setting? Start fixed, add a setting
   only if users ask.
3. **Do motion scripts touch physics-driven keys?** Proposal: no. Generator output is skipped,
   with a note "Left out 3 layers moved by physics. Bake them first".
