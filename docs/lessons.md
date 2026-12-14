# Lessons and tips (built-in tutorials)

menagori teaches itself with hands-on lessons (**Learn** in the logo menu) and contextual tips.
They run against the real editor, so **feature changes can silently break them**. Update this
file when the lesson system changes. (Index: [CLAUDE.md](../CLAUDE.md).)

## Where they live

- `src/learn/lessons.ts`: `LESSONS` (each `Lesson` has `id`, `title`, `summary`, `minutes`,
  `steps`, optional `next`) and `TIPS` (one-time offers of a lesson when the user first does
  something). Helpers: `allNodes`, `totalKeys`, `sharedPoint`, …
- A `Step` has `text` (**bold** supported; can be a function of the editor state), an optional
  `target` (CSS selector to highlight), `done(state, ctx)` (the lesson moves on by itself when it
  returns true; `ctx.start` / `ctx.lessonStart` hold the state when the step or lesson began),
  and `optional` (shows Skip). Steps without `done` show a Next button.
- `src/learn/learnStore.ts`: progress, the running lesson, offers; watches the editor store.
- `src/learn/LearnLayer.tsx`: the lesson card, highlights, tip toasts, and the first-run
  question (`WelcomeCard`: what would you like to make? picks a view preset, then *Your tools*,
  the tool showcase, then it offers basics).

Current lessons, in order: basics, transform, tweens, views, motion, effects, timeline, graph, pen,
pencil, fill, assistants, extend, area, polish, plotting, strokes, gradients, text, width, morph, masks, builder, align, groups, layout, export, tablet,
smears, timing, clips, joints, lowpoly, pouch, physics, rigging, pose, constraints, springy, bones.

## When to update (required)

- **A feature's UI changed** (label, button, section id, selector, flow): check every lesson
  step and tip that targets it. Selectors (`target`) and `done` checks must still match, and
  the step text must describe what the user now sees.
- **A new user-facing feature**: add a lesson (or steps in the closest one) and, if it is easy to
  miss, a tip that offers it the first time it applies. Link it with `next` so lessons chain.
- **A feature removed or renamed**: remove or rewrite its steps; never leave a step that cannot
  be completed.
- Keep [features.md](features.md) → "Learn (built-in lessons)" in step (count and list).

## Lessons that animate

New projects are stills (no timeline). A lesson that needs keys, the timeline, effects, clips,
physics or the Pose tool sets `animated: true`; `LESSONS` then starts it with a step asking for
**Add animation** (`[data-add-animation]`), or on an animated project in Draw for **Animate**
(`.phase-switch [data-phase="animate"]`); it is passed by itself when the project is already
animated and in Animate. A new lesson that animates must set it.

## Writing steps

- One action per step, in the user's words ("Drag the dashed circle's handle…"), with the
  setting's real label in **bold**.
- `done` should check the result in the state (a node has a pouch, a value changed), not that a
  button was clicked; compare with `ctx.start` for "changed since this step began".
- Highlight the control with a stable selector (ids such as `#pouch-tension`, `[data-sec="pouch"]`).
- Tools: `tool('<id>')` targets `.toolbar button[data-tools~="<id>"]`, the tool's own button or
  **More tools** when the user hid it (see editor-ui → Tools you keep). The lesson card then adds
  " It is under **More tools** (▾) at the end of the tools." by itself: don't write it in steps.
- Lessons do not change which tools have buttons (a hidden tool stays under More tools).
- Lessons show every Properties section (optional ones too) and item, so a step can point at
  them; the text should still say where they are outside lessons when that is not obvious.
- Lesson text supports **bold** only (no italics).

## Checking

Lessons are only testable in a browser: run the lesson end to end (Playwright works: lesson
steps advance about 0.9 s after `done` turns true, so wait ~1.3 s per step).
