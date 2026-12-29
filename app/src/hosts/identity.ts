/** Who this computer is, for hosts, devices and the relay: one key to sign with, one to seal with. */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newSealKeys, type SealKeys } from './noise.ts';

export interface Identity {
  /** Its name at the relay: a print of the key that it signs with. Whoever has not that key cannot take its place. */
  node: string;
  sign: SealKeys;
  seal: SealKeys;
}

/** The relay does the same with the key that has signed. */
export const nodeOf = (key: string): string => `n_${createHash('sha256').update(`vibeness node ${key}`).digest('base64url').slice(0, 32)}`;
export const isNode = (value: unknown): value is string => typeof value === 'string' && /^n_[\w-]{32}$/.test(value);
export const isKey = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{43}$/.test(value);

export function newIdentity(): Identity {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  return { node: nodeOf(x!), sign: { key: x!, secret: d! }, seal: newSealKeys() };
}

export const signed = ({ sign: { key, secret } }: Identity, text: string): string =>
  sign(null, Buffer.from(text), createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key, d: secret }, format: 'jwk' })).toString('base64url');

/** That of this home. It stays the same: devices and hosts know it. */
export function identityIn(folder: string): Identity {
  const file = path.join(folder, 'identity.json');
  if (existsSync(file)) {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Identity;
    // With another one, every host and device would be a stranger. That is for somebody to decide.
    if (![kept.sign?.key, kept.sign?.secret, kept.seal?.key, kept.seal?.secret].every(isKey) || kept.node !== nodeOf(kept.sign.key)) throw new Error(`${file} is damaged`);
    return kept;
  }
  const made = newIdentity();
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(made, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return made;
}
