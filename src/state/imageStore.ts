// The browser's database (IndexedDB) for things too big for localStorage:
//  - images: reference image data, for autosave
//  - projects / projectMeta: the project library (every project autosaves here)
//  - scenes: FoxPack scenes (they refer to library projects as their assets)
//  - media: sound files used by FoxPack scenes
//  - versions / versionMeta: saved versions of library projects (state/versions.ts)

const DB = 'menagori';
const VERSION = 5;
const STORES = ['images', 'projects', 'projectMeta', 'scenes', 'media', 'versions', 'versionMeta'];

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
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
