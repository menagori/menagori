# menagori: guide for coding agents

Read this file first. It is a map, kept short on purpose: details live in `docs/`, one file per
area. **Open only the docs for the area you are working on.**

## What this repo is

Two browser apps built from one TypeScript + React code base (Vite, no backend):

| App | URL | Target |
|---|---|---|
| **menagori** | `/` (`index.html`, `src/main.tsx`) | A friendly, no-code animation editor for SVG. Users draw or import artwork, animate it with keyframes and one-click effects, and export small animated SVGs, Lottie, video, GIF, WebP, APNG, PNG and sprite sheets. Aimed at people who are not animators: plain words, safe defaults, everything undoable. |
| **FoxPack** | `/foxpack/` (`foxpack/index.html`, `src/foxpack/main.tsx`) | A scene editor for video. menagori projects become *assets*, placed as instances in a scene with a camera, parallax depth, shots, lighting, picture effects, particles and sound, then rendered with WebGL to MP4 / WebM. |

FoxPack reads menagori projects from the same browser library (IndexedDB). "Use in FoxPack" in
menagori sends the open project there.

**FoxPack is behind a feature flag and not shipped** (`src/features.ts`, `FOXPACK`): off by
default, menagori shows nothing of it (no *Use in FoxPack*, no Heights section or Height field, no
lesson step about heights) and the build leaves its pages and that code out. Turn it on with
`VITE_FOXPACK=1` (`npm run dev:foxpack`, `npm run build:foxpack`). New menagori UI that only
serves FoxPack goes behind `FOXPACK` too, written so the bundler drops it (`FOXPACK && …`).

## Commands

```bash
npm install
npm run dev         # menagori (Vite); FoxPack is off (feature flag)
npm run dev:foxpack # both apps, FoxPack at /foxpack/ (VITE_FOXPACK=1)
npm test            # unit tests: tsx --test src/core/*.test.ts src/foxpack/*.test.ts
npm run typecheck   # tsc --noEmit: must pass before every commit
npm run build       # typecheck + production build of menagori (what ships)
npm run build:foxpack # the same with FoxPack and its parity page
npm run showcases   # regenerates examples/01–09 from src/showcases/makeShowcases.ts
                    # (also showcases:physics → 16–21, showcases:polish → 22–23,
                    #  showcases:motion → 33, showcases:motion-scripts → 34,
                    #  showcases:constraints → 35, showcases:skin → 36,
                    #  showcases:recipes → public/recipe-previews/,
                    #  showcases:readme → docs/readme/, the README's gallery)
```

## Map of the code

| Path | What it holds | Doc |
|---|---|---|
| `src/core/` | Pure TypeScript: the project model, interpolation, effects, geometry, every renderer's draw list, SVG import/export, encoders, FoxPack's scene model. No React, no DOM (except where noted). Unit-tested. | [architecture](docs/architecture.md) |
| `src/state/` | The editor store (one state object, undo/redo, autosave), all editing actions, the project library (IndexedDB) | [architecture](docs/architecture.md) |
| `src/ui/` | menagori's React UI: canvas, tools and overlays, panels, timeline, export dialog, tablet mode | [editor UI](docs/editor-ui.md) |
| `src/learn/` | Built-in hands-on lessons and contextual tips | [lessons](docs/lessons.md) |
| `src/foxpack/` | FoxPack's UI, store, WebGL renderer (`gl/`), picture effects, lighting, sound, video render, parity dev page (`dev/`) | [FoxPack](docs/foxpack.md) |
| `src/showcases/` | Generator for example projects 01–09 | [testing](docs/testing.md) |
| `examples/` | Example `.menagori.json` projects (also used by tests and the parity page) | [testing](docs/testing.md) |

## Docs index (open what you need)

