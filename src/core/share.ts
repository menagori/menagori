// Structural sharing for edits. An edit works on a full copy of the project; afterwards every
// part that came out equal to the version before is swapped back for the object it had before.
// So a change to one layer leaves every other layer the very same object, and the editor's canvas
// (ui/SceneSvg.tsx, memoised by object) redraws only what changed. Plain JSON data only.

type Json = unknown;

const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null;
const idOf = (v: Json): string | undefined => (isObj(v) && typeof v.id === 'string' ? v.id : undefined);

/**
 * `next`, with every part that equals the same part of `prev` replaced by `prev`'s object. Returns
 * `prev` itself when nothing changed. Items of arrays are matched by `id` when they have one (so a
 * layer keeps its object when others are added, removed or reordered), else by position.
 * `next` is changed in place (it must be a fresh copy nobody else holds).
 */
export function shareUnchanged<T>(prev: T, next: T): T {
  return share(prev, next) as T;
}

function share(prev: Json, next: Json): Json {
  if (prev === next) return prev;
  if (!isObj(prev) || !isObj(next)) return Object.is(prev, next) ? prev : next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;

  if (Array.isArray(next)) {
    const p = prev as unknown as Json[];
    let same = p.length === next.length;
    let byId: Map<string, Json> | null = null;
    for (let i = 0; i < next.length; i++) {
      const v = next[i];
      const id = idOf(v);
      let before: Json = p[i];
      if (id !== undefined && idOf(before) !== id) {
        byId ??= new Map(p.flatMap((x) => { const k = idOf(x); return k === undefined ? [] : [[k, x] as [string, Json]]; }));
        before = byId.get(id);
      }
      const s = before === undefined ? v : share(before, v);
      next[i] = s;
      if (s !== p[i]) same = false;
    }
    return same ? prev : next;
  }

  const p = prev as Record<string, Json>;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(p).length;
  for (const k of keys) {
    if (!(k in p)) { same = false; continue; }
    const s = share(p[k], next[k]);
    next[k] = s;
    if (s !== p[k]) same = false;
  }
  return same ? prev : next;
}
