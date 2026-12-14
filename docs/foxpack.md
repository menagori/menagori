# FoxPack

> **Behind a feature flag, not shipped.** `src/features.ts` `FOXPACK` (env `VITE_FOXPACK=1`; `npm run dev:foxpack`, `npm run build:foxpack`). Off: `vite.config.ts` doesn't build FoxPack's pages, and menagori's FoxPack-only UI (Use in FoxPack, Properties → Heights, Point select's Height, the lesson step about heights) is left out of the bundle. The parity page needs it on.

The scene editor at `/foxpack/`: menagori projects become assets in a scene, filmed by a camera,
rendered with WebGL to video. Update this file when FoxPack's model, UI, renderer, effects,
sound, particles or bundles change. (Index: [CLAUDE.md](../CLAUDE.md).)

**Target:** turn menagori animations into short videos (intros, explainers, loops) with camera
moves, parallax depth, shots, lighting, picture effects, particles and sound, without leaving
the browser, and render them to MP4 / WebM quickly.

## Model (`core/scene.ts`)

- `Scene`: size, fps, duration, background, optional `step` (choppy motion), `camera`,
  `instances`, `shots`, `look`, `effects`, `sounds`.
- `Instance`: an asset (library project id) playing one clip or the whole animation from
  `start`, at `speed`, looping or holding, at a `depth` (1 = main plane, above 1 behind it, below
  1, zero and negative in front; far ones are drawn first), with placement `base` / `tracks` (x, y, scale, rotation, opacity), optional `step`,
  `particles`.
- Scene list (`sceneList`, `listOrder`): instances front first (nearer depth first; at one
  depth the later in `instances`, drawn later, first). `moveInList(scene, dragged, target,
  'above' | 'below' | 'into')`: an instance takes the depth (and group) of the row it lands next
  to and its array place; a group shifts all its depths by one amount. `InstanceGroup`
  (`scene.groups`, `Instance.group`): a folder that hides, locks, folds and moves together;
  drawing order still follows depth (a group can span depths). `instanceShown` (no hidden
  instance or group) gates drawing and depth; `instanceLocked` gates picking in the preview.
  `groupInstances`, `ungroup`, `pruneGroups` (empty groups go).