- [docs/features.md](docs/features.md): every feature as users see it, the example projects, shortcuts, lessons and roadmap (the README is only the short pitch).
- [docs/architecture.md](docs/architecture.md): data model (Project, SceneNode, tracks), store and undo, the shared draw path, library and autosave.
- [docs/rendering-and-export.md](docs/rendering-and-export.md): draw list vs editor SVG vs animated SVG; every export format; Optimize, suggestions and the visual check; quality and performance.
- [docs/editor-ui.md](docs/editor-ui.md): tools, canvas overlays, Properties sections, timeline and graph editor, tablet mode, shortcuts.
- [docs/animation-features.md](docs/animation-features.md): keyframes, easing, effects, motion paths, morphs and pins, masks, strokes and width tool, smears, clips, timing and loop tools, joints and rigging.
- [docs/polish.md](docs/polish.md): the Polish tool (Q) and polish scripts (lasso, selection or whole drawing; tidy-ups and plotter scripts), and the plot export wizard (plotter SVG / DXF).
- [docs/motion-scripts.md](docs/motion-scripts.md): the Motion tool (⇧Q): the time lasso in the timeline, motion scripts (14: tidy-ups, Anticipation, Overshoot, Arcs, On twos, Stagger, Mirror motion …), the menu and its preview, the rule that keeps motion outside the range as it was, custom motion scripts (sandbox, helpers, checked results), live scripts (a motion script kept on layers as a generator).
- [docs/plans/plotter.md](docs/plans/plotter.md): the plan for plotter scripts and the plot export (decisions, status).
- [docs/plans/motion-recipes.md](docs/plans/motion-recipes.md): the plan for motion recipes (Phase 6 of the motion plan, widened): recipes in the Motion menu whose steps can be motion scripts, polish scripts, physics (bodies, force points, world), select steps (steps hand on the layers they made) and ask steps (settings, a point, a line, layers), one undo step, a new Burst motion script and built-in Shatter and Slice for the ready-made *Shatter & burst*, *Assemble*, *Crumble* and *Slice & slide*, animated SVG preview pictures instead of a live preview, recording and *Make recipe* from History (phases, decisions, open questions).
- [docs/plans/compound-shapes-in-polish.md](docs/plans/compound-shapes-in-polish.md): the plan for polish scripts on shapes with several parts or holes (`geom.d`): `parts` on targets and results, scripts that opt in per ring (`'each'`) or whole (`'whole'`), holes by nonzero winding, write-back as path data, then patterns / plot scripts, custom scripts (`h.split`, `h.clip`, `h.pieces`) and Shatter v2 (phases, decisions, open questions).
- [docs/low-poly.md](docs/low-poly.md): the low-poly tool, meshes, parts, joint caps, bend, heights for lighting.
- [docs/plans/low-poly-connect.md](docs/plans/low-poly-connect.md): the plan for a Low-poly tool that doesn't guess: no automatic Delaunay, a Connect / Move switch, lines that join a point to a side (triangle) or cut across faces (knife), outlines as one shape (phases, decisions, status).
- [docs/shape-pouch.md](docs/shape-pouch.md): Shape Pouch: skin field, tension, reach and pinch-off, bridges, closing clamp, caches; its invariants and performance.
- [docs/foxpack.md](docs/foxpack.md): scenes, instances, camera and shots, look and lighting, effects, particles, sound, bundles, WebGL renderer, video render.
- [docs/lessons.md](docs/lessons.md): how lessons and tips work and when they must be updated.
- [docs/testing.md](docs/testing.md): unit tests, typecheck gate, examples, parity page, checking things in a browser.
- [docs/deploy.md](docs/deploy.md): GitHub Pages: every push to `main` is tested, built and published; runtime URLs to `public/` start from `BASE_URL`.
- [docs/rigging.md](docs/rigging.md): rigs as nested groups, bones and chains, the IK solver, the Pose tool (J), joint limits.
- [docs/physics.md](docs/physics.md): physical layers, solid guides, the planck.js engine, simulation and baking, squash, the editor UI.
- [docs/plans/physics-and-ik.md](docs/plans/physics-and-ik.md): the plan for Stretch, generators, physics, IK, constraints and rigging (phases, decisions, status).
- [docs/plans/force-points.md](docs/plans/force-points.md): the plan for force points (an empty group that pushes or pulls physical layers: burst, gather, swirl, shockwave), Backwards (physics played in reverse, so pieces assemble onto the drawing), Play backwards for any layers, and Go home springs (phases, open questions, status).
- [docs/plans/motion-pencil-and-scripts.md](docs/plans/motion-pencil-and-scripts.md): the plan for the Motion pencil (draw a path and the selected layers move along it at the speed you drew; holds, Speed ½×, Follow the leader) and the Motion tool with motion scripts (polish for animation: a time lasso, Smooth motion, Overshoot, Stagger, On twos …, Save as effect, a Motion check, recipes, custom scripts and generators) (phases, open questions).
- [docs/plans/fill-tool.md](docs/plans/fill-tool.md): the plan for the Fill tool (B, a paint bucket brush for vectors, like a colorize mask): a stroke (or a click) fills every area it touches as one shape that fits what its neighbours close off, Close gaps (lines that almost meet), Skip small bits (little shapes inside are filled over, not cut out), the artboard edge as a border, the tool's colour with the last used colours in its bar, the fill under its lines and in their group (phases, decisions).
- [docs/plans/essentials.md](docs/plans/essentials.md): the plan for everyday essentials (flip/turn buttons, ⌘A, select same, copy style, one-click combine, grow/shrink, gradients, text on canvas and on a path, eraser, mirror assistant, drawing area (lasso that limits the drawing tools), repeat, circle editor for arcs and rounded corners, blend/shadow/blur, slant) and where each goes in the UI.
- [docs/plans/workflow-and-history.md](docs/plans/workflow-and-history.md): the plan for paste in place, file drop and paste, the Erase and Style tools, polish groups, recipes and custom scripts, the History panel, project versions and pen buttons per tool in Settings (phases, decisions, status).
- [docs/plans/polish-menu-and-tools.md](docs/plans/polish-menu-and-tools.md): the plan for recently used polish scripts on top, collapsed groups in the Polish menu, and recipes or scripts as their own tools (up to 5) (phases, decisions, status).
- [docs/plans/svg-names-and-clean-export.md](docs/plans/svg-names-and-clean-export.md): the plan for layer names in the SVG (`id` + `data-name`, only names you gave, a developer switch for `#id` / `.class`), a Clean SVG export (no transforms, nothing unused) and Fit to content on the artboard (phases, decisions, open questions).
- [docs/plans/compound-paths.md](docs/plans/compound-paths.md): the plan for paths of several parts or holes (most imported SVGs): resize / turn / flip as a whole, the shape builder and combine on real curves with path-bool (pinned), Separate parts, and what is left (Erase, drawing area, point editing per part) (levels, decisions).
- [docs/plans/group-images.md](docs/plans/group-images.md): the plan for drawing big groups (50+ layers) as pictures until they are entered or edited, and everything outside an entered group as two pictures (why, rules, open questions on resize and snapping, steps).
- [docs/plans/draw-animate-polish-groups.md](docs/plans/draw-animate-polish-groups.md): the plan for still projects, Draw / Animate views, view settings, the polish lasso and its scripts, empty groups and Enter group (phases, decisions, status).

