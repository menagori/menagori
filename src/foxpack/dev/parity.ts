// Developer page (/foxpack/parity.html): draws every example with FoxPack's WebGL renderer and
// as SVG through the browser, at a few moments, and shows how many pixels differ. Run it after
// changing the renderer. Edges always differ a little (4× multisampling vs the browser's
// smoothing); whole shapes in red mean something is wrong.

import { GLRenderer } from '../gl/renderer';
import { drawList } from '../../core/drawList';
import { staticSvg } from '../../core/svgExport';
import { parseProject } from '../../core/projectFile';
import { canvasMeasurer, setTextMeasurer } from '../../core/textMeasure';

setTextMeasurer(canvasMeasurer());

const EXAMPLES = ['01-morph-with-pins', '02-paper-plane-motion-path', '03-masks-wipe-and-spotlight', '04-stroke-styles', '05-brush-strokes-width-tool', '06-loaders', '07-title-card', '08-tap-hand', '09-rigged-figure', '10-smears', '11-motion-lines', '12-clips', '13-low-poly-joints', '14-shape-pouch', '15-walking-stick-figure', '16-physics', '17-physics-bouncing-balls', '18-physics-dominoes', '19-physics-pool-break', '20-physics-throw-from-hand', '21-physics-falling-shapes', '22-sketch-to-polish', '23-still-illustration', '24-gradients', '25-text-on-path', '26-blend-shadow-blur-slant', '28-physics-force-points', '29-physics-come-together', '30-physics-shockwave', '31-physics-black-hole', '32-physics-go-home', '33-motion-pencil', '34-motion-scripts', '35-constraints', '36-noodle-arms'];
const W = 800;

async function svgPixels(svg: string, w: number, h: number): Promise<ImageData> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  x.drawImage(img, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}

function canvasPixels(canvas: HTMLCanvasElement): ImageData {
  const c = new OffscreenCanvas(canvas.width, canvas.height);
  const x = c.getContext('2d')!;
  x.drawImage(canvas, 0, 0);
  return x.getImageData(0, 0, canvas.width, canvas.height);
}

/** Share of pixels that differ clearly (any channel by more than 40 of 255), and a picture: WebGL | SVG | differences in red. */
function compare(a: ImageData, b: ImageData): { pct: number; strip: HTMLCanvasElement } {
  const w = a.width, h = a.height;
  const strip = document.createElement('canvas');
  strip.width = w * 3; strip.height = h;
  strip.style.width = `${w * 1.5}px`;
  const x = strip.getContext('2d')!;
  x.putImageData(a, 0, 0); x.putImageData(b, w, 0);
  const d = new ImageData(w, h);
  let bad = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let m = 0;
    for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a.data[i + k] - b.data[i + k]));
    const g = (a.data[i] + a.data[i + 1] + a.data[i + 2]) / 3 * 0.3 + 160;
    if (m > 40) bad++;
    d.data.set(m > 40 ? [255, 0, 0, 255] : [g, g, g, 255], i);
  }
  x.putImageData(d, 2 * w, 0);
  return { pct: (bad / (w * h)) * 100, strip };
}

async function run(): Promise<void> {
  const root = document.getElementById('root')!;
  root.innerHTML = '<h1 style="font-size:16px;margin:16px">WebGL renderer vs SVG</h1>';
  const canvas = document.createElement('canvas');
  const r = new GLRenderer(canvas);
  for (const name of EXAMPLES) {
    const res = await fetch(`/examples/${name}.menagori.json`);
    if (!res.ok) continue;
    const p = parseProject(await res.text());
    const w = W, h = Math.round((W * p.height) / p.width);
    for (const t of [0, p.duration * 0.3, p.duration * 0.6]) {
      const t0 = performance.now();
      r.render(drawList(p, t), { width: w, height: h });
      const ms = performance.now() - t0;
      const { pct, strip } = compare(canvasPixels(canvas), await svgPixels(staticSvg(p, t, { scale: w / p.width }), w, h));
      const row = document.createElement('div');
      row.style.margin = '8px 16px';
      row.innerHTML = `<div style="color:${pct > 0.5 ? '#b91c1c' : '#57534e'}">${name} · ${t.toFixed(2)} s · ${pct.toFixed(2)}% differ · ${ms.toFixed(1)} ms</div>`;
      row.appendChild(strip);
      root.appendChild(row);
    }
  }
  r.dispose();
}

void run();
