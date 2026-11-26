// Key names for the platform. UI text is written with the Mac symbols (⌘ ⌥ ⇧ ⌃); on Windows and
// Linux they are shown the PC way: ⇧⌘D → Ctrl+Shift+D, ⌘-click → Ctrl-click, ⌥ → Alt.
// The shortcuts themselves already work on both (they check metaKey || ctrlKey).

const NAMES: Record<string, string> = { '⌃': 'Ctrl', '⌘': 'Ctrl', '⇧': 'Shift', '⌥': 'Alt' };
/** PC order of modifiers: Ctrl+Shift+Alt+key. */
const ORDER = ['Ctrl', 'Shift', 'Alt'];
/** Keys written as symbols, by their PC name. */
const KEYS: Record<string, string> = { '↵': 'Enter', '⏎': 'Enter', '+': 'Plus', '−': 'Minus', '⌫': 'Backspace', '⌦': 'Delete', '⎋': 'Esc', '⇥': 'Tab' };

/** Text with Mac key symbols in it (a quick test before converting). */
export const hasMacKeys = (text: string): boolean => /[⌘⌥⇧⌃]/.test(text);

/** `text` with its Mac key symbols written the PC way (unchanged on a Mac: pass mac = true). */
export function pcKeys(text: string, mac = false): string {
  if (mac || !hasMacKeys(text)) return text;
  const out = text
    // Text that names both already: just the PC one.
    .replace(/⌘\s*\/\s*Ctrl|Ctrl\s*\/\s*⌘/g, 'Ctrl')
    .replace(/⌘ \(Ctrl on Windows\)/g, 'Ctrl')
    .replace(/Alt \(⌥\)/g, 'Alt')
    // A run of modifiers, then maybe the key it goes with.
    .replace(/([⌘⌥⇧⌃]+)([^\s\-/),.;:·…⌘⌥⇧⌃'"`*_]|['.,](?=[\s)"'`*_<]|$))?/g, (_m, mods: string, key?: string) => {
      const names = ORDER.filter((n) => [...mods].some((c) => NAMES[c] === n));
      return key ? `${names.join('+')}+${KEYS[key] ?? key.toUpperCase()}` : names.join('+');
    });
  return out;
}
