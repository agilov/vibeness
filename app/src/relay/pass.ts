/**
 * How a computer says at the relay who it is. This looks at it, on a server and on Cloudflare, so it takes only
 * what both of them have; `passFor` in `hosts/own-relay.ts` makes it.
 *
 * A relay has one key, which everything of its user knows and nobody else. It is never sent: whoever listens on the way, where there may
 * be no certificate, could use it. What is sent is good for two minutes and for one place:
 *
 *   <public key>.<time>.<signature>.<mac>      over `vibeness relay`, the path and the time
 *
 * The signature shows whose name it is (`nodeOf`), so nobody takes the place of another; the mac, that they know the key. It goes as a
 * subprotocol of the WebSocket: a browser has no other place for it.
 */
const VALID_MS = 2 * 60_000;
export const PROTOCOL = 'vibeness-relay';
export const HOST_PATH = '/1/host';
export const appPath = (node: string): string => `/1/app/${node}`;

const bytesOf = (text: string) => new TextEncoder().encode(text);
const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
export const isRelayKey = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{43}$/.test(value);

/** The same as in `hosts/identity.ts`. */
const nodeOf = async (key: string): Promise<string> => `n_${base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(`vibeness node ${key}`)))).slice(0, 32)}`;
/** What is signed. The mac is over this and, in a line of its own, the key that has signed. */
export const textFor = (path: string, time: number | string): string => `vibeness relay\n${path}\n${time}`;
/** `host`: the room is its own. `app`: it wants to talk to the host whose room it is. */
export interface Seat {
  role: 'host' | 'app';
  room: string;
}
export type Admitted = Seat | { code: 'key' | 'clock' | 'pass'; message: string };

/** Null: this is no address of a relay. */
export async function admit(relayKey: string, path: string, protocols: string | null, now = Date.now()): Promise<Admitted | null> {
  const [, room] = /^\/1\/app\/(n_[\w-]{32})$/.exec(path) ?? [];
  if (!room && path !== HOST_PATH) return null;
  const [, key, time, signature, mac] = /(?:^|,)\s*([\w-]{43})\.(\d{13})\.([\w-]{86})\.([\w-]{43})\s*(?:,|$)/.exec(protocols ?? '') ?? [];
  if (!key || !time || !signature || !mac) return { code: 'pass', message: 'This is a relay of Vibeness, and nobody has said who they are' };
  try {
    const text = textFor(path, time);
    if (!(await crypto.subtle.verify('HMAC', await crypto.subtle.importKey('raw', fromBase64url(relayKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']), fromBase64url(mac), bytesOf(`${text}\n${key}`)))) return { code: 'key', message: 'The relay has another key. Get its link again' };
    const own = await crypto.subtle.importKey('raw', fromBase64url(key), { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify('Ed25519', own, fromBase64url(signature), bytesOf(text)))) return { code: 'pass', message: 'This computer has not shown who it is' };
  } catch {
    return { code: 'pass', message: 'This computer has not shown who it is' };
  }
  // Only whoever knows the key learns what time it is here.
  if (Math.abs(now - Number(time)) > VALID_MS) return { code: 'clock', message: 'The clock of this computer is wrong' };
  return room ? { role: 'app', room } : { role: 'host', room: await nodeOf(key) };
}
