import * as nodeModule from 'node:module';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import type { Site } from '../sdk/internal.ts';

const PLACE = /(https?:\/\/[^\s()]+?):(\d+):(\d+)/g;
interface SourceMapFile {
  mappings: string;
}
/** Bun, which can also run Vite, does not have it. Then the file is known, and not the line. */
const { SourceMap } = nodeModule as unknown as { SourceMap?: new (map: SourceMapFile) => { findEntry(line: number, column: number): { originalLine?: number } } };

const QUIET_MS = 500;
const LONGEST_MS = 12_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the core may know of the dev server. `trouble` is asked after a change, for what Vite knows nothing of. */
export function siteOf(server: ViteDevServer, home: string, trouble: () => Promise<string | null> = async () => null): Site {
  const { root, cacheDir } = server.config;
  /** Of the packages, and not of the project. */
  const isForeign = (file: string) => file.includes('/node_modules/') || file.startsWith(path.resolve(cacheDir) + path.sep);
  let last = 0;
  let first: number | null = null;
  server.watcher.on('all', (_, file) => {
    // An agent writes into its journal without a break.
    if (/[\\/](node_modules|\.git|\.vibeness)[\\/]/.test(file) || path.resolve(file).startsWith(path.resolve(home) + path.sep)) return;
    last = Date.now();
    first ??= last;
  });

  return {
    /** The stack points into the code as Vite has served it, and Vite has the source map of that. */
    async locate(stack) {
      for (const [, url, line, column] of stack.slice(0, 5_000).matchAll(PLACE)) {
        const { pathname, searchParams } = new URL(url!);
        // Vite adds the time after a change.
        searchParams.delete('t');
        const query = searchParams.size > 0 ? `?${searchParams}` : '';
        const module = await server.moduleGraph.getModuleByUrl(decodeURI(pathname) + query);
        if (!module?.file || !path.isAbsolute(module.file) || isForeign(module.file)) continue;
        const inside = path.relative(root, module.file);
        const file = inside.startsWith('..') || path.isAbsolute(inside) ? module.file : inside;
        const map = module.transformResult?.map as SourceMapFile | null | undefined;
        if (!SourceMap || !map?.mappings) return { file };
        const { originalLine } = new SourceMap(map).findEntry(Number(line) - 1, Number(column) - 1);
        return { file, ...(originalLine !== undefined && { line: originalLine + 1 }) };
      }
      return null;
    },
    async settled() {
      const start = Date.now();
      // The disk tells of a change a little late.
      await sleep(300);
      while (Date.now() - last < QUIET_MS && Date.now() - start < LONGEST_MS) await sleep(50);
      const since = first ?? start;
      first = null;
      return { since, trouble: await trouble().catch(() => null) };
    },
  };
}
