export type RGBA = [number, number, number, number];

/** Parses #rgb, #rgba, #rrggbb, #rrggbbaa. Returns null for anything else (e.g. "none"). */
export function parseHex(value: string): RGBA | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(value.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6 && h.length !== 8) return null;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

function hex2(n: number): string {
  return Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
}

export function toHex([r, g, b, a]: RGBA): string {
  const base = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return a >= 0.999 ? base : base + hex2(a * 255);
}

/** Blends two colours. Non-hex values (like "none") switch over halfway. */
export function lerpColor(a: string, b: string, p: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return p < 0.5 ? a : b;
  return toHex([
    ca[0] + (cb[0] - ca[0]) * p,
    ca[1] + (cb[1] - ca[1]) * p,
    ca[2] + (cb[2] - ca[2]) * p,
    ca[3] + (cb[3] - ca[3]) * p,
  ]);
}

/** Named colours and rgb() from imported SVGs → hex when possible. */
export function normalizeColor(value: string | null | undefined, fallback: string): string {
  if (value == null) return fallback;
  const v = value.trim().toLowerCase();
  if (v === '' ) return fallback;
  if (v === 'none' || v === 'transparent') return 'none';
  if (v.startsWith('#')) return parseHex(v) ? v : fallback;
  const rgb = /^rgba?\(([^)]+)\)$/.exec(v);
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map((p) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p)));
    if (parts.length >= 3) return toHex([parts[0], parts[1], parts[2], parts[3] != null ? (parts[3] > 1 ? parts[3] / 255 : parts[3]) : 1]);
  }
  if (v.startsWith('url(')) return fallback; // gradients/patterns are not supported yet
  return NAMED[v] ?? fallback;
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080',
  pink: '#ffc0cb', brown: '#a52a2a', cyan: '#00ffff', magenta: '#ff00ff', navy: '#000080',
  teal: '#008080', silver: '#c0c0c0', lime: '#00ff00', maroon: '#800000', olive: '#808000',
};
