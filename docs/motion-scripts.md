# Motion tool (⇧Q) and motion scripts

One-click changes to animation, the way polish scripts change drawings: drag across layers and a
stretch of time in the timeline (the **time lasso**), then pick a script: Overshoot, On twos,
Smooth motion, Stagger. Every script writes ordinary keyframes, so every output (draw list,
SceneSvg, animated SVG, Lottie, FoxPack) needs nothing new. Example: `34-motion-scripts` (each
script on the same move). The plan and what comes next (more scripts, Save as effect, Motion
check, recipes, custom scripts and generators): [plans/motion-pencil-and-scripts.md](plans/motion-pencil-and-scripts.md).

## Files

| File | What |
|---|---|
| `core/motionScripts/types.ts` | `MotionScript` (id, name, tip, `settings: SettingSpec[]` (the polish spec), pure `run`), `MotionInput` (range, fps, duration, targets, values), `MotionTarget` (id, name, a copy of the layer `node` with its own tracks split at the edges, `tracks`, `order` in the Layers panel (top first), `at`: its pivot on the artboard at the start), `MotionResult` (`set`: whole new tracks, `duration`, `note`) |
| `core/motionScripts/run.ts` | `motionTargets` (the input: each layer copied, `splitNodeAt` at both edges), `computeMotion` (runs a script; keeps only tracks that really change, compared without key ids), `runMotionScript` (the same on a copy of the project: previews), `writeResult` (sorted tracks, an empty list removes one, a longer duration rounded up to 0.1 s) |
| `core/motionScripts/scripts.ts` | The built-in scripts (below) |
| `core/motionScripts/index.ts` | `MOTION_SCRIPTS`, `MOTION_GROUPS` (the menu: Tidy up, Feel alive, Many layers), `motionScript(id)`, `motionSettingValue` / `motionValues` (stored values, clamped, over defaults) |
| `state/motion.ts` | `motionScope()` (ids + range from the scope), `runMotion(id)` (one `edit`, labelled with the script's name; a toast with its note), `previewMotion(id)` (ghosts: `motionPreview`), recent scripts (`velori.ui.motionRecent.v1`), `setMotionValue`, `motionScopeText` |
| `ui/MotionOverlay.tsx` | `MotionMenu` (the menu), `MotionSettings` (a script's inputs), `MotionPreviewGhosts` (in the artboard, under the scene) |
| `ui/SettingInputs.tsx` | A script's settings as inputs; shared with the Polish menu (`PolishSettings` uses it) |
| `ui/Timeline.tsx` (`startTimeLasso`) | The time lasso; `data-row-node` on layer and property rows says which layer a row is |
| `ui/Tools.tsx` (`case 'motiontool'`) | The bar |

## Using it

- **⇧Q** or the toolbar picks the tool (`tool: 'motiontool'`, Animate view only: `TIME_ONLY_TOOLS`).
- **Scope** (`toolOptions.motionScope`): **Range** (the time lasso), **Selection** (the selected layers, over the
  play range, else the whole animation; a click on the canvas only selects with this tool), **Whole
  animation** (every animated layer, 0 → duration).
- **Time lasso:** with the tool on, a drag in the timeline's lanes takes the rows it crosses
  (layer rows and their property rows count for their layer) and the time it spans, on frames.
  Shift-drag adds rows (the time grows to cover both), Alt-drag takes rows away. A click lets go
  and moves the playhead. Shown as a purple band on each row (`.tl-motion-lasso`). Letting go
  opens the menu above its right end. Esc closes the menu, then lets go of the lasso; leaving the
  tool lets go of both (`setTool`).
- **Bar:** the scope, *Script* (*Ask*: the menu; or always one script, with its settings in the
  bar), **Run** / **Run again** (the last one run: `motionLast`), **Scripts…** (the menu).
- **Menu:** *Find a script…* (Enter runs the first match), Recent (last 5 run), the groups
  (open and close on a click of their name), a row's ▸ shows what it does and its settings,
  **Run**. Hovering a row previews it.
- **Preview:** green ghosts of the layers the script changes (`pruned`: only those, inside the
  groups they are in), drawn under the scene (the current frame stays on top) at the moments the
  script puts keys inside the range (an overshoot's peak) plus six even steps, at most 12, at
  least a frame apart (`previewTimes`). A preview that takes more than 80 ms is not shown
  again for that script while the menu is open ("Run to see"). A script that would change
  nothing shows its note at the bottom of the menu.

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
| Stagger | Orders the layers (Layers order, left to right, top to bottom, from the middle out, random with a seed) and moves each one's keys from the range's start on by i × Gap, with a copy of its start key left in place so it waits there; the animation grows to fit (`result.duration`) | Gap 0.1 s, Order, Variation |

## Gotchas

- The project keeps layers back to front; "Layers order" means the panel's order, top first
  (`layerOrder` walks each level backwards).
- Physics-driven tracks: `edit` runs on the user's own keys (`toInputView`), so a script changes
  those; the physics generator then writes its output over them as usual.
- Stagger changes timing after the range too (everything from the start on moves later); that is
  the point of it, and the only script that does.
