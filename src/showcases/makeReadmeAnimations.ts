// Makes the animated pictures in README.md (docs/readme/<name>.svg): example projects exported as
// animated SVG, the same file menagori's export writes (CSS only), so GitHub plays them in <img>,
// and a ready-made recipe run on the recipe previews' sample drawing.
// `npm run showcases:readme`; regenerate after changing one of these examples, the recipe or the
// animated SVG export.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import '../core/physics/generator';
import { MOTION_RECIPE_PREFIX, READY_MADE } from '../core/motionRecipes';
import { parseProject } from '../core/projectFile';
import { recipePreviewSvg, sampleProject, selectionProject } from '../core/recipePreview';
import { animatedSvg } from '../core/svgExport';

/** The examples shown in the README's gallery. */
export const README_EXAMPLES = [
  '07-title-card',
  '36-noodle-arms',
  '21-physics-falling-shapes',
  '01-morph-with-pins',
  '14-shape-pouch',
  '10-smears',
  '32-physics-go-home',
  '31-physics-black-hole',
];

/**
 * Ready-made recipes shown in the gallery (docs/readme/recipe-<name>.svg), run on the sample
 * drawing on a 16:9 artboard like the examples. The drawing stands on the floor at the left, so
 * the parts that slide off stay in view.
 */
export const README_RECIPES = ['slice-slide'];

async function recipeSvg(name: string): Promise<string> {
  const recipe = READY_MADE.find((r) => r.id === MOTION_RECIPE_PREFIX + name);
  if (!recipe) throw new Error(`No ready-made recipe ${name}`);
  const sample = sampleProject();
  // The sample's two shapes span about x 131–645, y 117–387; the wrap puts them 40 px in.
  const p = selectionProject(sample, sample.nodes.map((n) => n.id), { x0: 131, y0: 117, x1: 645, y1: 387 });
  const width = 960, height = 540;
  p.nodes[0].base.x += 40;
  // The wrap's artboard has 40 px under the drawing: move it down to just above the floor.
  p.nodes[0].base.y += height - p.height + 38;
  p.width = width;
  p.height = height;
  const got = await recipePreviewSvg(recipe, p);
  if ('error' in got) throw new Error(`${name}: ${got.error}`);
  return got.svg;
}

if (process.argv[1]?.includes('makeReadmeAnimations')) {
  const out = process.argv[2] ?? 'docs/readme';
  mkdirSync(out, { recursive: true });
  const write = (file: string, svg: string) => {
    writeFileSync(`${out}/${file}`, svg);
    console.log(`${out}/${file}  ${Math.round(svg.length / 1024)} KB`);
  };
  for (const name of README_EXAMPLES) {
    write(`${name}.svg`, animatedSvg(parseProject(readFileSync(`examples/${name}.menagori.json`, 'utf8')), { loop: true }));
  }
  for (const name of README_RECIPES) write(`recipe-${name}.svg`, await recipeSvg(name));
}
