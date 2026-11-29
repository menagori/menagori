# Animation features

What each animation feature does, where it lives, and what to keep working. Update this file
when one of these features changes. (Index: [CLAUDE.md](../CLAUDE.md).) Low-poly tools and the
Shape Pouch have their own docs: [low-poly.md](low-poly.md), [shape-pouch.md](shape-pouch.md).

| Feature | Target (what it is for) | Code |
|---|---|---|
| Keyframes and easing | Any property animates by keying it; named easings or a custom curve with overshoot | `core/keyframes.ts`, `core/easing.ts`, `core/interpolate.ts` |
| Effects (presets) | One-click entrances, exits, emphasis, loops and text effects that stay editable: they write keyframes, grouped as a bar | `core/presets.ts`, `core/effects.ts`, `ui/EffectsPanel.tsx` |
| Motion paths | Curved position paths with handles on the X keys, auto-orient, speed measured along the curve | `core/motion.ts`, `ui/MotionPathOverlay.tsx` |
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
| Rigging | Nested groups with pivots at the joints; pivot moves keep the layer in place | `actions.ts` (pivot), README "Pivots and rigging" |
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