## Rules that matter everywhere

1. **One picture, many outputs.** `core/drawList.ts` is the single description of "the project at
   time t". Static SVG, PNG, GIF/WebP/APNG, video, Lottie, thumbnails and FoxPack's WebGL
   renderer all draw from it. The editor canvas (`ui/SceneSvg.tsx`) and the animated SVG export
   (`core/svgExport.ts`) are separate code paths. **A new visual feature must work in all three**
   (draw list, SceneSvg, animated SVG) and be checked in FoxPack (parity page). See
   [rendering-and-export](docs/rendering-and-export.md).
2. **Everything is keyframes.** Effects, loop tools, bends and morph helpers write ordinary
   keyframes, so they stay editable and every export handles them the same way.
3. **Core stays pure.** `src/core` takes data and returns data; UI and state call into it. New logic
   goes in core with tests where possible.
4. **Every change is undoable.** Edits go through `edit()` in `state/store.ts`; a drag calls
   `beginGesture()` once and then edits with `history: false`, so it is one undo step.
5. **Plain words in the UI.** Labels, tooltips, toasts and lesson text are short, friendly and
   free of jargon ("Let go", "Keep holes", not "detachment threshold"). Tooltips say what a
   setting does and what the extremes look like. Write shortcuts with ⌘ ⌥ ⇧ only: Windows and
   Linux show them as Ctrl / Alt / Shift by themselves (`ui/platformKeys.ts`, see
   [editor UI](docs/editor-ui.md)).
6. **Performance is a feature.** Projects should stay smooth with many layers. Anything computed
   per frame (pouch skins, smears, trails) must be cached and must not block the UI thread for
   long; exports slice heavy work with `await` breaks. Measure before and after.
7. **Typecheck and tests gate every commit**: `npm run typecheck` (rc 0) and `npm test`.

## Keep the docs current (required)

Docs are part of the change, not an afterthought:

- **When you change an area, update its doc in `docs/`** in the same commit: new files, renamed
  functions, changed behaviour, new invariants, gotchas you hit. If a doc says something the code
  no longer does, fix the doc.
- **When you add an area**, add a doc for it and link it from the index above. Keep this file
  short; put details in the area's doc.
- **User-visible changes also update**:
  - [docs/features.md](docs/features.md) (the feature list, shortcuts, examples table, lessons);
    `README.md` only when the pitch changes (it is kept short: what menagori is, its goals,
    what sets it apart),
  - **the lessons** in `src/learn/lessons.ts`: a changed feature must keep its lesson working
    (selectors, wording, `done` checks); a new feature gets a lesson or a step, and a tip if it
    is easy to miss. See [docs/lessons.md](docs/lessons.md).
  - an example in `examples/` when the feature is best shown by one (and the parity list in
    `src/foxpack/dev/parity.ts` if FoxPack must draw it).
