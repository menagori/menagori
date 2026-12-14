// Layer names in SVG files: which names in a file are the author's (and which a program made
// up), how an imported element's id and classes are kept in the layer name, and how a name
// becomes an SVG id. See docs/plans/svg-names-and-clean-export.md.

/** A token an id or class can be in a layer name (`#arm-l`, `.limb`): starts with a letter or `_`. */
export const NAME_TOKEN = /^[A-Za-z_][\w-]*$/;

/**
 * A layer name as an SVG id, the way Illustrator does it: runs of spaces and symbols become `_`
 * (`Left arm` → `Left_arm`), letters of any script, digits, `-` and `_` stay; a leading digit or
 * `-` gets a `_` in front. Empty when nothing is left.
 */
export function svgIdFrom(label: string): string {
  const id = label.trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '');
  return id && /^[\p{N}-]/u.test(id) ? `_${id}` : id;
}

/** True when `id` is just `label` cleaned up, maybe with a suffix that keeps it unique (`_2`, Illustrator's `_1_`, Sketch's `-2`). */
export function idMatchesLabel(id: string, label: string): boolean {
  const base = svgIdFrom(label);
  if (!base) return false;
  if (id === base || id === label) return true;
  if (!id.startsWith(base)) return false;
  return /^(_\d+_?|-\d+)$/.test(id.slice(base.length));
}

const TAG_IDS = /^(path|rect|circle|ellipse|line|polyline|polygon|text|tspan|textPath|g|layer|svg|defs|use|image|stop|linearGradient|radialGradient|mask|clipPath|filter|pattern|marker|symbol|metadata|namedview|title|desc|flowRoot|flowPara|flowRegion|switch|a)\d+(-\d+)*$/;

/**
 * Ids a program made up rather than the author: Inkscape's (`path1234`, `g12`, `layer1`),
 * Illustrator's unnamed objects (`_x3C_Path_x3E_`, "<Path>"), and menagori's own (`kf…`,
 * `g-n…` / `b-n…` with a clip prefix).
 */
export function isGeneratedId(id: string): boolean {
  return TAG_IDS.test(id) || /_x3C_|_x3E_/.test(id) || /^kf/.test(id) || /^(k\d+)?[gb]-n[0-9a-z]{6,}$/.test(id);
}

