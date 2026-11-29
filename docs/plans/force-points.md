# Plan: Force points, Backwards and Go home

Status: **All four phases built** (2026-11-29; see [physics.md](../physics.md) → Force points
and Backwards, [animation-features.md](../animation-features.md) → Play backwards). Decided while
building Phase 2: the mirror window is the world's (earliest start to *Ends at*), shared by every
layer so hits line up; *Play backwards* jumps 1 ms outside the range where the ends differ (like
*Cut out*); a *when hit* layer now starts from its pose before the step that wakes it. Decided
while building Phase 3: a steady swirl is a vortex (it steers the speed round the point towards
swirl × the speed of a circle), not a sideways acceleration (that kept adding speed, so a Black
hole flung pieces out); Orbit is swirl 100 %; *From … to* is labelled *Steady* (three buttons
did not fit). Decided while building Phase 4: Go home cancels gravity for the layer (it rests
exactly on its place, not sagging below), turns to the nearest matching angle (no unwinding),
*Lands exactly* is a setting (on by default) easing the last 0.25 s; the Physics section now
changes every selected physical layer, so a whole burst can go home in one step. The
owner agreed to every proposal in §9. Decided while building Phase 1: force settings live in
the physics world (`PhysicsSettings.forces`, by the empty group's id) rather than as a field on
the node (§3.1), like bodies; a fourth preset, *Blower* (a steady push), joined Burst, Gather
and Magnet; *Optimize* keeps force points. When a phase ships, move what it built into
[physics.md](../physics.md) (and [animation-features.md](../animation-features.md) for
*Play backwards*), and mark the phase done here.
(Index: [CLAUDE.md](../../CLAUDE.md). Builds on [physics-and-ik.md](physics-and-ik.md).)

**Target:** a non-animator places one point, picks *Push* or *Pull*, and gets a burst, an
implosion, a swirl or a shockwave from the layers around it. With **Backwards**, the same
burst plays in reverse, so scattered pieces fly in and land exactly where they were drawn.

---

## 1. Principles

1. **Everything is keyframes.** A force point is an input to the existing physics generator
   (`core/physics/generator.ts`). The output stays ordinary `x`, `y`, `rotation` (+ `stretch`)
   keys, so every export, SceneSvg, the animated SVG and FoxPack need nothing new.
2. **Live settings, baked keys.** As for physics today: changing the point, its motion or its
   settings re-runs the world (the generator's `cacheKey` must include it).
3. **One tool, many animations.** No separate burst, implode or vortex features: they are
   presets of one force point (§4).
4. **Same inputs, same keys.** Forces are applied at the fixed 240 Hz step, in a fixed order,
   with no randomness (a *Variation* number, if ever added, is a seed).
5. **Plain words.** *Push*, *Pull*, *Reach*, *Swirl*, *Once*, *Pulse*, *Go home*, never
   "radial impulse", "falloff exponent" or "attractor".

---

## 2. What the user does

1. Right-click the canvas → **Add force point** (or Properties → Physics → *Add force point*).
   A point appears at the click (at the centre of the selection when called from Properties).
2. It shows as a small target with a dashed ring for **Reach** (drag the ring to resize it)
   and, with Swirl on, curved arrows.
3. Properties → **Force point** sets Push / Pull, Strength, Reach, When, and what it affects.
4. Physical layers in reach move. If no layer is physical yet, *Add force point* offers to make
   the selection physical (one undo step).
5. Moving the point, or giving it keyframes or a motion path, moves where the force is.

---

## 3. Model

### 3.1 What a force point is

An **empty group with a force role** (empty groups already exist, see
[draw-animate-polish-groups.md](draw-animate-polish-groups.md) §5): a `SceneNode` of type `group`
with no children, listed by id in the physics world's `forces` (built that way: no new node
field). That way it:

- moves, keys, eases and follows motion paths like any layer, with its own timeline row;
- draws nothing anywhere (draw list, SceneSvg, animated SVG, FoxPack), as an empty group already does;
- is listed in Layers with its own icon and can be hidden (a hidden force point is off).

The force acts at the group's **pivot on the artboard** (`rigSpace` world position), so a force
point inside a moving group moves with it.

*Alternative considered:* a canvas aid next to the guides (`project.guides`). It would be simpler
to store, but guides have no keys, so a moving force point (the "parting the crowd" effect) would
need a second animation system. Rejected.

### 3.2 `ForceSettings` (`core/physics/settings.ts`)

| Field | UI | Meaning |
|---|---|---|
| `kind` | **Push / Pull** | Away from or towards the point |
| `strength` | **Strength** | px/s² at the centre for *steady* forces; px/s of speed given for *once* |
| `reach` | **Reach** (px) | Beyond it, nothing. 0 = everywhere |
| `fade` | **Even ↔ Softer far away** (0–1) | 0: the same everywhere in reach; 1: falls to 0 at the edge (smooth, not 1/r², so nothing near the centre flies off at huge speed) |
| `swirl` | **Swirl** (−1…1) | Part of the force turned sideways; sign = clockwise or anticlockwise |
| `when` | **When**: *Once* / *From … to …* / *Pulse* | A kick at `at`; a steady force from `from` to `to`; a kick every `every` s from `from` to `to` |
| `spread` | **Spreads at** (px/s, 0 = at once) | *Once* and *Pulse* only: the kick reaches a layer after distance / spread s (a shockwave) |
| `affects` | **Affects**: *All physical layers* / *Only these…* | Optional list of body ids |

How a force is weighed against size:

- **Steady forces** are accelerations (force × mass), so a heavy and a light layer are pulled
  the same way, like gravity. Otherwise a *Pull* would leave big shapes behind, which is rarely
  what people want. *Weight* still matters in collisions.
- **Kicks** (*Once*, *Pulse*) are given as a speed change (impulse = mass × strength × fade).
  Whether *Weight* should make heavy pieces fly less is an open question (§9).
- Direction is from the point to the body's **centre of mass**, not its pivot, so a piece with an
  off-centre pivot doesn't start spinning by itself. *Spin* on the body still adds spin.

### 3.3 Several force points

They add up. Each point has one `when`, so "burst at 0 s, then pull back at 1.5 s" is two
points at the same spot (see the open question on keyed Strength in §9).

---

## 4. Presets (`core/physics/presets.ts`, a **Kind** menu on the force point)

Like `MATERIALS` and `WORLDS`: a preset only writes ordinary settings and is recognised from the
values (*Custom* after a hand change).

| Preset | Settings | Looks like |
|---|---|---|
| **Burst** | Push, Once, fade 0.5 | Pieces fly out. With Earth gravity they fall and bounce after |
| **Shockwave** | Push, Once, spread 600 | Near pieces go first, a ring moving out |
| **Gather** | Pull, steady, fade 0 | Everything collapses into a heap at the point |
| **Black hole** | Pull + swirl 0.6, steady | Pieces spiral in (pair with World → Space) |
| **Orbit** | Swirl 0.9, a little Pull | Pieces circle the point |
| **Magnet** | Pull, steady, small reach, fade 1 | Only nearby pieces jump to it |
| **Heartbeat** | Push, Pulse every 0.8 s | Pieces breathe out and back (with Go home, §6) |
| **Bulldozer** | Push, steady, small reach | Meant to be moved along a path: it shoves pieces aside as it passes |

---

## 5. Backwards (the "come together" animation)

### 5.1 Physics played backwards (world setting)

**Whole project → Backwards** (checkbox under *Ends at*): the simulation runs forwards as usual,
then the baked samples are written mirrored in time inside the physics window:
a sample at `t` is written at `start + (end − t)`. Since it is a setting, not an action, the
result stays live: moving the force point re-bakes the reversed motion.

Result: at the start the pieces are where the forward run left them (scattered); at *Ends at*
they are exactly where they were drawn. **Burst + Backwards = pieces fly in and assemble.**

Details:

- Done in the bake, not the engine: `simulate()` is unchanged; `bodyKeys` mirrors the sample
  times before `bake.samplesToKeys` (events mirror too, so cuts still land on hits).
- **Keys before the start** (the user's own) stay as they are. With Backwards, the layer jumps at
  the start from its own pose to the scattered pose. That is fine at 0 s, but a jump later in
  the animation. Proposal: when *Backwards* is on and a body's start is > 0, the UI says so
  (toast + a note under the checkbox); open question §9 on what else to do.
- **Things must be still at the end**, or the reversed run starts with pieces already moving.
  The UI warns if any body is still moving at *Ends at* ("Some pieces are still moving at the
  end: give them more time or more Air drag").
- **Gravity looks wrong backwards** (pieces leap up off the floor). Turning *Backwards* on with
  gravity shows a hint: "Backwards looks best in Space" with a one-click *Use Space*.
- Squash and *Stretch with speed* reverse fine (they are poses); a squash played backwards
  springs *before* the hit. Acceptable; noted in the doc.

### 5.2 Play backwards (any layers, plain keys)

**Timing → Play backwards** for the selected layers, over the play range (the timeline's [ ]) or
the whole animation: their keys in that stretch are mirrored in time, with easing reversed.
That is the same mirroring as `retime.pingPong` (easing, holds, motion path handles), on a subset
of layers and a range, without making the project longer.

- Core: `retime.reverseRange(p, ids, from, to)`, sharing its mirroring with `pingPong`
  (factor out `mirrorKeys`). Keys at the edges are split first (`retime.splitNodeAt`), so what's
  outside the range is unchanged.
- On a physical layer: first *Make editable* (the generator would overwrite the keys), with a
  toast saying so. One undo step for both.

---

## 6. Go home (a spring per piece)

A body setting: **Go home** (strength, 0 = off) with **from** (a time). From that moment, each
piece is pulled by a spring towards its pose at the physics start (position and angle), with
critical damping by default (**Wobbly ↔ Settles straight**).

- Feels different from Backwards: springy, not rewound; bounces and hits on the way are real.
- Burst at 0 s + Go home from 0.8 s = explode, hang, snap back. Together with *Heartbeat*: a
  breathing cluster.
- In the engine: a force `k·(home − x) − c·v` and torque `k·(θhome − θ) − c·ω` each step. It
  needs no new pose data (the home pose is the pose at the body's start, already read).
- *Hits other layers* stays as set: pieces may push each other on the way home, so the last
  moment may not land exactly on the drawing. Option: from 0.2 s before *Ends at*, blend the
  last samples to the home pose (open question §9).

---

## 7. Engine changes (`core/physics/`)

- `backend.ts`: `PhysicsWorld.applyForce(i, f: Vec, torque?: number)` (cleared after each step,
  as Box2D does) and `applyImpulse(i, j: Vec)`; `centre(i): Vec` (centre of mass on the
  artboard). `planckBackend.ts` implements them in px with `PX_PER_M`.
- `simulate.ts`: before each `world.step`, for each force point that acts at that step, read its
  position at `t` (from the draw list's transform of the empty group, as bodies read their
  keyed poses), then for each affected **dynamic** body in reach apply the force or the kick.
  Kinematic bodies (before their start, *Never*) are not pushed. A kick wakes a sleeping body
  (*when hit* bodies also wake when a force reaches them).
- A *Once* kick with `spread` is applied to each body at its own step (distance / spread), found
  from the body's position at that step.
- `generator.ts` `cacheKey`: add each force point node with its parents' motion (as for bodies).
- Performance: one pass over bodies per force point per step; 20 bodies × 3 points × 2400 steps
  is ~150k distance checks, small next to Box2D's own step. Measure with the existing timings in
  physics.md.

---

## 8. Editor and UI

- **Add force point**: canvas right-click, Physics section button, Insert menu. New action
  `addForcePoint(at)` in `state/physics.ts` (one undo step; ensures physics is loaded).
- **Properties → Force point** section (ids `fp-*`) when one is selected: Kind (presets),
  Push / Pull, Strength, Reach, Fade, Swirl, When (+ times), Spreads at, Affects.
- **Canvas** (`PhysicsOverlay.tsx`): the target, the Reach ring (drag to resize, Shift snaps
  to 10 px), swirl arrows, faint when *When* doesn't include the playhead. The dots of each
  body's path (already drawn) show the effect straight away.
- **Timeline**: the force point's row shows its *When* as a bar (drag the ends to change
  `from` / `to`; a tick for *Once* and for each pulse).
- **Backwards** checkbox under *Ends at* (`#ph-backwards`); **Play backwards** in Timing.
- **Go home** under the body's settings, below *Air drag*.
- Tooltips say what the extremes look like ("Swirl: 0 straight in or out, 1 round and round").

---

## 9. Open questions (all proposals agreed with the owner, 2026-11-29)

| Question | Proposal (agreed) |
|---|---|
| Should **Weight** make heavy pieces fly less from a kick? | No by default (the same speed for every piece looks like a burst); a later *Heavier moves less* switch |
| **Keyed Strength** (animate a force's strength over time)? | Not in v1: *When* covers most needs, and reading a track inside the simulation is a new link between keys and physics. Revisit after Phase 3 |
| Backwards with a body that starts later than 0 s | v1: allow it and warn about the jump. Later: an option to hold the scattered pose from 0 s |
| Go home landing exactly on the drawing | Blend the last 0.2 s to the home pose (a small visible snap), or not; try both on an example |
| Force areas (wind in one direction, a box or a band) | Later: a second force role on an empty group with a size |
| Force points in FoxPack | Nothing needed (keys), but check the examples on the parity page |
| Hide force points from the Layers panel? | No: they are layers (visible, renameable, can be locked) |

---

## 10. Phases

| Phase | Builds | Done when |
|---|---|---|
| **1. Force point** ✅ built | Empty-group role, Push / Pull, Strength, Reach, Fade, *Once* and *steady*, Affects, canvas ring, Properties section, presets Burst / Gather / Magnet / Blower; example 28 | Burst and Gather examples look right; tests below pass |
| **2. Backwards** ✅ built | World *Backwards* (mirrored bake, warnings), *Play backwards* in Timing (`reverseRange`, shared with Ping-pong); example 29 | An "assemble" example: pieces fly in and land exactly on the drawing (keys equal the drawn pose at *Ends at*) |
| **3. More forces** ✅ built | Swirl, *Pulse*, *Spreads at*, presets Shockwave / Black hole / Orbit / Heartbeat / Bulldozer, timeline bar; examples 30, 31 | Examples for swirl and shockwave |
| **4. Go home** ✅ built | Spring per body, Wobbly ↔ Settles straight, Lands exactly; settings for every selected layer; example 32 | Explode, hang, snap back in one run |

Each phase: update [physics.md](../physics.md), README (Physics paragraph, examples table), the
physics lesson (a step for force points in Phase 1; a tip for Backwards in Phase 2), and add
examples (`makePhysicsShowcases.ts`, next free numbers) to the FoxPack parity list.

### Tests (`src/core/physics/physics.test.ts`, `retime.test.ts`)

- A Push *Once* in Space moves a body away from the point at the kick's speed; one outside
  Reach doesn't move.
- A steady Pull brings two bodies of different weight to the point at the same time.
- Swirl 1 with no Pull keeps a body at about the same distance from the point.
- *Spreads at*: the far body starts later by distance / spread (within one step).
- Same keys every run with force points.
- Backwards: the keys at *Ends at* equal the body's pose at the start; the first ones equal the
  forward run's end; user keys before the start are unchanged.
- `reverseRange`: keys outside the range are unchanged; easing mirrored as in `pingPong`;
  reversing twice gives the original keys.
- Go home: a kicked body ends within 1 px and 1° of its home pose with *Settles straight*.
- A hidden force point does nothing; moving a force point changes the `cacheKey`.
