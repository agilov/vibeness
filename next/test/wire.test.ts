import { expect, test } from 'bun:test';
import { createPrivateKey } from 'node:crypto';
import { newIdentity } from '../src/hosts/identity.ts';
import { call, called, Cipher, newSealKeys, type SealKeys, type Sealed } from '../src/hosts/noise.ts';
import { Asking, greet, greeted, Session } from '../src/hosts/wire.ts';

const hex = (text: string) => Buffer.from(text, 'hex');
/** From the 32 secret bytes alone. */
function keysOf(secret: string): SealKeys {
  const { x, d } = createPrivateKey({ key: Buffer.concat([hex('302e020100300506032b656e04220420'), hex(secret)]), format: 'der', type: 'pkcs8' }).export({ format: 'jwk' });
  return { key: x!, secret: d! };
}

/** Of https://github.com/haskell-cryptography/cacophony, Noise_IK_25519_AESGCM_SHA256. */
const VECTOR = {
  prologue: '4a6f686e2047616c74',
  device: 'e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1', deviceOnce: '893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a',
  host: '4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893', hostOnce: 'bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b',
  hash: '669c8640d9e42a3cda2f232f78597ceefb01daa6e3df81181ccce6fc6b5026bf',
  messages: [
    ['4c756477696720766f6e204d69736573', 'ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79444e417bc55c7a8166c993356c1be41ef67818a292426f301556c7f26b21d25ddb097153891a9a956cff47b83e63ad8d701c1342c209cff1ca5ecd43402762ac249e3bd3a4c0a145fe07cb5dae28ea13a3'],
    ['4d757272617920526f746862617264', '95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843af2ccf9972e22afc67aeafcd25162f7f98c363b7762e3e4cb7d272e39f27a5'],
    ['462e20412e20486179656b', '66acfc92e3197de166809e6d4d5d003dcc819a84bc3522ca53c9d9'],
    ['4361726c204d656e676572', '71f89aa6533a6de70b0826864dd75f60806ee40170c16290189eb3'],
    ['4a65616e2d426170746973746520536179', '4795a3423550c8bf00386bd496a3e2c76c10669d2a75ab8f79b5094c5412a25705'],
    ['457567656e2042f6686d20766f6e2042617765726b', 'aa0bb39097555c918e40be82abc2b909eb79d9eb87adb07e268fc37323a6cf904fd01fb391'],
  ] as const,
};

test('the handshake is that of the published vectors', () => {
  const [device, host] = [keysOf(VECTOR.device), keysOf(VECTOR.host)];
  const [first, second, ...rest] = VECTOR.messages;
  const calling = call(device, host.key, hex(VECTOR.prologue), hex(first[0]), keysOf(VECTOR.deviceOnce));
  expect(calling.message.toString('hex')).toBe(first[1]);
  const being = called(host, hex(VECTOR.prologue), calling.message);
  expect([being.key, being.payload.toString('hex')]).toEqual([device.key, first[0]]);
  const answer = being.answer(hex(second[0]), keysOf(VECTOR.hostOnce));
  expect(answer.message.toString('hex')).toBe(second[1]);
  const { payload, sealed } = calling.answered(answer.message);
  expect(payload.toString('hex')).toBe(second[0]);
  expect([sealed.hash.toString('hex'), answer.sealed.hash.toString('hex')]).toEqual([VECTOR.hash, VECTOR.hash]);
  rest.forEach(([plain, wire], i) => {
    const [from, to] = i % 2 === 0 ? [sealed, answer.sealed] : [answer.sealed, sealed];
    expect(from.out.seal(hex(plain)).toString('hex')).toBe(wire);
    expect(to.in.open(hex(wire)).toString('hex')).toBe(plain);
  });
});

test('a key that would make the secret known to everybody is refused', () => {
  const host = newSealKeys();
  for (const key of ['00'.repeat(32), `01${'00'.repeat(31)}`]) expect(() => called(host, Buffer.alloc(0), Buffer.concat([hex(key), Buffer.alloc(90)]))).toThrow();
});

