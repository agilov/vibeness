import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { feature, FactsOfModels, type Offered } from '@vibeness/sdk/internal';
import { factsOf, readCatalogue, type Entry } from './catalogue.ts';

/** `VIBENESS_MODELS`: another one of the same form, such as a copy inside of a company. */
const ADDRESS = process.env.VIBENESS_MODELS || 'https://models.dev/api.json';
const FRESH_MS = 7 * 24 * 3_600_000;
const AGAIN_MS = 30 * 60_000;
const WITHIN_MS = 30_000;
/** Seven today. */
const MOST_BYTES = 60 << 20;
/** Whoever asks for the first time waits for so long, and does without then. */
const PATIENCE_MS = 6_000;

/** Nobody is asked before somebody wants to know, and then for all models at once: which ones are used here is nobody's business. */
export default feature((v) => {
  const file = path.join(v.folder, 'models.json');
  let known: { at: number; all: Entry[] } | null = null;
  try {
    known = JSON.parse(readFileSync(file, 'utf8')) as typeof known;
  } catch {
    // Not asked yet.
  }
  const over = new AbortController();
  v.onStop(() => over.abort());
  let going: Promise<void> | null = null;
  let failedAt = 0;

  const fetchAll = async () => {
    const response = await fetch(ADDRESS, { headers: { 'user-agent': 'Vibeness' }, credentials: 'omit', signal: AbortSignal.any([over.signal, AbortSignal.timeout(WITHIN_MS)]) });
    if (!response.ok || !response.body) throw new Error(`${ADDRESS} answers ${response.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > MOST_BYTES) throw new Error(`${ADDRESS} is too large`);
      parts.push(part);
    }
    const next = { at: Date.now(), all: readCatalogue(JSON.parse(Buffer.concat(parts).toString('utf8'))) };
    if (over.signal.aborted) return;
    known = next;
    mkdirSync(v.folder, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(next));
    renameSync(`${file}.tmp`, file);
  };
  const look = async () => {
    if (known && Date.now() - known.at < FRESH_MS) return;
    if (!going && Date.now() - failedAt > AGAIN_MS) going = fetchAll().catch((error: Error) => {
      failedAt = Date.now();
      if (!over.signal.aborted) console.error('Facts about models:', error.message);
    }).finally(() => void (going = null));
    // What was known last week is good enough until then.
    if (!known && going) await Promise.race([going, new Promise((r) => setTimeout(r, PATIENCE_MS))]);
  };
  const facts = async (all: Offered[]) => {
    await look();
    return all.map((model) => (known ? factsOf(known.all, model) : null));
  };

  v.add(FactsOfModels, facts);
  v.action('of', async ({ models }: { models: Offered[] }) => facts((Array.isArray(models) ? models.slice(0, 500) : []).map(({ id, name, about }) => ({ id: String(id), name: String(name), about: String(about ?? '') }))));
});
