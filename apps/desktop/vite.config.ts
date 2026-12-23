import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { vibenessWorlds, waitForCore } from './dev/vite-worlds.ts';

const GATEWAY_PORT = process.env.VIBENESS_PORT || '1421';

// Vite resolves literal imports of the config even for production builds, which must work
// before Web DevTools is built.
const WEB_DEVTOOLS: string = '@vibeness/devtools';
const loadWebDevtools = () =>
  import(WEB_DEVTOOLS) as Promise<typeof import('@vibeness/devtools')>;

export default defineConfig(async ({ command }) => ({
  plugins: [
    react(),
    ...(command === 'serve'
      ? [
          vibenessWorlds(GATEWAY_PORT),
          // The panel from its sources, with HMR: an agent in it can change it and see the change.
          (await loadWebDevtools()).vibenessWebDevtools({
            afterChange: () => waitForCore(GATEWAY_PORT),
            panelFromSource: true,
          }),
        ]
      : []),
  ],
  clearScreen: false,
  cacheDir: process.env.VIBENESS_VITE_CACHE_DIR || undefined,
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      // A regular expression, because `/__vibeness-web` belongs to Web DevTools.
      '^/(__vibeness|__world)/': { target: `http://127.0.0.1:${GATEWAY_PORT}`, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist/ui',
    emptyOutDir: true,
    // Themes need the real light-dark(): the fallback for older browsers follows the system, not the app.
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
  },
}));