/** Two ends whose messages somebody carries. */
function pair() {
  const [device, host] = [newIdentity(), newIdentity()];
  const { first, answered } = greet(device.seal, { node: host.node, key: host.seal.key }, { name: 'desk' });
  const there = greeted(host.seal, host.node, first)!;
  expect([there.key, there.hello]).toEqual([device.seal.key, { name: 'desk' }]);
  const { bytes, sealed } = there.answer({ name: 'box', platform: 'x', version: '1', talk: 1 });
  const here = answered(bytes);
  const end = (own: Sealed) => {
    const out: Uint8Array[] = [];
    const heard: Array<[any, string | null]> = [];
    let isClosed = false;
    const session = new Session(own, { send: (b) => out.push(b), close: () => (isClosed = true) }, false, (value, data) => heard.push([value, data && data.length < 1e6 ? data.toString() : null]));
    return { session, out, heard, isClosed: () => isClosed };
  };
  return { here: end(here.sealed), there: end(sealed) };
}
type End = ReturnType<typeof pair>['here'];
const carry = (from: End, to: End) => {
  let bytes = 0;
  for (let next = from.out.shift(); next; next = from.out.shift()) (bytes += next.length), to.session.hear(next);
  return bytes;
};
const settle = (a: End, b: End) => {
  while (carry(a, b) + carry(b, a) > 0);
};

test('who greets with the key of another host, or for another one, is not understood', () => {
  const [device, host, other] = [newIdentity(), newIdentity(), newIdentity()];
  expect(() => greeted(host.seal, host.node, greet(device.seal, { node: host.node, key: other.seal.key }, { name: 'x' }).first)).toThrow();
  expect(() => greeted(host.seal, host.node, greet(device.seal, { node: other.node, key: host.seal.key }, { name: 'x' }).first)).toThrow();
  expect(greeted(host.seal, host.node, Buffer.from([3, 1, 2]))).toBeNull();
  // What a host answers to one cannot be told to another.
  const [a, b] = [1, 2].map(() => greet(device.seal, { node: host.node, key: host.seal.key }, { name: 'x' }));
  const { bytes } = greeted(host.seal, host.node, a!.first)!.answer({ refused: 'no' });
  expect(() => b!.answered(bytes)).toThrow();
});

test('messages of every size, with data and without', () => {
  const { here, there } = pair();
  const large = 'ä€😀'.repeat(300_000);
  here.session.say({ a: 1 });
  here.session.say({ large });
  here.session.say({ with: 'data' }, { data: Buffer.from('x'.repeat(200_000)) });
  here.session.say({ with: 'nothing' }, { data: Buffer.alloc(0) });
  settle(here, there);
  expect(there.heard).toEqual([[{ a: 1 }, null], [{ large }, null], [{ with: 'data' }, 'x'.repeat(200_000)], [{ with: 'nothing' }, '']]);
});

test('a large message does not hold up the others, and each line stays in order', () => {
  const { here, there } = pair();
  here.session.say({ large: 'x'.repeat(10_000_000) }, { line: 7 });
  for (let n = 0; n < 50; n++) here.session.say({ n });
  here.session.say({ last: true }, { line: 7 });
  // No more is on its way than fits in the window, so what comes later does not wait behind all of it.
  expect(here.out.length).toBe(16);
  let first = 0;
  while (there.heard.length === 0) first += carry(here, there) + carry(there, here);
  expect(first).toBeLessThan(3_000_000);
  settle(here, there);
  expect(there.heard.map(([v]) => v.n ?? Object.keys(v)[0])).toEqual([...Array.from({ length: 50 }, (_, n) => n), 'large', 'last']);
});

test('several that are too large together go one after the other', () => {
  const { here, there } = pair();
  const data = Buffer.alloc(60 * 1024 * 1024);
  for (let line = 1; line <= 4; line++) here.session.say({ line }, { line, data });
  expect(() => here.session.say({}, { data: Buffer.alloc(129 * 1024 * 1024) })).toThrow('too large');
  here.session.say({ small: true });
  settle(here, there);
  expect(there.heard.map(([v]) => v.line ?? 'small').sort()).toEqual([1, 2, 3, 4, 'small']);
  expect(here.isClosed()).toBe(false);
});

test('what is left out, repeated, mixed, changed or turned around is noticed at once', () => {
  const tricks: Record<string, (all: Uint8Array[]) => Uint8Array[]> = {
    'left out': ([, b]) => [b!],
    repeated: ([a]) => [a!, a!],
    mixed: ([a, b]) => [b!, a!],
    changed: ([a]) => [a!.map((byte, i) => (i === 7 ? byte ^ 1 : byte))],
    shorter: ([a]) => [a!.subarray(0, -1)],
    empty: () => [new Uint8Array(0)],
  };
  for (const [name, trick] of Object.entries(tricks)) {
    const { here, there } = pair();
    here.session.say({ n: 1 });
    here.session.say({ n: 2 });
    expect(() => trick(here.out).forEach((bytes) => there.session.hear(bytes)), name).toThrow();
  }
  const { here } = pair();
  here.session.say({ n: 1 });
  expect(() => here.session.hear(here.out[0]!)).toThrow();
});

