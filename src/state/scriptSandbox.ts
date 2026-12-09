// Runs custom scripts (polish and motion) where they can't reach anything: a hidden <iframe sandbox="allow-scripts">
// (an opaque origin: no access to this page, its storage or the project library) with its own
// Content-Security-Policy (no network, no eval, no code from elsewhere), which runs each script in
// a Web Worker (off the main thread, stopped when it runs too long). Only plain data crosses: the
// polish input goes in, a result comes out and is checked (core/polish/validate.ts) before use.

import { sandboxApi } from '../core/polish/sandboxApi';
import { motionSandboxApi } from '../core/motionScripts/sandboxApi';

/** Which helpers a script gets as `h`: polish scripts' (shapes) or motion scripts' (keys and time). */
export type ScriptKind = 'polish' | 'motion';

const CSP = "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:";

/** Globals a script must not have (network, storage, more workers, other tabs). */
const BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel', 'Request', 'Response', 'navigator', 'location', 'FileReaderSync', 'storage', 'cookieStore', 'crossOriginIsolated'];

/** Lines before the script's own first line in the worker source (error line numbers are shifted back by this). */
const prelude = (kind: ScriptKind) => `"use strict";
(() => { const g = self; for (const k of ${JSON.stringify(BLOCKED)}) { for (let o = g; o; o = Object.getPrototypeOf(o)) { try { if (Object.getOwnPropertyDescriptor(o, k)) delete o[k]; } catch (e) {} } try { Object.defineProperty(g, k, { value: undefined, writable: false, configurable: false }); } catch (e) {} } })();
const __name = (f) => f; // some compilers wrap functions in __name(…) (keepNames)
const __h = Object.freeze((${(kind === 'motion' ? motionSandboxApi : sandboxApi).toString()})());
const __m = (function () {
`;
/** Lines before the script's first line, per kind (the helpers' sources differ in length). */
const preludeLines = (kind: ScriptKind) => prelude(kind).split('\n').length - 1;
const epilogue = (lines: number) => `
;return { run: typeof run === 'function' ? run : null, settings: typeof settings !== 'undefined' ? settings : [], parts: typeof parts === 'string' ? parts : undefined, asks: typeof asks !== 'undefined' ? asks : undefined };
})();
const __line = (e) => { const m = /blob:[^\\s)]*:(\\d+):\\d+/.exec(String(e && e.stack || '')); return m ? Number(m[1]) - ${lines} : undefined; };
self.onmessage = (e) => {
  const d = e.data;
  if (d.type === 'describe') { self.postMessage({ id: d.id, ok: true, value: { settings: JSON.parse(JSON.stringify(__m.settings || [])), hasRun: !!__m.run, parts: __m.parts, asks: __m.asks === undefined ? undefined : JSON.parse(JSON.stringify(__m.asks)) } }); return; }
  try {
    if (!__m.run) throw new Error('The script has no run(input, h) function.');
    const out = __m.run(d.input, __h);
    self.postMessage({ id: d.id, ok: true, value: JSON.parse(JSON.stringify(out === undefined ? null : out)) });
  } catch (err) {
    self.postMessage({ id: d.id, ok: false, error: String(err && err.message || err), line: __line(err) });
  }
};`;

/** The worker source for a script. */
export const workerSource = (code: string, kind: ScriptKind = 'polish'): string => prelude(kind) + code + epilogue(preludeLines(kind));

// The frame's own script: keeps a worker per script, passes messages, stops workers that run too long.
const FRAME_JS = `
const workers = new Map();
const send = (m) => parent.postMessage(m, '*');
function workerFor(key, src, lines) {
  let w = workers.get(key);
  if (w && w.src === src) return w;
  if (w) w.worker.terminate();
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  w = { src, worker: new Worker(url), pending: new Map() };
  URL.revokeObjectURL(url);
  const entry = w;
  w.worker.onmessage = (e) => { const p = entry.pending.get(e.data.id); if (!p) return; clearTimeout(p); entry.pending.delete(e.data.id); send(e.data); };
  w.worker.onerror = (e) => { e.preventDefault(); const ids = [...entry.pending.keys()]; for (const id of ids) { clearTimeout(entry.pending.get(id)); send({ id, ok: false, error: e.message || 'The script could not start.', line: e.lineno ? e.lineno - lines : undefined }); } entry.pending.clear(); entry.worker.terminate(); if (workers.get(key) === entry) workers.delete(key); };
  workers.set(key, w);
  return w;
}
onmessage = (e) => {
  if (e.source !== parent) return;
  const d = e.data;
  if (d.type === 'forget') { const w = workers.get(d.key); if (w) { w.worker.terminate(); workers.delete(d.key); } return; }
  const w = workerFor(d.key, d.src, d.lines);
  w.pending.set(d.id, setTimeout(() => { w.worker.terminate(); if (workers.get(d.key) === w) workers.delete(d.key); for (const id of w.pending.keys()) send({ id, ok: false, timeout: true, error: 'The script took too long and was stopped.' }); w.pending.clear(); }, d.limit));
  w.worker.postMessage(d.type === 'describe' ? { type: 'describe', id: d.id } : { type: 'run', id: d.id, input: d.input });
};
send({ ready: true });
`;

