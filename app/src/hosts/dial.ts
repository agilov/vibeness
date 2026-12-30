/** The way from a desktop to a host: straight to its address, or through a relay. */
import { appPath } from '../relay/pass.ts';
import type { Identity } from './identity.ts';
import { setClock, socketTo } from './own-relay.ts';
import type { Pipe } from './wire.ts';

export interface Address {
  mode: 'direct' | 'relay';
  /** Of the host, or of the relay. */
  url: string;
  /** Of the relay. */
  pass?: string;
  /** Its name at the relay. */
  node: string;
  /** Its public key: whoever cannot use the other half is not this host. */
  key: string;
}

/** Where a server listens for devices, below its address. */
export const DIRECT_PATH = '/host';
const ANSWERS_WITHIN_MS = 12_000;
const PING_EVERY_MS = 55_000;

const isHere = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** What is sealed is safe on the way; who asks for whom, and when, is not for everybody either. */
export function checkUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new Error(`${text} is not an address`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isHere(url))) throw new Error('The address of a host has to begin with https://');
  if (url.username || url.password || url.search || url.hash) throw new Error('The address may only have a name and a path');
  return url.href.replace(/\/+$/, '');
}

interface Listener {
  /** The host is there and hears. */
  ready(): void;
  /** Whatever this throws ends the connection. */
  bytes(bytes: Uint8Array): void;
  /** The relay is there, and the host is not. It goes on when the host comes. */
  waits(): void;
  /** Once, also when it never began. */
  end(why: string): void;
}

export function dial({ mode, url, pass, node }: Address, identity: Identity, on: Listener): Pipe {
  const relay = mode === 'relay' ? { url, key: pass! } : null;
  let isOver = false;
  let isReady = false;
  let isAlive = true;
  let ping: ReturnType<typeof setInterval> | undefined;

  const end = (why: string) => {
    if (isOver) return;
    isOver = true;
    clearInterval(ping);
    clearTimeout(late);
    socket.close();
    on.end(why);
  };
  const late = setTimeout(() => end('It does not answer'), ANSWERS_WITHIN_MS);
  const ready = () => {
    clearTimeout(late);
    isReady = true;
    on.ready();
  };
  const socket = relay ? socketTo(relay, identity, appPath(node)) : new WebSocket(`${url.replace(/^http/, 'ws')}${DIRECT_PATH}`);
  socket.binaryType = 'arraybuffer';

  socket.addEventListener('open', () => {
    if (!relay) ready();
    ping = setInterval(() => {
      if (!isAlive) return end('It does not answer any more');
      isAlive = false;
      socket.send('ping');
    }, PING_EVERY_MS);
  });
  socket.addEventListener('message', ({ data }) => {
    isAlive = true;
    if (isOver || data === 'pong') return;
    if (typeof data !== 'string') {
      try {
        return on.bytes(new Uint8Array(data as ArrayBuffer));
      } catch (error) {
        return end(`The connection was disturbed: ${error instanceof Error ? error.message : error}`);
      }
    }
    if (!relay) return;
    let said: { op?: string; online?: boolean; code?: string; message?: string; now?: number } | null;
    try {
      said = JSON.parse(data);
    } catch {
      said = null;
    }
    if (typeof said !== 'object' || said === null) return end('The relay says what cannot be understood');
    const { op, online, code, message, now } = said;
    if (op === 'host') {
      if (online) return isReady ? end('The host has begun anew') : ready();
      if (isReady) return end('The host has left the relay');
      clearTimeout(late);
      on.waits();
    } else if (op === 'error') {
      if (code === 'clock') setClock(relay, now);
      end(String(message).slice(0, 300));
    }
  });
  socket.addEventListener('close', () => end(isReady ? 'The connection was lost' : `${relay ? 'The relay' : 'The host'} cannot be reached`));
  // The end follows.
  socket.addEventListener('error', () => {});

  return {
    send: (bytes) => void (socket.readyState === WebSocket.OPEN && socket.send(new Uint8Array(bytes))),
    close: () => end('Closed'),
  };
}
