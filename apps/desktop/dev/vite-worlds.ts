import { normalizePath, type Plugin } from 'vite';
import type { WorldState } from './world-gateway.ts';

/**
 * Runs in the page before the app. Keeps one localStorage per world and shows which one is open. The badge also opens Web DevTools.
 */
function pageScript(
  world: 'real' | 'fake',
  scenario: string,
  apiOrigin: string,
  seed: { builtAt: number; appearance: { ownStyle: string[] } | null } | null,
): void {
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

  // A freshly built fake world brings the settings of its scenario, such as the themes of harnesses.
  // Once per build, so what the developer changes afterwards stays.
  const SEEDED = '__world_seeded';
  if (world === 'fake' && seed && localStorage.getItem(SEEDED) !== String(seed.builtAt)) {
    if (seed.appearance) {
      const KEY = 'vibeness:appearance:v3';
      let appearance: Record<string, unknown> = {};
      try {
        appearance = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
      } catch {
        // start from the defaults
      }
      localStorage.setItem(KEY, JSON.stringify({ ...appearance, ownStyle: seed.appearance.ownStyle }));
    }
    localStorage.setItem(SEEDED, String(seed.builtAt));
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
    const style = document.createElement('style');
    style.textContent =
      '[data-testid=world-badge][data-code=waiting]::after{content:" · new code waits"}' +
      '[data-testid=world-badge][data-code=broken]::after{content:" · new code is broken"}';
    document.head.append(style);
    document.body.append(badge);
  });
}

/** For Web DevTools: after a change of the code, waits for the core. Says why it does not run the new code. */
export async function waitForCore(gatewayPort: string): Promise<string | null> {
  const res = await fetch(`http://localhost:${gatewayPort}/__world/settled`);
  if (!res.ok) return null;
  const { code, detail } = (await res.json()) as WorldState['core'];
  if (code === 'waiting') return `The core still runs the old code: ${detail}. It moves on by itself; \`bun run world restart\` does not wait.`;
  return code === 'broken' ? `The core still runs the old code, the new one does not work: ${detail}` : null;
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
        ? `const show = ({ core }) => {
  const badge = document.querySelector('[data-testid=world-badge]');
  if (!badge) return;
  badge.dataset.code = core.code;
  badge.title = core.code === 'waiting' ? 'New code waits: ' + core.detail
    : core.code === 'broken' ? 'New code does not run: ' + core.detail
    : 'Open Web DevTools (⌘. / Ctrl+.)';
};
fetch('/__world/state').then((res) => res.json()).then(show, () => {});
import.meta.hot.on('vibeness:world', ({ reload, state }) => reload ? location.reload() : show(state));`
        : null,

    // World changes reach the page and the World tool through Vite's WebSocket.
    configureServer(server) {
      // Vite would restart itself after a change of these, and end the agent of Web DevTools that made it.
      // `bun run world restart ui` does it when it suits.
      const { configFile, configFileDependencies } = server.config;
      server.watcher.unwatch([configFile, ...configFileDependencies].flatMap((f) => (f ? [normalizePath(f)] : [])));

      const abort = new AbortController();
      server.httpServer?.once('close', () => abort.abort());
      void forwardWorldEvents(apiOrigin, abort.signal, (data) =>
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
        const seed = state.fake ? { builtAt: state.fake.builtAt, appearance: state.fake.appearance } : null;
        const args = [state.active, state.scenario, apiOrigin, seed].map((a) => JSON.stringify(a)).join(', ');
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

interface WorldEvent {
  state: WorldState;
  reload: boolean;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Follows the gateway until `signal` aborts. Connections do drop, for example Node ends a stream
 * that has been silent for five minutes, so this reconnects and catches up on what it missed.
 */
export async function forwardWorldEvents(
  apiOrigin: string,
  signal: AbortSignal,
  send: (event: WorldEvent) => void,
  retryMs = 1000,
): Promise<void> {
  const worldOf = (state: WorldState) => `${state.active}:${state.scenario}`;
  let known: string | null = null;
  while (!signal.aborted) {
    try {
      const res = await fetch(`${apiOrigin}/__world/events`, { signal });
      // Asked for after subscribing, so no change can fall in between.
      const state = (await (await fetch(`${apiOrigin}/__world/state`, { signal })).json()) as WorldState;
      if (known !== null && known !== worldOf(state)) send({ state, reload: true });
      known = worldOf(state);

      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const frames = (buffer + value).split('\n\n');
        buffer = frames.pop()!;
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          const event = JSON.parse(frame.slice('data: '.length)) as WorldEvent;
          known = worldOf(event.state);
          send(event);
        }
      }
    } catch {
      // The gateway is not up yet, the connection dropped, or Vite is shutting down.
    }
    if (!signal.aborted) await wait(retryMs);
  }
}
