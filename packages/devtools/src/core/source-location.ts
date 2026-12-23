import * as nodeModule from 'node:module';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import type { ElementContext, SourceLocation } from './types.ts';

/**
 * From an element on the page to the line that wrote it. In development React keeps a stack for every
 * JSX tag; it points into the code Vite served, and Vite has the source map of that.
 */

const PLACE = /(https?:\/\/[^\s()]+?):(\d+):(\d+)/g;

interface RawMap {
  version: number;
  mappings: string;
  sources: string[];
}
interface MapReader {
  findEntry(line: number, column: number): { originalLine?: number };
}
// Bun, which can also run Vite, does not have it. Then the file is known, but not the line.
const SourceMap = (nodeModule as unknown as { SourceMap?: new (map: RawMap) => MapReader }).SourceMap;

async function locate(server: ViteDevServer, stack: string): Promise<{ file: string; line?: number } | null> {
  for (const [, url, line, column] of stack.matchAll(PLACE)) {
    const { pathname, searchParams } = new URL(url);
    searchParams.delete('t');
    const query = searchParams.size > 0 ? `?${searchParams}` : '';
    const mod = await server.moduleGraph.getModuleByUrl(decodeURI(pathname) + query);
    if (!mod?.file || !path.isAbsolute(mod.file) || mod.file.includes('/node_modules/')) continue;
    const map = mod.transformResult?.map as RawMap | null | undefined;
    if (!SourceMap || !map?.mappings) return { file: mod.file };
    const entry = new SourceMap(map).findEntry(Number(line) - 1, Number(column) - 1);
    return { file: mod.file, line: entry.originalLine === undefined ? undefined : entry.originalLine + 1 };
  }
  return null;
}

/** Fills in `sources`: first the element itself, then where each component around it is used. */
export async function addSources(server: ViteDevServer | undefined, contexts: ElementContext[]): Promise<void> {
  for (const context of contexts) {
    const stacks = Array.isArray(context.sourceStacks) ? context.sourceStacks.slice(0, 6) : [];
    delete context.sourceStacks;
    if (!server || context.sources) continue;
    const sources: SourceLocation[] = [];
    for (const { name, stack } of stacks) {
      const place = await locate(server, String(stack)).catch(() => null);
      if (place) sources.push({ name, ...place });
    }
    if (sources.length > 0) context.sources = sources;
  }
}
