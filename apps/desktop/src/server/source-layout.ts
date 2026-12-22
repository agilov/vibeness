import { readFileSync } from 'node:fs';
import path from 'node:path';

const DESKTOP_PACKAGE = '@vibeness/desktop';

export interface SourceLayout {
  /** Git checkout root of the Vibeness monorepo (self-update, checkpoints). */
  repoRoot: string;
  /** Desktop app package root (`src/custom`, `dist/ui`). */
  desktopRoot: string;
}

function isDesktopPackage(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      name?: string;
    };
    return pkg.name === DESKTOP_PACKAGE;
  } catch {
    return false;
  }
}

/**
 * Locates the monorepo and the desktop package from any directory inside the checkout.
 * Outside a checkout (e.g. a standalone `vibenessd` binary) both roots are `startDir`.
 */
export function resolveSourceLayout(startDir: string): SourceLayout {
  const start = path.resolve(startDir);
  let dir = start;
  while (true) {
    const desktopRoot = path.join(dir, 'apps', 'desktop');
    if (isDesktopPackage(desktopRoot)) return { repoRoot: dir, desktopRoot };
    const parent = path.dirname(dir);
    if (parent === dir) return { repoRoot: start, desktopRoot: start };
    dir = parent;
  }
}
