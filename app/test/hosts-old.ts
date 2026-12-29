/**
 * Both sides of the first connection between a desktop and a server as they were when it was made, written down once more from
 * `src/hosts/wire.ts` and **never changed**: they stand for the ones that are out there. If a test with these fails, the change is wrong.
 */
import { newIdentity, type Identity } from '../src/hosts/identity.ts';
import { call, called, type Sealed } from '../src/hosts/noise.ts';

type Message = Record<string, any>;
const about = (node: string) => Buffer.from(`vibeness 2 ${node}`);
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const read = (bytes: Uint8Array): Message => JSON.parse(Buffer.from(bytes).toString());

export interface OldEnd {
  /** The first answer. */
  first: Message;
  /** Everything else that was said, put together. What came as data is `data`. */
  heard: any[];
  say(value: unknown, data?: Uint8Array): void;
  /** Something under the seal, right or wrong. */
  raw(plain: Uint8Array): void;
  /** An answer to `value` with its number. */
  ask(value: Message, data?: Uint8Array): Promise<any>;
  isOpen(): boolean;
  close(): void;
}

function talk(sealed: Sealed, send: (bytes: Uint8Array) => void) {
  const heard: any[] = [];
  let had = 0;
  const parts = new Map<number, Buffer[]>();
  const raw = (plain: Uint8Array) => send(sealed.out.seal(plain));
  return {
    heard, raw,
    say: (value: unknown, data?: Uint8Array) => {
      let whole = json(value);
      if (data) {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(whole.length);
        whole = Buffer.concat([length, whole, data]);
      }
      // On a line of its own, like nobody else: which one it is means nothing.
      for (let at = 0; at < whole.length; at += 30_000) raw(Buffer.concat([Buffer.from([0, (at + 30_000 < whole.length ? 1 : 0) + (data ? 2 : 0), 0, 5]), whole.subarray(at, at + 30_000)]));
    },
    hear: (bytes: Uint8Array) => {
      const plain = sealed.in.open(bytes);
      if (plain[0] !== 0) return;
      if (++had % 4 === 0) raw(Buffer.from([1, had >>> 24, (had >>> 16) & 255, (had >>> 8) & 255, had & 255]));
      const line = plain.readUInt16BE(2);
      parts.set(line, [...(parts.get(line) ?? []), plain.subarray(4)]);
      if (plain[1]! & 1) return;
      const whole = Buffer.concat(parts.get(line)!);
      parts.delete(line);
      if (!(plain[1]! & 2)) return void heard.push(read(whole));
      const end = 4 + whole.readUInt32BE(0);
      heard.push({ ...read(whole.subarray(4, end)), data: whole.subarray(end) });
    },
  };
}

/** A desktop from then. `secret` is that of a link. */
export async function oldDevice(url: string, host: { node: string; key: string }, own: Identity, secret?: string, headers: Record<string, string> = {}): Promise<OldEnd> {
  const socket = new WebSocket(`${url.replace(/^http/, 'ws')}/host`, { headers } as never);
  socket.binaryType = 'arraybuffer';
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('close', () => reject(new Error('closed')));
  });
  const send = (bytes: Uint8Array) => void (socket.readyState === WebSocket.OPEN && socket.send(new Uint8Array(bytes)));
  const calling = call(own.seal, host.key, about(host.node), json({ name: 'An old desktop', ...(secret && { secret }) }));
  let end!: ReturnType<typeof talk>;
  const first = await new Promise<Message>((resolve, reject) => {
    socket.addEventListener('close', () => reject(new Error('closed')));
    socket.addEventListener('message', ({ data }) => {
      const bytes = new Uint8Array(data as ArrayBuffer);
      if (end) return end.hear(bytes);
      if (bytes[0] !== 2) return reject(new Error(`It speaks ${bytes[0]}`));
      const { payload, sealed } = calling.answered(bytes.subarray(1));
      end = talk(sealed, send);
      resolve(read(payload));
    });
    send(Buffer.concat([Buffer.from([2]), calling.message]));
  });
  let id = 1_000;
  return {
    first, heard: end.heard, say: end.say, raw: end.raw, isOpen: () => socket.readyState === WebSocket.OPEN, close: () => socket.close(),
    ask: async (value, data) => {
      const own = ++id;
      end.say({ ...value, id: own }, data);
      for (const until = Date.now() + 5_000; Date.now() < until; await Bun.sleep(5)) {
        const answer = end.heard.find((h) => h.id === own);
        if (answer) return answer;
      }
      return null;
    },
  };
}

/** A server from then, or whatever somebody makes of it. */
export function oldHost({ version, talk: number, met, port = 0, own = newIdentity() }: { version: string; talk: number; port?: number; own?: Identity; met(end: Pick<OldEnd, 'heard' | 'say' | 'raw'>): void }) {
  const server = Bun.serve<{ end?: ReturnType<typeof talk> }>({
    port, hostname: '127.0.0.1',
    fetch: (req, self) => (self.upgrade(req, { data: {} }) ? undefined : new Response('', { status: 404 })),
    websocket: {
      maxPayloadLength: 70_000,
      backpressureLimit: 1024 * 1024 * 1024,
      message: (socket, message) => {
        if (message === 'ping') return void socket.send('pong');
        const bytes = new Uint8Array(message as Buffer);
        if (socket.data.end) return socket.data.end.hear(bytes);
        const { answer } = called(own.seal, about(own.node), bytes.subarray(1));
        const { message: reply, sealed } = answer(json({ name: 'old', platform: 'linux/x64', version, talk: number }));
        const end = (socket.data.end = talk(sealed, (b) => void socket.send(b)));
        socket.send(Buffer.concat([Buffer.from([2]), reply]));
        met(end);
      },
    },
  });
  return { node: own.node, key: own.seal.key, url: `http://127.0.0.1:${server.port}`, port: server.port!, stop: () => server.stop(true) };
}
