import type { ViteDevServer } from 'vite';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const QUIET = 500;
const LONGEST = 12_000;

/** Knows when the project last changed, so an agent can wait until its change has arrived in the page. */
export class UpdateWatcher {
  private last = 0;
  /** The first change since somebody waited. */
  private first: number | null = null;

  constructor(
    server: ViteDevServer,
    /** For what Vite does not know about, such as a server that restarts. Says what is wrong, if anything. */
    private readonly afterChange?: () => Promise<string | null>,
  ) {
    server.watcher.on('all', (_event, file) => {
      if (/[\\/](node_modules|\.git)[\\/]/.test(file)) return;
      this.last = Date.now();
      this.first ??= this.last;
    });
  }

  /** Resolves when nothing has changed for a moment. */
  async settle(): Promise<{ since: number; note: string | null }> {
    const start = Date.now();
    await sleep(300); // The file system reports a change a little late.
    while (Date.now() - this.last < QUIET && Date.now() - start < LONGEST) await sleep(50);
    const since = this.first ?? start;
    this.first = null;
    const note = (await this.afterChange?.().catch(() => null)) ?? null;
    return { since, note };
  }
}
