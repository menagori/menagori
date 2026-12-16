# Rigging and posing

Rigs, bones, the Pose tool, IK and joint limits. Update this file when the rig model, the
solver, the Pose tool or joint settings change. (Index: [CLAUDE.md](../CLAUDE.md). Plan and later
phases: [plans/physics-and-ik.md](plans/physics-and-ik.md).)

**Target:** pose a figure the way you'd move a puppet: drag a hand or foot and the limb follows,
with elbows and knees that bend the natural way. Everything stays ordinary Rotation keys.

## Model (`core/rig.ts`; no separate rig data)

- A **rig** is an outermost group with a group inside it (`rigsOf`). **Every group in it is a
  bone** (`bonesOf`: parent, child bones, rig).
- A bone runs from its **pivot** to its **tip**: the pivot of its only child bone, or (no child
  bones) the farthest point of its own drawing (a hand, a foot, a head). Two or more child bones
  make it a **hub** (hips, torso): no tip.
- **Chains** (`chainFor`): from a bone up through its parents while the parent isn't a hub and
  the bone isn't marked `joint.chainStart` (*IK stops here*). An arm: shoulder → forearm.
- `rigPose(project, bones, t)`: every bone's pivot, tip and own Rotation on the artboard, from one
  draw list (`core/worldPoints.ts`, shared with physics bodies).
- `SceneNode.joint?: JointSettings`: `min` / `max` (its own Rotation values), `stiffness` (0–1),
  `chainStart`.

## Solver (`core/ik.ts`)

Works on Rotation values directly: with turns only in the rig (no stretch in the groups above),
bone i points along `k_i + r_0 + … + r_i`, `k_i` read from the current pose. `solveIK(chain,
target, { bend })` → new Rotation values (each the nearest turn to its old value: no spins).

- 1 bone: points at the target. 2 bones: exact (law of cosines), keeping the side the middle
  joint bends to (`bendOf`), or the given `bend`. 3+: FABRIK from the current pose.
- Limits or stiffness: CCD from that solution, joint by joint from the end, clamping each turn
  (stiffness scales each turn down). Limits are never broken.
- Out of reach: the chain straightens towards the target.

## Pose tool (J) and skeleton (`ui/PoseOverlay.tsx`, `state/pose.ts`)

- Skeleton: tapered bones from pivot to tip, joint circles (hubs and the root larger), filled
  handles at the ends of bones with no child bones. Shown with the Pose tool, and with any tool
  when View → **Skeleton** (`canvasPrefs.skeleton`) is on (no handles then).
- Drags (one undo step each, `beginGesture` + `edit(…, { history: false })`):
  - a hand / foot handle → `pullBone` (IK on its chain); Shift → `aimBone` (only that bone);
  - a bone → `aimBone` (turns round its pivot; Shift: 15° steps);
  - a joint → pulls the bone above (`pullBone` of the parent; under a hub: turns the hub);
    the rig's root → `moveRig` (the whole figure); a click selects the bone.
- Values are written at the playhead by `setBoneRotations`: keyed when Rotation is animated
  (`setPropValue`), or always with **Key every joint** (`toolOptions.poseKeyAll`).
- **Flip bend** (tool bar): the selected limb's middle joint bends the other way, the end
  staying put; refused (toast) when the limits don't allow it or the limb is straight.
- Selected bone with limits: a wedge at its pivot from `min` to `max`; its round ends drag the
  limits.
- The canvas ignores pointer-downs with the Pose tool (`Canvas.tsx`); the overlay takes them.

## Properties → Joint (`JointSection` in `PropertiesPanel.tsx`)

For groups in a rig: **Bends one way** (straight at 0, up to 150° the way it bends now), **Free**,
From / To (`#joint-min` / `#joint-max`), Stiffness, Stretch to reach (`#joint-reach`), *IK stops here*, and the Rotation now.

## Stretch to reach (`core/reach.ts`)

