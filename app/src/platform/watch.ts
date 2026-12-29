import { existsSync, readdirSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

/** Nobody edits these, and they have more folders than a system lets anybody watch. */
const SKIPPED = new Set(['node_modules', '.git']);

/**
 * Tells of every change in a folder and in all below it. On Linux, Bun 1.3 does not see what happens in a folder that was made after it has
 * begun to watch, so there every folder has a watcher of its own.
 */
export function watchFolder(folder: string, changed: () => void, isPlain = process.platform === 'linux'): { close(): void } {
  if (!isPlain) return watch(folder, { recursive: true }, changed);
  const all = new Map<string, FSWatcher>();
  let isOver = false;
  const drop = (at: string) => {
    all.get(at)?.close();
    all.delete(at);
  };
  /** Returns whether there are new ones. */
  const look = (at: string): boolean => {
    let isNew = false;
    if (!all.has(at)) {
      try {
        const own = watch(at, told);
        own.on('error', () => drop(at));
        all.set(at, own);
        isNew = true;
      } catch {
        // Gone again.
        return false;
      }
    }
    try {
      for (const entry of readdirSync(at, { withFileTypes: true })) if (entry.isDirectory() && !SKIPPED.has(entry.name) && look(path.join(at, entry.name))) isNew = true;
    } catch {
      drop(at);
    }
    return isNew;
  };
  const told = () => {
    if (isOver) return;
    // One of the same name may be another folder now, and its watcher that of the one before.
    for (const at of [...all.keys()]) if (!existsSync(at)) drop(at);
    // What was written in a new one before it was watched is told by nobody.
    if (look(folder)) setTimeout(() => isOver || changed(), 50);
    changed();
  };
  look(folder);
  return {
    close() {
      isOver = true;
      for (const at of [...all.keys()]) drop(at);
    },
  };
}
