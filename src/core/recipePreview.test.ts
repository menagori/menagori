import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import './physics/generator';
import { MOTION_RECIPE_PREFIX, READY_MADE } from './motionRecipes';
import { PREVIEW_MAX, cleanPreviewSvg, recipePreviewSvg, sampleProject, selectionProject } from './recipePreview';
import { cleanMotionRecipe, motionRecipeFromFile, motionRecipeToFile } from './motionRecipeFiles';
import { pathNode } from './shapes';
import { emptyProject } from './sample';

const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@keyframes a{to{opacity:0}}</style><rect width="10" height="10" fill="#fff"/></svg>';

test('preview pictures: plain SVGs pass; scripts, pages, handlers and outside files do not', () => {
  assert.equal(cleanPreviewSvg(ok), ok);
  for (const bad of [
    ok.replace('<rect', '<script>alert(1)</script><rect'),
    ok.replace('<rect', '<foreignObject><div/></foreignObject><rect'),
    ok.replace('<rect', '<rect onload="x()"'),
    ok.replace('<rect', '<image href="https://example.com/a.png"/><rect'),
    ok.replace('<rect', '<image href="data:image/png;base64,AAAA"/><rect'),
    ok.replace('@keyframes', '@import url(https://x);@keyframes'),
    ok.replace('fill="#fff"', 'fill="url(https://x#a)"'),
    '<html><svg></svg></html>',
    ok.replace('</svg>', `${'<g/>'.repeat(PREVIEW_MAX / 4)}</svg>`),
    42,
  ]) assert.equal(cleanPreviewSvg(bad), null, String(bad).slice(0, 80));
  // In-file references (#ids) are fine.
  const local = ok.replace('<rect', '<use href="#a"/><rect');
  assert.equal(cleanPreviewSvg(local), local);
});

test('every ready-made recipe makes a looping picture on the sample logo, small enough to keep', async () => {
  for (const r of READY_MADE) {
    const got = await recipePreviewSvg(r);
    assert.ok('svg' in got, `${r.name}: ${'error' in got ? got.error : ''}`);
    if (!('svg' in got)) continue;
    assert.ok(got.svg.length < PREVIEW_MAX, `${r.name}: ${got.svg.length}`);
    assert.match(got.svg, /@keyframes/);
    assert.match(got.svg, /infinite/, `${r.name} loops`);
  }
});

test('every ready-made recipe has its picture file (npm run showcases:recipes), and it is a clean picture', () => {
  for (const r of READY_MADE) {
    const file = new URL(`../../public/recipe-previews/${r.id.slice(MOTION_RECIPE_PREFIX.length)}.svg`, import.meta.url);
    assert.ok(existsSync(file), `${r.name}: run npm run showcases:recipes`);
    assert.ok(cleanPreviewSvg(readFileSync(file, 'utf8')), r.name);
  }
});

test('a selection becomes a small project of its own: the layers moved onto an artboard just round them', () => {
  const p = emptyProject();
  const a = pathNode('a', [{ x: 400, y: 300 }, { x: 500, y: 300 }, { x: 500, y: 350 }], true, { fill: '#000000', stroke: 'none', strokeWidth: 1 });
  const b = pathNode('b', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], true, { fill: '#000000', stroke: 'none', strokeWidth: 1 });
  p.nodes = [a, b];
  const s = selectionProject(p, [a.id], { x0: 400, y0: 300, x1: 500, y1: 350 });
  assert.deepEqual([s.width, s.height], [180, 130]);
  assert.equal(s.nodes.length, 1);
  assert.deepEqual(s.nodes[0].children!.map((n) => n.name), ['a'], 'only the selected layer');
  assert.deepEqual([s.nodes[0].base.x, s.nodes[0].base.y], [-360, -260], 'moved to 40 px from the corner');
  assert.equal(p.nodes[0].id, a.id, 'the project itself is not changed');
});

test('a recipe keeps a clean picture and drops a bad one; share files carry it', () => {
  const mine = cleanMotionRecipe({ name: 'x', steps: [{ script: 'burst' }], preview: ok }, () => 'id')!;
  assert.equal(mine.preview, ok);
  assert.equal(cleanMotionRecipe({ name: 'x', steps: [], preview: ok.replace('<rect', '<script/><rect') }, () => 'id')!.preview, undefined);
  const back = motionRecipeFromFile(motionRecipeToFile(mine), () => 'id2')!;
  assert.equal(back.recipe.preview, ok);
  assert.ok(sampleProject().nodes.length === 2);
});
