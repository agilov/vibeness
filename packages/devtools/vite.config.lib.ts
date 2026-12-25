import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
]);

// Also inside a dev server, whose NODE_ENV would make a debug build with the paths of this computer in it.
process.env.NODE_ENV = 'production';

/**
 * Builds the Node/Bun library entrypoints (`dist/index.js`, `dist/cli.js`, `dist/sdk.js`).
 */
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node20',
    ssr: true,
    lib: {
      entry: {
        index: 'src/index.ts',
        cli: 'src/cli.ts',
        sdk: 'src/panel/web-sdk.tsx',
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: (id) => {
        if (NODE_BUILTINS.has(id)) return true;
        if (
          id === 'vite' ||
          id === 'typescript' ||
          id === '@vitejs/devtools-kit' ||
          id === 'react' ||
          id === 'react-dom' ||
          id.startsWith('react/') ||
          id === 'lucide-react'
        ) {
          return true;
        }
        return false;
      },
    },
  },
});
