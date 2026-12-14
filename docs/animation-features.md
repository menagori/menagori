# Animation features

What each animation feature does, where it lives, and what to keep working. Update this file
when one of these features changes. (Index: [CLAUDE.md](../CLAUDE.md).) Low-poly tools and the
Shape Pouch have their own docs: [low-poly.md](low-poly.md), [shape-pouch.md](shape-pouch.md).

| Feature | Target (what it is for) | Code |
|---|---|---|
| Keyframes and easing | Any property animates by keying it; named easings or a custom curve with overshoot | `core/keyframes.ts`, `core/easing.ts`, `core/interpolate.ts` |
| Effects (presets) | One-click entrances, exits, emphasis, loops and text effects that stay editable: they write keyframes, grouped as a bar | `core/presets.ts`, `core/effects.ts`, `ui/EffectsPanel.tsx` |
| Motion paths | Curved position paths with handles on the X keys, auto-orient, speed measured along the curve | `core/motion.ts`, `ui/MotionPathOverlay.tsx` |
| My effects and curves | A layer's keys saved as an effect of your own (relative to its resting look), applied with Length / Distance / Strength / Flip; easing curves kept and reused | `core/userEffects.ts`, `ui/userEffectsPrefs.ts`, `ui/EffectsPanel.tsx` (Mine), `ui/CurveEditor.tsx` (My curves) |
| Motion pencil | Draw a path with timing (⇧N): the selected layers follow it at the speed you drew, holds included; one stroke → a fitted motion path with custom easings. Pen pressure → size / opacity, tilt → turn; or record Turn / Size / Fade by dragging up and down | `core/motionSketch.ts`, `ui/MotionSketchOverlay.tsx` |
| Width / Height | Grow shapes around the pivot without scaling strokes or corners | `core/size.ts` |
| Stretch | Squash and stretch along a direction, keeping the area; the direction is outside the rotation (a spinning ball squashes against the floor). Stretch and Direction are keyed together | `core/stretch.ts`, `actions.setPropOn` |
| Generators | Settings that write keys (physics, constraints, springs, skins); the user's keys stay under the result, editable | `core/generators.ts`, `core/bake.ts`, `core/rigSpace.ts` ([architecture](architecture.md#generators-coregeneratorsts)) |
| Morphs and pins | One outline turns into another (any point counts); pins choose which points meet | `core/morph.ts`, `core/pathData.ts` (raw imported path data) |
| Masks | Show a layer only inside / outside another layer of its group; animatable | `core/masks.ts` |
| Stroke styles | Dashes, ends, corners, inside / outside strokes, animated dash offset | `core/strokes.ts` |
| Width tool | Variable stroke width along a line, exported as a filled outline; light draw-on | `core/widthStroke.ts`, `core/outlineStroke.ts` |
| Smear | Echoes (fading copies at earlier moments), trails (outline drawn out backwards), motion lines; can be extracted to layers | `core/smear.ts`, `core/smearExtract.ts` |
| Clips | Named stretches of the timeline, played and exported on their own or in one switchable SVG | `core/clips.ts` |
| Timing and loops | Stretch, Plays in, make seamless, repeat, ping-pong, play backwards, cut / keep only | `core/retime.ts`, `core/shift.ts` |
| Fewer keyframes | Number tracks become a few of their own keys with fitted custom curves, within a closeness (default 0.2 px, 0.1°, 1/255 opacity: looks the same; bigger simplifies any motion) | `core/keyReduce.ts` |
| Joints | Points of different shapes on the same spot move together (found by position, not stored); seams hidden | `core/joints.ts` |
| Rigging | Nested groups with pivots at the joints; pivot moves keep the layer in place | `actions.ts` (pivot), features.md "Pivots and rigging" |
| Pose tool and IK | Drag a hand or foot and the limb follows; joint limits, stiffness, flip bend; writes Rotation keys. Make rig builds a rig from a figure's separate parts | `core/rig.ts`, `core/ik.ts`, `core/autoRig.ts`, `ui/PoseOverlay.tsx` ([rigging](rigging.md)) |
| Import of animated SVG | CSS and SMIL animations become keyframes | `core/importSvg.ts`, `core/importAnim.ts` |

## Things to keep true

- Effects and tools only write keyframes; there is no hidden runtime animation state.
- Every feature must render the same in the editor, the still/video exports and the animated
  SVG ([rendering-and-export.md](rendering-and-export.md)). Where SVG can't express it exactly
  (variable width, auto-orient on curves, pouch skins), the animated SVG writes per-frame or
  sampled values; keep those files small (share, merge, key only what changes).
- Smear echoes draw the layer again at earlier times (`echoTime`); heavy content inside an
  echoed group costs that many times per frame, so it must be cached.
- Time edits (stretch, cut, repeat) split and move keys exactly, including easing and motion
  path handles; clips move with the timeline.

## My effects and my curves (`core/userEffects.ts`, `ui/userEffectsPrefs.ts`)

