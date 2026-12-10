import { hasAnimation } from './projectMode';
import type { DrawingSettings, Project } from './types';

export const FILE_EXTENSION = '.velori.json';
/**
 * The app was called Keyfox before it was Velori: projects saved then (files, the browser's
 * library, autosave) say format "keyfox". They open as Velori projects.
 */
export const LEGACY_FORMAT = 'keyfox';

/** A project as read from storage, with an old format name brought up to date. */
export function withCurrentFormat<T extends { format?: string } | null | undefined>(p: T): T {
  return p && p.format === LEGACY_FORMAT ? { ...p, format: 'velori' } : p;
}

/**
 * A project as file text. `pretty`: one value per line, for files kept in git (the examples), so
 * a diff shows what changed. Files people download are written compact: indentation alone made
 * them about 2.5× bigger, and any editor shows them pretty.
 */
export function serializeProject(p: object, pretty = true): string {
  return pretty ? JSON.stringify(p, null, 2) : JSON.stringify(p);
}

/** Parses a project file and checks the basics. Throws a readable error if it is not a Velori project. */
export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const p = data as Partial<Project>;
  if (!p || (p.format !== 'velori' && p.format !== LEGACY_FORMAT)) throw new Error('This is not a Velori project file.');
  if (p.version !== 1) throw new Error(`Unsupported project version: ${String(p.version)}.`);
  if (!Array.isArray(p.nodes) || typeof p.width !== 'number' || typeof p.height !== 'number') {
    throw new Error('The project file is damaged (missing size or layers).');
  }
  return {
    format: 'velori',
    version: 1,
    name: p.name ?? 'untitled',
    width: p.width,
    height: p.height,
    fps: p.fps ?? 30,
    duration: p.duration ?? 3,
    background: p.background ?? '#ffffff',
    nodes: p.nodes,
    // Older files have no mode: they open as they were (animated when anything in them moves).
    mode: p.mode === 'still' || p.mode === 'animated' ? p.mode : hasAnimation(p as Project) ? 'animated' : 'still',
    ...(Array.isArray(p.assistants) ? { assistants: p.assistants.filter(isAssistant) } : {}),
    ...(p.drawArea && Array.isArray(p.drawArea.add) ? { drawArea: { add: rings(p.drawArea.add), sub: rings(p.drawArea.sub), ...(p.drawArea.outside ? { outside: true } : {}), ...(p.drawArea.off ? { off: true } : {}) } } : {}),
    ...(p.mirror && isVec(p.mirror.a) && isVec(p.mirror.b) ? { mirror: { a: p.mirror.a, b: p.mirror.b, copies: Math.max(1, Math.min(12, Math.round(Number(p.mirror.copies) || 1))), ...(p.mirror.off ? { off: true } : {}) } } : {}),
    ...(Array.isArray(p.guides) ? { guides: p.guides.filter((g) => g && (g.axis === 'x' || g.axis === 'y') && Number.isFinite(g.pos)) } : {}),
    ...(Array.isArray(p.references)
      ? { references: p.references.filter((r) => r && typeof r.src === 'string' && [r.x, r.y, r.width, r.height].every(Number.isFinite)) }
      : {}),
    ...(p.seams === true ? { seams: true } : {}),
    ...(() => { const drawing = cleanDrawing(p.drawing); return drawing ? { drawing } : {}; })(),
    // Generators (physics…): kept even when this build doesn't know their kind (their results are in the tracks).
    ...(Array.isArray(p.generators) ? (() => {
      const generators = p.generators.filter((g) => g && typeof g.id === 'string' && typeof g.kind === 'string' && Number.isFinite(g.from) && Number.isFinite(g.to) && !!g.settings && typeof g.settings === 'object');
      return generators.length ? { generators } : {};
    })() : {}),
    ...(Array.isArray(p.clips) ? (() => {
      const clips = p.clips.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && Number.isFinite(c.from) && Number.isFinite(c.to) && c.to > c.from);
      return clips.length ? { clips } : {};
    })() : {}),
  };
}

/** A project's drawing settings, keeping only values of the right kind (null when none are left). */
export function cleanDrawing(v: unknown): DrawingSettings | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  const out: DrawingSettings = {};
  // The line width (older files: the pencil's width), on 0.25 steps.
  const lw = typeof d.lineWidth === 'number' && Number.isFinite(d.lineWidth) ? d.lineWidth : typeof d.pencilWidth === 'number' && Number.isFinite(d.pencilWidth) ? d.pencilWidth : undefined;
  if (lw !== undefined) out.lineWidth = Math.min(200, Math.max(0.25, Math.round(lw * 4) / 4));
  const color = (c: unknown) => typeof c === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c);
  if (color(d.lineColor)) out.lineColor = (d.lineColor as string).toLowerCase();
  if (color(d.fillColor)) out.fillColor = (d.fillColor as string).toLowerCase();
  if (d.shapeLook === 'fill' || d.shapeLook === 'outline' || d.shapeLook === 'both') out.shapeLook = d.shapeLook;
  if (typeof d.cornerRadius === 'number' && Number.isFinite(d.cornerRadius)) out.cornerRadius = Math.min(999, Math.max(0, d.cornerRadius));
  if (typeof d.gridSize === 'number' && Number.isFinite(d.gridSize)) out.gridSize = Math.min(500, Math.max(2, Math.round(d.gridSize)));
  for (const k of ['pencilPressure', 'grid', 'snapGrid', 'pencilGrid'] as const) if (typeof d[k] === 'boolean') out[k] = d[k] as boolean;
  if (d.assistant === null || typeof d.assistant === 'string') out.assistant = d.assistant as string | null;
  return Object.keys(out).length ? out : null;
}

const isVec = (v: unknown): boolean => !!v && typeof v === 'object' && Number.isFinite((v as { x: number }).x) && Number.isFinite((v as { y: number }).y);
/** Rings of points (a drawing area's), dropping anything that isn't one. */
function rings(v: unknown): { x: number; y: number }[][] {
  return Array.isArray(v) ? v.filter((r) => Array.isArray(r) && r.length >= 3 && r.every(isVec)) : [];
}

function isAssistant(a: unknown): boolean {
  const o = a as { id?: unknown; kind?: unknown; a?: unknown; b?: unknown } | null;
  return !!o && typeof o.id === 'string' && (o.kind === 'line' || o.kind === 'circle' || o.kind === 'parallel' || o.kind === 'concentric' || o.kind === 'vanishing') && isVec(o.a) && isVec(o.b);
}
