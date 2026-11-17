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
| Morphs and pins | One outline turns into another (any point counts); pins choose which points meet | `core/morph.ts`, `core/pathData.ts` (raw imported path data) |
| Masks | Show a layer only inside / outside another layer of its group; animatable | `core/masks.ts` |
| Stroke styles | Dashes, ends, corners, inside / outside strokes, animated dash offset | `core/strokes.ts` |
| Width tool | Variable stroke width along a line, exported as a filled outline; light draw-on | `core/widthStroke.ts`, `core/outlineStroke.ts` |
| Smear | Echoes (fading copies at earlier moments), trails (outline drawn out backwards), motion lines; can be extracted to layers | `core/smear.ts`, `core/smearExtract.ts` |
| Clips | Named stretches of the timeline, played and exported on their own or in one switchable SVG | `core/clips.ts` |
| Timing and loops | Stretch, Plays in, make seamless, repeat, ping-pong, cut / keep only | `core/retime.ts`, `core/shift.ts` |
| Joints | Points of different shapes on the same spot move together (found by position, not stored); seams hidden | `core/joints.ts` |
| Rigging | Nested groups with pivots at the joints; pivot moves keep the layer in place | `actions.ts` (pivot), README "Pivots and rigging" |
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
