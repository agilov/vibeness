/** Without Vite: DevTools in front of any server of the same computer. On Bun and on Node. */
import http, { type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { bunBuild } from '../platform/bun-build.ts';
import { viteBuild } from '../platform/vite-build.ts';
import { SCRIPT, startDevtools, type DevtoolsOptions } from './start.ts';

export interface ProxyOptions extends DevtoolsOptions {
  /** The server that is there. */
  target: string;
  /** 0 takes any. */
  port: number;
  project: string;
  say?(text: string): void;
}

const TAG = `<script ${Object.entries(SCRIPT).map(([name, value]) => `${name}="${value}"`).join(' ')}></script>`;
/** They would keep the panel out, or hold only for the address behind. */
const NOT_HERE = ['content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'strict-transport-security', 'cross-origin-embedder-policy', 'cross-origin-opener-policy'];
/** Of this connection, and not of the message. */
const OF_CONNECTION = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

const LOCAL = /^(([\w-]+\.)*localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/;

export async function startProxy({ target: address, port, project, say = console.warn, ...options }: ProxyOptions): Promise<{ url: string; stop(): Promise<void> }> {
  const target = new URL(address);
  if (!/^https?:$/.test(target.protocol)) throw new Error(`${address} is no address of a website`);
  // Every script on the page can use the panel. Those of a website somewhere else are nobody we know.
  if (!LOCAL.test(target.hostname)) throw new Error(`${target.hostname} is not on this computer. Vibeness only goes in front of a local server`);
  const isSafe = target.protocol === 'https:';
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const at = { host, port: Number(target.port) || (isSafe ? 443 : 80), rejectUnauthorized: false };
  const devtools = startDevtools({ ...options, project, build: typeof Bun === 'undefined' ? viteBuild(project) : bunBuild, say });

  const server = http.createServer(async (req, res) => {
    try {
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
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk));
      answer.on('end', () => {
        const whole = Buffer.concat(chunks);
        const text = unpack(whole, answer.headers['content-encoding']);
        // Packed in a way that nobody knows here: it goes on as it is, without the panel.
        if (text === null) return void res.writeHead(status, headers).end(whole);
        for (const name of ['content-length', 'content-encoding', 'etag', 'last-modified']) delete headers[name];
        const end = text.toLowerCase().lastIndexOf('</body>');
        res.writeHead(status, headers);
        res.end(end === -1 ? text + TAG : text.slice(0, end) + TAG + text.slice(end));
      });
    });
    asked.on('error', (error) => fail(res, error));
    res.on('close', () => asked.destroy());
    req.pipe(asked);
  };
  // Live reload and whatever else the page has open.
  server.on('upgrade', (req, socket, head) => {
    const there = isSafe ? tls.connect(at) : net.connect(at);
    there.once(isSafe ? 'secureConnect' : 'connect', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i]!;
        const value = req.rawHeaders[i + 1]!;
        lines.push(`${name}: ${/^host$/i.test(name) ? target.host : /^origin$/i.test(name) && value === here(req) ? target.origin : value}`);
      }
      there.write(`${lines.join('\r\n')}\r\n\r\n`);
      there.write(head);
      there.pipe(socket).pipe(there);
    });
    for (const [one, other] of [[there, socket], [socket, there]] as const) {
      one.on('error', () => other.destroy());
      one.on('close', () => other.destroy());
    }
  });
  await new Promise<void>((resolve, reject) => void server.once('error', reject).listen(port, '127.0.0.1', resolve)).catch(async (error) => {
    await devtools.stop();
    throw error;
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}/`,
    stop: async () => {
      server.close();
      await devtools.stop();
      server.closeAllConnections();
    },
  };
}

function unpack(bytes: Buffer, how = ''): string | null {
  try {
    const packed = { '': (b: Buffer) => b, identity: (b: Buffer) => b, gzip: gunzipSync, br: brotliDecompressSync, deflate: inflateSync }[how.toLowerCase()];
    return packed ? packed(bytes).toString('utf8') : null;
  } catch {
    return null;
  }
}
