import { accessSync, constants, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findBinaryInPath(binName: string): string | null {
  if (!binName) return null;
  if (binName.includes(path.sep) || binName.includes('/')) {
    return existsSync(binName) ? binName : null;
  }
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  // Sandboxed environments list every directory they allow in PATH
  const pathOnly = process.env.VIBENESS_PATH_ONLY === '1';
  // Also check common user-local bin dirs on macOS/Linux
  const home = os.homedir();
  const extraDirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, 'Library', 'pnpm'),
    path.join(home, '.local', 'share', 'pnpm'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  const allDirs = [...dirs, ...(pathOnly ? [] : extraDirs.filter((d) => !dirs.includes(d)))];
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of allDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, binName + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}
