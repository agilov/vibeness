/**
 * Both sides of the first connection between a desktop and a server as they were when it was made, written down once more from
 * `src/hosts/stable.ts` and **never changed**: they stand for the ones that are out there. If a test with these fails, the change is wrong.
 */
import { base64ToBytes, base64UrlToBytes, bytesToBase64, bytesToBase64Url, deriveSharedAesKey, type SerializedKeyPair } from '../../packages/protocol/src/relay-protocol.ts';

type Message = Record<string, any>;
const nonce = () => bytesToBase64Url(crypto.getRandomValues(new Uint8Array(18)));

async function seal(key: CryptoKey, message: Message, from: string, clientId: string, senderPubKey?: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(message))));
  return JSON.stringify({ op: 'e2ee', from, clientId, senderPubKey, iv: bytesToBase64Url(iv), ct: bytesToBase64(ct) });
}
async function open(key: CryptoKey, { iv, ct }: { iv: string; ct: string }): Promise<Message> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64UrlToBytes(iv).slice() }, key, base64ToBytes(ct).slice());
  return JSON.parse(new TextDecoder().decode(plain));
}
/** One after the other, in the order they came. */
const inOrder = () => {
  let last: Promise<unknown> = Promise.resolve();
  return (work: () => Promise<unknown>) => void (last = last.then(work).catch(() => {}));
};

export interface OldEnd {
  /** The first answer. */
  first: Message;
  /** Everything else that was said, put together. */
  heard: any[];
  say(value: unknown): void;
  /** A message as it is, right or wrong. */
  raw(message: Message): void;
  /** An answer to `value` with its number. */
  ask(value: Message): Promise<any>;
  isOpen(): boolean;
  close(): void;
}

function talk(session: string, by: 'device' | 'host', send: (message: Message) => void) {
  const heard: any[] = [];
  let n = 0;
  let had = 0;
  let parts = '';
  return {
    heard,
    say: (value: unknown) => {
      const text = JSON.stringify(value);
      for (let at = 0; at < text.length; at += 50_000) send({ t: 'say', s: session, by, n: ++n, d: text.slice(at, at + 50_000), ...(at + 50_000 < text.length && { more: true }) });
    },
    hear: (m: Message) => {
      if (m.t !== 'say' || m.s !== session || m.by === by) return;
      if (m.n !== ++had) throw new Error(`Number ${m.n} came after ${had - 1}`);
      if (had % 16 === 0) send({ t: 'had', s: session, by, n: had });
      parts += m.d;
      if (m.more) return;
      heard.push(JSON.parse(parts));
      parts = '';
    },
  };
}

/** A desktop from then. `secret` is that of a link. */
export async function oldDevice(url: string, node: string, hostKey: string, keys: SerializedKeyPair, secret?: string, headers: Record<string, string> = {}): Promise<OldEnd> {
  const key = await deriveSharedAesKey(keys.privateKeyJwk, hostKey, node);
  const socket = new WebSocket(`${url.replace(/^http/, 'ws')}/host`, { headers } as never);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('close', () => reject(new Error('closed')));
  });
  const own = nonce();
  const sending = inOrder();
  const send = (message: Message) => sending(async () => socket.send(await seal(key, message, 'client', 'old', keys.publicKeyB64)));
  let end!: ReturnType<typeof talk>;
  const reading = inOrder();
  const first = await new Promise<Message>((resolve, reject) => {
    socket.addEventListener('close', () => reject(new Error('closed')));
    socket.addEventListener('message', ({ data }) => reading(async () => {
      const message = await open(key, JSON.parse(String(data)));
      if (end) return end.hear(message);
      if (message.to !== own) return;
      end = talk(`${own}.${message.nonce}`, 'device', send);
      resolve(message);
    }));
    send({ t: 'hello', v: 1, nonce: own, name: 'An old desktop', ...(secret && { secret }) });
  });
  let id = 1_000;
  return {
    first, heard: end.heard, say: end.say, raw: send, isOpen: () => socket.readyState === WebSocket.OPEN, close: () => socket.close(),
    ask: async (value) => {
      const own = ++id;
      end.say({ ...value, id: own });
      for (const until = Date.now() + 5_000; Date.now() < until; await Bun.sleep(5)) {
        const answer = end.heard.find((h) => h.id === own);
        if (answer) return answer;
      }
      return null;
    },
  };
}

/** A server from then, or whatever somebody makes of it. */
export function oldHost(keys: SerializedKeyPair, { version, talk: number, met, port = 0 }: { version: string; talk: number; port?: number; met(end: Pick<OldEnd, 'heard' | 'say' | 'raw'>): void }) {
  const node = 'node_old_host';
  const server = Bun.serve<{ end?: ReturnType<typeof talk>; reading: ReturnType<typeof inOrder>; sending: ReturnType<typeof inOrder> }>({
    port, hostname: '127.0.0.1',
    fetch: (req, own) => (own.upgrade(req, { data: { reading: inOrder(), sending: inOrder() } }) ? undefined : new Response('', { status: 404 })),
    websocket: {
      message: (socket, text) => socket.data.reading(async () => {
        if (text === 'ping') return void socket.send('pong');
        const frame = JSON.parse(String(text));
        const key = await deriveSharedAesKey(keys.privateKeyJwk, frame.senderPubKey, node);
        const message = await open(key, frame);
        const send = (m: Message) => socket.data.sending(async () => void socket.send(await seal(key, m, 'daemon', frame.clientId)));
        if (message.t !== 'hello') return socket.data.end?.hear(message);
        const own = nonce();
        socket.data.end = talk(`${message.nonce}.${own}`, 'host', send);
        send({ t: 'welcome', to: message.nonce, nonce: own, name: 'old', platform: 'linux/x64', version, talk: number });
        met({ ...socket.data.end, raw: send });
      }),
    },
  });
  return { node, url: `http://127.0.0.1:${server.port}`, port: server.port!, stop: () => server.stop(true) };
}
