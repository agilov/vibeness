/**
 * What a server downloads (apps/site/public/install.sh): `bun run server:pack --version <version> [--out <folder>]`, in `dist/server-pack`. `bun run app
 * --pack` makes the same beside the application. The key is that of VIBENESS_RELEASE_KEY, or one of this checkout.
 *
 * All that is in an archive runs on every processor: what differs is Bun, which the server gets from its own releases. The archives have two names so that
 * a compiled program can take their place one day. The release is whole, with its window: the core needs a file of it, and it was signed as a whole.
 */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { ABOUT } from '../src/hosts/published.ts';
import { publicOf, seal } from '../src/program/releases.ts';
import { devKey, releaseKey } from './keys.ts';
import { buildRelease } from './release.ts';

const ROOT = path.join(import.meta.dir, '..');
const INSTALLER = path.join(ROOT, '../apps/site/public/install.sh');

/** With its checksum beside it, in the form of `sha256sum`. */
export function sum(file: string): string {
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`);
  return hash;
}

/** `release`: a folder that is sealed. */
export async function packServer(release: string, out: string): Promise<string[]> {
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(path.join(out, '.server-'));
  try {
    cpSync(release, path.join(stage, 'release'), { recursive: true, filter: (from) => path.basename(from) !== '.DS_Store' });
    for (const name of ['program.js', 'vibeness']) cpSync(path.join(release, 'server', name), path.join(stage, name));
    const [first, second] = ['x64', 'arm64'].map((arch) => path.join(out, `Vibeness-linux-${arch}.tar.gz`)) as [string, string];
    // Without what only a Mac knows about the files, and without who has made them.
    const plain = process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata', '--uid', '0', '--gid', '0', '--uname', '', '--gname', ''] : ['--owner=0', '--group=0', '--numeric-owner'];
    await $`tar ${plain} -czf ${first} -C ${stage} program.js vibeness release`.env({ ...process.env, COPYFILE_DISABLE: '1' });
    cpSync(first, second);
    cpSync(path.join(release, 'release.json'), path.join(out, ABOUT));
    for (const file of [first, second]) sum(file);
    return [first, second];
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** The installer believes one key. It gets that of the first release, and never another: servers would take no release any more. */
export function teachInstaller(key: string, file = INSTALLER): boolean {
  const text = readFileSync(file, 'utf8');
  const [line, known] = /^KEY="([^"]*)"$/m.exec(text) ?? [];
  const own = publicOf(key);
  if (line === undefined) throw new Error(`There is no place for the key in ${file}`);
  if (known === own) return false;
  if (known) throw new Error(`${file} knows another key than the one in VIBENESS_RELEASE_KEY. Servers that are out there take releases of the first one only`);
  writeFileSync(file, text.replace(line, `KEY="${own}"`));
  return true;
}

if (import.meta.main) {
  const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
  const version = option('version');
  if (!version || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(version)) throw new Error('Usage: bun run server:pack --version <version> [--out <folder>]');
  const out = path.resolve(option('out') ?? path.join(ROOT, 'dist/server-pack'));
  const named = releaseKey();
  const key = named ?? devKey();
  if (named && teachInstaller(named)) console.log('apps/site/public/install.sh knows your key now. Commit it, and publish the site after the release.');
  const release = await buildRelease(path.join(out, '.release'), version);
  try {
    seal(release, key);
    console.log([...(await packServer(release, out)), `Signed for ${publicOf(key)}`].join('\n'));
  } finally {
    rmSync(release, { recursive: true, force: true });
  }
}
