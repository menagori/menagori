# Plan: Physics, IK, constraints and better rigging

Status: **Phases 0 and 1 built** (2026-11-19). Phase 0: Stretch, generators + input view,
`rigSpace.ts`, `bake.ts`. Phase 1: physics ([physics.md](../physics.md)). Decided while
building Phase 1: solid guides default to bounciness 0 (Box2D takes the larger of the two, so the
layer's own setting must decide); *When hit* bodies wait where they are at 0 s; the worker came
later (2026-12-09: only worlds estimated over 30 ms go there, the last result showing until it
answers; no path preview during drags; see physics.md → Performance). **Phase 2 built** (skeleton, Pose tool, IK with limits and stiffness, flip bend;
[rigging.md](../rigging.md)); *Stretch to reach* deferred, then built (2026-12-09: rigging.md → Stretch to reach; per bone, `joint.reach`, as the bone's drawings' Stretch plus the next bone sliding out, not Stretch on the group). **Phase 3 built** (Make rig; no preview: it
builds at once, one undo step; the root is the best-connected part, not the first clicked). **Phase 4 built** (2026-12-09): Pin, Look at, Hold and Then throw ([rigging.md](../rigging.md) → Constraints), lesson *constraints*, example 35 *constraints* (the walk with planted feet and the ball thrown; 17 was taken by physics); bar dragging on the timeline, pin markers on the canvas and Look at a spot you drag were added after (2026-12-09). **Phase 5 built** (2026-12-09): springy parts and Seamless ([rigging.md](../rigging.md) → Springy parts), a springy ponytail on example 35's figure, lesson *springy*. Decided while building: one spring generator per bone, over the whole animation (no range yet); the Pose tool's Springy covers the bone and everything hanging from it, and settings changes apply down the chain; the pivot's acceleration is read over a frame either side and swings the bone at half a free pendulum's strength (an instant kick at a sharp key flung tails about); Wobble 0 still lets a bone carry on past when the body stops (that is follow-through). **Phase 6 built** (2026-12-09): smooth bends ([rigging.md](../rigging.md) → Smooth bends), example 36 *noodle arms* (18 was taken), lesson *bones*. Decided while building: bone-only groups keep `bone: { tip }` (not `length`: the end of the last bone needs a direction too); the bake samples every frame and keeps only what straight in-betweens can't do within 0.5 px, instead of bone key times plus 10° steps (smaller where the bones move slowly, more accurate where fast; 1.9× Bend's bytes for the same bend); binding adds points along long sides so a box can bend; the root is the end nearer the shape's pivot. Decided while building: Look at keeps the angle it has to the target at the start (Offset adds to it), so nothing turns at the start; Hold needs no blend (it starts from where the layer is) and after *Lets go* stays where it was let go; with Then throw it keeps moving with the hand past the release so physics reads the right speed; a pin lasts 1 s by default. Added after Phase 1: *Starts → Never* (an obstacle moved by its own keys) delivers
the "Layers marked Solid" of §3.6 inside the physical-layers model; six physics examples (16–21). Written 2026-11-19 before implementation. When a phase ships,
move what it built into the area docs (`animation-features.md`, a new `physics.md` and
`rigging.md`, `editor-ui.md`, `rendering-and-export.md`) and mark the phase done here.

Decisions already made with the owner:

| Question | Decision |
|---|---|
| Physics scope | Real rigid bodies: the layer's own outline, spin, tipping, rolling, stacking |
| What bodies hit | Only **physical layers** (layers with Physics on) and **ruler guides** marked *Solid* (floors and walls). Every physical layer can hit every other one. All other layers are ignored: they are never in the physics world. Artboard edges don't count (easy to add later) |
| Editability | **Live settings, baked keys**: settings stay on the project, the output is ordinary keyframes, and changing a setting or the motion it depends on re-runs it |
| Elasticity | A new animatable **Stretch** property (squash and stretch) |
| Posing | A new **Pose tool** (J) with a skeleton view |
| Constraints in v1 | Pins, angle limits, look at, hold / attach |
| Rigging extras in v1 | Skeleton view, auto rig, smooth bends (skinning), springy parts |
| Heavy compute | Performance comes first. WebAssembly is preferred over a desktop helper (see §7) |
| Physics engine | **planck.js** (Box2D port) behind our own `PhysicsBackend` interface (§3.4) |

---

## 1. Principles (how this fits menagori)

1. **Everything is keyframes.** Physics, IK drags, pins, look at, hold, springs and skinning all
   write ordinary `x`, `y`, `rotation`, `stretch`, `stretchAngle` and `shape` keys. The draw
   list, SceneSvg, the animated SVG, every export and FoxPack keep reading `node.tracks` and
   need no new runtime (except Stretch, §2.1, which is a new property they all draw).
