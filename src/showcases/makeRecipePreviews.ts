// Makes the ready-made motion recipes' preview pictures (public/recipe-previews/<name>.svg): each
// recipe run on the sample logo (core/recipePreview.ts), looping. `npm run showcases:recipes`.

import { mkdirSync, writeFileSync } from 'node:fs';
import '../core/physics/generator';
import { MOTION_RECIPE_PREFIX, READY_MADE } from '../core/motionRecipes';
import { recipePreviewSvg } from '../core/recipePreview';

/** The file name of a ready-made recipe's picture. */
export const previewFile = (id: string): string => `${id.slice(MOTION_RECIPE_PREFIX.length)}.svg`;

if (process.argv[1]?.includes('makeRecipePreviews')) {
  const out = process.argv[2] ?? 'public/recipe-previews';
  mkdirSync(out, { recursive: true });
  for (const r of READY_MADE) {
    const got = await recipePreviewSvg(r);
    if ('error' in got) { console.error(`${r.name}: ${got.error}`); process.exitCode = 1; continue; }
    writeFileSync(`${out}/${previewFile(r.id)}`, got.svg);
    console.log(`${out}/${previewFile(r.id)}  ${Math.round(got.svg.length / 1024)} KB`);
  }
}
