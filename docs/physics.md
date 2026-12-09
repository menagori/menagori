# Physics

Layers that fall, bounce, slide, roll, tip over and stack, written as ordinary keyframes. Update
this file when the physics settings, engine, simulation, baking or its UI change.
(Index: [CLAUDE.md](../CLAUDE.md). Plan and decisions: [plans/physics-and-ik.md](plans/physics-and-ik.md).)

**Target:** a non-animator gets believable throws, bounces and collisions from a few plain
settings. The result stays keyframes, so every export and FoxPack draw it, and it is made again
whenever a setting or the motion before it changes.

## Model

- **One physics world per project**: a generator (`core/generators.ts`, see
  [architecture](architecture.md#generators-coregeneratorsts)) of kind `'physics'`. Its
  `settings` are `PhysicsSettings` (`core/physics/settings.ts`): `gravity` (px/s²),
  `gravityAngle` (90 = down), `bodies: BodySettings[]`, `forces: ForceSettings[]` (force points,
  see below). `from` = the earliest start, `to` =
  *Ends at*. `physicsOf(project)`, `bodyOf(g, id)`, `physicsSettings(g)` (fills defaults).
- **Physical layers** are the ones in `bodies`. Only they collide: with each other (unless
  *Hits other layers* is off) and with **solid guides** (`Guide.solid`, with `bounciness`
  default 0 and `friction` default 0.6). No other layer is in the world.
- `BodySettings`: `start` ('time' at `at`, 'hit', or 'never': an obstacle), `force` (px/s) and `direction` (degrees,
  −90 = up), `spin` (turns/s), `bounciness`, `friction`, `weight` (density), `airDrag`,
  `rest` (px/s), `squash`, `speedStretch`, `hitsOthers`, `fromMotion`, and Go home: `home`
  (0 = off … 1), `homeAt`, `homeWobble`, `homeExact` (see below).
- Output per body: `x`, `y`, `rotation` (+ `stretch`, `stretchAngle` when squash or speed
  stretch is on) are driven props. The user's keys before the start are kept, split exactly at
  the start (`retime.splitNodeAt`); from the start on the keys are the simulation's.

## Engine (`core/physics/`)

| File | What |
|---|---|
| `backend.ts` | `PhysicsBackend` / `PhysicsWorld`: what the simulation needs from an engine, in artboard units |
| `planckBackend.ts` | The one file that imports planck.js (Box2D 2.3 port, MIT, pinned 1.5.1). `PX_PER_M` = 50 px per metre. Friction mixes sqrt(a·b), bounciness max(a, b) (Box2D's rules: that is why guides default to 0). Polygons are inset by Box2D's skin (`polygonRadius`) so stacks touch on the artboard. Categories: guides / layers |
| `bodyShape.ts` | A layer's collision shape at a moment, from the draw list (what is seen): a lone round circle stays a circle; anything else is the convex hull (strokes included, text by its estimated box), simplified to 12 corners (`simplifyHull`) |
| `simulate.ts` | The run: 240 steps per second from 0 s to *Ends at*; applies the force points before each step; records each body's pivot pose every step from when physics takes it over, its events and impacts |
| `generator.ts` | Registers the generator: `writes`, a `cacheKey` (settings, solid guides, the bodies' and force points' subtrees and their parents' motion), `run` → keys (`bodyKeys`), squash (`squashAt`) |

Bodies in the simulation:

- **start 'time'**: kinematic before `at`, moved along its own keys (velocity set each step to
  reach the next keyed pose): it pushes others, nothing pushes it. At `at` it turns dynamic
  with its keys' speed and spin (*Start from its motion*) plus the throw.
- **start 'never'**: an obstacle (ramp, shelf, paddle, moving platform): kinematic the whole
  time, moved by its own keys. It is not driven: `writes` skips it, so its keys stay plain and
  editable. A layer that should only be scenery is simply not physical.
- **start 'hit'**: a dynamic body put to sleep where it is at 0 s. The world first finds the
  contacts there already are (`settle()`, a zero step), because Box2D wakes both bodies when a
  contact is made; after that only a real hit wakes it, and that moment is its start.
- **Coming to rest** is Box2D's island sleeping: a touching pile sleeps as a whole once all of it
  has been slower than the world's sleep speed for 0.5 s (so neighbours don't keep waking each
  other; forcing single bodies to sleep did exactly that, a jolt and keys every 0.25 s). The sleep
  speed is the slowest *Comes to rest* of the moving bodies (Box2D's setting is global per world,
  set before each step); turning: the larger of 2°/s and rest / 60 px. Falling asleep and waking
  are events.
- Body origin = the layer's pivot on the artboard, angle = its world angle, so the pose maps
  straight back through `rigSpace.toParentProps` (exact inside moving, scaled, stretched groups).

## Force points

A force point pushes physical layers away or pulls them in. It is an **empty group** listed in
`PhysicsSettings.forces` by its id (stored with the world, like bodies: undo, the `cacheKey` and
a deleted layer all work as for bodies; the node itself has no new field). The force acts at the
group's pivot on the artboard at each step (`worldPivot`), so keys, a motion path or a moving
parent move it. Empty groups draw nothing anywhere, so nothing else needed to change for
exports or FoxPack. Plan and later phases (Backwards, swirl, pulse, Go home):
[plans/force-points.md](plans/force-points.md).

`ForceSettings`: `kind` ('push' | 'pull'), `when` ('once': a kick at `at`; 'pulse': a kick
every `every` s from `at` while before `until`; 'steady': from `at` to `until`, shown as
*Steady*), `strength` (kicks: px/s of speed given; steady: px/s², like gravity), `reach` (px;
0 = everywhere), `fade` (0…1), `swirl` (−1…1), `spread` (px/s, kicks only; 0 = at once), `only`
(body ids; absent = all). Defaults: `defaultForce` = the *Burst* preset. `kickTimes(f, end)`
lists a force's kicks.

- **Kicks are waves** (`simulate.ts`): each kick starts a wave from where the point is at its
  moment; the wave reaches a layer once `spread × (t − kick)` is as far as the layer is now
  (every layer at once when spread is 0), and kicks each layer once, from the wave's centre.
  A layer it reaches while kinematic (or an obstacle, or out of reach) is passed over for good.
- **Swirl**: a kick is turned sideways by swirl × 90° (`forceDirection`; the tangent (−y, x) is
  clockwise on the artboard). A steady force is different: the pull or push stays at full
  strength and a *vortex* steers each layer's speed round the point towards swirl × √(a·d)
  (the speed a circle needs at that distance, a = the force there), at `SWIRL_RATE` = 4 /s,
  capped at 2a. So swirl 1 with a pull circles (*Orbit*), less spirals in (*Black hole*), and
  nothing speeds up for ever (a plain sideways acceleration kept pumping speed in: pieces flew
  off). The pull's soft last 8 px (`NEAR`) is for steady pulls only.

- **Strength by distance** (`forceFactor`): 1 within reach at fade 0; with fade, a smoothstep
  down to `1 − fade` at the edge; 0 past reach. Not 1/d²: nothing near the point flies off at a
  huge speed. A pull also eases off within `NEAR` = 8 px of the point, so a piece settles on it
  instead of shaking across it.
- **Mass doesn't matter**: a steady force is an acceleration (`PhysicsWorld.accelerate`, force =
  mass × a, cleared after the step by Box2D) and a kick is a change of speed (`kick`, impulse =
  mass × dv), so light and heavy pieces move alike; Weight still counts in collisions.
- Direction: from the point to the body's **centre of mass** (`centre`), applied there, so a
  force alone never spins a piece.
- Only **dynamic** bodies feel it: a *time* body before its start (kinematic) and *Never*
  obstacles don't; a *when hit* body that is asleep is woken by it (that is its start). A
  hidden force point, one whose layer is gone and strength 0 do nothing.
- Presets (`FORCES`, the **Kind** menu `#fp-kind`): Burst, Shockwave, Heartbeat, Gather, Magnet,
  Black hole, Orbit, Blower, Bulldozer; `forcePresetOf` recognises one from the values
  (*Custom* otherwise; the pulse gap only counts for pulses, the spread only for kicks).
- Timeline: a force point's row has a bar for when it acts (`Bar.kind` 'force' in
  `Timeline.tsx`, a tick per kick); drag moves it, the edges set From and To (not for *Once*),
  snapped to frames, one undo step (`startForceDrag`).
- *Optimize* keeps force points (it removes other empty groups).

## Backwards

**Whole project → Backwards (come together)** (`PhysicsSettings.backwards`; the same box is in
the Force point section, `#ph-backwards` / `#fp-backwards`). The engine runs exactly as usual;
only the bake changes (`bodyKeys`): the physics window [w0, *Ends at*] is mirrored, a sample at
output time t shows the pose physics had at w0 + end − t, with its squash and stretch. w0 is
`physicsStart` (the earliest start of a moving layer; *when hit* ones count from 0 s) and is the
same for every layer, so hits still line up. Before its own start a layer holds the pose
physics took it over at (`poseAt` holds the first pose). Events mirror too. Keys before w0 stay
the layer's own; where the layer's own key at w0 differs from the first baked one, the own key
moves 1 ms earlier (`splice`: a jump).

So the layers end exactly where they were drawn, and a burst becomes pieces that fly in and
assemble. Hints under the box (`BackwardsField`): with gravity (pieces leap off the floor; *Use
Space*), when w0 > 0 (the jump), and when layers are still moving at the start (read from the
shown motion: they start in mid-flight). Air drag played backwards speeds pieces up into place.
The throw arrow is drawn where the layer was drawn (at the end when backwards).

A *when hit* layer starts at the step it wakes in, from its pose before that step (exactly
where it waited; it used to start one step later, already moved by up to a few px, which a
backwards run ends on).

## Go home

A spring per layer (`simulate.ts` `goHome`, before each step from `homeAt` on, dynamic layers
that have started): towards the pose physics took it over at (`BodyRun.origin`, `angle0`: the
pivot and turn), as an acceleration `ω²·(home − x) − 2ζω·v` (`accelerate`) and a turning one the
same way (`spinUp`, torque = inertia × α), so weight doesn't matter. `homeSpring`: ω = 2 + 18 ×
`home` rad/s (0.5 settles in about half a second), ζ = 1 − 0.85 × `homeWobble` (0: critically
damped, no overshoot). Gravity is cancelled for it then, so it rests exactly on its place, not
g/ω² below. The turn goes to the nearest matching angle (`unwrapNear`): a piece that spun twice
doesn't unwind. *Hits other layers* stays as set, so pieces may jostle on the way;
**Lands exactly** (`homeExact`, default on; `landHome` in `generator.ts`) eases the baked pose
onto its place over the last `HOME_EASE` = 0.25 s before *Ends at* (smoothstep; in the run's
own time, so it works backwards too). UI under the body's settings (`#ph-home-on`, `ph-home-*`).

The Physics section changes **every selected physical layer** at once (`setBody` takes several
ids; a note says how many). With several layers selected, Properties shows it too
(`MultiPhysics`: the settings of the first physical layer, or *Make physical* for them all).

## Baking

Samples at every frame from the start, plus every event (start, waking, rest, and hits that
change the speed by at least `SHARP_HIT` = 40 px/s) and the end. Smaller knocks are not cut at:
the fitting still keeps every frame within the closeness, and cutting at each contact of a
settling pile tripled the keys. Samples are interpolated between steps; `bake.samplesToKeys`
cuts at events and fits each piece
(`keyReduce`): a free flight is one cubic, so about one key per bounce per axis. Rotation is
unwrapped. Key ids: `gen-<generator>-<layer>-<prop>-<n>`.

**Squash** (visual only; collisions don't see it; below `MIN_SQUASH` = 0.02 nothing is
written): each impact (`dv` = impulse / mass) squashes
along the contact normal by `squash × min(1, dv / 800)` (at most 0.8), springing back
critically damped (`(1 + 25τ)·e^(−25τ)`, ~0.2 s; once it is under `STRETCH_TAIL` = 0.002 it
is exactly 0, as is a speed stretch that small: the spring's tail would otherwise leave keys
like 0.0001 that change nothing and sit at the edge of Optimize's and the renderers'
tolerances); the pivot moves towards the surface by as
much as the squash lifts the touching side (`support`), so it keeps touching. *Stretch with
speed* stretches along the velocity by `speedStretch × speed / 1000` (≤ 1.5) when that is
bigger. The axis is written in the parent's coordinates and unwrapped by half turns.

## Presets (`core/physics/presets.ts`)

`MATERIALS` (set bounciness, friction, weight, air drag, squash, stretch with speed; `plain` is
exactly `defaultBody`, so a new layer shows a preset, not *Custom*) and `WORLDS` (gravity and its
direction). A preset only writes ordinary settings: `materialOf` / `worldOf` recognise one from
the values (no stored preset id), so any hand change shows *Custom* and undo brings the name
back. Without gravity, every direction is *Space*. UI: the **Material** menu under Starts
(`#ph-material`) and **World** under Whole project (`#ph-world`); the lesson's material step
targets `#ph-material`.

## Editor (`state/physics.ts`, UI)

- **Shared edits** (`core/physics/edit.ts`, pure): `worldOf` (made when missing, running to the
  animation's end), `addBodies` (outermost only, optional floor), `addFloorTo` / `addWallsTo`,
  `canBeBody`, `isInside`, `save`. The editor's commands call them, and so do motion recipes'
  physics steps (`bodiesStep`: bodies with settings and a `BodyStagger` by top / bottom / middle /
  random over seconds; `forceStep`: a force point at the top level set to a preset; `worldStep`:
  only the settings it names, a floor or walls only when none of that kind is solid yet, `length`
  making the animation and *Ends at* that long). See [motion-scripts.md](motion-scripts.md) →
  Recipes.

- **Lazy engine**: `preloadPhysics()` (from `main.tsx`) imports `core/physics/generator` when
  the browser is idle; `ensurePhysics()` awaits it before the first *Make physical*. Until it is
  loaded the generator's kind is unknown, so its layers are *frozen* (shown as saved). The
  build puts planck in its own chunk (`generator-*.js`, ~51 KB gzipped).
- Actions: `makePhysical(ids)` (at the playhead; outermost layers only, never empty groups; adds
  a floor when no guide is solid, with a toast), `removePhysical`, `setBody`, `setWorld` (gravity, *Ends at*),
  `makeBodyEditable` (the shown result becomes its keys), `joinCopies` (duplicate: the copy
  joins with the original's settings and own keys; a copied force point pushes too), `addFloor`,
  `addWalls`, `setGuidePhysics`, `addForcePoint(at?)` (an empty group named *Force point* at
  `at`, else the middle of the selection, else of the artboard, inside the entered group; the
  selected layers become physical without adding a floor; one undo step), `setForce`,
  `removeForce` (an ordinary empty group again). The world is removed once it has neither
  bodies nor forces. `setPosition` (`state/actions.ts`) moves a layer's x and y in one edit (one
  physics run per drag move).
- UI: Properties → **Physics** (`PhysicsSection` in `PropertiesPanel.tsx`; ids `ph-*`),
  canvas `PhysicsOverlay.tsx` (dots per frame, start ring, throw arrow: tip drag sets Force and
  Direction, `ARROW` = 0.2 px per px/s, one undo step), solid guides in `CanvasAids.tsx`
  (thick dashed, visible with rulers off, right-click toggles), right-click menu
  (*Make physical* / *Remove physics*), the timeline's **Physics** bar on each body row.
- Force points: Properties → **Force point** (`ForceSection`, `data-sec="force"`, ids `fp-*`; When is Once / Pulse / Steady;
  the Physics and Pouch sections are hidden for a force point), **Add force point** in the
  Physics section and the right-click menu (*Add force point here* on empty canvas: at the
  click), `ForceOverlay` in `PhysicsOverlay.tsx` (a target per force point, arrows out or in,
  the reach ring; the arrows point the way a kick goes there, swirl included; click selects, drag moves (Shift: straight), the ring's handle sets Reach;
  faint once the force is over at the playhead), a target icon in Layers.
- Lesson `physics` (after `pouch`; an optional *Add force point* step), tip on the first physical layer.

## Examples (`src/showcases/makePhysicsShowcases.ts`, `npm run showcases:physics`)

Generated with the real generator (layers + settings, baked as the editor would), all on the
FoxPack parity page. Animated SVG sizes as of writing:

| Example | Shows | SVG |
|---|---|---|
| 16 crates | thrown heavy ball, a pile waiting for the hit, squash, a later drop | 31 KB |
| 17 bouncing balls | bounciness side by side, squash, jelly + stretch with speed | 15 KB |
| 18 dominoes | a ramp and its post as obstacles (*Never*), a chain of *when hit* | 30 KB |
| 19 pool break | no gravity, four cushion guides with their own bounce, air drag as cloth | 27 KB |
| 20 throw from the hand | a rigged arm swings; the ball lets go mid-swing (*Start from its motion*) | 28 KB |
| 21 falling shapes | 18 outlines, a fixed shelf and a spinning paddle (an animated obstacle), stars as hulls | 93 KB |
| 28 force points | a tiled badge (one group) bursts from a force point in space, bounces off four guides, then a Gather point pulls the tiles into a heap | 77 KB |
| 29 come together | a heart of 39 dots: a Burst at 0 s with Backwards on, so the dots fly in from all over and land on the heart at 2 s (physics ends there), then hold | 87 KB |
| 30 shockwave | 91 dots; a kick spreading at 500 px/s from the middle, softer further out | 235 KB |
| 32 go home | "HI" in 26 tiles: a Burst under it at 0.3 s, Earth gravity drops them in a heap, from 1.5 s every tile goes home (speed 45 %, wobble 35 %, a little squash on landing) | 143 KB |
| 31 black hole | 30 pieces of confetti round a pull with 80 % swirl: they spiral into a turning heap (dark background) | 107 KB |

Choreography is found by looking: render a contact sheet of frames (paused `staticSvg` at
12 moments) after changing a scene; small changes in throw or positions change everything.

## Performance

Measured (planck, 10 s at 240 Hz, everything piling up): 1 body 3 ms, 20 bodies 45 ms, 50
bodies 176 ms, 200 bodies 0.7 s. The run happens inside `edit()` (one undo step with the
change); results are cached by `cacheKey`, so edits that don't touch physics cost nothing.
Arrow drags re-run it on every move; fine for typical scenes (≤ 20 bodies).

**Big worlds run in a Web Worker** (`state/physicsWorker.ts`, `physicsWorker.worker.ts`): a world
whose estimated run (`physicsCost`: seconds / 10 × (2n + 0.015 n²) ms for n bodies, from the
numbers above) is over `PHYSICS_INLINE_MS` (30) is sent to the worker once the editor has set a
requester (`setPhysicsRequester`, when the engine loads). Meanwhile `run` gives the last result
it has (never the bare keys once it has one); its `cacheKey` ends in `#waiting<n>` so the runner
calls it again when an answer comes (`putPhysicsResult`, a few inputs kept, then
`refreshGenerators`: no undo step). One run at a time, only the newest waiting input kept (an
arrow drag sends many). A project opened, or undo / redo, takes its written keys as the result
for its inputs (the generator's `seed`, via `seedGenerators`), so it doesn't run again until
something changes. Exports wait for a run under way (`physicsSettled`). Without a requester
(tests, showcases, Node) everything runs inline. Not done: drawing paths while a drag waits for
the worker (the last result shows instead).

## Things to keep true

- Only physical layers and solid guides collide; nothing else is ever put in the world.
- The same inputs give the same keys (fixed step, fixed body order, no randomness).
- Keys before a body's start are the user's own, exactly; turning physics off or removing it
  gives them back (generators).
- Force points: tests in `src/core/physics/forces.test.ts` (fade curve, a kick's speed and
  direction, out of reach, a group's pieces flying apart, light and heavy pulled alike, steady
  start and end, a moving point, *only these*, hidden, waking *when hit*, not pushing kinematic
  bodies or obstacles, same keys every run, presets, Optimize keeps them; backwards: lands on
  the drawing and starts where the forward run ends, the shared window and own keys before it,
  a *when hit* layer ending exactly where it waited; swirl's direction, Black hole spiralling
  in and Orbit circling, pulse kicks, a kick spreading out; go home with and without gravity,
  back to the same turn, wobble overshooting, lands exactly).
- Backwards writes the same run mirrored: it never changes what the engine does.
- Tests: `src/core/physics/physics.test.ts` (obstacles keep their keys and push, bounce height ≈ bounciness² · drop, rest on the
  floor, ≤ ~4 keys per bounce, same keys every run, a box toppling flat, a stack of five
  standing, *when hit*, *hits other layers* off, hand-over from a hand-made throw, squash
  touching the floor and springing back, a body inside a moving group).
