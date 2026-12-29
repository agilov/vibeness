/** What Web DevTools want to know of the server behind: where something was written, and when a change has arrived. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { SourceMapConsumer } from 'source-map-js';
import type { Site } from '../../src/sdk/internal.ts';

const REPO = path.join(import.meta.dir, '../../..');
const PLACE = /https?:\/\/[^\s()/]+(\/[^\s()]+?):(\d+):(\d+)/g;
const MAP = /\/\/# sourceMappingURL=data:application\/json[^,]*;base64,([A-Za-z0-9+/=]+)/;
const LONGEST_MS = 60_000;

/** A release has a copy of the features, and the rest is named by its way from there. */
function inRepo(source: string): string | null {
  const [, feature] = /(?:^|\/)features\/(.+)$/.exec(source) ?? [];
  const [, rest] = /(?:^|\/)((?:packages\/ui|app)\/src\/.+)$/.exec(source) ?? [];
  const [, own] = /(?:^|\/)(src\/.+)$/.exec(source) ?? [];
  return [feature && `app/features/${feature}`, rest, own && `app/${own}`].find((file) => file && !file.includes('node_modules') && existsSync(path.join(REPO, file))) || null;
}

/** `answer`: what the program gives for a path. `isBusy`: whether a change is still on its way. */
export function siteOf(answer: (at: string) => Promise<string>, isBusy: () => boolean, trouble: () => string | null): Site & { changed(): void } {
  const maps = new Map<string, Promise<SourceMapConsumer | null>>();
  const mapOf = (at: string) => {
    let found = maps.get(at);
    if (!found) {
      found = answer(at).then((text) => {
        const [, packed] = MAP.exec(text) ?? [];
        return packed ? new SourceMapConsumer(JSON.parse(Buffer.from(packed, 'base64').toString())) : null;
      }, () => null);
      maps.set(at, found);
    }
    return found;
  };
  let first: number | null = null;
  return {
    changed() {
      first ??= Date.now();
      maps.clear();
    },
    async locate(stack) {
      for (const [, at, line, column] of stack.slice(0, 5_000).matchAll(PLACE)) {
        const place = (await mapOf(at!))?.originalPositionFor({ line: Number(line), column: Number(column) - 1 });
        const file = place?.source && inRepo(place.source);
        if (file) return { file, line: place.line };
      }
      return null;
    },
    async settled() {
      const start = Date.now();
      // The disk tells of a change a little late.
      await Bun.sleep(400);
      while (isBusy() && Date.now() - start < LONGEST_MS) await Bun.sleep(50);
      const since = first ?? start;
      first = null;
      return { since, trouble: trouble() };
    },
  };
}
