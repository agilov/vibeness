/**
 * The window of the application around `bun run dev`: the same shell, under a name of its own. Where the application has its program, there is
 * a script that says the address and waits.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { hashOf } from '../../src/platform/builder.ts';

const ROOT = path.join(import.meta.dir, '../..');
const SHELL = path.join(ROOT, 'shell');
const TARGET = path.join(ROOT, 'dist/target-dev');
const APP = path.join(TARGET, 'release/bundle/macos/Vibeness Dev.app');

export async function openWindow(url: string): Promise<Bun.Subprocess> {
  if (process.platform !== 'darwin') throw new Error('The window of dev is there for macOS only. Open the address in a browser');
  const out = path.join(ROOT, 'dist/dev/window');
  mkdirSync(out, { recursive: true });
  const platform = (await $`rustc -vV`.text()).match(/host: (\S+)/)![1];
  const beside = path.join(out, `vibeness-${platform}`);
  writeFileSync(beside, '#!/bin/sh\necho "$VIBENESS_DEV_URL"\nexec cat >/dev/null\n');
  chmodSync(beside, 0o755);
  const sources = [...new Bun.Glob('{src,ui,icons}/**/*').scanSync(SHELL), 'Cargo.toml', 'Cargo.lock', 'tauri.conf.json', 'build.rs'].filter((f) => existsSync(path.join(SHELL, f))).sort();
  const hash = hashOf(...sources.map((f) => readFileSync(path.join(SHELL, f), 'latin1')), readFileSync(import.meta.path, 'utf8'));
  const built = path.join(TARGET, 'window.txt');
  if (!existsSync(APP) || !existsSync(built) || readFileSync(built, 'utf8') !== hash) {
    console.log('Building the window. The first time, this takes a minute');
    const tauri = path.join(ROOT, '../node_modules/.bin/tauri');
    await $`${tauri} icon icons/icon.svg --output ${path.join(out, 'icons')}`.cwd(SHELL).quiet();
    const icons = ['32x32.png', '128x128.png', 'icon.icns', 'icon.ico'].map((name) => path.join(out, 'icons', name));
    const config = { productName: 'Vibeness Dev', identifier: 'dev.vibeness.dev', bundle: { externalBin: [path.join(out, 'vibeness')], resources: null, icon: icons } };
    await $`${tauri} build --config ${JSON.stringify(config)}`.cwd(SHELL).env({ ...process.env, CARGO_TARGET_DIR: TARGET }).quiet();
    writeFileSync(built, hash);
  }
  return Bun.spawn([path.join(APP, 'Contents/MacOS/vibeness-window')], { env: { ...process.env, VIBENESS_DEV_URL: url }, stdio: ['ignore', 'ignore', 'inherit'] });
}
