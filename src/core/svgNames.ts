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
 * Illustrator's unnamed objects (`_x3C_Path_x3E_`, "<Path>"), and Velori's own (`kf…`,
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

/** How layer names go into an exported SVG: 'off' (none) or 'ids' (`id` + `data-name`, `<title>` on groups). */
export type SvgNames = 'off' | 'ids';

/**
 * Hands out unique ids in the order layers are written: the first `arm` keeps it, then
 * `arm_2`, `arm_3`. An id that looks like one a program makes up (Velori's own `kf…`, `g-n…`,
 * Inkscape's `path12`) gets a `_` in front, so it never clashes with Velori's ids and comes back
 * as a name on import.
 */
export class IdBook {
  private used = new Set<string>();
  take(want: string): string {
    if (!want) return '';
    const base = isGeneratedId(want) ? `_${want}` : want;
    let id = base;
    for (let k = 2; this.used.has(id); k++) id = `${base}_${k}`;
    this.used.add(id);
    return id;
  }
}

/** What a named layer writes: its id (may be empty), `data-name` when the id isn't the name itself, and the label. */
export interface NameAttrs { id?: string; dataName?: string; label: string }

/** The attributes for a layer, or null when it isn't named (made-up names stay out of files). */
export function layerName(node: { name: string; named?: true }, book: IdBook): NameAttrs | null {
  const label = node.named ? node.name.replace(/\s+/g, ' ').trim() : '';
  if (!label) return null;
  const id = book.take(svgIdFrom(label));
  return { ...(id ? { id } : {}), ...(label !== id ? { dataName: label } : {}), label };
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
  const attrs = (a.id ? ` id="${escAttr(a.id)}"` : '') + (a.dataName ? ` data-name="${escAttr(a.dataName)}"` : '');
  const t = title ? `<title>${escAttr(a.label)}</title>` : '';
  if (!attrs && !t) return markup;
  const el = outerElement(markup);
  if (el && !(el.selfClosing && t)) {
    const open = markup.slice(0, el.openEnd);
    if (!/\s(id|data-name)="/.test(open)) {
      const cut = el.openEnd - (el.selfClosing ? 2 : 1);
      return `${open.slice(0, cut)}${attrs}${open.slice(cut)}${t}${markup.slice(el.openEnd)}`;
    }
  }
  return `<g${attrs}>${t}${markup}</g>`;
}
