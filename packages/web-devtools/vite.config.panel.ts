import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Builds the completely self-contained Vibeness Web DevTools panel UI (React 19 + Assistant UI + CSS)
 * into `dist/panel/` so any Vite project (Vue, Svelte, Solid, Vanilla, React 18/19)
 * or standalone CLI proxy can serve it with zero React peer dependencies.
 */
export default defineConfig({
  base: '/__vibeness-web/panel/',
  plugins: [react()],
  build: {
    outDir: 'dist/panel',
    emptyOutDir: true,
    rollupOptions: {
      input: 'devtools-panel.html',
    },
  },
});
