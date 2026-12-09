// The physics worker: runs big worlds off the page (state/physicsWorker.ts sends them). Loads
// planck through the physics generator, as the page does.

import { runPhysicsNow } from '../core/physics/generator';
import type { Generator, Project } from '../core/types';

const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<{ id: number; project: Project; g: Generator }>) => void) | null };
ctx.onmessage = (e) => {
  const { id, project, g } = e.data;
  try { ctx.postMessage({ id, ok: true, out: runPhysicsNow(project, g) }); } catch (err) { ctx.postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) }); }
};
