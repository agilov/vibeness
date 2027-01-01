export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

interface Keys {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Cmd or Ctrl with this letter or sign. With letters of another alphabet, the place of the key counts. */
export function isShortcut(e: Keys, key: string): boolean {
  if (!(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.shiftKey || e.altKey) return false;
  if (e.key.toLowerCase() === key) return true;
  return !/^[a-z]$/i.test(e.key) && e.code === ({ '/': 'Slash', ',': 'Comma', '.': 'Period', ';': 'Semicolon', '\\': 'Backslash' }[key] ?? `Key${key.toUpperCase()}`);
}

export const shortcut = (key: string): string => (isMac ? `⌘${key.toUpperCase()}` : `Ctrl+${key.toUpperCase()}`);
