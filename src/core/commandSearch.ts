// Matching for the ⌘K search (ui/CommandPalette.tsx): every word typed must be found in the
// item's name or its keywords (other words people might use for it). Names count more than
// keywords, and a match at the start of a word more than one inside it.

export interface Searchable {
  label: string;
  /** Other words for it ("eyedropper" for Style), never shown. */
  keywords?: string;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** How well `item` matches `query` (higher is better), or null when a typed word is missing. */
export function searchScore(query: string, item: Searchable): number | null {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const label = norm(item.label), keys = norm(item.keywords ?? '');
  const startsWord = (text: string, w: string) => text.startsWith(w) || new RegExp(`[^a-z0-9]${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text);
  let score = 0;
  for (const w of words) {
    if (startsWord(label, w)) score += 10;
    else if (label.includes(w)) score += 6;
    else if (startsWord(keys, w)) score += 4;
    else if (keys.includes(w)) score += 2;
    else return null;
  }
  const q = norm(query).trim();
  if (label === q) score += 20;
  else if (label.startsWith(q)) score += 8;
  return score;
}

/** The items that match, best first (ties keep their order), at most `limit`. */
export function searchItems<T extends Searchable>(items: T[], query: string, limit = 40): T[] {
  return items
    .map((item, i) => ({ item, i, score: searchScore(query, item) }))
    .filter((r): r is { item: T; i: number; score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}
