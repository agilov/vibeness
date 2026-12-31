import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { feature } from '@vibeness/sdk/internal';
import type { Now } from './state.ts';

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;
const SILENT_MS = 30_000;
const RESTARTS_WITHIN = 20_000;
const HEAD_BYTES = 5_000_000;

/** Only over a connection that nobody can read along, except on this computer. */
function addressOf(server: string, name: string): string {
  let url: URL;
  try {
    url = new URL(name, server.trim().replace(/\/*$/, '/'));
  } catch {
    throw new Error('The address of the update server is not an address');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('The address of the update server has to begin with https://');
  return url.href;
}

export default feature((v) => {
  const now = v.state<Now>('now', { doing: null, part: null, error: null, offer: null, checkedAt: null, releases: null });
  const set = (some: Partial<Now>) => now.set({ ...now.get(), ...some });
  const { releases } = v;
  /** Agents that are at work. When Vibeness starts again, they stop. */
  const isBusy = () => v.chats.list.get().some(({ status }) => status === 'working' || status === 'asks');
  // The core before may have ended in the middle of something.
  set({ doing: null, part: null, error: null, offer: null, releases: null });
  if (!releases) return set({ error: 'There is no program here that could change to another version.' });

  const headFile = path.join(v.folder, 'latest.json');
  const file = path.join(v.folder, 'next.release');
  rmSync(file, { force: true });
  const end = new AbortController();
  v.onStop(() => end.abort());
  const settings = v.settings();
  const server = () => String(settings.get().server ?? '').trim() || (now.get().releases?.server ?? '');

  /** What is there, seen from the version that runs now. */
  const look = async () => {
    const known = await releases.known();
    const offer = existsSync(headFile) ? await releases.look(readFileSync(headFile, 'utf8')).catch(() => null) : null;
    set({ releases: known, offer: offer?.newer ? offer : null });
  };

  /** Hands on what the server sends, bit by bit. Says nothing about the user: neither the version nor the system. */
  async function read(name: string, most: number, on: (bytes: Uint8Array, all: number | null) => unknown): Promise<void> {
    const silent = new AbortController();
    let timer = setTimeout(() => silent.abort(), SILENT_MS);
    try {
      const response = await fetch(addressOf(server(), name), { headers: { 'user-agent': 'Vibeness' }, credentials: 'omit', cache: 'no-store', signal: AbortSignal.any([end.signal, silent.signal]) });
      if (!response.ok) throw new Error(`The update server answers with ${response.status}`);
      const all = response.headers.has('content-encoding') ? null : Number(response.headers.get('content-length')) || null;
      let had = 0;
      for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => silent.abort(), SILENT_MS);
        if ((had += bytes.length) > most) throw new Error('The update server sends more than belongs to a release');
        await on(bytes, all);
      }
    } catch (error) {
      if (silent.signal.aborted) throw new Error('The update server does not answer');
      if ((error as { code?: string }).code === 'ConnectionRefused' || (error as { code?: string }).code === 'FailedToOpenSocket') throw new Error('The update server cannot be reached');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** One thing at a time. What goes wrong is shown on the page. */
  async function during(doing: Now['doing'], work: () => Promise<void>): Promise<void> {
    if (now.get().doing) throw new Error('Something is being done already');
    set({ doing, part: null, error: null });
    try {
      await work();
      set({ doing: null, part: null });
    } catch (error) {
      set({ doing: null, part: null, error: error instanceof Error ? error.message : String(error) });
    }
  }

  let triedAt = 0;
  const ask = async () => {
    triedAt = Date.now();
    const asked = server();
    const parts: Uint8Array[] = [];
    await read('latest.json', HEAD_BYTES, (bytes) => parts.push(bytes));
    const head = Buffer.concat(parts).toString('utf8');
    await releases.look(head);
    writeFileSync(headFile, head);
    await look();
    set({ checkedAt: Date.now(), asked });
  };
  const check = () => during('checking', ask);

  const load = () =>
    during('loading', async () => {
      // A newer one may have come since, and the server need not keep the one before.
      await ask();
      const { offer } = now.get();
      const application = offer?.application;
      if (!offer || (offer.unfit && !application)) throw new Error('There is nothing to download');
      let had = 0;
      const fetchInto = async (name: string, most: number, after: number, install: () => Promise<unknown>) => {
        const before = had;
        const out = await open(file, 'w');
        try {
          await read(name, most, async (bytes, all) => {
            await out.write(bytes);
            had += bytes.length;
            const part = all && Math.min(100, Math.floor((had / (before + all + after)) * 20) * 5);
            if (part !== now.get().part) set({ part });
          });
          await out.close();
          await install();
        } finally {
          await out.close().catch(() => {});
          rmSync(file, { force: true });
        }
      };
      // The new application has the release in it, so one that cannot do without it needs nothing else.
      const rest = application && !application.ready ? application.size : 0;
      // Packed, it is smaller than unpacked; the first line is not.
      if (!offer.unfit) await fetchInto(`vibeness-${encodeURIComponent(offer.version)}.release`, offer.size + HEAD_BYTES, rest, () => releases.install(file));
      if (application && (rest || application.error)) {
        const fetched = fetchInto(encodeURIComponent(application.file), application.size, 0, () => releases.installApplication(readFileSync(headFile, 'utf8'), file));
        // This version works in the application that is here, too. The next one brings a new one again.
        await fetched.catch((error) => {
          if (application.needed) throw error;
        });
      }
      await look();
    });

  const use = (version: string) =>
    during('changing', async () => {
      // The answer to the window leaves first: this core will be gone.
      await new Promise((r) => setTimeout(r, 50));
      try {
        const { offer } = now.get();
        if (offer?.version !== version || !offer.application?.needed) return await releases.use(version);
        await releases.restart();
        // This core ends before that.
        await new Promise((r) => setTimeout(r, RESTARTS_WITHIN));
        throw new Error('Vibeness did not start again. Quit it and open it: the new version is ready');
      } catch (error) {
        await look();
        // Then the page says it where it offers this version.
        if (!now.get().releases?.passed[version]) throw error;
      }
    });

  /** Everything after one click. Only when agents would have to stop for it, the user says when. */
  const update = async () => {
    await load();
    const { error, offer } = now.get();
    if (error || !offer) return;
    if (offer.application?.needed ? offer.application.ready && !isBusy() : offer.installed) await use(offer.version);
  };

  const by = () => {
    // Until then, nobody knows which server is built in.
    if (!now.get().releases) return;
    // Another server has not been asked yet, whatever the one before has said.
    if (now.get().checkedAt !== null && now.get().asked !== server() && !now.get().doing) {
      rmSync(headFile, { force: true });
      triedAt = 0;
      set({ checkedAt: null, asked: undefined, offer: null, error: null });
    }
    const { doing, checkedAt } = now.get();
    // A clock may have been wrong, so a time to come counts as long ago.
    const isDue = checkedAt === null || Math.abs(Date.now() - checkedAt) > DAY;
    if (settings.get().auto && server() && !doing && isDue && Date.now() - triedAt > HOUR) void check();
  };
  v.action('check', () => void check());
  v.action('update', () => void update());
  v.action('use', ({ version }: { version: string }) => void use(String(version)));

  // Not waited for: the program answers in its own time, and this core has to start.
  void look().then(by, (error: Error) => set({ error: error.message }));
  settings.subscribe(by);
  v.every(60_000, by);
});
