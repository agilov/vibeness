/** Without Vite: DevTools in front of any server of the same computer. On Bun and on Node. */
import http, { type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { Transform, type Duplex } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { bunBuild } from '../platform/bun-build.ts';
import { viteBuild } from '../platform/vite-build.ts';
import type { Site } from '../sdk/internal.ts';
import { isHere, SCRIPT, startDevtools, type DevtoolsOptions } from './start.ts';

export interface ProxyOptions extends DevtoolsOptions {
  /** The server that is there. */
  target: string;
  /** 0 takes any. */
  port: number;
  project: string;
  /** The tools that the project brings along may run. Unlike a dev server, the one behind may have nothing to do with these files. */
  trust: boolean;
  /** What is known of the server behind, where somebody knows it. */
  site?: Site;
  say?(text: string): void;
}

const TAG = `<script ${Object.entries(SCRIPT).map(([name, value]) => `${name}="${value}"`).join(' ')}></script>`;
/** They would keep the panel out, or hold only for the address behind. */
const NOT_HERE = ['content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'strict-transport-security', 'cross-origin-embedder-policy', 'cross-origin-opener-policy'];
/** Of this connection, and not of the message. */
const OF_CONNECTION = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

const MOST_HEAD = 64 * 1024;

const listen = (server: net.Server, port: number) => new Promise<void>((resolve, reject) => void server.once('error', reject).listen(port, '127.0.0.1', resolve));

const LOCAL = /^(([\w-]+\.)*localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/;

export async function startProxy({ target: address, port, project, trust, site, say = console.warn, ...options }: ProxyOptions): Promise<{ url: string; renew(release: string): Promise<void>; stop(): Promise<void> }> {
  const target = new URL(address);
  if (!/^https?:$/.test(target.protocol)) throw new Error(`${address} is no address of a website`);
  // Every script on the page can use the panel. Those of a website somewhere else are nobody we know.
  if (!LOCAL.test(target.hostname)) throw new Error(`${target.hostname} is not on this computer. Vibeness only goes in front of a local server`);
  const isSafe = target.protocol === 'https:';
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const at = { host, port: Number(target.port) || (isSafe ? 443 : 80), rejectUnauthorized: false };
  const start = (release = options.release) => startDevtools({ ...options, release, project, trustProject: trust, build: typeof Bun === 'undefined' ? viteBuild(trust ? project : null) : bunBuild, say, ...(site && { site: () => site }) });
  let devtools = start();
  /** The one behind sees its own name, and could not tell any more that a website has led another one here. */
  const isForUs = (name = '') => isHere(name.replace(/:\d+$/, '').toLowerCase());

  const server = http.createServer(async (req, res) => {
    try {
      if (!isForUs(req.headers.host)) return void res.writeHead(403, { 'content-type': 'text/plain' }).end('Vibeness is only for this computer');
      if (!(await devtools.handle(req, res))) pass(req, res);
    } catch (error) {
      fail(res, error as Error);
    }
  });
  const fail = (res: ServerResponse, error: Error) => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`${target.origin} does not answer: ${error.message || (error as NodeJS.ErrnoException).code}`);
  };
  const here = (req: IncomingMessage) => `http://${req.headers.host}`;
  const forTarget = (req: IncomingMessage): OutgoingHttpHeaders => {
    const headers: OutgoingHttpHeaders = { ...req.headers, host: target.host };
    for (const name of OF_CONNECTION) delete headers[name];
    if (headers.origin === here(req)) headers.origin = target.origin;
    if (typeof headers.referer === 'string' && headers.referer.startsWith(`${here(req)}/`)) headers.referer = target.origin + headers.referer.slice(here(req).length);
    // It would say that nothing has changed, and mean the page without us.
    if (/text\/html/.test(req.headers.accept ?? '')) for (const name of ['accept-encoding', 'if-none-match', 'if-modified-since']) delete headers[name];
    return headers;
  };
  const forPage = (req: IncomingMessage, from: IncomingHttpHeaders): OutgoingHttpHeaders => {
    const headers: OutgoingHttpHeaders = { ...from };
    for (const name of [...NOT_HERE, ...OF_CONNECTION]) delete headers[name];
    if (from.location) {
      const to = URL.canParse(from.location) ? new URL(from.location) : null;
      // `localhost` and `127.0.0.1` are the same server.
      if (to && LOCAL.test(to.hostname) && LOCAL.test(target.hostname) && (Number(to.port) || (to.protocol === 'https:' ? 443 : 80)) === at.port) headers.location = here(req) + to.pathname + to.search + to.hash;
    }
    if (from['set-cookie']) headers['set-cookie'] = from['set-cookie'].map((c) => c.replace(/;\s*domain=[^;]+/gi, '').replace(/;\s*secure\b/gi, '').replace(/;\s*samesite=none/gi, '; SameSite=Lax'));
    return headers;
  };
  const pass = (req: IncomingMessage, res: ServerResponse) => {
    const asked = (isSafe ? https : http).request({ ...at, path: req.url, method: req.method, headers: forTarget(req) }, (answer) => {
      const headers = forPage(req, answer.headers);
      const status = answer.statusCode ?? 200;
      answer.on('error', () => res.destroy());
      if (req.method !== 'GET' || !/text\/html/.test(answer.headers['content-type'] ?? '')) {
        res.writeHead(status, headers);
        return void answer.pipe(res);
      }
      const unpack = UNPACK[(answer.headers['content-encoding'] ?? '').toLowerCase()];
      // Packed in a way that nobody knows here: it goes on as it is, without the panel.
      if (!unpack) {
        res.writeHead(status, headers);
        return void answer.pipe(res);
      }
      for (const name of ['content-length', 'content-encoding', 'etag', 'last-modified']) delete headers[name];
      res.writeHead(status, headers);
      const plain = unpack();
      const end = () => void res.destroy();
      (plain ? answer.pipe(plain).on('error', end) : answer).pipe(withPanel()).on('error', end).pipe(res);
    });
    asked.on('error', (error) => fail(res, error));
    res.on('close', () => asked.destroy());
    req.pipe(asked);
  };
  await listen(server, 0).catch(async (error) => {
    await devtools.stop();
    throw error;
  });
  const inside = { host: '127.0.0.1', port: (server.address() as AddressInfo).port };

  /** Live reload and whatever else the page has open goes straight to the server, after a few words of its own. */
  const forLive = (head: string) => {
    const mine = /^host: *(\S+)/im.exec(head)?.[1];
    return head.replace(/^(host: *)\S+/im, `$1${target.host}`).replace(/^(origin: *)(\S+)/im, (whole, name: string, origin: string) => (origin === `http://${mine}` ? name + target.origin : whole));
  };
  const open = new Set<net.Socket>();
  // The server of Bun loses what is written to a connection that is not HTTP any more. So those never get there.
  const front = net.createServer((socket) => {
    let begun = Buffer.alloc(0);
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => socket.destroy());
    const look = (chunk: Buffer) => {
      begun = Buffer.concat([begun, chunk]);
      const end = begun.indexOf('\r\n\r\n');
      if (end === -1 && begun.length < MOST_HEAD) return;
      socket.off('data', look);
      socket.pause();
      const head = begun.subarray(0, Math.max(end, 0)).toString('latin1');
      const isLive = /^upgrade:/im.test(head);
      if (isLive && !isForUs(/^host: *(\S+)/im.exec(head)?.[1])) return void socket.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n');
      const there = !isLive ? net.connect(inside) : isSafe ? tls.connect(at) : net.connect(at);
      there.once(isLive && isSafe ? 'secureConnect' : 'connect', () => {
        there.write(isLive ? Buffer.concat([Buffer.from(forLive(head), 'latin1'), begun.subarray(end)]) : begun);
        there.pipe(socket).pipe(there);
      });
      there.on('error', () => socket.destroy());
      there.on('close', () => socket.destroy());
      socket.on('close', () => there.destroy());
    };
    socket.on('data', look);
  });
  const stop = async () => {
    front.close();
    await devtools.stop();
    for (const socket of open) socket.destroy();
    server.close();
    server.closeAllConnections();
  };
  await listen(front, port).catch(async (error) => {
    await stop();
    throw error;
  });
  /** Another release of DevTools, under chats that go on. */
  const renew = async (release: string) => {
    const before = devtools;
    devtools = start(release);
    await before.stop();
  };
  return { url: `http://localhost:${(front.address() as AddressInfo).port}/`, renew, stop };
}

