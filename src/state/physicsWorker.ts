// Big physics worlds run in a Web Worker (core/physics/generator.ts asks; docs/physics.md →
// Performance): one run at a time, only the newest waiting input kept (an arrow drag sends many);
// the answer is kept and the generators run again (no undo step). Loaded with the physics engine
// (state/physics.ts → ensurePhysics).

import { physicsHas, putPhysicsResult, setPhysicsRequester } from '../core/physics/generator';
import type { PhysicsRequest } from '../core/physics/generator';
import type { GenOutput } from '../core/generators';
import { refreshGenerators } from './store';

let worker: Worker | null = null;
let nextId = 1;
let running: PhysicsRequest | null = null;
let waiting: PhysicsRequest | null = null;
let settled: (() => void)[] = [];
const pending = new Map<number, (r: { ok: boolean; out?: GenOutput[]; error?: string }) => void>();

function workerNow(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./physicsWorker.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; out?: GenOutput[]; error?: string }>) => { const cb = pending.get(e.data.id); pending.delete(e.data.id); cb?.(e.data); };
  worker.onerror = (e) => { e.preventDefault(); for (const cb of pending.values()) cb({ ok: false, error: e.message }); pending.clear(); worker?.terminate(); worker = null; };
  return worker;
}

function request(r: PhysicsRequest): void {
  if (physicsHas(r.genId, r.key) || running?.key === r.key) return;
  if (running) { waiting = r; return; }
  void go(r);
}

async function go(r: PhysicsRequest): Promise<void> {
  running = r;
  const id = nextId++;
  const reply = await new Promise<{ ok: boolean; out?: GenOutput[]; error?: string }>((ok) => { pending.set(id, ok); workerNow().postMessage({ id, project: r.project, g: r.g }); });
  // A failed run keeps what is shown (and isn't asked again for the same inputs).
  putPhysicsResult(r.genId, r.key, reply.ok ? reply.out! : []);
  if (!reply.ok) console.warn('Physics worker:', reply.error);
  running = null;
  const next = waiting;
  waiting = null;
  if (next && !physicsHas(next.genId, next.key)) void go(next);
  refreshGenerators();
  if (!running) { const w = settled; settled = []; for (const f of w) f(); }
}

setPhysicsRequester(request);

/** Resolves when no world is running in the worker (exports wait for this). */
export function physicsSettled(): Promise<void> {
  if (!running) return Promise.resolve();
  return new Promise((ok) => settled.push(ok));
}