- **Saving** (`effectFromNode`; Effects → Mine → *Save as effect…*, one selected layer; with keys
  of it selected in the timeline only those): each kept property's keys, times from the first
  one, values relative to the layer's **resting look** (`resolveProps` with no tracks): `offset`
  (x, y, rotation, skew, blur, stretch, stretch direction, dash offset: value − rest), `factor`
  (scale, opacity, fill opacity, width, height, stroke width: value / rest; a rest of 0 falls
  back to offset), `absolute` (draw, reveal, text start, fill and stroke colours). Easing, custom
  curve and motion path handles are kept. Outlines (morphs) and gradients are not.
- **Applying** (`userPreset(fx, settings)`): a `Preset` in category *Mine* (not one of
  `PRESET_CATEGORIES`, so the built-in tabs don't list it), built on the target's values at the
  playhead like the built-in effects, so it previews in the panel and makes an effect bar
  (`presetId` `my:<id>`). Length scales the times; Distance scales x / y offsets and the path
  handles; Strength the other offsets and how far factors are from 1; Flip negates x (or y) and
  turns. Opacities stay 0…1, sizes ≥ 0. `Step` in `core/presets.ts` carries `b` (custom curve)
  and `pi` / `po` (path handles) for this.
- **Stored** in the browser for every project: `menagori.myEffects.v1` (the effect file format),
  `menagori.ui.myEffectSettings.v1` (Length, Distance, Strength, Flip: one set for the Mine tab),
  `menagori.myCurves.v1`. Files: `.menagori-effect.json` (`effectsToFile` / `effectsFromFile`:
  checked, unknown properties and broken steps left out; imported effects get new ids) and
  `.menagori-curves.json` (`curvesToFile` / `curvesFromFile` / `readCurves`: a name and four
  numbers, time handles 0…1).
- **My curves** (under the curve editor in Properties): *+ Save* keeps the curve shown; a click on
  one gives it to the selected keys (`setSelectedKeysBezier`, one undo step).

## Motion pencil (`core/motionSketch.ts`, `ui/MotionSketchOverlay.tsx`)

The plan and what is still to come: [plans/motion-pencil-and-scripts.md](plans/motion-pencil-and-scripts.md).

- **Recording.** A press on the tool's layer takes the selection (unlocked, visible:
  `motionTargets`) with each layer's X / Y at the playhead and its artboard → parent linear map
  (`invert(parentMatrix(…, t0))`, taken once at the start: a parent that moves during the stroke
  is not followed). Samples are `{ x, y, t }` (artboard, seconds since the press) from
  `getCoalescedEvents()` with each event's `timeStamp`. Nothing is written until the pen moves
  (more than 2 screen px from the press, *Start on move*); then `beginGesture('Motion pencil')`
  and a rAF loop runs the playhead (`t0 + elapsed × Speed`) and writes the raw samples as linear
  keys each frame (`rawPath`, at most one per 1/60 s; `edit` with `history: false, only: ids`).
  Each frame starts again from the layer's original X / Y tracks, so the range only grows.
  The rest of the animation always plays along (there is no *Play along* switch: freezing other
  layers would need a second time). On release the stroke is fitted (`sketchPath`) and written
  once more; a stroke that never moved is undone. The playhead goes back to where it started.
- **Past the end:** the duration grows with the recording, rounded up to a tenth of a second,
  in the same undo step, with a toast ("Made the animation 1.4 s longer").
- **`prepareSamples`:** finite, time-ordered, repeats within 0.25 screen px dropped (only the
  time moves on), time from the last moment the pen was still on its first spot (*Start on
  move*), × Speed.
- **Holds (`splitHolds`, *As drawn* only).** A pause is either samples within `HOLD_PX` (2.5
  screen px) for `HOLD_S` (0.12 drawn s): the hold starts at the sample before the longest wait
  (the pen was still coming in before that) — or no samples at all for `HOLD_S` (pointers only
  report moves), whatever the distance to the next one: then the hold lasts until 1/60 s
  before it. A hold is two keys on one spot; the move after it starts from the held spot.
- **The path (`fitMove`):** `curveFit.fitCurves` (the Pencil's fit, tolerance from Smoothing
  via `curveTolerance`); each fitted point is placed along the stroke (`arcPosition`, searching
  forward), which gives its time (`timeAtArc`).