2. **Settings are the source; keys are the result.** Like Bend (`core/bend.ts`) today, but
   general: a *generator* (§2.2) keeps its settings and re-bakes its keys when the settings
   or its inputs change. It shows as a bar on the timeline. *Make editable* turns the result
   into plain keys and forgets the settings.
3. **No new rig format.** A rig stays what it is now: nested groups with pivots at the joints
   (`examples/09`, `examples/15`). IK, the skeleton view and auto rig all read that structure.
   The few new things a rig needs (limits, springs, bone length) are optional fields on groups.
4. **Core stays pure.** Solvers, the physics engine and the bakers live in `src/core/` (data in,
   data out, unit-tested). UI and state only call into them.
5. **Plain words.** UI labels are listed with each feature: *Bounciness*, *Friction*, *Comes to
   rest*, *Bends only this way*, *Stays on the spot*, never "restitution" or "end effector".

---

## 2. Shared foundation (Phase 0)

### 2.1 Stretch: a squash-and-stretch property

**Model.** Two new number props: `stretch` (default 0) and `stretchAngle` (degrees, default 0).
Added to `PropName`, `BaseProps`, `NUMERIC_PROPS`, `PROP_LABELS` (*Stretch*, *Stretch direction*).
Old files open unchanged (default 0).

**Meaning.** Along `stretchAngle` the layer is scaled by `1 + stretch`; across it by
`1 / (1 + stretch)`, so the area stays the same (a ball that squashes gets wider, not smaller).
`stretch` is clamped to −0.8 … 3. The direction is measured in the **parent's** coordinates and
applied around the pivot, *outside* the layer's own rotation. That way a spinning ball still
squashes flat against the floor, and a limb can stretch along its own length (the generator
writes `stretchAngle` = the bone's direction).

```
translate(x y) translate(anchor) rotate(a) scale(1+s, 1/(1+s)) rotate(-a) rotate(rotation) scale(scale) translate(-anchor)
```

**Work in every renderer** (rule 1 in CLAUDE.md):

- `core/drawList.ts`: `DrawLayer` gets `stretch`, `stretchAngle`; `layerMatrix` multiplies them
  in. FoxPack's GL renderer and `core/scene.ts` get it through `layerMatrix`; check the
  `scale` read-back at `scene.ts:464` (it assumes a similarity matrix).
- `ui/SceneSvg.tsx` and `svgExport.staticSvg`: the transform string above (only when
  `stretch ≠ 0`, so files stay unchanged).
- `svgExport.animatedSvg`: `transformAt` writes `rotate(a) scale(sx,sy) rotate(-a)` at each stop.
  CSS interpolates `sy` linearly, while menagori's `1/(1+s)` is curved, so the writer adds
  in-between stops where the two differ by more than 0.2 px on the layer's box (the same
  "sample where SVG can't say it" rule as other features).
