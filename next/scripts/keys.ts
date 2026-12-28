/** The key that releases are signed with. It is never in the repository: whoever has it can change every Vibeness. */
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dir, '../..');
/** Outside of git, and good for nothing but this checkout. */
const OF_DEV = path.join(import.meta.dir, '../dist/dev-key.pem');

function make(file: string): string {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, pem, { mode: 0o600, flag: 'wx' });
  return pem;
}

export function makeKey(file: string): void {
  if (!path.relative(ROOT, path.resolve(file)).startsWith('..')) throw new Error('Not inside of the repository');
  make(file);
}

/** From `VIBENESS_RELEASE_KEY` (the PEM or its file) or a file. */
export function releaseKey(file?: string): string | null {
  const named = file ?? process.env.VIBENESS_RELEASE_KEY;
  if (!named) return null;
  const pem = named.includes('-----BEGIN') ? named : readFileSync(named, 'utf8');
  if (createPrivateKey(pem).asymmetricKeyType !== 'ed25519') throw new Error('The key for releases has to be an Ed25519 key');
  return pem;
}

export const devKey = (): string => (existsSync(OF_DEV) ? readFileSync(OF_DEV, 'utf8') : make(OF_DEV));
