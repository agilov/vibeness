/**
 * The side of a server at the relay of the cloud. One connection carries all devices: each has a number there, which stands in front
 * of its bytes. What they say is not for the relay, so it sees nothing but these.
 *
 *   relay   {op:'ready'}  {op:'join', peer}  {op:'leave', peer}  {op:'error', code, message, now?}      peer (4 bytes), bytes
 *   server  {op:'drop', peer}                                                                         peer (4 bytes), bytes
 */
import type { Cloud } from './cloud.ts';
import type { Pipe } from './wire.ts';

/** What a server makes of somebody who has come. */
export interface Taken {
  hear(bytes: Uint8Array): void;
  /** They are gone. */
  end(): void;
}

const PING_EVERY_MS = 55_000;
const RETRY_MS = { first: 1_000, most: 15_000 };
/** So long after it was reached, the next try begins quickly again. */
const STEADY_MS = 30_000;

export function serveAt(cloud: Cloud, take: (pipe: Pipe) => Taken, onState: (state: string) => void): { close(): Promise<void> } {
  const peers = new Map<number, Taken>();
  let socket: WebSocket | null = null;
  let isClosed = false;
  let retryMs = RETRY_MS.first;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const say = (own: WebSocket, message: string | Uint8Array<ArrayBuffer>) => {
    if (own.readyState === WebSocket.OPEN) own.send(message);
  };
  const leave = (peer: number) => {
    const taken = peers.get(peer);
    peers.delete(peer);
    taken?.end();
  };
  const join = (own: WebSocket, peer: number) => {
    leave(peer);
    const number = Buffer.alloc(4);
    number.writeUInt32BE(peer);
    peers.set(
      peer,
      take({
        send: (bytes) => say(own, new Uint8Array(Buffer.concat([number, bytes]))),
        close: () => {
          say(own, JSON.stringify({ op: 'drop', peer }));
          if (socket === own) leave(peer);
        },
      }),
    );
  };

  const connect = () => {
    if (isClosed) return;
    const own = cloud.socket('/ws/2/host');
    own.binaryType = 'arraybuffer';
    socket = own;
    let isAlive = true;
    let steady: ReturnType<typeof setTimeout> | undefined;
    const ping = setInterval(() => {
      // After sleep, the connection may be gone without a word.
      if (!isAlive) return over();
      isAlive = false;
      say(own, 'ping');
    }, PING_EVERY_MS);
    /** At once: whoever does not answer any more does not say either that it has closed. */
    const over = () => {
      clearInterval(ping);
      clearTimeout(steady);
      own.close();
      if (socket !== own) return;
      socket = null;
      for (const number of [...peers.keys()]) leave(number);
      if (isClosed) return;
      retry = setTimeout(connect, retryMs);
      retryMs = Math.min(RETRY_MS.most, retryMs * 1.7);
    };
    own.addEventListener('message', ({ data }) => {
      if (socket !== own) return;
      isAlive = true;
      if (typeof data !== 'string') {
        const bytes = Buffer.from(data as ArrayBuffer);
        if (bytes.length > 4) peers.get(bytes.readUInt32BE(0))?.hear(bytes.subarray(4));
        return;
      }
      if (data === 'pong') return;
      let said: { op?: string; peer?: number; code?: string; message?: string; now?: number } | null;
      try {
        said = JSON.parse(data);
      } catch {
        said = null;
      }
      if (typeof said !== 'object' || said === null) return over();
      const { op, peer = -1, code, message, now } = said;
      if ((op === 'join' || op === 'leave') && !(Number.isInteger(peer) && peer >= 0 && peer <= 0xffffffff)) return over();
      if (op === 'ready') {
        steady = setTimeout(() => (retryMs = RETRY_MS.first), STEADY_MS);
        onState('Reached through Vibeness Cloud');
      } else if (op === 'join') join(own, peer);
      else if (op === 'leave') leave(peer);
      else if (op === 'error') {
        if (code === 'clock') cloud.setClock(now);
        else onState(`Vibeness Cloud: ${String(message).slice(0, 300)}`);
        if (code === 'unknown') cloud.leave('This computer was removed from the account');
        // The relay would hold it for a while, for those who come back at once.
        over();
      }
    });
    own.addEventListener('close', over);
    // The end follows.
    own.addEventListener('error', () => {});
  };
  connect();

  return {
    async close() {
      isClosed = true;
      clearTimeout(retry);
      const own = socket;
      if (!own) return;
      const ended = new Promise<void>((r) => own.addEventListener('close', () => r()));
      own.close(1000, 'Leaving');
      // The next core comes under the same name and must not find this one.
      await Promise.race([ended, new Promise((r) => setTimeout(r, 500))]);
    },
  };
}
