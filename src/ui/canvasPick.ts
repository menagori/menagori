// Picking a colour from the canvas (the colour picker's eyedropper, in every browser): after the
// eyedropper button, the pointer is a crosshair with a loupe showing the colour under it; a click
// on the canvas picks it, Esc or a click outside the canvas cancels.
//
// It samples the picture, not the screen: the artboard's background, the reference images behind,
// the layers at the playhead (the still SVG, as exports draw them) and the reference images in
// front, drawn once into a canvas when picking starts. Reference images count at full strength
// (their Opacity only helps tracing), so a pick gives the picture's real colour. Off the artboard
// only reference images are there; where nothing is, nothing is picked.

import { staticSvg } from '../core/svgExport';
import type { Project, RefImage, Vec } from '../core/types';
import { getState } from '../state/store';
import { setScreenPicker } from './ColorPicker';

const MAX_SIDE = 4096;
const images = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(src: string): Promise<HTMLImageElement | null> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((ok) => { const img = new Image(); img.onload = () => ok(img); img.onerror = () => ok(null); img.src = src; });
    images.set(src, p);
    if (images.size > 40) images.delete(images.keys().next().value!);
  }
  return p;
}

const hex2 = (v: number) => v.toString(16).padStart(2, '0');

/**
 * The picture at time t as a sampler: artboard point → '#rrggbb' (null where nothing is drawn).
 * `scale`: canvas pixels per artboard unit (the screen's, so a pick matches what you see).
 */
export async function canvasSampler(project: Project, t: number, scale: number): Promise<(p: Vec) => string | null> {
  const refs = (project.references ?? []).filter((r) => r.visible && /^(data:|blob:|https?:)/.test(r.src));
  let x0 = 0, y0 = 0, x1 = project.width, y1 = project.height;
  for (const r of refs) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height); }
  const k = Math.max(0.05, Math.min(scale, MAX_SIDE / Math.max(1, x1 - x0, y1 - y0)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil((x1 - x0) * k));
  canvas.height = Math.max(1, Math.ceil((y1 - y0) * k));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return () => null;
  g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  const drawRefs = async (list: RefImage[]) => { for (const r of list) { const img = await loadImage(r.src); if (img) g.drawImage(img, r.x, r.y, r.width, r.height); } };
  if (/^#|^rgb|^hsl/i.test(project.background ?? '')) { g.fillStyle = project.background; g.fillRect(0, 0, project.width, project.height); }
  await drawRefs(refs.filter((r) => !r.front));
  const url = URL.createObjectURL(new Blob([staticSvg(project, t, { transparent: true })], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    g.drawImage(img, 0, 0, project.width, project.height);
  } catch { /* a drawing that can't be drawn: references only */ } finally { URL.revokeObjectURL(url); }
  await drawRefs(refs.filter((r) => !!r.front));
  return (p: Vec) => {
    const px = Math.floor((p.x - x0) * k), py = Math.floor((p.y - y0) * k);
    if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return null;
    let d: Uint8ClampedArray;
    try { d = g.getImageData(px, py, 1, 1).data; } catch { return null; }
    return d[3] < 8 ? null : `#${hex2(d[0])}${hex2(d[1])}${hex2(d[2])}`;
  };
}

/** Lets the user click a colour on the canvas. Resolves with it, or null when cancelled. */
export function pickOnCanvas(): Promise<string | null> {
  const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
  const ctm = art?.getScreenCTM();
  const area = (art?.closest('main.canvas') ?? art?.parentElement)?.getBoundingClientRect();
  if (!art || !ctm || !area) return Promise.resolve(null);
  const back = ctm.inverse();
  const toArt = (x: number, y: number): Vec => { const q = new DOMPoint(x, y).matrixTransform(back); return { x: q.x, y: q.y }; };
  const inArea = (x: number, y: number) => x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
  const s = getState();
  const scale = Math.hypot(ctm.a, ctm.b) * (window.devicePixelRatio || 1);
  const ready = canvasSampler(s.project, s.time, scale);

  return new Promise((resolve) => {
    const layer = document.createElement('div');
    layer.className = 'canvas-pick';
    layer.setAttribute('role', 'application');
    layer.setAttribute('aria-label', 'Pick a colour: click on the canvas, Esc cancels');
    const loupe = document.createElement('div');
    loupe.className = 'canvas-pick-loupe';
    loupe.innerHTML = '<span class="canvas-pick-swatch"></span><span class="canvas-pick-text">…</span>';
    layer.appendChild(loupe);
    document.body.appendChild(layer);
    const sw = loupe.firstElementChild as HTMLElement, text = loupe.lastElementChild as HTMLElement;
    let sample: ((p: Vec) => string | null) | null = null;
    let last = { x: -1, y: -1 };
    const show = () => {
      const { x, y } = last;
      if (x < 0) return;
      loupe.style.transform = `translate(${x + 16}px, ${y + 16}px)`;
      const c = inArea(x, y) && sample ? sample(toArt(x, y)) : null;
      loupe.classList.toggle('none', !c);
      sw.style.background = c ?? 'transparent';
      text.textContent = !inArea(x, y) ? 'Click the canvas · Esc cancels' : !sample ? '…' : c ?? 'Nothing here';
    };
    void ready.then((f) => { sample = f; show(); });
    let frame = 0;
    const move = (e: PointerEvent) => { last = { x: e.clientX, y: e.clientY }; if (!frame) frame = requestAnimationFrame(() => { frame = 0; show(); }); };
    const finish = (c: string | null) => {
      cancelAnimationFrame(frame);
      layer.remove();
      window.removeEventListener('keydown', key, true);
      resolve(c);
    };
    const down = (e: PointerEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (!inArea(e.clientX, e.clientY)) { finish(null); return; }
      void ready.then((f) => finish(f(toArt(e.clientX, e.clientY))));
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(null); } };
    layer.addEventListener('pointermove', move);
    layer.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key, true);
  });
}

setScreenPicker(pickOnCanvas);
