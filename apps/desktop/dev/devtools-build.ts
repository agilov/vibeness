import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const modified = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** The time of the last change in the files and folders. */
function newest(paths: string[]): number {
  return Math.max(
    0,
    ...paths.map((p) =>
      statSync(p, { throwIfNoEntry: false })?.isDirectory() ? newest(readdirSync(p).map((name) => path.join(p, name))) : modified(p),
    ),
  );
}

/** Whether the code of Web DevTools, or of a package it contains, is newer than its build. */
export function needsBuild(repo: string): boolean {
  const devtools = path.join(repo, 'packages/devtools');
  const built = Math.min(...['index.js', 'panel/devtools-panel.html'].map((f) => modified(path.join(devtools, 'dist', f))));
  const sources = [
    ...['devtools', 'agent-core', 'protocol', 'ui'].flatMap((p) => ['src', 'package.json'].map((f) => path.join(repo, 'packages', p, f))),
    ...['vite.config.lib.ts', 'vite.config.panel.ts'].map((f) => path.join(devtools, f)),
  ];
  return newest(sources) > built;
}

/** The app uses Web DevTools the way any other project does: as a built package. Returns whether there is one. */
export async function buildDevtools(repo: string): Promise<boolean> {
  const devtools = path.join(repo, 'packages/devtools');
  if (needsBuild(repo)) {
    console.log('Building Web DevTools…');
    const build = spawn('bun', ['run', 'build'], { cwd: devtools, stdio: ['ignore', 'ignore', 'inherit'] });
    const code = await new Promise((resolve) => build.once('exit', resolve).once('error', resolve));
    if (code !== 0) console.error('Web DevTools could not be built. See `bun run build:devtools`. The last build is used, if there is one.');
  }
  return modified(path.join(devtools, 'dist/index.js')) > 0;
}
