// A motion recipe's preview picture (core/recipePreview.ts), always as an <img>: an SVG shown
// that way can't run scripts or load anything, so a shared recipe's picture is safe to show.
// Ready-made recipes' pictures are files (public/recipe-previews/, `npm run showcases:recipes`);
// your own are kept with the recipe and shown from a blob URL.

import { useEffect, useState } from 'react';
import { MOTION_RECIPE_PREFIX, READY_MADE } from '../core/motionRecipes';
import type { MotionRecipe } from '../core/motionRecipes';

/** Where a ready-made recipe's picture is (null for your own). */
export function readyMadePictureUrl(id: string): string | null {
  if (!READY_MADE.some((r) => r.id === id)) return null;
  // Written like features.ts (the project has no Vite env types): Vite fills BASE_URL in at build time.
  const base = (import.meta as unknown as { env: Record<string, string | undefined> }).env.BASE_URL ?? '/';
  return `${base}recipe-previews/${id.slice(MOTION_RECIPE_PREFIX.length)}.svg`;
}

export function RecipePicture({ recipe, small }: { recipe: MotionRecipe; small?: boolean }) {
  const [broken, setBroken] = useState(false);
  // Made and let go in one effect (a memo would hand back a URL already let go when an effect runs twice).
  const [blob, setBlob] = useState<string | null>(null);
  useEffect(() => {
    if (!recipe.preview) { setBlob(null); return; }
    const url = URL.createObjectURL(new Blob([recipe.preview], { type: 'image/svg+xml' }));
    setBlob(url);
    setBroken(false);
    return () => URL.revokeObjectURL(url);
  }, [recipe.preview]);
  const src = blob ?? readyMadePictureUrl(recipe.id);
  if (!src || broken) return null;
  return <img className={`recipe-preview${small ? ' small' : ''}`} src={src} alt={`What ${recipe.name} does`} loading="lazy" onError={() => setBroken(true)} />;
}