const FRAME_HTML = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${FRAME_JS}</script>`;

export interface SandboxError { error: string; line?: number; timeout?: boolean }
export type SandboxReply<T> = { ok: true; value: T } | ({ ok: false } & SandboxError);

let frame: HTMLIFrameElement | null = null;
let ready: Promise<void> | null = null;
let nextId = 1;
const waiting = new Map<number, (r: SandboxReply<unknown>) => void>();

function ensureFrame(): Promise<void> {
  if (ready && frame?.isConnected) return ready;
  frame?.remove();
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('aria-hidden', 'true');
  f.tabIndex = -1;
  f.title = 'Custom script sandbox';
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
  f.srcdoc = FRAME_HTML;
  frame = f;
  ready = new Promise<void>((resolve) => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== f.contentWindow) return;
      if (e.data?.ready) { resolve(); return; }
      const cb = waiting.get(e.data?.id);
      if (!cb) return;
      waiting.delete(e.data.id);
      const d = e.data as { ok: boolean; value?: unknown; error?: unknown; line?: unknown; timeout?: unknown };
      cb(d.ok ? { ok: true, value: d.value } : { ok: false, error: String(d.error ?? 'The script failed.'), line: typeof d.line === 'number' && d.line > 0 ? d.line : undefined, timeout: d.timeout === true });
    };
    window.addEventListener('message', onMsg);
  });
  document.body.appendChild(f);
  return ready;
}

async function call<T>(msg: Record<string, unknown>, limit: number): Promise<SandboxReply<T>> {
  await ensureFrame();
  const id = nextId++;
  return new Promise((resolve) => {
    // A backstop in case the frame itself stops answering.
    const backstop = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'The script took too long and was stopped.', timeout: true }); frame?.remove(); frame = null; ready = null; }, limit + 2000);
    waiting.set(id, (r) => { clearTimeout(backstop); resolve(r as SandboxReply<T>); });
    frame!.contentWindow!.postMessage({ ...msg, id, limit }, '*');
  });
}

/** An error's line, kept inside the script (a missing bracket at the end is found just after it). */
function inCode<T>(r: SandboxReply<T>, code: string): SandboxReply<T> {
  if (r.ok || !r.line) return r;
  return { ...r, line: Math.min(r.line, code.split('\n').length) };
}

/** Runs a script's `run(input, h)` in the sandbox (`key`: the script's id, so its worker is reused). */
export async function runInSandbox<T = unknown>(key: string, code: string, input: unknown, limit = 3000, kind: ScriptKind = 'polish'): Promise<SandboxReply<T>> {
  return inCode(await call<T>({ type: 'run', key, src: workerSource(code, kind), lines: preludeLines(kind), input }, limit), code);
}

/** The script's `settings` and whether it has a run function. */
export async function describeInSandbox(key: string, code: string, limit = 1500, kind: ScriptKind = 'polish'): Promise<SandboxReply<{ settings: unknown; hasRun: boolean; parts?: unknown; asks?: unknown }>> {
  return inCode(await call<{ settings: unknown; hasRun: boolean; parts?: unknown; asks?: unknown }>({ type: 'describe', key, src: workerSource(code, kind), lines: preludeLines(kind) }, limit), code);
}

/** Stops a script's worker (deleted or edited). */
export function forgetSandbox(key: string): void {
  frame?.contentWindow?.postMessage({ type: 'forget', key }, '*');
}
