import { bytesToBase64Url, base64UrlToBytes, ChunkReassembler, deriveSharedAesKey, encryptTunnelMessage, type RelayWireMessage } from '../../../packages/protocol/src/relay-protocol.ts';
import type { RelayClient, RelayIdentity, RelayMessage, RelayOptions } from '../sdk/relay.ts';

/** A connection that somebody has opened to this computer, of whatever kind. */
export interface Socket {
  send(text: string): void;
  close(): void;
  onText(on: (text: string) => void): void;
  onClose(on: () => void): void;
}

let count = 0;
const MOST_WAITING = 256;

/** The same frames as through a relay, without one: whoever holds the devices need not know the difference. */
export function takeDirect(socket: Socket, origin: string | undefined, identity: RelayIdentity, { onMessage, onLeave }: Pick<RelayOptions, 'onMessage' | 'onLeave'>): void {
  const frames = new ChunkReassembler();
  let peer: (RelayClient & { secret: Promise<CryptoKey> }) | null = null;
  let reading: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const say = (message: RelayWireMessage) => socket.send(JSON.stringify(message));

  const meet = (id: string, key: string) => {
    const secret = deriveSharedAesKey(identity.keys.privateKeyJwk, key, identity.node);
    secret.catch(() => {});
    let sending: Promise<unknown> = Promise.resolve();
    return {
      id: `direct ${++count}`, key, origin, secret,
      send: (message: RelayMessage) => {
        const sent = sending.then(async () => {
          for (const frame of await encryptTunnelMessage(await secret, message, 'daemon', id)) say(frame);
        });
        sending = sent.catch(() => {});
        return sent;
      },
    };
  };

  socket.onText((text) => {
    if (text === 'ping') return socket.send('pong');
    let frame: Extract<RelayWireMessage, { op: 'e2ee' }>;
    try {
      frame = JSON.parse(text);
    } catch {
      return socket.close();
    }
    const { op, iv, ct, clientId, senderPubKey, msgId } = frame ?? {};
    if (op !== 'e2ee' || typeof iv !== 'string' || typeof ct !== 'string' || typeof clientId !== 'string' || msgId !== undefined || ++waiting > MOST_WAITING) return socket.close();
    if (!peer && typeof senderPubKey !== 'string') return socket.close();
    const own = (peer ??= meet(clientId, senderPubKey!));
    reading = reading
      .then(async () => {
        const message = await frames.decryptFrame(await own.secret, frame);
        if (message && typeof message === 'object') await onMessage(own, message, bytesToBase64Url(base64UrlToBytes(iv)));
      })
      // It cannot be read: whoever has written it does not have the key.
      .catch(() => socket.close())
      .finally(() => waiting--);
  });
  socket.onClose(() => peer && onLeave(peer));
}
