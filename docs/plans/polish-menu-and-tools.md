# Plan: recent scripts, collapsed groups, polish tools

Status: **Phases 1 and 2 built** (2026-11-25); see [polish.md](../polish.md) → Groups and
recipes → *Recent*, *Open groups*, *Find a script…*. Decided while building phase 2: the search
box is not focused when the menu opens (tool keys keep working); it matches names and group
names, not tips; the first match is previewed. **Phase 3 built** (2026-11-25); see
[polish.md](../polish.md) → Polish tools. Decided while building phase 3: at five tools *Make a
tool* is disabled (no "replace which?" question); the undo step keeps the script's or recipe's
name; the icon set is 12 toolbar icons plus the first letter (the default); moving between Polish
and a polish tool keeps the lasso. Added after: *Draw…* for an icon of your own, *SVG…* for an icon from a file (see polish.md → Polish tools). Builds on [polish.md](../polish.md) → Groups
and recipes, and on Settings → *Polish scripts* (the Polish menu's list in edit mode,
`PolishListSettings` in `ui/PolishOverlay.tsx`).

## Decided with the owner

- Recent scripts **include recipes**.
- An extracted script or recipe is a tool **in the main toolbar**, like Pencil or Select.
- A polish tool **shows a preview first** and runs on Enter or a click; it does not run as soon
  as the lasso closes.

## Phase 1: Recent on top

- `polishPrefs.ts`: `recent: string[]` (script and recipe ids, newest first, at most 5, no
  repeats), saved in `localStorage` like the layout. `noteRecent(id)` is called from
  `runPolish` and `runRecipe` (one place each, where recording already hooks in). Ids that no
  longer exist are dropped by the same fit that tidies the layout.
- Settings → Polish scripts: a switch *Show recently used on top* (on by default).
- Menu: a *Recent* group first, never collapsed. Its rows **also stay in their own group**, so
  rows never jump after a run. Hidden scripts can still show in Recent (you ran them, for example
  through a tool).
- The Polish bar's *Script* picker lists the recent items first.
- Lesson: one line in the polish lesson's recipe step; no new step.

## Phase 2: Collapsed groups

- Each group header in the menu is a ▸ / ▾ button; which groups are open is saved on this device
  (`polishPrefs.ts`, `openGroups: string[]`). By default every group is closed except Recent (or
  the first group when Recent is off).
- Groups open and close **on click only**, never on hover, so rows don't move under the pointer
  and hover preview keeps working.
- A search box at the top of the menu: typing filters every group (including closed ones) to
  matching rows, and Enter runs the first match. Esc clears the search before it closes the menu.
- Settings shows every group open (it is for editing the list).
- Lesson: the polish lesson's menu step says "open a group"; its `target` and `done` checks must
  still work with groups closed (Close corners and Remove duplicates must be reachable).

## Phase 3: Polish tools (up to 5)

- **Model**: `polishTools: { slot: 1..5, item: string, name: string, icon: string, scope:
  PolishScope, values?: Record<string, …> }[]` in `polishPrefs.ts`. `item` is a script or recipe
  id. A script tool keeps **its own copy of the settings**, taken when it is made and edited in
  Settings, so the tool always does the same thing; a recipe already carries its values.
- **Tool ids**: five fixed ids `ptool1` … `ptool5` added to `ToolId` (not dynamic ids), so view
  settings (`tool:<id>`), per-tool pen buttons, the quick menu and lessons work unchanged. An
  empty slot is not shown anywhere. They are not `modeOf: 'polish'`: each is its own button.
- **Toolbar**: after Polish, in slot order. Icon from a small set (about a dozen) or the name's
  first letter on a badge; the tooltip is the name and what it runs. Keys **⇧1 … ⇧5**.
- **Using it**: same overlay as Polish (lasso, Shift adds, Alt takes away; or the tool's scope),
  but no menu: when the lasso closes the preview shows (red goes, green comes) and a small
  *Run* chip sits by the lasso; **Enter** or the chip runs it, Esc lets go. With *Selection* or
  *Whole drawing* the preview shows straight away. The run is one undo step named after the tool.
- **Bar**: the tool's name, scope (Lasso / Selection / Whole drawing), its settings (scripts),
  **Run again**, *Edit…* (opens its row in Settings → Polish scripts).
- **Making one**: *Make a tool* on a row in Settings → Polish scripts (and in the menu row's body).
  At five tools it says which one to replace. Settings gets a *Tools* section listing the slots:
  rename, icon, scope, settings, ▲ ▼ for order, remove.
- **Edge cases**: deleting a script or recipe that a tool uses asks first and removes the tool.
  An imported script that isn't trusted can't become a tool. A recipe with no steps can't either.
  When the current tool's slot is removed, the editor goes back to Polish.
- **Lessons**: a step at the end of the polish lesson (make a tool from a recipe, use it); a tip
  the first time a polish tool is used.
- **Docs**: polish.md (Polish tools section), editor-ui.md (toolbar and keys), README
  (feature list and shortcuts table).

## Open questions

- Should the tools' settings follow the menu when you change a script's values there? (Planned:
  no, the tool keeps its own copy.)
- Should a polish tool be shareable (recipe file with tool name and icon)? Left out for now.
