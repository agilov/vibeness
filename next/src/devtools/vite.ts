/** Web DevTools: the same core inside a dev server, on Node, with another list of features. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { Core } from '../base/core.ts';
import { viteBuild } from '../platform/vite-build.ts';
import { AgentProcesses } from '../program/agents.ts';

const BASE = '/__vibeness';

export interface DevtoolsOptions {
  /** One more than features bring, and the first. */
  agent?: { command: string; args: string[] };
  home: string;
  release?: string;
}

export function vibeness({ agent, home, release = fileURLToPath(new URL('..', import.meta.url)) }: DevtoolsOptions): Plugin {
  const read = (file: string) => JSON.parse(readFileSync(path.join(release, file), 'utf8'));
  return {
    name: 'vibeness',
    apply: 'serve',
    async configureServer(server) {
      const project = server.config.root;
      const agents = new AgentProcesses();
      const core = new Core({
        release,
        version: read('release.json').version,
        home,
        product: read('products.json').panel,
        project,
        trustProject: true,
        token: randomBytes(24).toString('hex'),
        address: `http://127.0.0.1:${server.config.server.port}${BASE}`,
        agents,
        agent,
        build: viteBuild(project),
      });
      await core.prepare();
      await core.start();
      // The page can get at this key, so it opens nothing but this project.
      const token = core.admit({ kind: 'project', folder: project });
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
        void core.stop();
        agents.stopAll();
      });
    },
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: `${BASE}/assets/inject.js`, 'data-panel': `${BASE}/panel` }, injectTo: 'body' }],
  };
}