test('what makes no sense inside of the seal ends it, too', () => {
  const whole = (text: string) => Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from(text)]);
  const nonsense: Buffer[] = [
    whole('"text"'), whole('{'), whole('null'), Buffer.from([0]), Buffer.from([9, 9]), Buffer.from([1, 0, 0, 0, 5]), Buffer.from([1, 255]),
    Buffer.from([0, 2, 0, 0, 0]), Buffer.from([0, 2, 0, 0, 255, 255, 255, 255, 1]),
  ];
  const key = Buffer.alloc(32, 7);
  for (const plain of nonsense) {
    const session = new Session({ in: new Cipher(key), out: new Cipher(key), hash: key }, { send() {}, close() {} }, false, () => {});
    expect(() => session.hear(new Cipher(key).seal(plain)), plain.toString('hex')).toThrow();
  }
  // Pieces of nothing would cost us more than whoever sends them.
  for (const piece of [Buffer.alloc(0), Buffer.alloc(100)]) {
    const session = new Session({ in: new Cipher(key), out: new Cipher(key), hash: key }, { send() {}, close() {} }, false, () => {});
    expect(() => session.hear(new Cipher(key).seal(Buffer.concat([Buffer.from([0, 1, 0, 0]), piece])))).toThrow('Not a message');
  }
  // Whoever was not let in says little.
  const stranger = new Session({ in: new Cipher(key), out: new Cipher(key), hash: key }, { send() {}, close() {} }, true, () => {});
  expect(() => stranger.hear(new Cipher(key).seal(Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(20_000)])))).toThrow('too large');
  // A message without an end, on one line or on many.
  for (const lineOf of [() => 0, (n: number) => n]) {
    const session = new Session({ in: new Cipher(key), out: new Cipher(key), hash: key }, { send() {}, close() {} }, false, () => {});
    const from = new Cipher(key);
    const piece = Buffer.alloc(60_000);
    expect(() => {
      for (let n = 0; n < 5_000; n++) session.hear(from.seal(Buffer.concat([Buffer.from([0, 1, lineOf(n) >> 8, lineOf(n) & 255]), piece])));
    }).toThrow(/too large|Too much/);
  }
});

test('somebody who takes nothing does not fill the memory', () => {
  const { here } = pair();
  for (let n = 0; n < 40 && !here.isClosed(); n++) here.session.say({ x: 'x'.repeat(10_000_000) });
  expect(here.isClosed()).toBe(true);
  expect(here.out.length).toBeLessThanOrEqual(16);
});

test('the number is the same for both, and another one with somebody between them', () => {
  const [device, host, middle] = [newIdentity(), newIdentity(), newIdentity()];
  const meet = (from: typeof device, to: { node: string; key: string }, own: typeof device, asks: string, asked: string) => {
    const { first, answered } = greet(from.seal, to, { name: 'x', asks });
    const there = greeted(own.seal, to.node, first)!.answer({ name: 'x', platform: '', version: '1', talk: 1, asked });
    return [answered(there.bytes).sealed.hash, there.sealed.hash] as const;
  };
  const { half, asks } = Asking.begin();
  const asked = Asking.begin().half;
  expect(Asking.fits(half, asks)).toBe(true);
  for (const wrong of [asked, '', null, half.slice(1)]) expect(Asking.fits(wrong, asks)).toBe(false);
  const [a, b] = meet(device, { node: host.node, key: host.seal.key }, host, asks, asked);
  expect(Asking.code(a, half, asked)).toBe(Asking.code(b, half, asked));
  expect(Asking.code(a, half, asked)).toMatch(/^\d{6}$/);
  // The relay has named its own key as that of the host.
  const [seenHere] = meet(device, { node: host.node, key: middle.seal.key }, middle, asks, asked);
  const [, seenThere] = meet(middle, { node: host.node, key: host.seal.key }, host, asks, asked);
  expect(Asking.code(seenHere, half, asked)).not.toBe(Asking.code(seenThere, half, asked));
});
