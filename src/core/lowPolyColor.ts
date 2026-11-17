// Reference pictures for the Low-poly tool: the colour under a face, fewer colours (a palette),
// and edges to snap points to. Works on plain pixel arrays (RGBA, like canvas ImageData).

export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export type RGB = [number, number, number];
interface P { x: number; y: number }

const inTri = (p: P, a: P, b: P, c: P) => {
  const d1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
  const d2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
  const d3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

/**
 * Average colour of the picture inside a polygon (corners in pixel coordinates), from at most
 * about `samples` evenly spread points; see-through pixels count less. Null when it covers none.
 */
export function averageColor(img: Pixels, poly: P[], samples = 256): RGB | null {
  if (poly.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(img.width - 1, x1); y1 = Math.min(img.height - 1, y1);
  if (x1 < x0 || y1 < y0) return null;
  const step = Math.max(1, Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / samples));
  const tris: [P, P, P][] = [];
  for (let i = 1; i < poly.length - 1; i++) tris.push([poly[0], poly[i], poly[i + 1]]);
  let r = 0, g = 0, b = 0, w = 0;
  for (let y = y0 + step / 2; y <= y1 + 0.5; y += step) {
    for (let x = x0 + step / 2; x <= x1 + 0.5; x += step) {
      const p = { x, y };
      if (!tris.some(([a, bb, c]) => inTri(p, a, bb, c))) continue;
      const i = (Math.min(img.height - 1, Math.floor(y)) * img.width + Math.min(img.width - 1, Math.floor(x))) * 4;
      const a = img.data[i + 3] / 255;
      r += img.data[i] * a; g += img.data[i + 1] * a; b += img.data[i + 2] * a; w += a;
    }
  }
  // A thin sliver can fall between the samples: then its middle.
  if (w === 0) {
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length, cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
    if (cx < 0 || cy < 0 || cx >= img.width || cy >= img.height) return null;
    const i = (Math.floor(cy) * img.width + Math.floor(cx)) * 4;
    if (img.data[i + 3] === 0) return null;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  }
  return [r / w, g / w, b / w];
}

export const toHex = (c: RGB) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * k colours standing for all of them (k-means; starts from colours far apart, so the result is
 * the same every time). Returns, for each colour, the one it becomes.
 */
export function palette(colors: RGB[], k: number): RGB[] {
  if (k <= 0 || colors.length <= k) return colors.map((c) => [...c] as RGB);
  const d2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centres: RGB[] = [[...colors[0]] as RGB];
  while (centres.length < k) {
    let best = 0, bd = -1;
    colors.forEach((c, i) => { const d = Math.min(...centres.map((m) => d2(c, m))); if (d > bd) { bd = d; best = i; } });
    centres.push([...colors[best]] as RGB);
  }
  const owner = new Array<number>(colors.length).fill(0);
  for (let it = 0; it < 12; it++) {
    colors.forEach((c, i) => { let b = 0, bd = Infinity; centres.forEach((m, j) => { const d = d2(c, m); if (d < bd) { bd = d; b = j; } }); owner[i] = b; });
    const sum = centres.map(() => [0, 0, 0, 0]);
    colors.forEach((c, i) => { const s = sum[owner[i]]; s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; s[3]++; });
    sum.forEach((s, j) => { if (s[3]) centres[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return colors.map((_, i) => centres[owner[i]]);
}

/**
 * How strongly the picture changes at each pixel, 0..1 of the strongest: Sobel on each colour
 * channel (so an orange sun on a blue sky is an edge even when both are as bright).
 */
export function edgeMap(img: Pixels): Float32Array {
  const { width: w, height: h, data } = img;
  const ch = [0, 1, 2].map((c) => { const a = new Float32Array(w * h); for (let i = 0; i < w * h; i++) a[i] = (data[i * 4 + c] * data[i * 4 + 3]) / 255 / 255; return a; });
  const out = new Float32Array(w * h);
  let max = 1e-6;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let m2 = 0;
      for (const L of ch) {
        const at = (dx: number, dy: number) => L[(y + dy) * w + x + dx];
        const gx = -at(-1, -1) - 2 * at(-1, 0) - at(-1, 1) + at(1, -1) + 2 * at(1, 0) + at(1, 1);
        const gy = -at(-1, -1) - 2 * at(0, -1) - at(1, -1) + at(-1, 1) + 2 * at(0, 1) + at(1, 1);
        m2 += gx * gx + gy * gy;
      }
      const m = Math.sqrt(m2);
      out[y * w + x] = m;
      if (m > max) max = m;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}

/**
 * The point within `radius` pixels where the edge is strongest (nearer counts a little more);
 * p itself when no clear edge is near.
 */
export function snapToEdge(edges: Float32Array, w: number, h: number, p: P, radius: number, threshold = 0.2): P {
  const r = Math.max(1, Math.round(radius));
  const cx = Math.round(p.x), cy = Math.round(p.y);
  let best = p, bs = threshold;
  for (let y = Math.max(1, cy - r); y <= Math.min(h - 2, cy + r); y++) {
    for (let x = Math.max(1, cx - r); x <= Math.min(w - 2, cx + r); x++) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d > r) continue;
      const s = edges[y * w + x] * (1 - 0.3 * (d / r));
      if (s > bs) { bs = s; best = { x, y }; }
    }
  }
  return best;
}
