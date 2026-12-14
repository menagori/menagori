// Files that arrive by drag and drop or paste: SVG files and SVG markup are imported as layers,
// pictures (PNG, JPEG, WebP, GIF, AVIF, BMP) become reference images, and a menagori project file
// opens (the open project is saved to Projects first). The canvas places things at the drop
// point; a drop anywhere else in the window, or a paste, places them in the middle of the view.

import { useEffect } from 'react';
import { dropSpot } from '../core/placement';
import type { Vec } from '../core/types';
import { addReferenceImage, importSvgFile, importSvgText, openProjectFile } from '../state/actions';
import { getState, showToast } from '../state/store';
import { importRecipeFile, importScriptFile } from './polishPrefs';

const isSvg = (f: File) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name);
const isPicture = (f: File) => /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(f.type) || (!f.type && /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(f.name));
const isProject = (f: File) => /\.json$/i.test(f.name) || f.type === 'application/json';

/** True when the text is SVG markup (as other apps put it on the clipboard). */
export const looksLikeSvg = (text: string): boolean => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text);

/** The middle of the visible canvas on the artboard, or null when there is no canvas. */
export function viewCentre(): Vec | null {
  const svg = document.querySelector<SVGSVGElement>('.canvas svg.artboard');
  const wrap = document.querySelector('.canvas');
  const ctm = svg?.getScreenCTM();
  if (!svg || !wrap || !ctm) return null;
  const r = wrap.getBoundingClientRect();
  const p = new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(ctm.inverse());
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** Brings in dropped or pasted files, one after another; `at` on the artboard (else the view's middle). */
export async function handleFiles(files: File[], at?: Vec): Promise<void> {
  // Polish recipes (.menagori-recipe.json) go to the Polish menu.
  const recipes = files.filter((f) => /\.menagori-recipe\.json$/i.test(f.name));
  for (const f of recipes) await importRecipeFile(f);
  // Custom polish scripts (.menagori-script.json) open in the script editor, which shows the code first.
  const scriptFiles = files.filter((f) => /\.menagori-script\.json$/i.test(f.name));
  for (const f of scriptFiles) await importScriptFile(f);
  files = files.filter((f) => !recipes.includes(f) && !scriptFiles.includes(f));
  if (!files.length) return;
  const project = files.find(isProject);
  if (project) {
    if (files.length > 1) showToast(`Opening ${project.name}; the other files were left out (drop them on its canvas).`);
    await openProjectFile(project);
    return;
  }
  const base = at ?? viewCentre() ?? { x: getState().project.width / 2, y: getState().project.height / 2 };
  let i = 0;
  for (const f of files) {
    if (isSvg(f)) await importSvgFile(f, dropSpot(base, i++));
    else if (isPicture(f)) await addReferenceImage(f, dropSpot(base, i++));
    else showToast(`${f.name}: drop SVG files to import them, pictures (PNG, JPG, WebP, GIF) to add a reference image, or a menagori project to open it.`, 'error');
  }
}

/** Pasted SVG markup from another app: imported in the middle of the view. */
export function pasteSvgText(text: string): void {
  importSvgText(text, 'Pasted drawing', viewCentre() ?? undefined);
}

/**
 * Lets files be dropped anywhere in the window (the browser would otherwise open the file in
 * place of the app). The canvas handles its own drops (at the drop point); this catches the rest.
 * While files are dragged over the window, `.app` gets the class `file-over`.
 */
export function useFileDrop(): void {
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const app = () => document.querySelector('.app');
    const show = (on: boolean) => app()?.classList.toggle('file-over', on);
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth++; show(true); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) show(false); };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      show(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      // Not while a dialog is open: the file would land behind it.
      if (getState().exportOpen) return;
      void handleFiles(Array.from(e.dataTransfer!.files));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
}
