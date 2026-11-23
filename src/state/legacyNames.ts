// The app was called Keyfox before it was Velori. Settings it kept in localStorage under
// "keyfox.…" are copied to "velori.…" once, before anything reads them, so lessons done, panel
// layout, tablet mode and the autosave survive the rename. Import this first in each app.

const OLD = 'keyfox.';
const NEW = 'velori.';

try {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(OLD)) keys.push(k); }
  for (const k of keys) {
    const to = NEW + k.slice(OLD.length);
    const v = localStorage.getItem(k);
    if (v != null && localStorage.getItem(to) == null) localStorage.setItem(to, v);
    localStorage.removeItem(k);
  }
} catch { /* storage unavailable */ }

export {};
