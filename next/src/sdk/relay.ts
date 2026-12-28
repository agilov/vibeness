/**
 * The side of a computer that others reach through the relay (`apps/relay`), in the protocol of today. Whoever they are and
 * what they may do is the matter of the feature that opens it. No state here: the SDK is in every feature.
 */
import { randomBytes } from 'node:crypto';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  ChunkReassembler,
  deriveSharedAesKey,
  encodePairingToken,
  encryptTunnelMessage,
  generateIdentityKeyPair,
  normalizeRelayWsUrl,
  type PairingTokenPayload,
  type RelayWireMessage,
  type SerializedKeyPair,
  type TunnelInnerMessage,
} from '../../../packages/protocol/src/relay-protocol.ts';

export type RelayMessage = TunnelInnerMessage;
type Frame = Extract<RelayWireMessage, { op: 'e2ee' }>;

/**
 * Who this computer is at a relay. The relay gets `secret` as it is, so every relay should know another identity: with
 * that of another one it could take its place there.
 */
export interface RelayIdentity {
  node: string;
  secret: string;
  keys: SerializedKeyPair;
}

export const newRelayIdentity = async (): Promise<RelayIdentity> => ({
  node: `node_${randomBytes(8).toString('hex')}`,
  secret: randomBytes(24).toString('hex'),
  keys: await generateIdentityKeyPair(),
});

/** What the other side needs to find this computer. `secret` says that it was meant, and not who it is. */
export const pairingLink = (url: string, { node, keys }: RelayIdentity, more: Pick<PairingTokenPayload, 'name' | 'secret' | 'access' | 'platform'>): string =>
  encodePairingToken({ v: 1, mode: 'relay', nodeId: node, relayUrl: url, hostPubKey: keys.publicKeyB64, ...more });

/** Somebody at the other end. */
export interface RelayClient {
  readonly id: string;
  /** Its public key. It has the other half, or nothing of what it says could be read. */
  readonly key: string;
  /** The website, as the browser has told it to the relay. */
  readonly origin: string | undefined;
  /** In the order in which it was called. */
  send(message: RelayMessage): Promise<void>;
}

export interface RelayOptions {
  url: string;
  identity: RelayIdentity;
  /**
   * The messages of one client come one after the other: the next one waits for the end of this. `mark` is another one for every
   * message, also for the same words. A relay can send again what it has seen before, and then the mark is the same.
   */
  onMessage(client: RelayClient, message: RelayMessage, mark: string): unknown;
  /** Its connection has ended. It may come back as the same client. */
  onLeave(client: RelayClient): void;
  onState(online: boolean): void;
  /** Of how many frames a message may consist; 1 by default. Each has up to 180 kB. */
  mostFrames?: number;
}

export interface Relay {
  /** Finishes what has arrived, and leaves. */
  close(): Promise<void>;
}

const MOST_CLIENTS = 32;
/** Messages of one client that wait for their turn. */
const MOST_WAITING = 64;
/** A relay cuts them off at half of it. */
const MOST_LETTERS = 1_048_576;
const PING_EVERY_MS = 55_000;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 15_000;

