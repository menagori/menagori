// The Low-poly tool and reference images: snapping points to edges in the picture, and colouring
// faces from it. (Filled in with the reference colour step; without a reference these do nothing.)

import type { Vec } from '../core/types';

/** p pulled onto the strongest edge of the reference image within `radius` (artboard units). */
export function snapToImageEdge(p: Vec, _radius: number): Vec {
  return p;
}