/** Classes a file's own `<style>` names (`.st0`, `.cls-1`, animation classes): they style things, they aren't names. */
export function styledClasses(css: string): Set<string> {
  const out = new Set<string>();
  // Leave out what sits inside strings and url(…), so `url(a.svg)` adds no class `svg`.
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'|url\([^)]*\)/g, '');
  for (const m of plain.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.add(m[1]);
  return out;
}

/** What an element says about its name. */
export interface NameSource {
  id?: string | null;
  /** `data-name`, `inkscape:label` or `serif:id`, in that order. */
  label?: string | null;
  /** Its own `<title>` child. */
  title?: string | null;
  /** The `class` attribute. */
  className?: string | null;
}

/**
 * The layer name for an imported element, or null when the file gives none (the importer then
 * makes one up, like `path-3`, and the layer is not `named`).
 *
 * - The label wins over the id, so a round trip keeps `Left arm` and not `Left_arm`.
 * - An id that is not just the label cleaned up, and not one a program made up, is kept in the
 *   name as `#id`; classes the file doesn't style itself as `.class`. So
 *   `data-name="Left arm" id="arm-l" class="limb"` → `Left arm#arm-l.limb`, which exports the
 *   same way again with the developer switch on.
 */
export function importedName(src: NameSource, styled: ReadonlySet<string> = new Set()): string | null {
  const clean = (s: string | null | undefined) => s?.replace(/\s+/g, ' ').trim() ?? '';
  const label = clean(src.label);
  const id = clean(src.id);
  const ownId = !!id && !isGeneratedId(id);
  const classes = [...new Set(clean(src.className).split(' '))]
    .filter((c) => NAME_TOKEN.test(c) && !styled.has(c) && !/^kf/.test(c));
  const tail = classes.map((c) => `.${c}`).join('');
  if (label) return `${label}${ownId && NAME_TOKEN.test(id) && !idMatchesLabel(id, label) ? `#${id}` : ''}${tail}`;
  if (ownId) return `${id}${tail}`;
  const title = clean(src.title);
  if (title) return `${title}${tail}`;
  return tail || null;
}

// ---------- Names in exported SVG ----------

/**
 * How layer names go into an exported SVG: 'off' (none), 'ids' (`id` + `data-name`, `<title>` on
 * groups) or 'dev' (the same, with `#id` and `.class` read from the end of names).
 */
export type SvgNames = 'off' | 'ids' | 'dev';

/** A layer name read the developer way: `Left arm#arm-l.limb` → label, id, classes. */
export interface ParsedName {
  label: string;
  /** The id asked for (the last `#x`), if any. */
  id?: string;
  /** Every `#x` in the name, in order (more than one: the last wins, the export check says so). */
  ids: string[];
  classes: string[];
}

const TAIL = /^(.*?)((?:[#.][A-Za-z_][\w-]*)+)$/s;

/**
 * Reads `#id` and `.class` tokens from the end of a name. Tokens start with a letter or `_`, so
 * `v1.2`, `Layer #3` and `Mr. Fox` stay plain names; `logo.svg` becomes class `svg`.
 */
export function parseLayerName(name: string): ParsedName {
  const clean = name.replace(/\s+/g, ' ').trim();
  const m = TAIL.exec(clean);
  if (!m) return { label: clean, ids: [], classes: [] };
  const ids: string[] = [], classes: string[] = [];
  for (const t of m[2].match(/[#.][A-Za-z_][\w-]*/g) ?? []) (t[0] === '#' ? ids : classes).push(t.slice(1));
  return { label: m[1].trim(), ...(ids.length ? { id: ids[ids.length - 1] } : {}), ids, classes: [...new Set(classes)] };
}

/** True when a developer name asks for anything (an id or a class). */
const asksForNames = (p: ParsedName) => p.ids.length > 0 || p.classes.length > 0;

/** Whether a layer's name goes into the file with these settings. */
export function exportsName(node: { name: string; named?: true }, mode: SvgNames): boolean {
  if (mode === 'off') return false;
  if (node.named && node.name.trim()) return true;
  return mode === 'dev' && asksForNames(parseLayerName(node.name));
}

/** Every id the layers ask for with `#id`, in tree order (repeats included). */
export function explicitIds(nodes: readonly { name: string; children?: readonly unknown[] }[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly { name: string; children?: readonly unknown[] }[]) => list.forEach((n) => {
    const id = parseLayerName(n.name).id;
    if (id) out.push(id);
    if (n.children) walk(n.children as typeof list);
  });
  walk(nodes);
  return out;
}

/** Export check lines for developer names: ids asked for twice, names with two ids. */
export function devNameNotes(nodes: readonly { name: string; children?: readonly unknown[] }[]): string[] {
  const notes: string[] = [];
  const count = new Map<string, number>();
  for (const id of explicitIds(nodes)) count.set(id, (count.get(id) ?? 0) + 1);
  for (const [id, k] of count) if (k > 1) notes.push(`${k} layers ask for the ID ${id}. The first keeps it; the others get ${id}_2${k > 2 ? ', …' : ''}.`);
  const walk = (list: readonly { name: string; children?: readonly unknown[] }[]) => list.forEach((n) => {
    const p = parseLayerName(n.name);
    if (p.ids.length > 1) notes.push(`"${n.name}" asks for ${p.ids.length} IDs; the last one (${p.id}) is used.`);
    if (n.children) walk(n.children as typeof list);
  });
  walk(nodes);
  return notes;
}

/** Classes menagori writes itself (animation classes with the `kf` prefix, clip classes): a user class like that gets a `_` in front. */
const isMenagoriClass = (c: string) => /^kf/.test(c) || /^k\d+[ac][0-9a-z]+$/.test(c);

/**
 * Hands out unique ids in the order layers are written: the first `arm` keeps it, then
 * `arm_2`, `arm_3`. An id that looks like one a program makes up (menagori's own `kf…`, `g-n…`,
 * Inkscape's `path12`) gets a `_` in front, so it never clashes with menagori's ids and comes back
 * as a name on import.
 */
export class IdBook {
  private used = new Set<string>();
  /** Ids layers ask for with `#id` (developer names): kept for them, so they win over ids made from labels. */
  private reserved: Set<string>;
  constructor(reserved: Iterable<string> = []) { this.reserved = new Set([...reserved].map((r) => (isGeneratedId(r) ? `_${r}` : r))); }
  /** `explicit`: the layer asked for this id with `#id`. */
  take(want: string, explicit = false): string {
    if (!want) return '';
    const base = isGeneratedId(want) ? `_${want}` : want;
    const free = (id: string) => !this.used.has(id) && (explicit ? id === base || !this.reserved.has(id) : !this.reserved.has(id));
    let id = base;
    for (let k = 2; !free(id); k++) id = `${base}_${k}`;
    this.used.add(id);
    return id;
  }
}

/**
 * What a named layer writes: its id (may be empty), `data-name` when the id isn't the name itself,
 * classes (developer names), and the label (for `<title>`; may be empty: `#hero`).
 */
export interface NameAttrs { id?: string; dataName?: string; classes?: string[]; label: string }

/** The attributes for a layer, or null when its name stays out (made-up names, or names off). */
export function layerName(node: { name: string; named?: true }, book: IdBook, mode: SvgNames = 'ids'): NameAttrs | null {
  if (!exportsName(node, mode)) return null;
  const p = mode === 'dev' ? parseLayerName(node.name) : { label: node.name.replace(/\s+/g, ' ').trim(), ids: [], classes: [] } as ParsedName;
  const id = p.id ? book.take(p.id, true) : book.take(svgIdFrom(p.label));
  const classes = p.classes.map((c) => (isMenagoriClass(c) ? `_${c}` : c));
  return {
    ...(id ? { id } : {}),
    ...(p.label && p.label !== id ? { dataName: p.label } : {}),
    ...(classes.length ? { classes } : {}),
    label: p.label,
  };
}

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Where the markup's one outer element ends its opening tag, or null when the markup is not a
 * single element (several siblings, `<defs>` before a group, plain text).
 */
export function outerElement(markup: string): { tag: string; openEnd: number; selfClosing: boolean } | null {
  const tag = /^<([a-zA-Z][\w:-]*)/.exec(markup)?.[1];
  if (!tag) return null;
  const re = /<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g;
  let depth = 0, openEnd = -1;
  for (let m = re.exec(markup); m; m = re.exec(markup)) {
    if (openEnd < 0) {
      openEnd = re.lastIndex;
      if (m[3]) return re.lastIndex === markup.length ? { tag, openEnd, selfClosing: true } : null;
    }
    if (m[1]) depth--;
    else if (!m[3]) depth++;
    if (depth === 0) return re.lastIndex === markup.length ? { tag, openEnd, selfClosing: false } : null;
  }
  return null;
}

/**
 * Puts a layer's name on its markup: on the outermost element when the markup is one element
 * without an id of its own, else on a `<g>` around it (a masked layer: around the mask and the
 * group it masks). `title`: a `<title>` as the first child (named groups, for screen readers).
 */
export function nameMarkup(markup: string, a: NameAttrs, title = false): string {
  const attrs = (a.id ? ` id="${escAttr(a.id)}"` : '') + (a.classes?.length ? ` class="${escAttr(a.classes.join(' '))}"` : '') + (a.dataName ? ` data-name="${escAttr(a.dataName)}"` : '');
  const t = title && a.label ? `<title>${escAttr(a.label)}</title>` : '';
  if (!attrs && !t) return markup;
  const el = outerElement(markup);
  if (el && !(el.selfClosing && t)) {
    const open = markup.slice(0, el.openEnd);
    // An element with a class of its own (menagori's animation) keeps it alone: the user's class goes
    // on a group round it, so the user's CSS can't change what the animation does.
    if (!/\s(id|data-name)="/.test(open) && !(a.classes?.length && /\sclass="/.test(open))) {
      const cut = el.openEnd - (el.selfClosing ? 2 : 1);
      return `${open.slice(0, cut)}${attrs}${open.slice(cut)}${t}${markup.slice(el.openEnd)}`;
    }
  }
  return `<g${attrs}>${t}${markup}</g>`;
}
