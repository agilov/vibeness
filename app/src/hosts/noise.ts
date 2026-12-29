/**
 * Noise_IK_25519_AESGCM_SHA256 (https://noiseprotocol.org/noise.html): the device knows the key of the host beforehand, and tells its
 * own under seal. Nothing here is of our making; `test/wire.test.ts` holds it against the vectors that others have published.
 *
 * What it gives: both prove their keys; every connection has keys of its own, which are gone with it, so whoever steals a computer
 * cannot read what was recorded before; and every message has its number, so none can be repeated, left out, mixed or turned around.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync } from 'node:crypto';

/** Both halves in base64url, 32 bytes each. */
export interface SealKeys {
  key: string;
  secret: string;
}

const NAME = Buffer.from('Noise_IK_25519_AESGCM_SHA256');
const KEY = 32;
const TAG = 16;
export const MOST_BYTES = 65_535;
const NOTHING = Buffer.alloc(0);

export function newSealKeys(): SealKeys {
  const { x, d } = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' });
  return { key: x!, secret: d! };
}

const sha256 = (...parts: Uint8Array[]) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest();
const hmac = (key: Uint8Array, ...parts: Uint8Array[]) => parts.reduce((mac, part) => mac.update(part), createHmac('sha256', key)).digest();

/** Fails for a key that would make the result known to everybody. */
function agree({ key, secret }: SealKeys, other: Uint8Array): Buffer {
  const shared = diffieHellman({
    privateKey: createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: key, d: secret }, format: 'jwk' }),
    publicKey: createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(other).toString('base64url') }, format: 'jwk' }),
  });
  if (shared.every((byte) => byte === 0)) throw new Error('This key is none');
  return shared;
}

/** One direction. Its messages have to be opened in the order in which they were sealed. */
export class Cipher {
  private n = 0;
  constructor(private readonly key: Uint8Array) {}

  private nonce(): Buffer {
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(BigInt(this.n++), 4);
    return nonce;
  }

  seal(plain: Uint8Array, about: Uint8Array = NOTHING): Buffer {
    const cipher = createCipheriv('aes-256-gcm', this.key, this.nonce());
    cipher.setAAD(about);
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  }

  open(sealed: Uint8Array, about: Uint8Array = NOTHING): Buffer {
    if (sealed.length < TAG) throw new Error('Too short');
    const cipher = createDecipheriv('aes-256-gcm', this.key, this.nonce(), { authTagLength: TAG });
    cipher.setAAD(about);
    cipher.setAuthTag(sealed.subarray(sealed.length - TAG));
    return Buffer.concat([cipher.update(sealed.subarray(0, sealed.length - TAG)), cipher.final()]);
  }
}

export interface Sealed {
  out: Cipher;
  in: Cipher;
  /** The same on both sides, and another one if somebody sits between them. */
  hash: Buffer;
}

/** What both have said so far, mixed into the next key. */
class Mixer {
  hash: Buffer;
  private chain: Buffer;
  private cipher: Cipher | null = null;

  constructor(prologue: Uint8Array) {
    this.chain = Buffer.concat([NAME, Buffer.alloc(KEY - NAME.length)]);
    this.hash = sha256(this.chain, prologue);
  }
  add(data: Uint8Array): void {
    this.hash = sha256(this.hash, data);
  }
  private derive(input: Uint8Array): [Buffer, Buffer] {
    const base = hmac(this.chain, input);
    const first = hmac(base, Buffer.from([1]));
    return [first, hmac(base, first, Buffer.from([2]))];
  }
  agree(own: SealKeys, other: Uint8Array): void {
    const [chain, key] = this.derive(agree(own, other));
    this.chain = chain;
    this.cipher = new Cipher(key);
  }
  seal(plain: Uint8Array): Buffer {
    const sealed = this.cipher!.seal(plain, this.hash);
    this.add(sealed);
    return sealed;
  }
  open(sealed: Uint8Array): Buffer {
    const plain = this.cipher!.open(sealed, this.hash);
    this.add(sealed);
    return plain;
  }
  /** The first is for what the device says. */
  split(): [Cipher, Cipher] {
    const [first, second] = this.derive(NOTHING);
    return [new Cipher(first), new Cipher(second)];
  }
}

const bytes = (text: string) => Buffer.from(text, 'base64url');

/** The side that calls. `once`: only for the vectors. */
export function call(own: SealKeys, host: string, prologue: Uint8Array, payload: Uint8Array, once = newSealKeys()): { message: Buffer; answered(message: Uint8Array): { payload: Buffer; sealed: Sealed } } {
  const mixer = new Mixer(prologue);
  const theirs = bytes(host);
  mixer.add(theirs);
  mixer.add(bytes(once.key));
  mixer.agree(once, theirs);
  const key = mixer.seal(bytes(own.key));
  mixer.agree(own, theirs);
  const message = Buffer.concat([bytes(once.key), key, mixer.seal(payload)]);
  return {
    message,
    answered(answer) {
      const new_ = answer.subarray(0, KEY);
      if (new_.length !== KEY) throw new Error('Too short');
      mixer.add(new_);
      mixer.agree(once, new_);
      mixer.agree(own, new_);
      const payload = mixer.open(answer.subarray(KEY));
      const [mine, other] = mixer.split();
      return { payload, sealed: { out: mine, in: other, hash: mixer.hash } };
    },
  };
}

/** The side that is called. It knows who calls, and that they have the other half of that key only once they say something after the answer. */
export function called(own: SealKeys, prologue: Uint8Array, message: Uint8Array): { key: string; payload: Buffer; answer(payload: Uint8Array, once?: SealKeys): { message: Buffer; sealed: Sealed } } {
  const mixer = new Mixer(prologue);
  mixer.add(bytes(own.key));
  const their = message.subarray(0, KEY);
  if (message.length < KEY + KEY + TAG + TAG) throw new Error('Too short');
  mixer.add(their);
  mixer.agree(own, their);
  const theirs = mixer.open(message.subarray(KEY, KEY + KEY + TAG));
  mixer.agree(own, theirs);
  const payload = mixer.open(message.subarray(KEY + KEY + TAG));
  return {
    key: theirs.toString('base64url'),
    payload,
    answer(reply, once = newSealKeys()) {
      mixer.add(bytes(once.key));
      mixer.agree(once, their);
      mixer.agree(once, theirs);
      const sealed = mixer.seal(reply);
      const [other, mine] = mixer.split();
      return { message: Buffer.concat([bytes(once.key), sealed]), sealed: { out: mine, in: other, hash: mixer.hash } };
    },
  };
}
