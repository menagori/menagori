import type { Mat2D } from '../core/drawList';
import type { PathPoint } from '../core/types';

/**
 * The scene light for low-poly shading: faces whose points have heights (menagori's Heights) are
 * lit by how they turn towards it. Flat faces keep their own colour, whatever the light.
 */
export interface SceneLight {
  /** 0 = off, 1 = full shading. */
  strength: number;
  /** Where the light comes from, in degrees: 0 = top, 90 = right (clockwise, as on a clock). */
  angle: number;
  /** How high the light stands above the picture, in degrees: 90 = straight on, low = long shading. */
  elevation: number;
}

/** Unit vector towards the light (x right, y down, z out of the picture towards the viewer). */
export function lightDir(l: SceneLight): [number, number, number] {
  const a = (l.angle * Math.PI) / 180;
  const e = (Math.max(1, Math.min(90, l.elevation)) * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), -Math.cos(e) * Math.cos(a), Math.sin(e)];
}

/**
 * Brightness factor of a face (1 = as drawn): Lambert's law, scaled so that a flat face gives 1,
 * then mixed in by the light's strength. Null when the face has no heights (no change).
 * Points are in the layer's space; m takes them to the picture, and heights scale with it.
 */
export function faceShade(points: PathPoint[], m: Mat2D, l: SceneLight): number | null {
  if (!(l.strength > 0) || points.length < 3 || !points.some((p) => p.z)) return null;
  const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const P = points.map((p) => [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5], (p.z ?? 0) * s]);
  // Newell's method: a good normal even for faces that are not quite flat.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < P.length; i++) {
    const [x0, y0, z0] = P[i], [x1, y1, z1] = P[(i + 1) % P.length];
    nx += (y0 - y1) * (z0 + z1);
    ny += (z0 - z1) * (x0 + x1);
    nz += (x0 - x1) * (y0 + y1);
  }
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-9)) return null;
  if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; } // whichever way the points run, the face looks at us
  const L = lightDir(l);
  const lambert = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / len);
  const k = lambert / L[2];
  return 1 + (k - 1) * Math.min(1, l.strength);
}
