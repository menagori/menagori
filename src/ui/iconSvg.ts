// An SVG file as a polish tool's icon (browser only: uses DOMParser). Keeps the shapes and drops
// anything active or external, sets a viewBox when the file has only a width and height, and
// shrinks it (no comments, metadata or editor attributes). core/iconDraw.ts cleanIconSvg checks
// the result, and again whenever it is loaded.

import { MAX_ICON_SVG, cleanIconSvg } from '../core/iconDraw';

const DROP = 'script, foreignObject, iframe, image, audio, video, object, embed, metadata, title, desc';

/** The icon to store, or a short reason it can't be one. */
export function svgFileToIcon(text: string): { svg: string } | { error: string } {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) return { error: 'This file is not a valid SVG.' };
  root.querySelectorAll(DROP).forEach((el) => el.remove());
  // Links: their shapes stay, the link goes.
  root.querySelectorAll('a').forEach((a) => a.replaceWith(...Array.from(a.childNodes)));
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      const v = attr.value;
      const external = (n === 'href' || n.endsWith(':href') || n === 'src') && !v.trim().startsWith('#');
      if (n.startsWith('on') || external || /javascript:|url\(\s*(?!["']?\s*#)/i.test(v) || (n.includes(':') && !n.startsWith('xlink:') && !n.startsWith('xmlns'))) el.removeAttribute(attr.name);
    }
  }
  root.querySelectorAll('style').forEach((st) => { if (/@import|url\(\s*(?!["']?\s*#)/i.test(st.textContent ?? '')) st.remove(); });
  if (!root.getAttribute('viewBox')) {
    const w = parseFloat(root.getAttribute('width') ?? '');
    const h = parseFloat(root.getAttribute('height') ?? '');
    if (!(w > 0 && h > 0)) return { error: 'This SVG has no size (no viewBox, width or height).' };
    root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  root.removeAttribute('width');
  root.removeAttribute('height');
  root.removeAttribute('style');
  root.removeAttribute('class');
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!root.querySelector('path, rect, circle, ellipse, line, polyline, polygon, text, use')) return { error: 'This SVG has no shapes in it.' };
  const svg = new XMLSerializer().serializeToString(root)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();
  if (svg.length > MAX_ICON_SVG) return { error: `This SVG is too big for an icon (${Math.round(svg.length / 1000)} kB; up to ${MAX_ICON_SVG / 1000} kB).` };
  const ok = cleanIconSvg(svg);
  return ok ? { svg: ok } : { error: 'This SVG has parts that can’t be used in an icon.' };
}
