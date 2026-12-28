/**
 * Builds a release and makes one signed file of it, and `latest.json` for the update server:
 *
 *   bun run pack --version 1.2.0 --key ~/keys/vibeness.pem [--notes new.md] [--link https://…] [--out <folder>]
 *   bun run pack --new-key ~/keys/vibeness.pem
 *
 * The key may be in VIBENESS_RELEASE_KEY as well (the PEM or its file). `--dev` takes a key of this checkout, `--unsigned`
 * none. `--link` is where people get the application who need a newer one. Nothing is uploaded.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pack, publicOf, seal } from '../src/program/releases.ts';
import { devKey, makeKey, releaseKey } from './keys.ts';

const ROOT = path.join(import.meta.dir, '..');
const has = (name: string) => process.argv.includes(`--${name}`);
const option = (name: string) => (has(name) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);

const newKey = option('new-key');
if (newKey) {
  makeKey(newKey);
  console.log(`${newKey}\nKeep it, and keep it secret: without it, nobody who has the application gets another release.`);
  process.exit(0);
}
const version = option('version');
const key = has('unsigned') ? null : has('dev') ? devKey() : releaseKey(option('key'));
if (!version || (key === null && !has('unsigned'))) {
  console.error('Usage: bun run pack --version <version> (--key <file> | --dev | --unsigned) [--notes <file>] [--link <address>] [--out <folder>]');
  process.exit(1);
}
const notes = option('notes');
const out = path.resolve(option('out') ?? path.join(ROOT, 'dist/pack'));
const folder = mkdtempSync(path.join(os.tmpdir(), 'vibeness-pack-'));
try {
  // What Bun writes into the files depends on the folder it was started in.
  const child = Bun.spawn([process.execPath, 'scripts/release.ts', '--out', path.join(folder, 'release'), '--version', version], { cwd: ROOT, stdout: 'ignore', stderr: 'inherit' });
  if ((await child.exited) !== 0) throw new Error('The release does not build');
  const head = seal(path.join(folder, 'release'), key, { notes: notes && readFileSync(notes, 'utf8'), link: option('link') });
  mkdirSync(out, { recursive: true });
  const file = path.join(out, `vibeness-${version}.release`);
  writeFileSync(file, pack(path.join(folder, 'release')));
  writeFileSync(path.join(out, 'latest.json'), head);
  console.log(`${file}\n${path.join(out, 'latest.json')}\n${key === null ? 'Not signed' : `Signed for ${publicOf(key)}`}`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
