import type { Plugin } from 'vite';
import type { WorldState } from './world-gateway.ts';

/**
 * Runs in the page before the app. Keeps one localStorage per world and shows which one is open. The badge also opens Web DevTools.
 */
function pageScript(world: 'real' | 'fake', scenario: string, apiOrigin: string): void {
  // The app and Web DevTools each hold several event streams open. Browsers allow six connections
  // per origin, so the app talks to the gateway directly instead of through Vite.
  window.__VIBENESS_DEV_API__ = apiOrigin;

  const OWNER = '__world_owner';
  const saved = (name: string) => `__world_storage:${name}`;
  // Web DevTools lives in the real world and keeps its own keys.
  const isAppKey = (key: string) => !key.startsWith('__world') && !key.startsWith('__vibeness_web');

  const owner = localStorage.getItem(OWNER) ?? 'real';
  if (owner !== world) {
    const keys = Object.keys(localStorage).filter(isAppKey);
    localStorage.setItem(
      saved(owner),
      JSON.stringify(Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)]))),
    );
    for (const key of keys) localStorage.removeItem(key);
    const next = JSON.parse(localStorage.getItem(saved(world)) ?? '{}') as Record<string, string>;
    for (const [key, value] of Object.entries(next)) localStorage.setItem(key, value);
    localStorage.setItem(OWNER, world);
  }

  document.documentElement.dataset.world = world;
  addEventListener('DOMContentLoaded', () => {
    const badge = document.createElement('button');
    badge.textContent = world === 'fake' ? `FAKE WORLD · ${scenario}` : 'REAL WORLD';
    badge.title = 'Open Web DevTools (⌘. / Ctrl+.)';
    badge.dataset.testid = 'world-badge';
    badge.style.cssText =
      'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:99998;cursor:pointer;border:0;' +
      'padding:2px 10px;border-radius:0 0 8px 8px;font:600 10px/1.5 system-ui,sans-serif;' +
      (world === 'fake' ? 'background:#f59e0b;color:#1c1300' : 'background:#3f3f46;color:#e4e4e7');
    badge.onclick = () => {
      const channel = new BroadcastChannel('vibeness-web:picker');
      channel.postMessage({ type: 'shell:toggle' });
      setTimeout(() => channel.close(), 50);
    };
    document.body.append(badge);
  });
}

const RELOAD_MODULE = 'virtual:vibeness-world-reload';

/** Connects the dev page to the world gateway. Does nothing when Vite runs on its own. */
export function vibenessWorlds(gatewayPort: string): Plugin {
  const apiOrigin = `http://localhost:${gatewayPort}`;
  return {
    name: 'vibeness-worlds',
    apply: 'serve',

    resolveId: (id) => (id === RELOAD_MODULE ? `\0${RELOAD_MODULE}` : null),
    load: (id) =>
      id === `\0${RELOAD_MODULE}`
        ? "import.meta.hot.on('vibeness:world', ({ reload }) => reload && location.reload());"
        : null,

    // World changes reach the page and the World tool through Vite's WebSocket.
    configureServer(server) {
      const abort = new AbortController();
      server.httpServer?.once('close', () => abort.abort());
      void forwardEvents(`${apiOrigin}/__world/events`, abort.signal, (data) =>
        server.ws.send({ type: 'custom', event: 'vibeness:world', data }),
      );
    },

    transformIndexHtml: {
      order: 'pre',
      async handler(_html, ctx) {
        if (ctx.path !== '/index.html') return [];
        const state = await fetch(`${apiOrigin}/__world/state`).then(
          (res) => res.json() as Promise<WorldState>,
          () => null,
        );
        if (!state) return [];
        const args = [state.active, state.scenario, apiOrigin].map((a) => JSON.stringify(a)).join(', ');
        return [
          { tag: 'script', injectTo: 'head-prepend', children: `(${pageScript.toString()})(${args});` },
          {
            tag: 'script',
            injectTo: 'head',
            attrs: { type: 'module', src: `/@id/__x00__${RELOAD_MODULE}` },
          },
        ];
      },
    },
  };
}

async function forwardEvents(
  url: string,
  signal: AbortSignal,
  send: (data: unknown) => void,
): Promise<void> {
  try {
    const res = await fetch(url, { signal });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      const frames = (buffer + value).split('\n\n');
      buffer = frames.pop()!;
      for (const frame of frames) {
        if (frame.startsWith('data: ')) send(JSON.parse(frame.slice('data: '.length)));
      }
    }
  } catch {
    // No gateway, or Vite is shutting down.
  }
}
