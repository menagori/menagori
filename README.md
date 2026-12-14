# menagori

**A vectory factory.** menagori is a free, open-source vector drawing and animation tool that
runs in your browser. It is small and opinionated, and you can shape most of it to the way you work.

**Try it:** https://menagori.github.io/menagori/ (no account, no install; your work stays in your browser)

## Goals

- **Small and friendly.** Plain words instead of jargon, safe defaults, and everything can be
  undone. It's made for people who want to draw and animate without learning a pro animation suite.
- **Opinionated.** One clear way to do each thing. Every animation is ordinary keyframes, so
  everything stays editable and every export looks the same.
- **Highly customizable.** Choose which tools and panels each view shows, give your favourite
  scripts their own toolbar buttons, record your own recipes and write your own scripts.
- **Free and open.** MIT licensed and runs entirely in the browser, with no backend.

## What makes it different: polish and motion scripts

Most editors give you tools to make things. menagori also gives you **scripts to fix and finish
them**, the way a code formatter tidies code:

- **Polish scripts (Q)** work on drawings. Lasso part of a sketch, the selection or the whole
  drawing, then pick a script: close corners that stop short, join ends, remove doubled lines,
  smooth, straighten, snap to angles, round corners, shatter or slice shapes, fill them with
  patterns, or get a drawing ready for a pen plotter or cutter.
- **Motion scripts (⇧Q)** work on animation. Lasso layers and a stretch of time in the timeline,
  then pick a script: smooth shaky motion, fix speed pops, add anticipation and overshoot, put
  moves on arcs, animate on twos, stagger, mirror, make a walk cycle or burst things apart.
  **Check** finds what usually looks wrong and offers a one-click fix.
- **Preview before you commit.** Hover a script to see what it would change, and each run is one
  undo step. Motion outside the time you picked stays exactly as it was.
- **Recipes** chain scripts, physics and questions (pick a point, drag a line) into one click:
  *Shatter & burst*, *Assemble*, *Crumble*, *Slice & slide*. Record your own, or make one from
  your History.
- **Write your own** in a few lines of JavaScript with built-in helpers. Scripts run in a
  sandbox, are shared as files, and only run once you've read them and pressed **Trust**. A motion
  script can **stay live**, so it re-runs whenever you edit the animation.

## Also inside

Pen, pencil, shapes, fill, text and a shape builder; a timeline with keyframes, one-click effects,
motion paths, a graph editor, morphing, masks, onion skin, rigging with IK, and physics. Built-in
hands-on lessons. Export to **small animated SVG** (pure CSS, plays even in an `<img>`), Lottie, MP4,
WebM, GIF, WebP, APNG, PNG, sprite sheets, and **plotter / cutter files** (SVG in mm, DXF).

The full list, with example projects, shortcuts and lessons, is in [docs/features.md](docs/features.md).

## Run it locally

You need [Node.js](https://nodejs.org) 20 or newer. Works best in Chrome or Edge.

```bash
npm install
npm run dev
```

Contributing or curious how it's built? Start with [CLAUDE.md](CLAUDE.md), a short map of the code
with one doc per area in [docs/](docs/).

## License

MIT

The stencil letters (Cutout text) are derived from Allerta Stencil, Copyright (c) 2010, Matt
McInerney, with Reserved Font Name Allerta, under the SIL Open Font License 1.1
(`scripts/fonts/OFL.txt`).
