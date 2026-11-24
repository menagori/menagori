// Letter widths, for laying text out letter by letter (text along a path). Core has no fonts:
// the apps plug in the browser's measuring at start-up (setTextMeasurer); without it (tests,
// Node) a fixed estimate is used, the same one as textCenter.

export interface FontSpec { family: string; size: number; weight: number }

/** Width of one letter in this font (no letter spacing). */
export type LetterMeasurer = (ch: string, font: FontSpec) => number;

const estimate: LetterMeasurer = (ch, f) => (ch === ' ' ? 0.28 : 0.56) * f.size;
let measurer: LetterMeasurer = estimate;

export function setTextMeasurer(m: LetterMeasurer | null): void { measurer = m ?? estimate; }

/** The advance of every letter of a text (its width plus the letter spacing after it). */
export function letterAdvances(text: string, font: FontSpec, spacing = 0): { width: number[]; advance: number[] } {
  const chars = Array.from(text);
  const width = chars.map((c) => measurer(c, font));
  return { width, advance: width.map((w, i) => w + (i < chars.length - 1 ? spacing : 0)) };
}

/**
 * A measurer that uses a canvas (browser only), cached per font and letter. Kerning between
 * letters is left out, the same for every renderer.
 */
export function canvasMeasurer(): LetterMeasurer | null {
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return null;
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas');
  const ctx = cv.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  const cache = new Map<string, number>();
  return (ch, f) => {
    const key = `${f.weight} ${f.family}|${ch}`;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = `${f.weight} 100px ${f.family}`;
      w = ctx.measureText(ch).width / 100;
      // While web fonts are still loading the width is a stand-in's: don't keep it.
      const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: { status: string } }).fonts : undefined;
      if (!fonts || fonts.status === 'loaded') cache.set(key, w);
    }
    return w * f.size;
  };
}
