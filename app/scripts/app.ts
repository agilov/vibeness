/**
 * Builds the desktop: `bun run app [--version <version>] [--open] [--pack [--notes <file>]]`. Everything is in `dist/app` and `dist/target`; in `dist/app/new`
 * while the one before is open.
 *
 * `--pack` puts it into `dist/app/pack` as people get it (apps/site/public/install.sh), with the archives for servers. With a key of yours, the
 * installer learns the public half of it. Beside them are the two files for updates from inside, which show what is in `--notes` (Markdown).
 *
 * The release in it is signed with the key in VIBENESS_RELEASE_KEY (the PEM or its file), and the program takes further
 * releases only from there. It looks for them on GitHub. Without one, that is a key of this checkout, and nobody is asked.
 *
 * Apple: Tauri signs with APPLE_SIGNING_IDENTITY, or with APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD. It has Apple
 * notarise it with APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_KEY_PATH, or with APPLE_ID, APPLE_PASSWORD and
 * APPLE_TEAM_ID. Without them the application has a signature that names nobody ("ad hoc"): this Mac runs it, and remembers what it was allowed. A
 * browser that has downloaded it would not let it be opened, `curl` does.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { NEWEST } from '../src/hosts/published.ts';
import { headOf, pack as packRelease, publicOf, seal } from '../src/program/releases.ts';
import { devKey, releaseKey } from './keys.ts';
import { packServer, sum, teachInstaller } from './pack-server.ts';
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
// Before anything is built with a key that the installer would refuse.
const isTaught = named !== null && process.argv.includes('--pack') && teachInstaller(named);

// Tauri looks for the program of the platform it builds for.
const platform = (await $`rustc -vV`.text()).match(/host: (\S+)/)![1];
// By the number of commits, a later build is newer than what an earlier one has left in the home.
const [count, commit] = await Promise.all([$`git rev-list --count HEAD`.cwd(ROOT).text(), $`git rev-parse --short HEAD`.cwd(ROOT).text()]);
const at = process.argv.indexOf('--version');
const version = at === -1 ? `0.0.1-dev.${count.trim()}.${commit.trim()}` : process.argv[at + 1]!;
if (!/^\d+\.\d+\.\d+([-.][\w.-]+)?$/.test(version)) throw new Error(`${version} is no version`);
const notesAt = process.argv.indexOf('--notes');
const notes = notesAt === -1 ? undefined : readFileSync(process.argv[notesAt + 1]!, 'utf8');
await $`${tauri} icon icons/icon.svg --output ${path.join(OUT, 'icons')}`.cwd(SHELL).quiet();
await Promise.all([
  buildRelease(path.join(OUT, 'release'), version).then((release) => seal(release, key, { notes, link: 'https://vibeness.app' })),
  $`bun build ${path.join(ROOT, 'src/program/main.ts')} --compile --define RELEASE_KEY=${JSON.stringify(publicOf(key))} ${named ? ['--define', `UPDATE_SERVER=${JSON.stringify(NEWEST)}`] : []} --outfile ${path.join(OUT, `vibeness-${platform}`)}`.quiet(),
]);
// Cargo copies what is new into the bundle and would leave what is gone.
rmSync(path.join(TARGET, 'release/release'), { recursive: true, force: true });
const config = { version: version.split('-')[0], ...(process.platform === 'darwin' && !isSigned && { bundle: { macOS: { signingIdentity: '-' } } }) };
await $`${tauri} build --config ${JSON.stringify(config)}`.cwd(SHELL).env({ ...process.env, CARGO_TARGET_DIR: TARGET });

if (process.platform === 'darwin') {
  // One that is open reads its release from there: it must not be taken away under it, so the new one lies beside it.
  const usual = path.join(OUT, 'Vibeness.app');
  const isOpen = Bun.spawnSync(['ps', '-axo', 'command=']).stdout.toString().split('\n').some((line) => line.startsWith(`${usual}/`));
  const app = isOpen ? path.join(OUT, 'new/Vibeness.app') : usual;
  rmSync(app, { recursive: true, force: true });
  cpSync(path.join(TARGET, 'release/bundle/macos/Vibeness.app'), app, { recursive: true, verbatimSymlinks: true });
  await $`codesign --verify --deep --strict ${app}`;
  console.log(isOpen ? `${app}\nThe one before is open, and was left as it is.` : app);
  console.log(`${version}, ${isSigned ? `signed${isNotarised ? ' and notarised' : ', not notarised'}` : 'signed for nobody'}. Takes releases made with ${named ? 'your key' : 'the key of this checkout (dist/dev-key.pem)'}.`);
  if (process.argv.includes('--pack')) {
    const pack = path.join(OUT, 'pack');
    const name = `Vibeness-macos-${process.arch}.tar.gz`;
    rmSync(pack, { recursive: true, force: true });
    mkdirSync(pack, { recursive: true });
    // Without what only this Mac knows about the files.
    await $`tar --no-xattrs --no-mac-metadata -czf ${path.join(pack, name)} -C ${path.dirname(app)} Vibeness.app`.env({ ...process.env, COPYFILE_DISABLE: '1' });
    console.log(`${path.join(pack, name)}\n${sum(path.join(pack, name))}`);
    console.log((await packServer(path.join(OUT, 'release'), pack)).join('\n'));
    // By these, those who have Vibeness already get it from inside.
    writeFileSync(path.join(pack, 'latest.json'), headOf(path.join(OUT, 'release')));
    writeFileSync(path.join(pack, `vibeness-${version}.release`), packRelease(path.join(OUT, 'release')));
    if (isTaught) console.log('apps/site/public/install.sh knows your key now. Commit it, and publish the site after the release.');
    if (!named) console.log('Not for others: the installer takes only what is signed with your key (VIBENESS_RELEASE_KEY).');
  }
  if (process.argv.includes('--open')) await $`open ${app}`;
}
