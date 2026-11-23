# Rigging and posing

Rigs, bones, the Pose tool, IK and joint limits. Update this file when the rig model, the
solver, the Pose tool or joint settings change. (Index: [CLAUDE.md](../CLAUDE.md). Plan and later
phases (auto rig, pins, look at, hold, springs, skinning): [plans/physics-and-ik.md](plans/physics-and-ik.md).)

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
From / To (`#joint-min` / `#joint-max`), Stiffness, *IK stops here*, and the Rotation now.

## Auto rig (`core/autoRig.ts`, `state/pose.ts` → `makeRig`)

Select the parts of a figure (layers side by side in one group, or at the top level), then
right-click → **Make rig** or the Pose tool bar's **Make rig**.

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

## Not yet

*Stretch to reach* (limbs stretching when the target is out of reach) is left out: Stretch on a
group stretches its children too, which shears a bent child; it needs stretch along each bone's
own axis. Choosing the root by hand and a preview before building (undo and rebuild instead); guessing
elbow and knee limits. Pins, look at, hold, springy parts and smooth bends are the plan's phases 4–6.
