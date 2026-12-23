import type { RunningCore } from '@vibeness/testkit';
import { createHash } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Keeps the core of a world running while its code is being changed, also by an agent that works in it.
 *
 * The core never runs from the sources but from a bundle, a snapshot that worked. A change becomes a new
 * bundle; the core moves to it when no agent and no command is running, and back if it does not start.
 */

export interface CoreState {
  /**
   * - `current`: runs the code on disk
   * - `waiting`: there is new code, but somebody is working
   * - `broken`: the code on disk does not build or start, so the last good one runs
   */
  code: 'current' | 'waiting' | 'broken';
  detail: string | null;
}

export interface CoreRunnerOptions {
  /** Starts a core from this bundle and resolves when it answers. */
  start(entry: string): Promise<RunningCore>;
  build(): Promise<string>;
  /** Where bundles go. Private to this runner. */
  dir: string;
  /** What would be cut off by a restart, in words, or null. */
  busy(core: RunningCore): Promise<string | null>;
  onState(state: CoreState): void;
  log(text: string): void;
  /** How often to look whether the core is free. */
  pollMs?: number;
}

export class CoreRunner {
  private core: Promise<RunningCore> | null = null;
  private good: string | null = null;
  /** Built, but not running yet. */
  private next: string | null = null;
  private current: CoreState = { code: 'current', detail: null };
  private builds = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private crashes: number[] = [];
  private stopped = false;
  /** Starts and stops run one at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: CoreRunnerOptions) {}

  get state(): CoreState {
    return this.current;
  }

  /** The running core. During a restart this waits for the new one, so requests are late, not lost. */
  get(): Promise<RunningCore> {
    if (!this.core) {
      const starting = this.enqueue(async () => this.launch(this.good ?? (await this.bundle())));
      this.core = starting;
      // A failed start must not stick; the next request tries again.
      starting.catch((err: unknown) => {
        if (this.core === starting) this.core = null;
        this.setState('broken', message(err));
      });
    }
    return this.core;
  }

  private setState(code: CoreState['code'], detail: string | null = null): void {
    if (this.current.code === code && this.current.detail === detail) return;
    this.current = { code, detail };
    if (code !== 'current') this.opts.log(`${code === 'waiting' ? 'New code waits: ' : 'New code does not run: '}${detail}\n`);
    this.opts.onState(this.current);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  private async bundle(): Promise<string> {
    const code = await this.opts.build();
    const file = path.join(this.opts.dir, `core-${createHash('sha256').update(code).digest('hex').slice(0, 12)}.js`);
    await mkdir(this.opts.dir, { recursive: true });
    await writeFile(file, code);
    return file;
  }

  private async launch(entry: string): Promise<RunningCore> {
    const core = await this.opts.start(entry);
    if (this.stopped) {
      await core.stop();
      throw new Error('Stopped');
    }
    this.good = entry;
    core.process.once('exit', () => void this.died(core));
    return core;
  }

  /** Ended without being asked to. */
  private async died(core: RunningCore): Promise<void> {
    if (this.stopped || !this.core || (await this.core.catch(() => null)) !== core) return;
    this.core = null;
    const now = Date.now();
    this.crashes = [...this.crashes.filter((at) => now - at < 60_000), now];
    this.opts.log(`The core has crashed (exit ${core.process.exitCode ?? core.process.signalCode}).\n`);
    // Again and again: then only when somebody asks for it.
    if (this.crashes.length <= 3) await this.get().catch(() => {});
  }

  /** Call after every change of the code. */
  async changed(): Promise<void> {
    const build = ++this.builds;
    let entry: string;
    try {
      entry = await this.bundle();
    } catch (err) {
      if (build === this.builds) {
        this.next = null;
        this.setState('broken', message(err));
      }
      return;
    }
    if (build !== this.builds || this.stopped) return;
    // Nothing runs yet, or only a comment or a test was changed.
    if (!this.core || entry === this.good) {
      if (!this.core) this.good = entry;
      this.next = null;
      this.setState('current');
      return;
    }
    this.next = entry;
    await this.moveWhenFree();
  }

  private async moveWhenFree(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.next || !this.core || this.stopped) return;
    const core = await this.core.catch(() => null);
    // A core that does not answer has nothing to lose.
    const busy = core && (await this.opts.busy(core).catch(() => null));
    if (!this.next || this.stopped) return;
    if (!busy) return this.restart();
    this.setState('waiting', busy);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.moveWhenFree(), this.opts.pollMs ?? 1_000);
  }

  /** Moves to the newest code now, whatever is running. */
  async restart(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const before = this.core;
    const previous = this.good;
    const wanted = this.next ?? previous;
    this.next = null;
    if (!wanted) return void (await this.get());
    let failure: string | null = null;
    const starting = this.enqueue(async () => {
      await (await before?.catch(() => null))?.stop();
      try {
        return await this.launch(wanted);
      } catch (err) {
        if (!previous || previous === wanted) throw err;
        failure = message(err);
        return this.launch(previous);
      }
    });
    this.core = starting;
    try {
      await starting;
      if (failure) this.setState('broken', failure);
      else if (!this.next) this.setState('current');
    } catch (err) {
      if (this.core === starting) this.core = null;
      this.setState('broken', message(err));
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await (await this.core?.catch(() => null))?.stop();
    await this.queue;
    await rm(this.opts.dir, { recursive: true, force: true });
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).trim().slice(0, 600);

export async function buildCore(entry: string): Promise<string> {
  const { outputs, logs, success } = await Bun.build({ entrypoints: [entry], target: 'bun', sourcemap: 'inline', throw: false });
  if (!success) throw new Error(logs.map((l) => `${l.position ? `${path.basename(l.position.file)}:${l.position.line} ` : ''}${l.message}`).join('\n'));
  return outputs[0].text();
}

/** Calls back once after a burst of changes: agents write several files in a row. */
export function watchFolders(folders: string[], onChange: () => void, onTouch = () => {}, quietMs = 400): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const watchers: FSWatcher[] = folders.map((folder) =>
    watch(folder, { recursive: true }, () => {
      onTouch();
      if (timer) clearTimeout(timer);
      timer = setTimeout(onChange, quietMs);
    }),
  );
  return () => {
    if (timer) clearTimeout(timer);
    for (const w of watchers) w.close();
  };
}
