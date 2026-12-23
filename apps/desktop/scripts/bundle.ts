/**
 * Builds Vibeness as an application: `bun run tauri:build`.
 *
 * The window and the core are two programs. The core goes into the bundle next to the window, which
 * starts it; see `src-tauri/src/lib.rs`. The bundle is not signed: for that, set the variables of
 * https://v2.tauri.app/distribute/sign/macos/.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';

process.chdir(path.join(import.meta.dir, '..'));
await $`bun run build`;

// Tauri looks for the program of the platform it builds for.
const target = (await $`rustc -vV`.text()).match(/host: (\S+)/)![1];
const exe = target.includes('windows') ? '.exe' : '';
copyFileSync(`src-tauri/binaries/vibeness-server${exe}`, `src-tauri/binaries/vibeness-server-${target}${exe}`);

mkdirSync('src-tauri/target/icons', { recursive: true });
await $`bun x tauri icon src-tauri/icons/icon.png --output src-tauri/target/icons`.quiet();

const config = {
  build: { beforeBuildCommand: '' },
  bundle: {
    active: true,
    targets: process.platform === 'darwin' ? ['app', 'dmg'] : 'all',
    category: 'DeveloperTool',
    externalBin: ['binaries/vibeness-server'],
    icon: ['32x32.png', '128x128.png', '128x128@2x.png', 'icon.icns', 'icon.ico'].map((f) => `target/icons/${f}`),
    macOS: { minimumSystemVersion: '14.5' },
  },
};
await $`bun x tauri build --config ${JSON.stringify(config)} ${process.argv.slice(2)}`;
