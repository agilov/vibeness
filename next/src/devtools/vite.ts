/** Web DevTools: the same core inside a dev server, on Node, with another list of features. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { Core, type CoreOptions } from '../base/core.ts';
import { lockHome } from '../platform/lock.ts';
import { viteBuild } from '../platform/vite-build.ts';
import { AgentProcesses } from '../program/agents.ts';
import { siteOf } from './site.ts';

const BASE = '/__vibeness';

interface Running {
  agents: AgentProcesses;
  token: string;
  unlock(): void;
  /** Ends its core and leaves the agents alone. */
  leave(): Promise<void>;
}
/** By home. Vite reads this file again with its config, so it is kept for all copies. */
const running = ((globalThis as any)[Symbol.for('vibeness.devtools')] ??= new Map()) as Map<string, Running>;

export interface DevtoolsOptions {
  /** One more than features bring, and the first. */
  agent?: CoreOptions['agent'];
  /**
   * Let the panel answer the agent, and the agent start in its usual mode. Then every script on the page, also one from
   * elsewhere, can do whatever the agent can.
   */
  trustPage?: boolean;
  home: string;
  release?: string;
}

export function vibeness({ agent, trustPage = false, home, release = fileURLToPath(new URL('..', import.meta.url)) }: DevtoolsOptions): Plugin {
  const read = (file: string) => JSON.parse(readFileSync(path.join(release, file), 'utf8'));
  return {
    name: 'vibeness',
    apply: 'serve',
    async configureServer(server) {
      const project = server.config.root;
      // After a change of its config, Vite begins anew before the server before is gone. Two cores would write the same
      // journals, so this one waits for that one, and takes over its agents.
      const before = running.get(home);
      await before?.leave();
      const unlock = before?.unlock ?? lockHome(home);
      const agents = before?.agents ?? new AgentProcesses();
      const core = new Core({
        release,
        version: read('release.json').version,
        home,
        product: read('products.json').panel,
        project,
        trustProject: true,
        token: before?.token ?? randomBytes(24).toString('hex'),
        address: `http://127.0.0.1:${server.config.server.port}${BASE}`,
        agents,
        agent,
        moves: path.join(process.env.VIBENESS_NEXT_HOME ?? path.join(os.homedir(), '.vibeness-next'), 'moves'),
        build: viteBuild(project),
        site: siteOf(server, home),
      });
      let left: Promise<void> | null = null;
      const own: Running = {
        agents,
        token: core.token,
        unlock,
        leave: () =>
          (left ??= (async () => {
            await core.finishCalls(5_000);
            await core.stop();
          })()),
      };
      running.set(home, own);
      await core.prepare();
      await core.start();
      // The page can get at this key, so it opens nothing but this project.
      const askAt = trustPage ? undefined : await openAsking(core, release, project);
      const token = core.admit({ kind: 'project', folder: project, answers: trustPage, askAt: askAt?.url });
      const page = readFileSync(path.join(release, 'window', 'index.html'), 'utf8')
        .replaceAll('"/assets/', `"${BASE}/assets/`)
        .replace('<body>', `<body><script>window.__VIBENESS__ = ${JSON.stringify({ base: BASE, token, folder: project })}</script>`);
      server.middlewares.use(async (req, res, next) => {
        if (req.url === `${BASE}/panel`) {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(page);
        } else if (!(await core.handle(req, res, BASE))) next();
      });
      server.httpServer?.on('close', () => {
        askAt?.close();
        void own.leave().then(async () => {
          // Another one has taken over.
          if (running.get(home) !== own) return;
          running.delete(home);
          await agents.stopAll();
          unlock();
        });
      });
    },
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: `${BASE}/assets/inject.js`, 'data-panel': `${BASE}/panel` }, injectTo: 'body' }],
  };
}

/**
 * Where the user answers the agent: a small page at an address of its own. The panel shows it in a frame, and the browser
 * keeps scripts of the page out of there. It is for this project like the panel, and may answer.
 */
async function openAsking(core: Core, release: string, folder: string): Promise<{ url: string; close(): void }> {
  const token = core.admit({ kind: 'project', folder, answers: true });
  const style = readFileSync(path.join(release, 'window', 'window.css'), 'utf8');
  const page = `<!doctype html><html lang="en" data-theme="vibeness" data-mode="dark"><head><meta charset="utf-8"><title>Vibeness asks</title><style>${style}</style></head><body><script>window.__ASK__ = ${JSON.stringify({ token })}</script><script src="/assets/ask.js"></script></body></html>`;
  let host = '';
  const server = http.createServer(async (req, res) => {
    // A website could lead its own name here.
    if (req.headers.host !== host) return void res.writeHead(403).end();
    if (req.method === 'GET' && req.url?.startsWith('/?')) {
      // Only a page on this computer may show it.
      res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': 'frame-ancestors http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*' });
      return void res.end(page);
    }
    if (!(await core.handle(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => void server.once('error', reject).listen(0, '127.0.0.1', resolve));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `http://${host}/`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
