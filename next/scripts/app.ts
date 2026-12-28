/**
 * Builds the desktop: `bun run app [--open]`. Everything is in `dist/app` and `dist/target`; in `dist/app/new`
 * while the one before is open.
 *
 * The release in it is signed with the key in VIBENESS_RELEASE_KEY (the PEM or its file), and the program takes further
 * releases only from there. Without one, that is a key of this checkout.
 *
 * Apple: Tauri signs with APPLE_SIGNING_IDENTITY, or with APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD. It has Apple
 * notarise it with APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_KEY_PATH, or with APPLE_ID, APPLE_PASSWORD and
 * APPLE_TEAM_ID. Without them the application is not signed; no key chain is searched.
 */
import { cpSync, rmSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { publicOf, seal } from '../src/program/releases.ts';
import { devKey, releaseKey } from './keys.ts';
import { buildRelease } from './release.ts';

const ROOT = path.join(import.meta.dir, '..');
const OUT = path.join(ROOT, 'dist/app');
const SHELL = path.join(ROOT, 'shell');
const TARGET = path.join(ROOT, 'dist/target');
const tauri = path.join(ROOT, '../node_modules/.bin/tauri');

const has = (...names: string[]) => names.every((name) => process.env[name]);
const isSigned = has('APPLE_SIGNING_IDENTITY') || has('APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD');
const isNotarised = has('APPLE_API_ISSUER', 'APPLE_API_KEY', 'APPLE_API_KEY_PATH') || has('APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID');
if (isNotarised && !isSigned) throw new Error('Apple notarises only what is signed: set APPLE_SIGNING_IDENTITY, too');
const named = releaseKey();
const key = named ?? devKey();

// Tauri looks for the program of the platform it builds for.
const platform = (await $`rustc -vV`.text()).match(/host: (\S+)/)![1];
// By the number of commits, a later build is newer than what an earlier one has left in the home.
const [count, commit] = await Promise.all([$`git rev-list --count HEAD`.cwd(ROOT).text(), $`git rev-parse --short HEAD`.cwd(ROOT).text()]);
const version = `0.0.1-dev.${count.trim()}.${commit.trim()}`;
await $`${tauri} icon icons/icon.svg --output ${path.join(OUT, 'icons')}`.cwd(SHELL).quiet();
await Promise.all([
  buildRelease(path.join(OUT, 'release'), version).then((release) => seal(release, key)),
  $`bun build ${path.join(ROOT, 'src/program/main.ts')} --compile --define RELEASE_KEY=${JSON.stringify(publicOf(key))} --outfile ${path.join(OUT, `vibeness-next-${platform}`)}`.quiet(),
]);
// Cargo copies what is new into the bundle and would leave what is gone.
rmSync(path.join(TARGET, 'release/release'), { recursive: true, force: true });
await $`${tauri} build`.cwd(SHELL).env({ ...process.env, CARGO_TARGET_DIR: TARGET });

if (process.platform === 'darwin') {
  // One that is open reads its release from there: it must not be taken away under it, so the new one lies beside it.
  const usual = path.join(OUT, 'Vibeness Next.app');
  const isOpen = Bun.spawnSync(['ps', '-axo', 'command=']).stdout.toString().split('\n').some((line) => line.startsWith(`${usual}/`));
  const app = isOpen ? path.join(OUT, 'new/Vibeness Next.app') : usual;
  rmSync(app, { recursive: true, force: true });
  cpSync(path.join(TARGET, 'release/bundle/macos/Vibeness Next.app'), app, { recursive: true, verbatimSymlinks: true });
  if (isSigned) await $`codesign --verify --deep --strict ${app}`;
  console.log(isOpen ? `${app}\nThe one before is open, and was left as it is.` : app);
  console.log(`${version}, ${isSigned ? `signed${isNotarised ? ' and notarised' : ', not notarised'}` : 'not signed'}. Takes releases made with ${named ? 'your key' : 'the key of this checkout (dist/dev-key.pem)'}.`);
  if (process.argv.includes('--open')) await $`open ${app}`;
}