- **The timing (`fitSpan`).** Speed along a motion path follows the X key's easing measured
  along the curve (`core/motion.ts`), so each curve gets an easing from progress (share of the
  stroke's length) over time share: a cubic with time handles at 0.333 / 0.667, inner values a
  least-squares fit (as `keyReduce`), kept within −0.5…1.5 (further out the layer would run
  backwards along the path), or linear if that is closer. If the worst sample is more than
  max(tolerance, 2 screen px) off along the path, the curve is split there (de Casteljau at
  that share of its length, `uAtLength`), up to 6 times. Straight pieces split the same way
  without handles. *Even speed* / *Eased* first give every sample the time it would have at a
  steady (or easeInOut) speed over the same total time, then fit the same way (no holds).
- **`sketchKeys`** maps the path into each layer's parent (keeping its offset from the press),
  X keys with `pathIn` / `pathOut`, Y keys with the same easing. **`writeSketch`** removes the
  layer's X / Y keys inside the recorded range and puts the new ones in; keys before and after
  stay, losing a handle that pointed into the range.
- **Options** (`toolOptions.motion*`, defaults in `motionOptions`): Smoothing 50, Timing As
  drawn, Speed 1×, Start on move on, Turn along (sets `autoOrient`), Loop (the end within 24
  screen px of the start is put on it, its handle moved with it), One after another (`motionGap`
  s; each layer starts that much after the one before, in selection order, the same path
  relative to its own start, with a key holding it at the start until its turn; shown with
  several layers selected).
- **Record a value** (`toolOptions.motionRecord`: *Path* / *Turn* / *Size* / *Fade*): instead of
  a path, dragging records Rotation, Scale or Opacity from the layer's value at the playhead:
  screen pixels up from the press × `PER_PX` (1° / 0.5 % / 0.5 % per px; Scale at least 0.01,
  Opacity 0…1). Same clock, Speed, *Start on move* and undo step as a path.
- **Pen pressure and tilt** (Path only, a `pointerType: 'pen'` stroke; the *Pen* choice shows in
  Tablet mode): samples carry `p` (pressure) and `tilt` (`tiltAngle`: which way the pen leans,
  null under 5° of lean). Pressure → Size (`pressureValue`: base × 0.5…1.5) or Opacity (base ×
  2p, at most 1): a medium press (0.5) keeps the layer as it is. Tilt → Rotation (`tiltTurns`:
  the lean's change since the first leaning sample, carried on past ±180°). A recording that
  doesn't vary (`keysVary`: a mouse, an upright pen) writes nothing.
- **Values over time (`valueKeys`)** run on the path's clock (`clockStart`: the press, or the
  last still moment with *Start on move*), × Speed, dense (at most one per 1/60 s) while
  drawing, and on release reduced with *Fewer keyframes* (`keyReduce.reduceTrack`, closeness
  `valueCloseness(Smoothing)`: 0.2 … 2.2). A gap with no samples for `HOLD_S` holds the value,
  as for the path. `writeTrack` replaces the property's keys inside the recorded range.
- **Not handled yet:** physical layers (physics rewrites their X / Y from its start).

## Play backwards (`retime.reverseRange`, `actions.playBackwards`)

Timing → **Play backwards** (`#timing-backwards`): the selected layers' keys (and those of
layers inside them) over the play range, or the whole animation, move to a + b − t. Mirroring
one key is `mirrorKey`, shared with `pingPong`: the key leaves towards the one that was before
it with that segment's easing reversed (`reverseEasing`; a named back / elastic easing becomes
a close custom curve, not an exact one), motion path handles swap ends, and a hold gets an extra
key 1 ms after (a reversed hold jumps at the start of its segment). Keys keep their ids, so
effect bars stay on them. Every animated track first gets keys at a and b (`splitNodeAt`, or a
held value past its first or last key). Where the values at a and b differ, the old ones stay
1 ms outside the range (a jump there), so the motion before a and after b is unchanged (its
segment loses 1 ms). Physical layers among them first leave physics with their shown motion as
keys (`physics.detachBodies`, the same undo step). Reversing twice gives the animation back.

## Fewer keyframes (`core/keyReduce.ts`)

- Kept keys are a subset of the original ones (same ids, times, values); only their easing
  changes. A custom curve with time handles at 0.333 / 0.667 makes time run (almost) evenly, so
  the value is a cubic between two keys and its inner control values are a linear least-squares
  fit. The curve is rounded to 3 decimals (as the animated SVG writes it) and checked with the
  real `ease()` against samples at every frame, every key and 4 points inside every original
  segment, so the editor and the export match what was checked.
- Closeness: `ReduceOptions.within` (px, default `DEFAULT_CLOSENESS` = 0.2) scales every
  property's `KEY_TOLERANCE` alike; `any: true` drops the "saves enough" rule so hand-made keys
  are simplified too. The Timing button uses both (its *within* field); the Optimize suggestion
  and the tip use the defaults (looks the same).
- Greedy: from each kept key, reach as far as the fit holds (looking 6 keys past a failure).
  Keys next to each other keep their own easing (changing it saves nothing).
- Left alone: holds and two keys at one moment (jumps), keys with motion path handles, non-number
  tracks, keys owned by an effect bar, and tracks where it would save fewer than 3 keys or 25 %
  (by default, so hand-made keys with named easings stay as they were).
- Used by Timing → *Fewer keyframes* (`fewerKeys` in `actions.ts`, deep into groups), the
  `fewerKeys` suggestion in Optimize (that layer only) and the `denseKeys` tip.

