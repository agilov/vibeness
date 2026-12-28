/**
 * As much of Vibeness Cloud as a test needs, in this process: its relay, its list, and somebody who says yes in the browser. The real
 * one is in a repository of its own, which runs its tests with this program, too.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { nodeOf } from '../src/hosts/identity.ts';

interface Row {
  node: string;
  kind: string;
  name: string;
  platform: string;
  key: string;
}
type Socket = Bun.ServerWebSocket<{ node: string; target: string | null; peer: number }>;

export function startCloud() {
  const devices = new Map<string, Row>();
  const links = new Map<string, Row & { code: string; denied?: boolean }>();
  const hosts = new Map<string, Socket>();
  const apps = new Map<number, Socket>();
  /** What went through the relay. */
  const seen: Buffer[] = [];
  let count = 0;
  let ahead = 0;
  let codes = 0;
  /** A relay that names other keys than the servers have. */
  let lies: Record<string, string> = {};

  const who = (req: Request, body: string): string | null => {
    const [, key, time, signature] = /^Vibeness ([\w-]{43})\.(\d+)\.([\w-]+)$/.exec(req.headers.get('authorization') ?? '') ?? [];
    const { host, pathname, search } = new URL(req.url);
    const text = `vibeness cloud\n${req.method} ${host}${pathname}${search}\n${time}\n${createHash('sha256').update(body).digest('base64url')}`;
    if (!key || !verify(null, Buffer.from(text), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key }, format: 'jwk' }), Buffer.from(signature!, 'base64url'))) throw new Error('signature');
    return Math.abs(Date.now() + ahead - Number(time)) > 120_000 ? null : nodeOf(key);
  };
  const error = (code: string, message = code) => Response.json({ error: { code, message, now: Date.now() + ahead } }, { status: 401 });
  const say = (socket: Socket | undefined, value: object) => void socket?.send(JSON.stringify(value));
  const appsOf = (node: string) => [...apps.values()].filter((a) => a.data.target === node);

  const server = Bun.serve<Socket['data']>({
    port: 0, hostname: '127.0.0.1',
    async fetch(req, self) {
      const { pathname } = new URL(req.url);
      const body = await req.text();
      const node = who(req, body);
      const [, target] = /^\/ws\/2\/app\/(.+)$/.exec(pathname) ?? [];
      if (target || pathname === '/ws/2/host') return self.upgrade(req, { data: { node: node ?? '', target: target ?? null, peer: 0 } }) ? undefined : error('upgrade');
      if (!node) return error('clock');
      const own = devices.get(node);
      switch (`${req.method} ${pathname.replace('/api/device', '')}`) {
        case 'POST /link': {
          const { kind, name, platform, seal } = JSON.parse(body);
          const code = `BCDF-GHJ${'KLMNPQRSTVWX'[++codes % 12]}`;
          links.set(node, { node, kind, name, platform, key: seal, code });
          return Response.json({ code, url: `${self.url.origin}/link?code=${code}` });
        }
        case 'GET /link':
          return Response.json(links.has(node) ? { status: links.get(node)!.denied ? 'denied' : 'pending' } : own ? { status: 'approved', email: 'me@example.com' } : { status: 'expired' });
        case 'GET /servers':
          return own ? Response.json({ servers: [...devices.values()].filter((d) => d.kind === 'server').map((d) => ({ ...d, key: lies[d.node] ?? d.key, online: hosts.has(d.node) })) }) : error('unknown');
        case 'POST /allow': {
          const [asked, link] = [...links].find(([, l]) => l.code === JSON.parse(body).code) ?? [];
          if (own?.kind !== 'app' || !asked || link?.kind !== 'server') return error('kind');
          links.delete(asked);
          devices.set(asked, link);
          return Response.json({ ok: true });
        }
        case 'DELETE /me':
          remove(node);
          return Response.json({ ok: true });
      }
      return error('what');
    },
    websocket: {
      maxPayloadLength: 70_000,
      open(socket) {
        const { node, target } = socket.data;
        const code = !node ? 'clock' : !devices.has(node) ? 'unknown' : null;
        if (code) return say(socket, { op: 'error', code, message: `Refused: ${code}`, now: Date.now() + ahead });
        if (target !== null) {
          apps.set((socket.data.peer = ++count), socket);
          say(socket, { op: 'host', online: hosts.has(target) });
          return say(hosts.get(target), { op: 'join', peer: socket.data.peer });
        }
        hosts.get(node)?.close();
        hosts.set(node, socket);
        say(socket, { op: 'ready' });
        for (const app of appsOf(node)) {
          say(socket, { op: 'join', peer: app.data.peer });
          say(app, { op: 'host', online: true });
        }
      },
      message(socket, message) {
        const { target, peer, node } = socket.data;
        if (message === 'ping') return void socket.send('pong');
        if (typeof message === 'string') return void (target === null && apps.get(JSON.parse(message).peer)?.close());
        seen.push(Buffer.from(message));
        if (target === null) return void (hosts.get(node) === socket && apps.get(message.readUInt32BE(0))?.send(message.subarray(4)));
        const number = Buffer.alloc(4);
        number.writeUInt32BE(peer);
        hosts.get(target)?.send(Buffer.concat([number, message]));
      },
      close(socket) {
        const { node, target, peer } = socket.data;
        if (target !== null) {
          apps.delete(peer);
          return say(hosts.get(target), { op: 'leave', peer });
        }
        if (hosts.get(node) !== socket) return;
        hosts.delete(node);
        for (const app of appsOf(node)) say(app, { op: 'host', online: false });
      },
    },
  });
  const remove = (node: string) => {
    devices.delete(node);
    for (const socket of [...hosts.values(), ...apps.values()]) if (socket.data.node === node) {
      say(socket, { op: 'error', code: 'removed', message: 'It was removed from the account' });
      socket.close();
    }
  };
  const before = process.env.VIBENESS_CLOUD_URL;
  process.env.VIBENESS_CLOUD_URL = server.url.origin;

  return {
    url: server.url.origin, seen, devices, remove,
    /** In the browser. */
    answer(code: string, allow = true): void {
      const [node, link] = [...links].find(([, l]) => l.code === code) ?? [];
      if (!node || !link) throw new Error(`Nobody has asked with ${code}`);
      if (!allow) return void (link.denied = true);
      links.delete(node);
      devices.set(node, link);
    },
    lie: (keys: Record<string, string>) => void (lies = keys),
    /** Its clock is another one than ours. */
    setClock: (ms: number) => void (ahead = ms),
    /** Says the same to everybody. */
    shout: (text: string) => [...hosts.values(), ...apps.values()].forEach((s) => s.send(text)),
    cut: () => [...hosts.values(), ...apps.values()].forEach((s) => s.close()),
    /** Not waited for: Bun says that it is done only when the last socket has said so, and ours may be gone already. */
    stop() {
      if (before === undefined) delete process.env.VIBENESS_CLOUD_URL;
      else process.env.VIBENESS_CLOUD_URL = before;
      void server.stop(true);
    },
  };
}
