/** The core as a process of its own, started by the program. */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Core } from '../base/core.ts';
import { DIRECT_PATH } from '../hosts/dial.ts';
import { bunBuild } from '../platform/bun-build.ts';
import type { AgentLine, Agents } from './agents.ts';
import type { AgentCall, CoreConfig, ToCore, ToProgram } from './messages.ts';

const config = JSON.parse(process.env.VIBENESS_CORE!) as CoreConfig;
delete process.env.VIBENESS_CORE;
delete process.env.BUN_BE_BUN;
const tell = (message: ToProgram) => void process.send!(message);

let calls = 0;
const waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
const followers = new Map<string, (line: AgentLine) => void>();
const call = <T>(what: AgentCall): Promise<T> =>
  new Promise((resolve, reject) => {
    waiting.set(++calls, { resolve, reject });
    tell({ type: 'call', id: calls, call: what });
  });

const agents: Agents = {
  start: (run, command) => call({ do: 'start', run, command }),
  write: (run, nth, line) => call({ do: 'write', run, nth, line }),
  resize: (run, cols, rows) => call({ do: 'resize', run, cols, rows }),
  stop: (run) => call({ do: 'stop', run }),
  keep: (runs) => call({ do: 'keep', runs }),
  has: (run) => call({ do: 'has', run }),
  list: () => call({ do: 'list' }),
  async follow(run, after, on) {
    followers.set(run, on);
    await call({ do: 'follow', run, after });
    return () => void followers.delete(run);
  },
  seen: (run, seq) => tell({ type: 'seen', run, seq }),
};

const products = JSON.parse(readFileSync(path.join(config.release, 'products.json'), 'utf8')) as { desktop: string[]; server: string[] };
const core = new Core({
  ...config,
  product: config.serve ? products.server : products.desktop,
  hosts: !config.serve,
  // Web DevTools look there, too (`devtools/vite.ts`).
  moves: config.serve ? undefined : path.join(config.home, 'moves'),
  address: `http://127.0.0.1:${config.port}`,
  agents,
  build: bunBuild,
  useRelease: async (folder) => tell({ type: 'use-release', folder }),
  releases: {
    known: () => call({ do: 'releases' }),
    look: (head) => call({ do: 'look', head }),
    install: (file) => call({ do: 'install', file }),
    use: (version) => call({ do: 'use', version }),
    installApplication: (head, file) => call({ do: 'install-application', head, file }),
    restart: () => call({ do: 'restart' }),
  },
});

const server = http.createServer(async (req, res) => {
  if (await core.handle(req, res)) return;
  const isPage = !config.serve && (req.url === '/' || req.url?.startsWith('/?'));
  res.writeHead(isPage ? 200 : 404, { 'content-type': 'text/html' });
  res.end(isPage ? readFileSync(path.join(config.release, 'window', 'index.html')) : 'Not found');
});

if (config.serve) {
  // The largest that can be sealed at once, with a little around it.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 70_000 });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== DIRECT_PATH) return void socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      core.takeDevice({ send: (message) => ws.send(message), close: () => ws.close(), onMessage: (on) => void ws.on('message', (data, isBinary) => on(isBinary ? (data as Buffer) : String(data))), onClose: (on) => void ws.on('close', on) }, req.headers.origin);
    });
  });
}

const listen = () =>
  new Promise<number>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });

for (const event of ['uncaughtException', 'unhandledRejection'] as const)
  process.on(event, (error: unknown) => {
    if (core.blame(error)) return;
    console.error(error);
    process.exit(1);
  });

process.on('message', async (message: ToCore) => {
  switch (message.type) {
    case 'line':
      return followers.get(message.run)?.(message.line);
    case 'result': {
      const { resolve, reject } = waiting.get(message.id)!;
      waiting.delete(message.id);
      return message.error ? reject(new Error(message.error)) : resolve(message.value);
    }
    case 'go':
      await core.start();
      tell({ type: 'live', port: await listen() });
      return;
    case 'stop':
      await core.finishCalls(5_000);
      await core.stop();
      process.exit(0);
  }
});
process.on('disconnect', () => process.exit(0));
setInterval(() => tell({ type: 'alive' }), 250);

await core.prepare();
tell({ type: 'prepared' });