const UNPACK: Record<string, (() => Duplex) | (() => null)> = { '': () => null, identity: () => null, gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate };
const POLICY = /<meta\s[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi;

/**
 * Adds the script at the beginning of the head, where it hears the keys and the console before the page does. What the server sends
 * at once goes on at once: a page may arrive in pieces.
 */
function withPanel(): Transform {
  // As single bytes: whatever the text is written in, a tag is the same.
  let rest = '';
  let isAdded = false;
  let isEmpty = true;
  const next = (text: string) => {
    let ready = text.replace(POLICY, '');
    if (!isAdded) {
      const head = /<head(\s[^>]*)?>/i.exec(ready);
      // A page need not have one. Then it belongs to whatever comes first after `<!doctype>` and `<html>`.
      const other = head ? null : /<(?!!|html\b|\/)[a-z][^>]*>/i.exec(ready);
      const at = head ? head.index + head[0].length : other?.index;
      if (at !== undefined) {
        ready = ready.slice(0, at) + TAG + ready.slice(at);
        isAdded = true;
      }
    }
    return Buffer.from(ready, 'latin1');
  };
  return new Transform({
    transform(chunk: Buffer, _, done) {
      isEmpty = false;
      rest += chunk.toString('latin1');
      // A tag may be cut in two.
      const open = rest.lastIndexOf('<');
      const at = open !== -1 && rest.indexOf('>', open) === -1 ? open : rest.length;
      const ready = rest.slice(0, at);
      rest = rest.slice(at);
      done(null, next(ready));
    },
    flush(done) {
      const last = next(rest);
      done(null, isEmpty ? undefined : isAdded ? last : Buffer.concat([last, Buffer.from(TAG)]));
    },
  });
}
