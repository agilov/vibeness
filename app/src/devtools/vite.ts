/** Web DevTools: the same core inside a dev server, on Node, with another list of features. */
import type { Plugin } from 'vite';
import { viteBuild } from '../platform/vite-build.ts';
import { siteOf } from './site.ts';
import { BASE, SCRIPT, startDevtools, type DevtoolsOptions } from './start.ts';

export interface ViteOptions extends DevtoolsOptions {
  /**
   * After a change of the code, waits for what Vite does not know about, such as a server that restarts. Resolves with what is
   * wrong, or null.
   */
  afterChange?: () => Promise<string | null>;
}

/** As the package calls it. */
export { vibeness as vibenessWebDevtools };

export function vibeness({ afterChange, ...options }: ViteOptions = {}): Plugin {
  let stop: (() => Promise<void>) | null = null;
  return {
    name: 'vibeness',
    // Nothing of it is in what `vite build` makes. Vitest runs dev servers that nobody looks at.
    apply: (_, { command, isPreview }) => command === 'serve' && !isPreview && !process.env.VITEST,
    config: () => ({ server: { watch: { ignored: ['**/.vibeness/**'] } } }),
    configureServer(server) {
      const { root, logger } = server.config;
      const devtools = startDevtools({ ...options, project: root, build: viteBuild(root, () => ({ alias: server.config.resolve.alias, tsconfigPaths: (server.config.resolve as { tsconfigPaths?: boolean }).tsconfigPaths, env: server.config.env })), say: (text) => logger.warn(text, { timestamp: true }), headers: server.config.server.headers, site: (home) => siteOf(server, home, afterChange) });
      server.middlewares.use(async (req, res, next) => {
        if (!(await devtools.handle(req, res))) next();
      });
      // A framework may bring a server of its own. Then the end of the plugins is all we hear.
      if (server.httpServer) server.httpServer.on('close', () => void devtools.stop());
      else stop = () => devtools.stop();
    },
    async closeBundle() {
      await stop?.();
    },
    // First of all: it hears the keys and the console before the page does.
    transformIndexHtml: () => [{ tag: 'script', attrs: SCRIPT, injectTo: 'head-prepend' }],
    /** A button in the bar of Vite DevTools, where that is on. */
    ...({ devtools: { setup: ({ docks }: any) => docks.register({ id: 'vibeness', title: 'Vibeness Web DevTools', icon: `${BASE}/assets/logo.svg`, type: 'action', action: { importFrom: `${BASE}/assets/dock.js` } }) } } as object),
  };
}