**Properties → Joint → Stretch to reach** (`joint.reach`, 0–50 %, not on bone-only groups): when a
Pose tool pull (`pullBone`) goes further than the chain reaches, its bones with a reach grow along
their own length (sharing the extra by how much each may grow, at most their own), then IK turns
them (`stretchToReach` gives the chain's joints at the new lengths and the values to write). The
bone group never stretches (that would shear the bones inside it): its own drawings (the layers
directly in it that aren't groups) get **Stretch** along the bone (`stretchAngle` = its
direction in the bone's coordinates) round the bone's pivot (a drawing whose pivot is elsewhere
is moved to make up for it: `x = S·x_rest + (S − I)(A − P)`), and the next bone slides out along
it by the extra length (its X / Y). The length now is read from what is there (a drawing
stretched on the bone's line), so pulling back in gives the bone its own length again exactly. A
drawing with its own squash in another direction is left alone. Everything is written at the
playhead with the Rotation (`setBoneRotations(…, more)`: keyed like the pose). Pins don't stretch
(they use IK without it). Tests: `core/reach.test.ts`.

## Auto rig (`core/autoRig.ts`, `state/pose.ts` → `makeRig`)

Select the parts of a figure (layers side by side in one group, or at the top level), then
right-click → *Rig & physics* → **Make rig** or the Pose tool bar's **Make rig**.

1. **Joints** (`findJoint`): where two parts overlap, the middle of the overlap: points of each
   inside the other or lying on its outline (same-width parts stacked end to end overlap only
   like that), plus where the outlines cross. Otherwise where they touch or nearly touch (up to
   8 px past their strokes): the middle of the gap.
2. **Scores**: an overlap scores 2 + how joint-like it is for either part (`jointness`: how near
   an end of the part's length axis, from `partShape`'s principal axis, × how much of its width
   it covers; thin parts count as covered). So a forearm tucked into its upper arm beats the
   torso it lies across and a hip corner it grazes. A gap scores below 1.
3. **Tree**: the best links first without loops (Kruskal), then hung from the root: the part
   joined to the most others (a torso), the largest on a tie. Parts joined to nothing stay
   out (named in the toast).
4. **Build** (`buildRig`): each part goes into a group named after it, its pivot at the joint
   with its parent (the root at its middle), nested by the tree. The groups have no move, turn
   or scale, so the picture and every key are exactly as before. Inside each group, parts and
   limbs keep their stacking order (each where its first, back-most layer was; a list draws in
   order); the rig takes the back-most part's place among the rest. One undo step; then the Pose tool and the rig are
   selected.

Known limit: parts glued along each other's whole length (an arm drawn against the body) have
no visible joint; draw them overlapping only where they join.

## Lessons and tests

Lesson `pose` (after `rigging`, which now points to it), tip on first using the tool.
`src/core/ik.test.ts`: reach within 0.1 px, bend side kept and flipped, out of reach, FABRIK
chains without spins, limits never broken, stiffness, rig detection and chains on
`examples/09`, and posing that rig puts the hand on the target. `src/core/autoRig.test.ts`: a
block figure (torso root, chains, pivots at the joints, nothing moves), a stick figure of lines,
a loose part, stacking order and keys, and joint scores (a joint beats lying-over and a graze).

## Constraints (`core/constraints.ts`, `state/constraints.ts`)

Generators (see [architecture.md](architecture.md) → Generators) that tie a layer to something over
`from` … `to`. Registered when `state/store.ts` loads (they are small), so a project's constraints
never show frozen. Each writes keys only inside its window and splices them into the layer's own
keys (`spliceWindow`: the own keys are split exactly at the window's edges, so the curves outside
keep their shape; turning it off gives them back exactly).

| Kind | Words | Settings | Writes |
|---|---|---|---|
| `pin` (rank 2) | *Stays on the spot* | `bone`, `blend` (frames) | Rotation of every bone in `chainFor(bone)` |
| `lookAt` (rank 3) | *Keeps facing* | `layer`, `target` (or `point`), `offset` (°), `strength` 0–1, `blend` | Rotation of the layer |
| `hold` (rank 1) | *Moves with* | `layer`, `target`, `throw` | x, y, Rotation of the layer, from `from` to the end |

- **Pin**: the spot is where the bone's end (its tip, as `rigPose` finds it) is at `from`, read
  again on every run, so changing the pose at `from` moves the spot. The tip is fixed in the
  bone's own coordinates; at each frame the chain is rebuilt from `worldPivot` / `worldMatrix`
  (no draw list per frame) and solved with `solveIK`, keeping the side the knee bends to at
  `from`. Limits and stiffness apply. Out of reach: the limb straightens towards the spot.
- **Look at**: keeps the angle between the layer's x axis and the direction to the target that it
  has at `from` (so nothing turns at the start), plus `offset`. Limits clamp; a mirrored parent
  turns the other way (`handedness`). Strength blends between its own turn and facing.
- **Pin and Look at** are fully on in [`from`, `to`] and ease (smoothstep) over `blend` frames
  before and after (`blendWeight`), so they never pop. Where the animation's start or end cuts
  that easing short, the constraint stays on at the edge (`windowOf` → `end` null, `onAtStart`):
  the baked key wins there over the layer's own (a pin to the last frame keeps the foot down).
- **Hold**: the layer's matrix relative to the target's at `from` is kept: from then on it moves
  as if it were inside the target. After `to` it stays where it was let go (its own keys after
  that are not used). With **Then throw** (`throw`) it keeps moving with the target after `to` as
  well, and `state/constraints.ts` makes it a physical layer starting at `to` with *Start from
  its motion*: physics (rank 4) keeps the keys up to `to` and reads the speed there from both
  sides. Changing the hold's `to` moves the body's start (`syncThrow`); removing the hold or
  unticking Then throw takes it out of physics (one undo step).
- **Checks** (`followProblem`): a layer can't follow itself, something inside it, or one of its
  own groups; two layers can't follow each other.
- **Editor**: Pose tool bar **Pin** (`#pose-pin`) and **P** while the Pose tool is on (`pinBone`:
  1 s from the playhead), **Look at…** (`#pose-look`), **Look at a spot…** (`#pose-look-spot`) and
  **Hold…** (`#pose-hold`), for the selected bone or layer (right-click works only with the Select
  tool and picks the whole rig); right-click → *Rig & physics* → *Pin* (a bone that isn't a hub), **Look at…** and **Hold…**
  (`addLookAt`, `addHold`: the target is clicked through the ask panel, `askUser` in
  `state/asking.ts`). **Properties → Constraints** (`ConstraintsSection`) lists the layer's
  constraints with From / To (*Lets go* for Hold), Blend, Strength, Turn more, Then throw, and
  Turn off / Make editable / Remove. Each shows as a generator bar on the timeline rows it
  writes, over its From–To: drag the bar to move it in time, its ends to change when it starts
  and stops (`startGenDrag` in `ui/Timeline.tsx`, one undo step; live scripts' bars too).
- **Look at a spot…** (right-click → *Rig & physics*, or the Pose bar; `addLookAtPoint`): the target is a point clicked through
  the ask panel (`settings.point`, label *Keeps facing a spot*); Properties shows Spot X / Y.
- **Canvas marks** (`ui/ConstraintMarks.tsx`, shown with the Pose tool, the Skeleton view or
  when the constrained layer is selected, not while playing): a pushpin where a pinned end stays
  (its tip at `from`, while the playhead is inside From–To), and a target mark at a Look at
  spot, dragged to move the spot (one undo step).

Tests: `src/core/constraints.test.ts` (blend weight, splicing, a pinned foot within 1 px on
`examples/09` while the figure moves and the own keys outside, look at keeping its angle and
strength, look at a spot (a moving head, a moved spot), hold and let go, Make editable, hold → throw → physics with the hand's speed, follow
checks, constraints running into the animation's ends, and example 35's feet staying put).

Example `35-constraints` (`src/showcases/makeConstraintsShowcase.ts`, `npm run
showcases:constraints`): a side-view walk where only the hips move and the legs swing (thigh and
knee keys only during the swing); alternating pins keep each foot down through its half of the
step. It carries a ball (Hold), throws it (Then throw, released when the arm passes −45°, hand
moving forward and up) and its head watches it (Look at, Strength 70 %). Lesson `constraints`
(after `pose`): pin a foot, change its range, look at a hand, hold a ball and throw it; tip on the
first constraint.

## Springy parts (`core/springs.ts`, `state/springs.ts`)

A generator of kind `spring` per springy bone (rank 3.5: after look at, before physics), settings
`{ bone, stiffness, wobble, droop, seamless }`, writing that bone's Rotation over the whole
animation. Registered by `state/store.ts` like the constraints. Only a bone with a parent bone can
be springy (`canBeSpringy`).

- **Model**: a damped spring on the bone's angle on the artboard, chasing the angle its own keys
  (or rest) give it there (`target`), damped relative to how fast that target turns, so it lags
  and catches up rather than dragging. Natural frequency 1 Hz (Stiffness 0) … 8 Hz (1); damping
  ratio 1 (Wobble 0, critically damped) … 0.05 (1) (`springConstants`).
- **Pendulum**: the pivot's acceleration (read over a frame either side, so a sharp key gives a
  firm push, not an instant kick) swings it, at half a free pendulum's strength (`PENDULUM`), and
  Droop adds gravity (980 px/s² at 1), both across the bone's pivot-to-tip direction (`along`, so a
  bone drawn pointing down droops the right way) over its length (at least 20 px).
- **Follow-through**: when the body stops sharply the bone carries on past even with Wobble 0;
  Wobble 0 only means it comes back without swinging the other way.
- **Chains**: springy bones inside springy bones run parents first (the runner's order), each
  following the result of the one above, so a tail whips.
- **Limits** hold: against one, it stops there (its speed becomes its target's).
- **Seamless**: time wraps round (speeds and accelerations are read across the seam); it runs the
  loop again with the state it ended in until a pass ends as it began relative to its target
  (0.01°, 0.05°/s; at most 8 passes), keeps that pass, and makes the last frame's value the
  first's.
- **Steps**: sub-steps of at most 1/240 s between the frames; samples at every frame, fitted by
  `samplesToKeys`. Matrices are read along the bone's path in the tree (found once) and kept per
  moment, so speeds, accelerations and every seamless pass reuse them.
- **Editor**: Pose tool bar **Springy** (`#pose-springy`, `toggleSpringyBelow`: the bone and every
  bone hanging from it, with its settings; pressed on a springy bone, they stop), Properties →
  Joint → **Springy** (`#joint-springy`) for one bone, and Stiffness / Wobble / Droop / Seamless
  loop (`#spring-stiff`, `#spring-wobble`, `#spring-droop`, `#spring-seamless`), which apply to the
  springy bones hanging from it too (`setSpring`). A bar per springy bone on the timeline.
- **Performance** (example 35, nothing cached): about 8 ms per springy bone over 5 s, 1 ms per
  pin; all of the example's generators about 64 ms. An edit that touches nothing they follow costs
  under 1 ms (cached). Pose tool drags re-bake on every move: a preview during the drag and a bake
  on release (plan §7) is not built yet.

Tests: `src/core/springs.test.ts` (constants; lag, swing past with wobble, settle; Wobble 0 swings
past less and doesn't swing back; few keys; droop and limits; seamless matching the third time
round a long run; a chain whips). Example 35's ponytail: three springy bones. Lesson `springy`
(after `constraints`), tip on the first springy bone.

## Smooth bends (`core/skin.ts`, `state/skin.ts`)

One drawn shape bent smoothly by a chain of bones (a noodle arm, a tail, a sleeve), instead of a
figure cut into parts.

- **Bone-only groups**: empty groups with `node.bone = { tip }` (where the bone ends, in its own
  coordinates; `rigPose` uses it for a bone with no child bone). They draw nothing; Layers shows
  them with a bone icon. Otherwise they are ordinary bones: the Pose tool, limits, Pin, Look at
  and Springy all work on them.
- **Add bones** (`addBones`; right-click → *Rig & physics* → *Add bones (bend it smoothly)*, Pose tool bar → *Add
  bones*, `#pose-add-bones`): 3 bones (1–8) along the shape's middle line (`middleLine`: the middle
  of cross-sections across its longest direction, the principal axis of its flattened outline;
  closed shapes' end sections are inset 6 %; the end nearer the pivot is the root, else the left or
  top one), as a chain of nested bone-only groups placed right after the shape in its group, and
  the shape bound to them. The Pose tool comes up with the last bone selected.
- **Bind to bones** (`bindSkin`; right-click → *Rig & physics* → *Bind to bones*, or the Pose bar's `#pose-bind` (select them in Layers), with one drawn shape and a chain of
  bones selected, `chainOf`): the bones must be one chain, root first, and must not contain the
  shape. The pose at the playhead is the rest. The last bone's end is its `bone.tip`, else its
  drawn tip (`rigPose`).
- **Only points layers** (`canSkin`: a path with `geom.points`, at least 2): drawn with the Pencil
  or the Pen, or a box from the Shapes tool; not path data, ellipses or text. Binding adds points
  along sides longer than a third of the shortest bone (`densify`: straight sides split evenly,
  curves exactly with `insertPointAt`), unless the shape has outline keys of its own.
- **The bend** (`skinBend`, `bendShape`): from the rest joints to the joints now (pivots, then the
  last bone's end, in the shape's own coordinates: `jointsNow`), each joint's own bend is its
  bone's turn minus the one before. Each point is placed along the rest chain (nearest point on it,
  straight on past the ends), turned round each joint i ≥ 1 by its share of that joint's bend
  (smoothstep over zone = Softness × the shorter bone beside it, centred on the joint), from the tip
  back to the root, then round the root by its turn, then moved with the root. Handles turn exactly
  as their point does (the bend's derivative at the point). Turning, not blending positions, keeps
  the width through the bend: bent 120° the shape keeps over 90 % of its area and its width at the
  joint (test).
- **The bake** (generator `skin`, rank 5, last: it follows pins, springs and physics on the bones):
  the shape's own outline at every frame (`shapeAt` on the input, so its own morph keys are bent
  too) is bent and kept only where straight in-betweens stray more than 0.5 px (`keptFrames`,
  greedy from the start; Bend's 10° steps stray about as much on a 120 px arm). Linear easing. When
  the bones never move, its own keys are written back unchanged. Settings: `{ layer, bones, softness,
  rest, tip }`.
- **Size**: about 1.9× what Bend writes for the same 120° bend out and back (test: at most 2×),
  more accurate on the fast part of a swing (Bend's in-betweens are even in time). Keys cost points
  × moments: a constantly moving arm keeps nearly every frame (example 36: two arms, 2 s, 760 KB
  pretty-printed).
- **Performance** (example 36, nothing cached): about 4 ms per bound shape (60 frames, ~70
  points); everything in the example (4 springs, 2 skins) about 23 ms; under 1 ms when cached.
- **Editor**: Properties → **Bends with bones** (`SkinSection`, `#skin-softness`) on the shape:
  Softness, Unbind (the bones stay), Make editable. A bar on its timeline row.

Tests: `src/core/skin.test.ts` (middle line of a box and of a line; Add bones makes a chain and
binds without moving anything; turning a bone bends the far end to it and leaves the root part;
120° without shrinking at three softnesses; handles; own morph keys bent and kept underneath; few
keys; size against Bend; binding to a chain and unbinding; example 36 loops). Example
`36-noodle-arms`; lesson `bones` (after `springy`), tip on the first shape with bones.

## Not yet

Stretch to reach for pins, and for smooth bends (bone-only groups). Choosing the root by hand and a preview before building (undo and rebuild instead); guessing
elbow and knee limits. Constraints: a Hold that also follows the layer's own keys inside the
hand; the blend frames shown on the bar. Springs: a time range
(they cover the whole animation), a preview while dragging. Smooth bends: weights you paint,
shapes with several parts (path data), smooth handles on the points binding adds (bends show small
corners at low Softness), a preview of the bones before Add bones builds them.
