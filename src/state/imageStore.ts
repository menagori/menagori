// The browser's database (IndexedDB) for things too big for localStorage:
//  - images: reference image data, for autosave
//  - projects / projectMeta: the project library (every project autosaves here)
//  - scenes: FoxPack scenes (they refer to library projects as their assets)
//  - media: sound files used by FoxPack scenes
//  - versions / versionMeta: saved versions of library projects (state/versions.ts)

const DB = 'velori';
const VERSION = 5;
const STORES = ['images', 'projects', 'projectMeta', 'scenes', 'media', 'versions', 'versionMeta'];
/** The database's name when the app was called Keyfox: its contents move over once. */
const LEGACY_DB = 'keyfox';
const MOVED_KEY = 'velori.db.movedFromKeyfox';

function openRaw(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
    const req = version ? indexedDB.open(name, version) : indexedDB.open(name);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (name === DB) for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Copies everything from the old Keyfox database into this one (what is already here wins), then
 * remembers that it did. Runs once per browser; a failure is skipped and tried again next time.
 */
async function moveLegacy(): Promise<void> {
  try { if (localStorage.getItem(MOVED_KEY)) return; } catch { return; }
  if (typeof indexedDB === 'undefined') return;
  // Only open the old database when it exists (opening would create an empty one).
  if (typeof indexedDB.databases === 'function') {
    const all = await indexedDB.databases().catch(() => null);
    if (all && !all.some((d) => d.name === LEGACY_DB)) { try { localStorage.setItem(MOVED_KEY, '1'); } catch { /* ignore */ } return; }
  }
  const from = await openRaw(LEGACY_DB);
  const to = await openRaw(DB, VERSION);
  try {
    for (const store of STORES) {
      if (!from.objectStoreNames.contains(store)) continue;
      const [keys, values] = await new Promise<[IDBValidKey[], unknown[]]>((resolve, reject) => {
        const os = from.transaction(store).objectStore(store);
        const k = os.getAllKeys(), v = os.getAll();
        v.onsuccess = () => resolve([k.result, v.result]);
        v.onerror = () => reject(v.error);
      });
      if (!keys.length) continue;
      await new Promise<void>((resolve, reject) => {
        const tx = to.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        keys.forEach((key, i) => {
          const have = os.getKey(key);
          have.onsuccess = () => {
            if (have.result !== undefined) return;
            const v = values[i] as { format?: string } | null;
            os.put(v && typeof v === 'object' && v.format === LEGACY_DB ? { ...v, format: 'velori' } : v, key);
          };
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    try { localStorage.setItem(MOVED_KEY, '1'); } catch { /* ignore */ }
  } finally {
    from.close();
    to.close();
  }
}

let moved: Promise<void> | null = null;

export function openDb(): Promise<IDBDatabase> {
  moved ??= moveLegacy().catch(() => { /* keep going with what is here */ });
  return moved.then(() => openRaw(DB, VERSION));
}

export async function idbPut(store: string, key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function idbGet<T>(store: string, key: string): Promise<T | null> {
  const db = await openDb();
  const v = await new Promise<T | null>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return v;
}

export async function idbAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  const v = await new Promise<T[]>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return v;
}

export async function idbDelete(store: string, key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export const putImage = (id: string, src: string) => idbPut('images', id, src);
export const getImage = (id: string) => idbGet<string>('images', id);
