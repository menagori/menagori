# FoxPack

The scene editor at `/foxpack/`: Keyfox projects become assets in a scene, filmed by a camera,
rendered with WebGL to video. Update this file when FoxPack's model, UI, renderer, effects,
sound, particles or bundles change. (Index: [CLAUDE.md](../CLAUDE.md).)

**Target:** turn Keyfox animations into short videos (intros, explainers, loops) with camera
moves, parallax depth, shots, lighting, picture effects, particles and sound, without leaving
the browser, and render them to MP4 / WebM quickly.

## Model (`core/scene.ts`)

- `Scene`: size, fps, duration, background, optional `step` (choppy motion), `camera`,
  `instances`, `shots`, `look`, `effects`, `sounds`.
- `Instance`: an asset (library project id) playing one clip or the whole animation from
  `start`, at `speed`, looping or holding, at a `depth` (parallax: further away moves and zooms
  less), with placement `base` / `tracks` (x, y, scale, rotation, opacity), optional `step`,
  `particles`.
- `Camera`: x, y, zoom, rotation with keyframes. `Shot`: a stretch of scene time filmed by its
  own camera, starting with a cut or a dip through the background.
- `Look`: fog (by depth), depth blur with focus, scene light for low-poly shading (`lightAt`,
  `foxpack/lighting.ts`, heights from [low-poly.md](low-poly.md)).
- Drawing: `sceneDrawList(scene, t, assets, camera)` and, with shots, `sequenceDrawList` turn a
  scene into the same draw list Keyfox uses; `assetFrame` caches each asset's draw list per
  moment (per asset object, so a reloaded asset starts fresh).

## Parts

| Area | Code | Notes |
|---|---|---|
| UI and store | `foxpack/main.tsx`, `foxpack/store.ts` | Own undo stack (`beginGesture` / `gestureOpen`), scenes in IndexedDB, assets reloaded on window focus and with "reload"; `?add=<id>` places an asset sent from Keyfox |
| WebGL renderer | `foxpack/gl/renderer.ts`, `core/drawGeometry.ts`, `core/flatten.ts` | Stencil-then-cover fills (nonzero), stroke triangles, offscreen buffers for group opacity / echoes / masks, 4× MSAA, sRGB premultiplied blending, text via 2D canvas textures; batches convex fills and opaque strokes; triangle cache per draw item |
| Picture effects | `foxpack/effects.ts` | GLSL passes over the finished picture in order: colour grade, vignette, film grain, bloom, colour fringe, pixelate, and custom GLSL (`code`, `customParams`) |
| Particles | `core/particles.ts` | Deterministic: particle n is born at a known time with values from (seed, n), so any frame draws on its own |
| Sound | `core/sound.ts`, `foxpack/audio.ts` | Clips with trim, volume, fades; follow the edit or the scene; Web Audio preview and offline mix; AAC / Opus muxed into MP4 / WebM |
| Video render | `foxpack/renderVideo.ts`, `ui/videoEncode.ts` | Each frame drawn on its own canvas, supersampled, encoded with WebCodecs |
| Bundles | `core/bundle.ts` | `.foxpack` = scene + assets + media (base64); importing never overwrites: changed assets come in as copies |
| Parity page | `foxpack/dev/parity.ts` (`/foxpack/parity.html`) | Draws every example with WebGL and as SVG and reports differing pixels; run it after renderer or draw-list changes, and add new examples to its list |

## Keep true

- Anything Keyfox draws must look the same in FoxPack: new draw-item kinds or paint need
  renderer support, checked on the parity page (a few edge pixels always differ).
- Per-frame Keyfox features (pouch skins, smears) run inside FoxPack too, once per instance and
  echo: they must be cached (see [rendering-and-export.md](rendering-and-export.md)).
