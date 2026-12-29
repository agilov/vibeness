/** A value that can be read and followed. */
export interface Readable<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
  /** Changes whenever the value does. */
  version(): number;
}

export interface Cell<T> extends Readable<T> {
  set(next: T): void;
}

/**
 * Who is reading at the moment. Every feature is built with a copy of this file, and a value worked out in one must
 * follow what it reads from another, so this is kept once for all copies.
 */
const reader = ((globalThis as any)[Symbol.for('vibeness.reader')] ??= { track: null }) as {
  track: ((source: Readable<unknown>) => void) | null;
};

export function cell<T>(value: T): Cell<T> {
  const listeners = new Set<() => void>();
  let version = 0;
  const self: Cell<T> = {
    get() {
      reader.track?.(self);
      return value;
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      version++;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
  };
  return self;
}

/** The same value, but whoever follows it goes through `subscribe`, also one that is worked out from it. */
export function through<T>(source: Readable<T>, subscribe: Readable<T>['subscribe']): Readable<T> {
  const self: Readable<T> = {
    get() {
      const outer = reader.track;
      outer?.(self);
      reader.track = null;
      try {
        return source.get();
      } finally {
        reader.track = outer;
      }
    },
    subscribe,
    version: () => source.version(),
  };
  return self;
}

/** A value worked out from others. It knows by itself which ones, and is worked out again only when they change. */
export function derived<T>(compute: () => T): Readable<T> {
  let value: T;
  let version = 0;
  let sources: Map<Readable<unknown>, number> | null = null;

  const refresh = () => {
    if (sources && [...sources].every(([source, seen]) => source.version() === seen)) return;
    const found = new Set<Readable<unknown>>();
    const outer = reader.track;
    reader.track = (source) => found.add(source);
    let next: T;
    try {
      next = compute();
    } finally {
      reader.track = outer;
    }
    if (!sources || !Object.is(next, value)) version++;
    value = next;
    sources = new Map([...found].map((source) => [source, source.version()]));
  };

  const self: Readable<T> = {
    get() {
      reader.track?.(self);
      refresh();
      return value;
    },
    version() {
      refresh();
      return version;
    },
    subscribe(listener) {
      const followed = new Map<Readable<unknown>, () => void>();
      let isOver = false;
      // One that is still read is not left and followed again: some, such as a chat, begin anew with whoever comes first.
      const follow = () => {
        refresh();
        for (const source of sources!.keys()) if (!followed.has(source)) followed.set(source, source.subscribe(changed));
        for (const [source, stop] of [...followed]) {
          if (sources!.has(source)) continue;
          followed.delete(source);
          stop();
        }
      };
      let seen = 0;
      const changed = () => {
        if (isOver) return;
        follow();
        if (version === seen) return;
        seen = version;
        listener();
      };
      follow();
      seen = version;
      return () => {
        isOver = true;
        for (const stop of followed.values()) stop();
        followed.clear();
      };
    },
  };
  return self;
}