- Things that assume uniform scale: transform handles (`ui/transformHandles.ts`), the
  stroke-width estimate in `drawList` (`sqrt(|det|)` is already right), pouch `grow`, smear
  trails (they sample world positions, so they're fine), snapping, `insideMatrix` /
  `ownMatrix` (`core/meshGroup.ts`).
- UI: Transform section gets *Stretch* (with ◇ key button) and a small direction dial.
  Tooltip: "Squash (below 0) or stretch (above 0) along a direction. The shape keeps its area."
- `keyReduce`: add tolerances for `stretch` (0.002) and `stretchAngle` (0.1°).

Stretch is done when a hand-keyed squash looks the same in the editor, PNG, video, animated SVG
and the FoxPack parity page.

### 2.2 Generators: settings that write keys

A **generator** is a stored recipe that writes keys on one or more layers. Physics simulations,
pins, look at, hold, springs and skins are all generators. (Bend becomes one later; it isn't
moved in v1.)

```ts
// core/types.ts
interface Generator {
  id: string;
  kind: 'physics' | 'pin' | 'lookAt' | 'hold' | 'spring' | 'skin';
  label: string;            // "Physics", "Foot stays on the spot", …
  from: number; to: number; // the time range it writes (s)
  settings: unknown;        // per kind, typed in its own module
  off?: boolean;            // kept but not applied (outputs go back to the input keys)
}
interface Project { generators?: Generator[] }

// On each node a generator writes to:
interface SceneNode {
  /** Props whose keys a generator writes. `input` holds the keys the user made (what the
   *  generator starts from or blends with). `tracks[prop]` holds the result, which is what
   *  every renderer reads. */
  driven?: Partial<Record<PropName, { by: string[]; input: Keyframe[] }>>;
}
```

Why `driven.input`: a generator usually works *on top of* hand animation. A pin overrides the
leg's rotation only inside its range, a spring follows the keyed angle with lag, and physics
takes over after the playhead. Keeping the hand keys separately means:

- renderers and exports read `tracks` as today, so nothing downstream changes;
- the timeline and graph editor show and edit the **input** keys on that row (diamonds as
  usual). The result is drawn as a faint curve, and the generator's range as a bar with its
  label. Editing an input key re-runs the generator;
- turning a generator off or deleting it restores `tracks[prop] = input` exactly;
- *Make editable* writes the result into the input and removes the generator.

**Running.** `core/generators.ts: runGenerators(project, changed?)` re-bakes the generators
whose inputs changed, in dependency order:

```
hold → pin / IK chains → look at → spring → physics → skin
```

A generator depends on the layers it reads (a pin reads its chain and the chain's ancestors;
look at reads the target; physics reads guides and the bodies' start state). The order inside a
kind follows the tree, parents first. A cycle (A looks at B, B holds A) is refused with a toast:
"These two follow each other, so neither can move first."

- It runs inside `edit()` in `state/store.ts`, after `fn`, so a change and its re-bake are
  **one undo step** and autosave stores the result. Drags (`history: false`) run it too, but
  heavy kinds show only a preview during the drag and bake on release (§7).
- Each generator caches a hash of its inputs (settings, input keys, the world motion it reads at
  frame resolution) and skips when nothing changed. Hashing is cheap next to the projects we
  clone on every edit anyway.
- **Actions that touch keys** edit the input without knowing it (built this way in Phase 0,
  instead of auditing ~50 direct `tracks` writes): `edit()` swaps every driven track to its
  input before `fn` (`toInputView`) and back after it (`fromInputView`: what `fn` left becomes
  the input, then the generators run). The editing UI reads keys from `inputView(project)`.
  Consequence: an action that reads *visible* motion inside `fn` (world positions) sees the
  input; actions that need the result read `getState().project` before the edit.
- `retime` / stretch / cut also move each generator's `from` / `to` (and pin times), like clips.

**Baking pipeline** (`core/bake.ts`, shared by physics, pins, springs, look at):

1. Simulate or solve at a fixed inner step (physics 1/240 s; solvers at every frame).
2. Sample at the project's frames, plus every *event* (impact, pin start or end) at its exact time.
3. Cut the samples at events (velocity jumps), then fit each piece with `core/keyReduce.ts` at
   the default closeness (0.2 px). A free flight is a parabola, which a cubic fits *exactly*,
   so a bounce costs about one key per bounce per axis. Rotation is unwrapped (no 359° → 0° jumps).
4. Write the keys with ids `gen-<generatorId>-<n>`, so tests can recognise them.

### 2.3 World ↔ parent helpers

Physics and IK work in **artboard coordinates**; keys are in the layer's **parent coordinates**.
`core/rigSpace.ts`: `worldMatrix(nodes, id, t)` (generalises `meshGroup.insideMatrix`),
`parentMatrix`, `worldPivot(node, t)`, `worldAngle(node, t)`, and `toParentProps(node, worldPos,
worldAngle, t)`, which returns the x / y / rotation that put the pivot there (inverse of
`layerMatrix`, keeping scale and stretch). Unit-tested against `drawList.layerMatrix` for nested,
rotated, scaled and stretched parents.

---

## 3. Physics (Phase 1)

### 3.1 What the user does

1. Select one or more layers, then press **Physics** (Properties → *Physics* section, also
   in the right-click menu). That makes them **physical layers**. Only physical layers take part
   in physics. Everything else (backgrounds, text, decorations, the figure that throws) is
   ignored and never collides. A physical layer shows a small badge in the Layers panel. It
   starts moving **at the playhead**, or **when something hits it** (see *Starts*, §3.2).
2. An **arrow** appears on each body on the canvas: drag its tip to set the **direction and
   force** of the throw (longer = harder). A dotted line shows the path it will take, with small
   marks where it hits something, updated live while dragging.
3. Floors and walls are **ruler guides**. The Physics section has *Add a floor* (puts a solid
   guide at the bottom of the artboard) and *Add walls*. Any guide can be made solid by
   right-clicking it (*Solid for physics*). A solid guide is drawn thicker with hatching on its
   solid side. The side is the one the bodies start on.
4. Settings change live. Play to see it. The timeline shows a *Physics* bar on each body row
   from the start to the moment it comes to rest (or the end of the animation).
5. **Start from its motion**: if the layer is already animated before the playhead (a hand-made
   throw), the simulation takes its speed and spin at that moment, so a hand animation hands
   over to physics seamlessly. On by default when there are keys before the start.

### 3.2 Settings (per body unless noted)

| Label | What it does (tooltip) | Default |
|---|---|---|
| **Starts** | *At a moment*: from that time on, physics moves it. Before that it follows its own keys and pushes physical layers it touches, like a hand moving it, but nothing pushes it back. *When hit*: it rests where it is until a physical layer hits it (dominoes, bowling pins, a stack waiting for a ball). | At the playhead |
| **Hits other layers** | Off: it only hits solid guides and passes through other physical layers (several balls that shouldn't knock each other). | on |
| **Force** | How hard it's thrown, along the arrow. 0 = just drops. | 0 |
| **Direction** | Where it's thrown (also set by the arrow). | up-right 45° |
| **Spin** | Turns per second at the start; negative spins the other way. | 0 |
| **Bounciness** | 0 = lands dead, 1 = bounces back as high as it fell. | 0.5 |
| **Friction** | How much it grips when sliding: 0 = ice, 1 = rubber. Grip is what makes things roll. | 0.4 |
| **Weight** | Heavier bodies push lighter ones further when they collide. | 1 |
| **Air drag** | Slows it in the air: 0 = none, high = a feather. | 0.02 |
| **Comes to rest** | It stops once it's this slow (px/s), so it doesn't jitter forever. | 4 |
| **Squash on hits** | How much it flattens when it lands: 0 = rigid, 1 = jelly. Uses Stretch. | 0.3 |
| **Stretch with speed** | Stretches along its path when it moves fast. | 0 |
| *Whole project:* **Gravity** | Strength and direction (down by default; sideways for wind, 0 for space). | 980 px/s² down |
| *Whole project:* **Ends at** | Stop writing keys here (default: end of the animation). | end |

Guides carry their own **Bounciness** (default 0, so the layer's decides) and **Friction**
(a trampoline floor, an icy wall), set under Physics → Floors and walls; right-click a guide to
make it solid. The two values meeting combine as max(bounciness) and
sqrt(friction a × friction b).

### 3.3 Bodies and shapes

- A body's collision shape is the **convex hull** of its outline at the start time, in artboard
  coordinates. That includes every shape inside a group, and strokes grow it by half their width.
  Ellipses and circles stay exact circles when round, otherwise a 32-gon. Text uses its box.
- Concave shapes (a "C", a star) collide as their hull in v1. This is a known limit, shown in
  the section ("Bumps and hollows count as filled in"). Later: convex decomposition
  (Hertel-Mehlhorn on the triangulation `core/mesh.ts` already makes).
- Mass = area × Weight; inertia from the polygon. The body's **pivot moves with the centre of
  mass** only inside the simulation: keys are written for the layer's real pivot, so nothing
  about the layer changes.
- Hidden layers, masks and pouch-content layers can't be bodies.
- **One physics world per project.** All physical layers live in a single generator
  (`kind: 'physics'`, one per project), whichever moment each one starts at. A layer turned
  physical later simply joins it. So a ball thrown at 2 s can hit a crate that started falling at
  0 s. Any change to any physical layer, its keys before its start, or a solid guide re-runs that
  one world. Bodies that never meet don't affect each other's result. The engine handles a few
  dozen bodies over 10 s in tens of milliseconds (§7).
- **Who collides with whom** is set by planck collision filtering: physical layers are in one
  category and solid guides in another. *Hits other layers* off leaves out the physical-layer
  category for that body. Layers that aren't physical are never put in the world, so they cost
  nothing and can't be hit.
- **Before its start** a body set to *At a moment* is a kinematic body moved along its own keys
  (its speed taken from the keys each step). It pushes others but isn't pushed. At its start it
  turns dynamic with that speed (*Start from its motion*). A *When hit* body is a sleeping
  dynamic body. Box2D wakes it on contact, and the bake starts writing its keys from that moment
  (an event time, so the first key sits exactly on the hit).
- **Leaving physics**: *Physics off* on a layer removes it from the world and restores its own
  keys (§2.2), and the rest re-run without it.

### 3.4 The engine: planck.js behind our own interface

The rigid-body solving is done by **planck.js** (MIT, a TypeScript port of Box2D 2.3, types
included): the first runtime dependency besides React. It is the right trade: Box2D's block
solver keeps stacks standing, bullets (continuous collision) stop fast small bodies passing
through each other, island sleeping settles piles without jitter, and its joints (revolute with
limits, weld, distance, rope) are what ragdolls need later. Our own engine would have to port
Box2D to match that. Everything menagori-specific stays our code.

```
src/core/physics/
  backend.ts      PhysicsBackend interface: build(world spec) → step(n) → read bodies / events
  planckBackend.ts the only file that imports planck
  spec.ts         bodies, shapes, guides, settings → a plain world description (pure, tested)
  simulate.ts     runs a backend at 1/240 s, collects samples and events for bake.ts
  squash.ts       stretch / stretchAngle from impact events and speed (§ below)
```

- **Only `planckBackend.ts` imports planck**, and only the physics worker loads it (dynamic
  import), so startup and the rest of core don't change. Tests import it directly (it is pure
  JS, runs in Node under `tsx --test`).
- **Units.** Box2D is tuned for objects of 0.1–10 m. Fixed scale `PX_PER_M = 50` (a 100 px
  ball is 2 m); gravity 980 px/s² → 19.6 m/s². Convert at the backend boundary only.
  Bounce threshold (`Settings.velocityThreshold`) and linear slop are tuned for that scale.
- **Shapes.** Circles as `Circle`; hulls simplified (Douglas-Peucker on the hull, keeping area
  within 1 %) to at most planck's polygon vertex limit (check `Settings.maxPolygonVertices`;
  Box2D's default is 8). Later, concave shapes = several convex fixtures on one body.
- **Guides** are one static body with a long `Edge` per solid guide (far past the artboard),
  with the guide's own friction and bounciness on its fixture.
- **Settings mapping**: Bounciness → `restitution`, Friction → `friction`, Weight → `density`,
  Air drag → `linearDamping` / `angularDamping`, Comes to rest → sleep tolerances, Force /
  Direction / Spin → initial `linearVelocity` / `angularVelocity`. Friction and restitution
  mix with our rules (sqrt and max, §3.2), set through planck's mixing callbacks or
  per-contact in `preSolve`.
- Fixed step 1/240 s, 8 velocity and 3 position iterations; fast small bodies are marked
  `bullet`.
- **Events**: `begin-contact` plus `post-solve` (normal impulse) give `{ time, body, normal,
  impulse }` per impact, to within one step, for baking (§2.2 step 2) and squash. The exact
  moment inside the step is estimated from the approach speed, so bounce keys sit on the frame
  the ball really touches.
- **Determinism**: build bodies in a fixed order (layer order), no randomness, so re-bakes give
  the same keys in the same browser. Tiny differences across browsers (trig rounding) don't
  matter: the baked keys are what is saved and exported.
- Check when Phase 1 starts: bundle size (expected ~50–60 KB gzipped), the vertex limit, and a
  benchmark of 20 / 200 bodies × 10 s (expected tens of ms / about a second) against §7.

**Squash and stretch** are visual only and never change collisions. On an impact with normal
impulse J, the body's stretch target becomes `−SquashOnHits × clamp(J / (m · 600), 0, 0.6)`
along the contact normal. Stretch then follows a critically damped spring back to 0 over
~6 frames. *Stretch with speed* adds `k · |v|` along the velocity. Written as `stretch` /
`stretchAngle` keys (fitted like the rest).

### 3.5 Output

- Per body: `x`, `y`, `rotation` (+ `stretch`, `stretchAngle` when used) become driven props.
  Input keys before `from` are kept; from `from` on, the result is the simulation (§2.2).
- After it comes to rest, one last key holds the pose.
- A body inside a moving group is simulated in artboard space and converted back each frame
  (`toParentProps`), so a ball dropped from a moving truck behaves correctly.
- FoxPack, all exports and the animated SVG need nothing new. The animated SVG stays tiny (a few
  keys per bounce with custom curves).

### 3.6 Later (not v1)

Layers marked Solid (ramps, moving paddles as kinematic bodies), artboard edges as walls,
concave decomposition (several convex fixtures per body), ragdolls (the rig's bones as bodies,
its joints as planck revolute joints with the angle limits from §4.3).

---

## 4. Rigging, IK and constraints (Phases 2–6)

### 4.1 What a rig is (unchanged, made visible)

A **bone** is a group with a pivot. It runs from its pivot to the pivot of its child bone. A bone
with several child bones (a hip) runs to their average; an end bone (hand, foot) runs to the
farthest point of its own shapes, or to `bone.length` when it has none. Optional, per group:

```ts
interface JointSettings {
  /** Angle limits relative to the rest angle (degrees). Missing = free. */
  min?: number; max?: number;
  /** 0 = turns easily, 1 = barely turns; spreads an IK pull over the chain. */
  stiffness?: number;
  /** IK pulls stop here (the shoulder, the hip). Auto: a group with 2+ child bones stops a chain. */
  chainStart?: boolean;
  /** Rest angle the limits are measured from (taken when limits are first set). */
  rest?: number;
}
interface SceneNode { joint?: JointSettings; bone?: { length: number } }
```

`bone` marks a **bone-only group**: an empty group that exists only to bend a skinned shape
(§4.6). It draws nothing; the Layers panel shows it with a bone icon.

### 4.2 Skeleton view and the Pose tool (J)

- `ui/SkeletonOverlay.tsx`: bones drawn as thin tapered diamonds from pivot to pivot, joints as
  circles, limit wedges on the selected joint. Shown with the Pose tool, and from View →
  *Show skeleton* with any tool. Never exported.
- **Pose tool**: hover a bone to highlight its chain; **drag a bone's end** (a hand, a foot)
  and the chain up to the nearest `chainStart` (shoulder, hip) turns to reach the pointer.
  - **Shift-drag**: turn only this joint (plain FK).
  - **Alt-drag** the root bone: move the whole figure.
  - **Keep its angle** (toggle on the tool bar): the dragged end bone keeps its angle on the
    artboard (a hand stays level while the arm moves).
  - Writes `rotation` keys at the playhead for every joint that turned, following the existing
    auto-key rule (`setPropValue`: keyed if the prop is animated, else base). A tool-bar toggle
    **Key every joint** keys the whole chain so poses don't drift between key times.
  - One drag = one undo step (`beginGesture`).
- **Solver** (`core/ik.ts`):
  - 2 bones: analytic (law of cosines). Exact, no jitter. The bend side is kept from the
    current pose. The Pose tool bar has **Flip bend** to switch an elbow or knee.
  - 3+ bones: FABRIK in world space, then turned back into angles, with limits applied per
    joint after each pass and stiffness weighting how far each joint moves. 10 iterations or
    0.1 px.
  - Out of reach: the chain straightens and points at the target. With **Stretch to reach**
    (per chain, max 0–50 %), bones stretch along their length instead (Stretch property,
    `stretchAngle` = bone direction).

### 4.3 Angle limits

In the Pose tool, click a joint: a wedge shows how far it may turn each way. Drag the wedge's ends
to set them. The Properties *Joint* section shows the same as numbers (*Turns at most* left /
right) and presets (*Bends one way*: an elbow or knee, 0 … 150°; *Free*). The solver, pins, look
at and springs respect limits. Typing a rotation by hand isn't clamped, but the wedge turns red
when outside.

### 4.4 Constraints (generators)

All four are generators (§2.2): a bar on the layer's row over their time range, drag its ends to
change the range, live re-bake when anything they depend on changes, *Make editable* to bake for
good. Each blends in and out over **Blend** frames (default 4) so it never pops.

| Constraint | User words | What it bakes |
|---|---|---|
| **Pin** | *Stays on the spot*: pick a hand or foot in the Pose tool, then **Pin** (or P on the bar). From the playhead to where you drag the bar's end, that end stays where it is on the artboard while the body moves. | Rotation keys on the chain, solved at every frame. Typical: feet in a walk, hands in a push-up |
| **Look at** | *Keeps facing*: pick a layer and a target (another layer's pivot or a point you drag). Optional *Offset* angle, *Strength* 0–1, and limits apply. | Rotation keys |
| **Hold** | *Moves with*: from the playhead, the layer moves as if it were inside the target (a ball in a hand), keeping the offset it has at the start. *Let go* at the bar's end. | x, y, rotation keys in its own parent space |
| **Angle limits** | §4.3 (static; they apply inside the others) | n/a |

**Hold → physics hand-off.** On a Hold bar's end, **Then throw** makes the held layer physical,
starting at the release with the speed and spin the held layer had (*Start from its motion*,
§3.1). Throwing a ball from a waving arm becomes two clicks.

### 4.5 Auto rig

Select the separate shapes of a figure, then **Make rig** (right-click menu and the Pose tool bar).

1. **Find joints** between parts: shared points (`core/joints.ts` finds them by position),
   else the overlap of their outlines (centre of the intersection area via
   `core/arrangement.ts`), else the closest points when they are within 8 px.
2. **Pick the root**: the shape you clicked first, else the largest. Build the tree by breadth
   first search from the root over the joints (shorter joints first).
3. **Preview** in the skeleton overlay: bones and joints, a ring on the root. Click a part to
   make it the root, click a joint to remove it, and drag a joint to move it. **Done** builds it.
4. **Build**: each part goes in a group named after it ("Arm" → group "Arm"), pivot at its joint
   with its parent, children nested inside, world positions unchanged (same maths as grouping
   today). Limbs ending in a part with no children get *Bends one way* limits guessed from the
   rest pose (off by default; one checkbox in the preview: *Guess elbows and knees*).
5. Parts that already have position or rotation keys: their keys are converted into the new
   parent space so the animation looks the same (`toParentProps` per key). Shape keys are kept.

### 4.6 Smooth bends (skinning)

For one-piece shapes: a noodle arm, a worm, a tail, a sleeve.

- **Add bones**: select a path, then *Add bones* (2–8, default 3). menagori lays a chain of
  bone-only groups along the shape's centre line (the medial axis is approximated by the middle
  of the shape's cross-sections along its longest direction) and **binds** the shape to them.
  Or bind a shape to an existing rig: select the shape and bones, then *Bind to bones*.
- **Weights**: automatic, per point, from the distance to each bone segment, with a smooth
  falloff over **Softness** (like `bend.bendWeight`). Curve handles are bent with their points.
- **Deformation**: instead of linear blend skinning (which pinches at big angles), each point
  turns around each joint by its weighted share of that joint's angle, chained from the root,
  the way `core/bend.ts` turns points. Arcs stay round, nothing shrinks.
- **Bake**: a skin generator writes `shape` keys on the shape at every bone key time plus
  in-betweens so no joint turns more than 10° between keys (as `bendKeyTimes`). `keyReduce`
  doesn't work on shape tracks, so the in-between rule is what keeps files small.
- Morph keys the user made earlier on that shape are its input: the skin bends the input outline
  at each moment.
- Shown in the skeleton view as bones inside the shape. In Properties → *Skin*: *Softness*, *Unbind*.

### 4.7 Springy parts (follow-through)

Turn on **Springy** for a bone (Properties → Joint, or the Pose tool bar): it lags behind when its
parent moves and wobbles back. Chains of springy bones make tails, hair, antennas, ears.

| Label | Tooltip | Default |
|---|---|---|
| **Stiffness** | Low = floppy, high = stiff | 0.5 |
| **Wobble** | 0 = settles without swinging, 1 = keeps wobbling | 0.3 |
| **Droop** | How much gravity pulls it down | 0 |

Simulated per bone as a damped angular spring on its world angle, driven by its pivot's
acceleration and its parent's turning, chasing the angle its input keys (or rest) say. Child
springs run after parents, so a tail whips. Limits apply. Baked as rotation keys over the whole
animation (or a range), fitted by `keyReduce`. On a looping animation, *Seamless* runs the
spring two loops and keeps the second, so the loop has no jump.

---

## 5. UI summary

| Where | New |
|---|---|
| Tools | **Pose (J)**: skeleton, drag to pose, Pin, Flip bend, Keep its angle, Key every joint, Make rig, Add bones |
| Properties | **Physics** (§3.2), **Joint** (limits, stiffness, chain start, springy), **Skin** (softness, unbind), **Constraints** (list of the layer's pins / look at / hold with their ranges), *Stretch* in Transform |
| Canvas | Throw arrows and the dotted path preview; solid guides; skeleton overlay; limit wedges; pin markers (a small pushpin at the pinned spot while inside its range) |
| Timeline | Generator bars on layer rows (label, range, drag ends); driven rows show input diamonds and a faint result curve; right-click a bar: *Turn off*, *Make editable*, *Delete* |
| Right-click menu | Physics, Make rig, Add bones, Pin, Look at…, Hold…, solid guide toggle |
| View menu | Show skeleton |

The shortcut J goes in `README.md` and the Shortcuts section.

---

## 6. Exports, FoxPack, files

- Everything but Stretch is keys, so all exports and FoxPack work unchanged. Stretch is drawn by
  all three paths (§2.1) and checked on the parity page.
- `.menagori.json` gains `generators`, `driven`, `joint`, `bone`, `Guide.solid` (+ its bounciness
  / friction), `stretch`, `stretchAngle`. All optional, defaults on read (`projectFile.ts`).
  Older menagori builds would show the baked result, since it lives in `tracks`.
- FoxPack reads `tracks`; it never needs to run a generator. *Use in FoxPack* sends the baked state.
- *Selected layers only* export, clips and clipboard copy the baked keys. Pasting a driven layer
  pastes plain keys (generators are not copied in v1).

---

## 7. Performance and where code runs

Estimated cost (a laptop, plain TypeScript):

| Work | Size | Estimate |
|---|---|---|
| Rigid bodies | 20 bodies, 10 s, 240 Hz = 2,400 steps | 15–40 ms |
| Rigid bodies, a big pile | 200 bodies, 10 s | 0.5–2 s |
| IK drag | 2-bone analytic / 6-bone FABRIK per pointer move | < 0.05 ms |
| Pin bake | 1 chain, 300 frames | ~1 ms |
| Springs | 30 bones, 300 frames × 4 sub-steps | ~1 ms |
| Skin bake | 200-point shape, 300 frames | ~5 ms |
| Key fitting (`keyReduce`) | per track | < 1 ms |

So almost everything fits easily inside an edit. Only big physics piles are heavy. The plan:

1. **Engine in a Web Worker.** `core/physics` stays pure (planck is plain JS with no DOM);
   `state/physicsWorker.ts` runs it off
   the UI thread. During arrow drags the worker streams a **preview** (paths only, drawn by the
   overlay, cancelled and restarted on each move). The bake on release goes through `edit()`
   once the result arrives. Small sims (< 30 ms estimated) run inline, so tests and the
   generator runner stay synchronous.
2. **Behind an interface** (`PhysicsBackend`, §3.4), so a **WebAssembly** build of Box2D can
   replace planck without touching anything else. Do it only if measurement shows it's needed
   (huge piles): expect maybe 2–4×, not 100×. The same behaviour tests (bounce height, stacks,
   rest, re-run equality) must pass on any backend.
3. A **desktop helper isn't needed** for anything in this plan. Nothing here needs more than a
   browser core. Revisit only if we later want huge soft-body or fluid sims.
4. Generator caching by input hash (§2.2) means edits that don't touch a simulation's inputs
   cost nothing. Measure playback and edit latency before and after each phase (rule 6).

---

## 8. Phases

Each phase ships with its tests, docs, README, lesson and example (CLAUDE.md "Keep the docs current").

| Phase | Builds | Done when |
|---|---|---|
| **0 Foundation** ✅ | Stretch prop in all renderers + FoxPack; generators + `driven` + runner; editing through the input view; `rigSpace.ts`; `bake.ts` | Hand-keyed squash matches on the parity page; a dummy generator survives undo, retime, copy/paste, Make editable and turning off |
| **1 Physics** ✅ | planck.js backend + worker (benchmark first, §3.4); timeline bars for generators and the faint result curve on driven rows (from Phase 0); a duplicated physical layer joins the world; Physics section; throw arrows and preview; solid guides; multi-body; squash; Start from its motion | Tests: bounce height ≈ e²·h, rest within 1 s for e = 0.5, a box on its corner topples, a stack of 5 boxes stays standing, same keys on every re-run, ≤ 4 keys per bounce per axis. Example 16 *Physics* |
| **2 Pose + IK** ✅ | Skeleton overlay; Pose tool; 2-bone and FABRIK; angle limits; Stretch to reach | Tests: reach error < 0.1 px, limits never broken, flip bend. Lesson *Posing with the Pose tool* |
| **3 Auto rig** ✅ | Joint finding, preview, build, key conversion | Rigging `examples/15`'s parts from flat shapes gives the same tree; animation unchanged after Make rig |
| **4 Constraints** ✅ | Pin, Look at, Hold, Then throw | Example 17 *Walk with planted feet* (walk cycle where only the hips are keyed); ball caught and thrown |
| **5 Springy parts** ✅ | Spring generator, Seamless loops | Tail on example 17's figure; seamless loop test |
| **6 Smooth bends** ✅ | Bone-only groups, Add bones, binding, weights, skin bake | Example 18 *Noodle arm*; arcs don't shrink at 120°; file size within 2× of Bend |

Phases 2–3 can run in parallel with 1 once Phase 0 is in.

---

## 9. Lessons and tips (`src/learn/lessons.ts`)

- New lessons: **physics** (drop, throw with the arrow, floor guide, bounciness, squash),
  **pose** (Pose tool, chains, limits, flip bend, make rig), **constraints** (pin a foot, hold
  and throw, look at), **soft parts** (springy tail, add bones / smooth bends).
- Update **rigging**: mention Make rig and the Pose tool.
- Tips: first solid guide ("Guides can be floors and walls for physics"), first rig
  detected with the Select tool ("Posing is easier with the Pose tool: drag the hand"), first
  edit of a driven key row.

---

## 10. Further decisions (all agreed with the owner, 2026-11-19)

1. **planck.js** behind `PhysicsBackend` (§3.4). Stacks stay stable, fast bodies don't pass
   through each other, piles settle, and its joints are ready for ragdolls. That beats a
   home-made solver. menagori's own code keeps the baking, squash, IK, springs and skinning.
2. **Hand keys under a generator stay as `driven.input`** and remain editable, rather than being
   replaced. This is the most invasive part of Phase 0, because every key-editing action must
   respect it. It is also what keeps generators friendly.
3. **Concave shapes collide as their hull** in v1.
4. **Stretch is area-preserving** (`1+s` / `1/(1+s)`), not two free scales.
5. **Pose tool key J**, and **Pin** in the tool takes P only while the Pose tool is active (P is
   the Pen otherwise).
6. **Generators aren't copied by copy / paste or *Selected layers only*** in v1; the result is.
7. **Only physical layers collide**, with each other and with solid guides, in one physics world
   per project (§3.3). Other layers are never in it.
