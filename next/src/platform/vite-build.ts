import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveAlias, SHARED, type Build } from './builder.ts';

/** On Node, in a dev server: features of the project are built by the Vite that is there anyway. */
export const viteBuild = (project: string): Build => async (folder, aliases) => {
  const found = createRequire(path.join(project, 'package.json')).resolve('vite');
  const vite = (await import(pathToFileURL(found).href)) as typeof import('vite');
  const half = async (file: string, browser: boolean) => {
    const entry = path.join(folder, file);
    if (!existsSync(entry)) return {};
    const out = await vite.build({
      configFile: false,
      envFile: false,
      root: folder,
      publicDir: false,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{ name: 'vibeness', enforce: 'pre', resolveId: (name: string) => resolveAlias(name, aliases) }],
      build: {
        write: false,
        minify: false,
        ssr: browser ? false : entry,
        lib: browser ? { entry, formats: ['es'], fileName: 'ui', cssFileName: 'ui' } : undefined,
        rollupOptions: { external: browser ? SHARED : [/^node:/] },
      },
      ssr: { noExternal: true },
    });
    const files = (Array.isArray(out) ? out : [out]).flatMap((o) => ('output' in o ? (o.output as any[]) : []));
    return {
      js: files.find((f) => f.type === 'chunk')?.code as string | undefined,
      css: files.find((f) => f.fileName.endsWith('.css'))?.source?.toString() as string | undefined,
    };
  };
  const [core, ui] = await Promise.all([half('core.ts', false), half('ui.tsx', true)]);
  return { core: core.js, ui: ui.js, css: ui.css };
};