- `Camera`: x, y, zoom, rotation with keyframes; optional `follow` (`CameraFollow`): an
  instance, which axes (the picture's), a free zone (% of the picture) and a catch-up time.
  `cameraNow(scene, cam, t)` gives the values at t with the follow applied; always use it, not
  the raw keys (`cameraAt`). `Shot`: a stretch of scene time filmed by its own camera, starting
  with a cut or a dip through the background.
- Parallax: a layer follows the camera's move and zoom by `parallaxAt(scene, depth)`: natural is
  `parallax(depth)`, `1 / depth` behind the main plane and `2 − depth` in front (0 → 2, −1 → 3;
  the two meet smoothly at 1, so 0.5 moves 1.5×), scaled by `scene.parallax.strength` (0 = flat, 2 = twice as deep), or a depth's own
  amount in `scene.parallax.depths` (`setParallaxDepth`). The same entries can name a depth
  (`label`, `setDepthLabel`, `depthLabels`); an entry with neither is removed. `moveDepth` moves a
  depth's instances, amount and name together. Following uses the target's parallax, so
  a far instance is kept in the zone too.
- `Look`: fog (by depth), depth blur with focus, scene light for low-poly shading (`lightAt`,
  `foxpack/lighting.ts`, heights from [low-poly.md](low-poly.md)).
- Drawing: `sceneDrawList(scene, t, assets, camera, overview?)` and, with shots, `sequenceDrawList` turn a
  scene into the same draw list menagori uses; `assetFrame` caches each asset's draw list per
  moment (per asset object, so a reloaded asset starts fresh). With `overview` (a look point and
  zoom), each layer is placed as `camera` sees it (its parallax) and the camera's picture is then
  shown at its frame on the main plane: the frame holds exactly what the camera films, and the
  picture carries on around it.

### Follow (`cameraNow`)

- The path depends on where the camera was, so it is worked out frame by frame from 0
  (`followAtFrame`), starting with the target in the middle, and cached per camera object with a
  signature of what it depends on (target placement keys, camera keys, fps, parallax). Times
  between frames blend the two frames, so preview, video and any single frame agree.
- Each frame: the target's offset from the look point, turned into the picture's axes and scaled
  by its depth's parallax and zoom, is clamped to the free zone; the overshoot moves the camera,
  eased by `1 − e^(−dt / lag)`. Axes not followed take the camera's own X / Y keys.

## Parts

| Area | Code | Notes |
|---|---|---|
| UI and store | `foxpack/main.tsx`, `foxpack/store.ts` | Own undo stack (`beginGesture` / `gestureOpen`), scenes in IndexedDB, assets reloaded on window focus and with "reload"; `?add=<id>` places an asset sent from menagori. Preview (`Preview`): Camera / Overview views (the overview keeps the camera's parallax; drag the frame to move the camera, its corners to zoom; followed axes don't move; a dashed box shows the follow's free zone, also through the camera while it is selected); click to select, drag to move, drag a corner handle to resize around the middle (one Scale, so the shape is kept; keys at the playhead when Scale is keyed; no handles on particle emitters). Effects panel: only slider values (0 / 1 sliders are checkboxes); a custom effect's code and slider setup open in `CodeWindow`, a floating, movable, resizable window that leaves the picture in view (Esc closes it, applying the code first) |
| Sidebar | `Sidebar`, `SceneList`, `GroupPanel` in `foxpack/main.tsx`; store `picked`, `groupPicked`, `ungroupSelected`, `findGroup` | "In the scene" and "Assets" fold (remembered in localStorage, `useFold`). The list: drag rows (HTML drag and drop) above / below others or onto a group's middle; ⌘ / Shift-click picks several, Group (⌘G) / Ungroup (⇧⌘G); eye and lock on every row. A selected group outlines its members in the preview and a drag on any member moves all unlocked ones; ⌫ removes the group with its instances |
| Camera, parallax panels | `CameraPanel` (keys, Follow section), `ParallaxPanel` (sidebar "Parallax") in `foxpack/main.tsx` | Follow: pick an instance, axes, free zone W / H %, Catch up (s); Look X / Y turn read-only on followed axes. Parallax: Strength, then one row per depth in use or named (nearest first): edit the depth (`moveDepth`), its name, "Moves %" slider and field (auto until set; Reset goes back); "+ Add a depth" makes a named empty one. Names show in the left list and the timeline's row tips; an instance's Layer picks a named depth (`LayerPick`) |
| Timeline keys | `Tracks` / `KeyTools` in `foxpack/main.tsx`; store `selectedKeys`, `copySelectedKeys`, `pasteKeysAtPlayhead`, `deleteSelectedKeys`, `moveKeysFrom`; core `copySceneKeys`, `pasteSceneKeys`, `deleteKeysAtTimes`, `moveKeyTimesFrom` | Rows: the camera in use, Look and Effects (only while something there has keys; the Effects row stands for every effect), each instance, sounds. ▸ on a row lists each keyed value on its own row (with its value at the playhead); rows start closed. A row's dot is every key of that row at one time; a value row's dot is that one value's key. Owners: `'camera'`, `'look'`, `'fx:<effect id>'`, an instance id (`keyOwner`, `keyOwners`; `ownerSelection` gives the panel to show). The selection is `{ owner, time, prop? }` (`prop`: just that value); core key functions take a `KeyPick` (times, or a test of property and time). Click selects (Shift adds), drag moves the selection together (clamped to the scene), ⌘C / ⌘X / ⌘V (at the playhead) / ⌘A, ⌫ deletes keys before it removes an instance, Esc drops the selection first. Keys copied from one row paste onto the selected row (props it lacks are skipped), from several rows back onto their own. Easing applies to the selection when there is one. Undo / redo drop selected keys that no longer exist |
| WebGL renderer | `foxpack/gl/renderer.ts`, `core/drawGeometry.ts`, `core/flatten.ts` | Stencil-then-cover fills (nonzero), stroke triangles, offscreen buffers for group opacity / echoes / masks, 4× MSAA, sRGB premultiplied blending, text via 2D canvas textures; batches convex fills and opaque strokes; triangle cache per draw item |
| Picture effects | `foxpack/effects.ts` | GLSL passes over the finished picture in order: colour grade, vignette, film grain, bloom, colour fringe, pixelate, and custom GLSL (`code`, `customParams`). Custom examples to start from: `CUSTOM_EXAMPLES` (Add → "Custom example: …", type `custom:<id>`; the code is copied into the scene): *Depth haze and ink lines*, *Drop shadows between depths* (from each pixel, walks back towards the light and finds a nearer layer whose shadow, shifted by depth gap × Length, lands there; 32 steps × 8 spread walks = 256 depth reads per pixel). **Depth:** `depth(uv)` returns the instance depth at a pixel (negative = in front; `isBackground(uv)` where nothing is), with `u_depthNear` / `u_depthFar`; see below |
| Particles | `core/particles.ts` | Deterministic: particle n is born at a known time with values from (seed, n), so any frame draws on its own |
| Sound | `core/sound.ts`, `foxpack/audio.ts` | Clips with trim, volume, fades; follow the edit or the scene; Web Audio preview and offline mix; AAC / Opus muxed into MP4 / WebM |
| Video render | `foxpack/renderVideo.ts`, `ui/videoEncode.ts` | Each frame drawn on its own canvas, supersampled, encoded with WebCodecs |
| Bundles | `core/bundle.ts` | `.foxpack` = scene + assets + media (base64); importing never overwrites: changed assets come in as copies |
| Parity page | `foxpack/dev/parity.ts` (`/foxpack/parity.html`) | Draws every example with WebGL and as SVG and reports differing pixels; run it after renderer or draw-list changes, and add new examples to its list |

## Depth in effects

- An effect that calls `depth(` or `isBackground(` (outside comments; `usesDepth`) makes the
  renderer build a depth picture that frame; otherwise nothing extra runs.
- `depth(uv)` is any real depth (negative = in front); where no instance is it returns `NO_DEPTH`
  (1e4, i.e. very far), and `isBackground(uv)` is true.
- `sceneDepths(scene)` (core) gives each visible instance's camera layer id (`cam-<id>`) and
  depth; preview and video pass it as `RenderOptions.depths`. The renderer finds those layers
  wherever they are in the list (inside fog, focus blur or a shot's dip), draws each offscreen,
  blends it in, and stamps its depth where it covers more than half a pixel (`STAMP_FS`, no
  blending: far first, nearest wins, edges never mix two depths).
- Storage: `u = (1 + d / (1 + |d|)) / 2` in 16 bits (`depthCode` / `depthDecode`) (red high byte, green low byte, alpha = something there),
  in an RGBA8 texture at the working size (read with `texelFetch`, so supersampled renders work).
- Cost: one offscreen layer per instance while an effect reads depth.
- Limits: one depth per pixel (a see-through near layer hides the depth behind it); an asset is
  flat (no depth inside it); a layer under 50 % opacity writes no depth. The parity page draws
  no effects, so it is unaffected.

## Keep true

- Anything menagori draws must look the same in FoxPack: new draw-item kinds or paint need
  renderer support, checked on the parity page (a few edge pixels always differ).
- Per-frame menagori features (pouch skins, smears) run inside FoxPack too, once per instance and
  echo: they must be cached (see [rendering-and-export.md](rendering-and-export.md)).
- Colour fields use menagori's colour picker (`ui/ColorPicker.tsx`, through `FpColor` in
  `foxpack/main.tsx`: a drag is one undo step), never the browser's `<input type="color">`.
  Popups use `ui/fitOnScreen.ts` so they stay inside the window (see [editor-ui.md](editor-ui.md)).
- Drop shadows (`drawShadow`) and blend modes (`blendLayer`, reading the backdrop from the target's resolve) are menagori layer features drawn by the renderer; check them on the parity page (example 26).