interface Peer extends RelayClient {
  secret: Promise<CryptoKey>;
  frames: ChunkReassembler;
  /** It has said something that could be read. */
  isKnown: boolean;
  isAway: boolean;
  waiting: number;
  reading: Promise<unknown>;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function openRelay({ url, identity, onMessage, onLeave, onState, mostFrames = 1 }: RelayOptions): Relay {
  const peers = new Map<string, Peer>();
  let socket: WebSocket | null = null;
  let isClosed = false;
  let isOnline = false;
  let retryMs = FIRST_RETRY_MS;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const say = (message: RelayWireMessage) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const tell = (online: boolean) => {
    if (online === isOnline) return;
    isOnline = online;
    onState(online);
  };

  const meet = (id: string, key: string, origin: string | undefined): Peer => {
    const secret = deriveSharedAesKey(identity.keys.privateKeyJwk, key, identity.node);
    // Whoever has sent a key that is none hears nothing.
    secret.catch(() => {});
    let sending: Promise<unknown> = Promise.resolve();
    const peer: Peer = {
      id, key, origin, secret, frames: new ChunkReassembler(), isKnown: false, isAway: false, waiting: 0, reading: Promise.resolve(),
      send: (message) => {
        const sent = sending.then(async () => {
          for (const frame of await encryptTunnelMessage(await secret, message, 'daemon', id)) say(frame);
        });
        sending = sent.catch(() => {});
        return sent;
      },
    };
    peers.set(id, peer);
    return peer;
  };

  const read = async (peer: Peer, frame: Frame) => {
    let message: RelayMessage | null;
    try {
      message = await peer.frames.decryptFrame(await peer.secret, frame);
    } catch {
      // The name must stay free for the one who can be read.
      if (!peer.isKnown && peers.get(peer.id) === peer) peers.delete(peer.id);
      return;
    }
    peer.isKnown = true;
    // The same bytes can be written in several ways.
    if (message && typeof message === 'object') await onMessage(peer, message, bytesToBase64Url(base64UrlToBytes(frame.iv)));
  };

  const take = (frame: Frame) => {
    const { clientId: id, senderPubKey: key, origin, chunkTotal, chunkIdx } = frame;
    if (typeof id !== 'string' || typeof frame.iv !== 'string' || typeof frame.ct !== 'string') return;
    // They are kept until all are there, so nobody may announce any number of them.
    if (frame.msgId !== undefined && (!Number.isInteger(chunkTotal) || chunkTotal! > mostFrames || !Number.isInteger(chunkIdx))) return;
    let peer = peers.get(id);
    if (!peer) {
      if (typeof key !== 'string') return;
      if (peers.size >= MOST_CLIENTS) for (const old of peers.values()) if (old.isAway) peers.delete(old.id);
      if (peers.size >= MOST_CLIENTS) return;
      peer = meet(id, key, origin);
    }
    // It stays the same website as long as it has this name.
    if (peer.origin !== origin || peer.waiting >= MOST_WAITING) return;
    peer.isAway = false;
    peer.waiting++;
    const own = peer;
    own.reading = own.reading.then(() => read(own, frame)).catch((error) => console.error('Relay:', error)).finally(() => own.waiting--);
  };

  const hear = (text: string) => {
    let message: RelayWireMessage;
    try {
      message = JSON.parse(text) as RelayWireMessage;
    } catch {
      return;
    }
    if (message?.op === 'daemon_registered') {
      retryMs = FIRST_RETRY_MS;
      tell(true);
    } else if (message?.op === 'e2ee') take(message);
    else if (message?.op === 'client_disconnected') {
      const peer = peers.get(message.clientId);
      // Kept for a while: this may be about a connection that it has replaced already.
      if (peer) peer.isAway = true;
      if (peer) onLeave(peer);
    } else if (message?.op === 'error' && message.code === 'NODE_SECRET_MISMATCH') {
      // Somebody else has this name there, and it will not get better.
      isClosed = true;
      socket?.close();
    }
  };

  const connect = () => {
    if (isClosed) return;
    let own: WebSocket;
    try {
      own = new WebSocket(normalizeRelayWsUrl(url, `/ws/daemon/${encodeURIComponent(identity.node)}`));
    } catch {
      return again();
    }
    socket = own;
    let isAlive = true;
    let ping: ReturnType<typeof setInterval> | undefined;
    own.addEventListener('open', () => {
      say({ op: 'register_daemon', nodeId: identity.node, daemonSecret: identity.secret, hostPubKey: identity.keys.publicKeyB64 });
      ping = setInterval(() => {
        // After sleep, the connection may be gone without a word.
        if (!isAlive) return own.close();
        isAlive = false;
        own.send('ping');
      }, PING_EVERY_MS);
    });
    own.addEventListener('message', ({ data }) => {
      isAlive = true;
      const text = typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer);
      if (text !== 'pong' && text.length <= MOST_LETTERS) hear(text);
    });
    own.addEventListener('close', () => {
      clearInterval(ping);
      if (socket !== own) return;
      socket = null;
      for (const peer of peers.values()) onLeave(peer);
      peers.clear();
      tell(false);
      again();
    });
    // The end follows.
    own.addEventListener('error', () => {});
  };
  const again = () => {
    if (isClosed) return;
    retry = setTimeout(connect, retryMs);
    retryMs = Math.min(LAST_RETRY_MS, Math.round(retryMs * 1.7));
  };
  connect();

  return {
    async close() {
      isClosed = true;
      clearTimeout(retry);
      const own = socket;
      if (!own) return;
      await Promise.race([Promise.all([...peers.values()].map((p) => p.reading)), wait(1_500)]);
      const ended = new Promise<void>((r) => own.addEventListener('close', () => r()));
      own.close(1000, 'Leaving');
      // The next one at this address must not find this one.
      await Promise.race([ended, wait(500)]);
    },
  };
}
