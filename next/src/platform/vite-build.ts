import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHARED, Sources, TEXT, type Build } from './builder.ts';

/** On Node, in a dev server: features of the project are built by the Vite that is there anyway. */
export const viteBuild = (project: string | null): Build => async (folder, aliases) => {
  const found = findVite(project);
  const vite = (await import(pathToFileURL(found).href)) as typeof import('vite');
  const sources = new Sources(folder, aliases);
  const half = async (file: string, browser: boolean) => {
    const entry = path.join(folder, file);
    if (!existsSync(entry)) return {};
    const out = await vite.build({
      configFile: false,
      envFile: false,
      root: folder,
      publicDir: false,
      logLevel: 'silent',
      // Whatever the project does with JSX.
      ...(Number.parseInt(vite.version, 10) >= 8 ? { oxc: { jsx: { runtime: 'automatic' as const, development: false } } } : { esbuild: { jsx: 'automatic', jsxDev: false } as object }),
      // Otherwise it runs a config that it finds in the folder, and that is before the user has approved anything.
      css: { postcss: { plugins: [] } },
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'vibeness',
          enforce: 'pre',
          resolveId: (name: string) => sources.resolve(name),
          load(id: string) {
            const file = id.split('?')[0]!;
            if (!path.isAbsolute(file)) return null;
            const text = file.endsWith('.css') ? readStyles(file, sources) : sources.read(file);
            return TEXT.test(file) ? text : null;
          },
        },
      ],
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
  const [core, ui] = await Promise.all([half('core.ts', false), half('ui.tsx', true)]).catch((error) => {
    throw new Error(readable(error instanceof Error ? error.message : String(error), folder));
  });
  return { core: core.js, ui: ui.js, css: ui.css, sources: sources.files, doors: [...sources.doors].sort() };
};

/** Without the colours of a terminal, and with files as they are called in the feature. */
function readable(message: string, folder: string): string {
  const asPattern = (text: string) => text.replace(/^\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [realpathSync(folder), folder].reduce((text, at) => text.replace(new RegExp(`[^\\s[(]*${asPattern(at)}[\\\\/]`, 'g'), ''), message.replace(/\u001b\[[\d;]*m/g, ''));
}

/** That of the project, the one that is running, or the one that came with DevTools: there may be a server without Vite. */
/** `project`: null if nothing of it may run. */
function findVite(project: string | null): string {
  for (const from of [...(project === null ? [] : [path.join(project, 'package.json')]), process.argv[1] ?? '', import.meta.url]) {
    try {
      return createRequire(from).resolve('vite');
    } catch {
      // Not there.
    }
  }
  throw new Error('Features of a project are built by Vite, and it is not installed');
}

/** What styles import, Vite reads by itself and tells nobody. */
function readStyles(file: string, sources: Sources, seen = new Set<string>()): string {
  seen.add(file);
  const text = sources.read(file);
  for (const [, name] of text.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/g)) {
    const next = path.resolve(path.dirname(file), name!);
    if (!/^\w+:|^\/\//.test(name!) && existsSync(next) && !seen.has(next)) readStyles(next, sources, seen);
  }
  return text;
}
