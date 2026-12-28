/** Builds the desktop: `bun run app [--open]`. Everything is in `dist/app` and `dist/target`. It is not signed. */
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { buildRelease } from './release.ts';

const ROOT = path.join(import.meta.dir, '..');
const OUT = path.join(ROOT, 'dist/app');
const SHELL = path.join(ROOT, 'shell');
const TARGET = path.join(ROOT, 'dist/target');
const tauri = path.join(ROOT, '../node_modules/.bin/tauri');

// Tauri looks for the program of the platform it builds for.
const platform = (await $`rustc -vV`.text()).match(/host: (\S+)/)![1];
const version = `0.0.1-${(await $`git rev-parse --short HEAD`.cwd(ROOT).text()).trim()}`;
if (!existsSync(path.join(OUT, 'icons'))) await $`${tauri} icon ${path.join(ROOT, '../apps/desktop/src-tauri/icons/icon.png')} --output ${path.join(OUT, 'icons')}`.cwd(SHELL).quiet();
await Promise.all([
  buildRelease(path.join(OUT, 'release'), version),
  $`bun build ${path.join(ROOT, 'src/program/main.ts')} --compile --outfile ${path.join(OUT, `vibeness-next-${platform}`)}`.quiet(),
]);
// Cargo copies what is new into the bundle and would leave what is gone.
rmSync(path.join(TARGET, 'release/release'), { recursive: true, force: true });
await $`${tauri} build`.cwd(SHELL).env({ ...process.env, CARGO_TARGET_DIR: TARGET });

if (process.platform === 'darwin') {
  const app = path.join(OUT, 'Vibeness Next.app');
  rmSync(app, { recursive: true, force: true });
  cpSync(path.join(TARGET, 'release/bundle/macos/Vibeness Next.app'), app, { recursive: true, verbatimSymlinks: true });
  console.log(app);
  if (process.argv.includes('--open')) await $`open ${app}`;
}
