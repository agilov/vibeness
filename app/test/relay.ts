/** The relay of a user, in this process, and somebody at its place who sees what goes through and can disturb it. */
import { randomBytes } from 'node:crypto';
import { relayText } from '../src/hosts/own-relay.ts';
import { startRelay } from '../src/relay/serve.ts';

export function relayHere(key = randomBytes(32).toString('base64url')) {
  const relay = startRelay({ key, port: 0, hostname: '127.0.0.1' });
  /** What went through, without what is for the relay itself. */
  const seen: Buffer[] = [];
  const open = new Set<Bun.ServerWebSocket<Data>>();
  interface Data {
    inside: WebSocket;
    early: Array<Buffer | string>;
  }
  const front = Bun.serve<Data>({
    port: 0, hostname: '127.0.0.1',
    fetch(req, own) {
      const said = req.headers.get('sec-websocket-protocol') ?? '';
      const inside = new WebSocket(`ws://127.0.0.1:${relay.port}${new URL(req.url).pathname}`, said.split(', '));
      inside.binaryType = 'arraybuffer';
      return own.upgrade(req, { data: { inside, early: [] }, headers: { 'sec-websocket-protocol': said.split(',')[0]! } }) ? undefined : new Response('');
    },
    websocket: {
      maxPayloadLength: 70_000,
      open(outside) {
        const { inside, early } = outside.data;
        open.add(outside);
        const flush = () => early.splice(0).forEach((f) => inside.send(f));
        if (inside.readyState === WebSocket.OPEN) flush();
        inside.addEventListener('open', flush);
        inside.addEventListener('message', ({ data }) => {
          if (typeof data !== 'string') seen.push(Buffer.from(data));
          outside.send(data);
        });
        inside.addEventListener('close', () => outside.close());
      },
      message(outside, data) {
        const { inside, early } = outside.data;
        if (typeof data !== 'string') seen.push(Buffer.from(data));
        if (inside.readyState === WebSocket.OPEN) inside.send(data);
        else early.push(typeof data === 'string' ? data : Buffer.from(data));
      },
      close(outside) {
        open.delete(outside);
        outside.data.inside.close();
      },
    },
  });
  const url = `http://127.0.0.1:${front.port}`;
  return {
    url, key, seen, link: relayText({ url, key }),
    /** Says the same to everybody. */
    shout: (text: string) => open.forEach((s) => void s.send(text)),
    cut: () => open.forEach((s) => s.close()),
    /** Not waited for: Bun says that it is done only when the last socket has said so, and ours may be gone already. */
    stop() {
      void front.stop(true);
      relay.stop();
    },
  };
}
