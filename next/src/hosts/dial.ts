/** The way from a desktop to a server: straight to its address, or through a relay that only sees sealed frames. */
import { randomBytes } from 'node:crypto';
import { ChunkReassembler, deriveSharedAesKey, encryptTunnelMessage, normalizeRelayWsUrl, type RelayWireMessage, type SerializedKeyPair } from '../../../packages/protocol/src/relay-protocol.ts';
import { asRelayMessage, type StableMessage } from './stable.ts';

export interface Address {
  mode: 'direct' | 'relay';
  url: string;
  /** Its name at the relay. */
  node: string;
  /** Its public key: whoever cannot use the other half is not this host. */
  key: string;
}

/** Where a server listens for devices, below its address. */
export const DIRECT_PATH = '/host';
const ANSWERS_WITHIN_MS = 12_000;
/** A relay cuts them off at half of it. */
const MOST_LETTERS = 1_048_576;
const PING_EVERY_MS = 55_000;

const isHere = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** What is sealed is safe on the way; who asks for whom, and when, is not for everybody either. */
export function checkUrl(text: string, mode: Address['mode']): string {
  const [safe, plain] = mode === 'relay' ? ['wss:', 'ws:'] : ['https:', 'http:'];
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new Error(`${text} is not an address`);
  }
  if (url.protocol !== safe && !(url.protocol === plain && isHere(url))) throw new Error(`The address of a ${mode === 'relay' ? 'relay' : 'host'} has to begin with ${safe}//`);
  if (url.username || url.password || url.search || url.hash) throw new Error('The address may only have a name and a path');
  return url.href.replace(/\/+$/, '');
}

interface Listener {
  /** The host is there and hears. */
  ready(): void;
  message(message: StableMessage): void;
  /** The relay is there, and the host is not. It goes on when the host comes. */
  waits(): void;
  /** Once, also when it never began. */
  end(why: string): void;
}

export function dial({ mode, url, node, key }: Address, keys: SerializedKeyPair, on: Listener): { send(message: StableMessage): void; close(): void } {
  // Another one for every connection: what the relay still has for the one before does not come here.
  const id = `c_${randomBytes(12).toString('hex')}`;
  const secret = deriveSharedAesKey(keys.privateKeyJwk, key, node);
  secret.catch(() => {});
  const isRelay = mode === 'relay';
  const frames = new ChunkReassembler();
  let isOver = false;
  let isReady = false;
  let isAlive = true;
  let sending: Promise<unknown> = Promise.resolve();
  let reading: Promise<unknown> = Promise.resolve();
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
    // Another process of the host knows nothing of us.
    if (isReady) return end('The host has begun anew');
    isReady = true;
    on.ready();
  };
  const socket = new WebSocket(isRelay ? normalizeRelayWsUrl(url, `/ws/client/${encodeURIComponent(node)}?clientId=${id}`) : normalizeRelayWsUrl(url, DIRECT_PATH));
  const say = (message: RelayWireMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const read = async (frame: Extract<RelayWireMessage, { op: 'e2ee' }>) => {
    let message: StableMessage | null;
    try {
      message = (await frames.decryptFrame(await secret, frame)) as StableMessage | null;
    } catch {
      // Not from the host.
      return;
    }
    try {
      if (!isOver && message && typeof message === 'object') on.message(message);
    } catch (error) {
      end(`It says what cannot be understood: ${error instanceof Error ? error.message : error}`);
    }
  };

  socket.addEventListener('open', () => {
    if (isRelay) say({ op: 'register_client', nodeId: node, clientId: id, clientPubKey: keys.publicKeyB64 });
    else ready();
    ping = setInterval(() => {
      if (!isAlive) return end('It does not answer any more');
      isAlive = false;
      socket.send('ping');
    }, PING_EVERY_MS);
  });
  socket.addEventListener('message', ({ data }) => {
    isAlive = true;
    if (typeof data !== 'string' || data === 'pong' || data.length > MOST_LETTERS) return;
    let message: RelayWireMessage;
    try {
      message = JSON.parse(data) as RelayWireMessage;
    } catch {
      return;
    }
    if (message?.op === 'e2ee') {
      if (typeof message.iv !== 'string' || typeof message.ct !== 'string' || message.msgId !== undefined) return;
      const frame = message;
      reading = reading.then(() => read(frame));
    } else if (!isRelay) return;
    else if (message?.op === 'client_registered' || message?.op === 'daemon_status') {
      if (message.op === 'client_registered' ? message.daemonOnline : message.online) return ready();
      if (isReady) return end('The host has left its relay');
      clearTimeout(late);
      on.waits();
    } else if (message?.op === 'error') end('The relay has refused the connection');
  });
  socket.addEventListener('close', () => end(isReady ? 'The connection was lost' : `${isRelay ? 'The relay' : 'The host'} cannot be reached`));
  // The end follows.
  socket.addEventListener('error', () => {});

  return {
    send(message) {
      sending = sending.then(async () => {
        for (const frame of await encryptTunnelMessage(await secret, asRelayMessage(message), 'client', id, keys.publicKeyB64)) say(frame);
      }).catch(() => end('The keys do not fit'));
    },
    close: () => end('Closed'),
  };
}
