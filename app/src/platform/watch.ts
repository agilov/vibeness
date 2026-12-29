import { lstatSync, readdirSync, watch } from 'node:fs';
import path from 'node:path';

const EVERY_MS = 700;

/** Everything there is, with what changes when somebody writes to it. */
function stateOf(folder: string): string {
  const found: string[] = [];
  const look = (at: string) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return; // Gone in the meantime.
    }
    for (const entry of entries) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory()) {
        found.push(file);
        if (entry.name !== '.git') look(file);
        continue;
      }
      const about = lstatSync(file, { throwIfNoEntry: false });
      if (about) found.push(`${file} ${about.ino} ${about.size} ${about.mtimeMs}`);
    }
  };
  look(folder);
  return found.join('\n');
}

/**
 * Tells of every change in a folder and in all below it. On Linux, Bun 1.3 does not see what happens in folders that are made later, nor in one
 * that is made anew under the same name. So there somebody looks again and again; the more there is, the more seldom.
 */
export function watchFolder(folder: string, changed: () => void, looks = process.platform === 'linux' && 'Bun' in globalThis): { close(): void } {
  if (!looks) return watch(folder, { recursive: true }, changed);
  let last = stateOf(folder);
  let timer: ReturnType<typeof setTimeout>;
  const next = (ms: number) => {
    timer = setTimeout(() => {
      const start = performance.now();
      const now = stateOf(folder);
      next(Math.max(EVERY_MS, (performance.now() - start) * 50));
      if (now === last) return;
      last = now;
      changed();
    }, ms);
    timer.unref();
  };
  next(EVERY_MS);
  return { close: () => clearTimeout(timer) };
}
