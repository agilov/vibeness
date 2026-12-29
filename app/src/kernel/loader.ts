import { cell, type Cell } from './cell.ts';
import { within } from './point.ts';
import { Scope } from './scope.ts';

export interface Wanted {
  /** Of the content: another hash means another feature. */
  hash: string;
  start(scope: Scope): unknown;
}

export type Status = { hash: string; error: string | null };

const START_WITHIN_MS = 5_000;

/**
 * Compares what should run with what does, and changes the difference. A switch, a changed file, a new release
 * and safe mode are all the same to it.
 */
export class Loader {
  private readonly running = new Map<string, { hash: string; scope: Scope }>();
  private queue: Promise<void> = Promise.resolve();
  readonly status: Cell<Record<string, Status>> = cell<Record<string, Status>>({});

  /** One at a time: two quick clicks must not start a feature twice. */
  sync(wanted: Map<string, Wanted>): Promise<void> {
    this.queue = this.queue.then(() => this.apply(wanted));
    return this.queue;
  }

  private async apply(wanted: Map<string, Wanted>): Promise<void> {
    for (const [id, live] of [...this.running]) {
      if (wanted.get(id)?.hash === live.hash) continue;
      this.running.delete(id);
      await live.scope.stop();
      const { [id]: _, ...rest } = this.status.get();
      this.status.set(rest);
    }
    for (const [id, { hash, start }] of wanted) {
      if (this.running.has(id)) continue;
      const scope = new Scope();
      // Also when it fails: the same content would fail again.
      this.running.set(id, { hash, scope });
      let error: string | null = null;
      try {
        await within(START_WITHIN_MS, Promise.resolve().then(() => start(scope)));
      } catch (reason) {
        error = reason instanceof Error ? reason.message : String(reason);
        await scope.stop();
      }
      this.status.set({ ...this.status.get(), [id]: { hash, error } });
    }
  }
}
