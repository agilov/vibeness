import { cell, derived, type Cell, type Readable } from './cell.ts';

/** Something that a feature added to a point. */
export interface Entry<V> {
  /** `<feature>.<name>`: features cannot take each other's names. */
  key: string;
  feature: string;
  value: V;
}

/** What the user has chosen where features meet, per point. */
export interface Choices {
  /** Keys, in the user's order. */
  order?: Record<string, string[]>;
  /** The feature that fills a point which has room for one. */
  pick?: Record<string, string>;
}

/**
 * A place to add something to. The rule for several additions belongs to the point, not to those who add.
 *
 * Points are compared by id: every feature is built by itself and brings its own copy of this object.
 */
export interface Point<V, R> {
  id: string;
  kind: 'list' | 'map' | 'one' | 'decision';
  /** `entries` never come in the order of loading, so no rule can depend on it. */
  combine(entries: Array<Entry<V>>, choices: Choices): R;
  /** Only for TypeScript, as in the public type. */
  readonly is?: { put(value: V): void; read(): R };
}

export interface Verdict {
  verdict: 'allow' | 'ask' | 'deny';
  reasons: string[];
}
export type Opinion = void | undefined | { ask: string } | { deny: string };

const ANSWER_WITHIN_MS = 1_000;

export class Late extends Error {}

export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Late(`No answer within ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export const point = {
  /** All of them side by side. */
  list: <V>(id: string): Point<V, Array<Entry<V>>> => ({
    id,
    kind: 'list',
    combine: (entries, { order }) => {
      const wanted = order?.[id];
      if (!wanted) return entries;
      const place = (e: Entry<V>) => (wanted.includes(e.key) ? wanted.indexOf(e.key) : wanted.length);
      return [...entries].sort((a, b) => place(a) - place(b));
    },
  }),

  /** Found by key. */
  map: <V>(id: string): Point<V, Map<string, Entry<V>>> => ({
    id,
    kind: 'map',
    combine: (entries) => new Map(entries.map((e) => [e.key, e])),
  }),

  /** Room for one: the user's choice, or else that of Vibeness, or else the first. */
  one: <V>(id: string): Point<V, Entry<V> | null> => ({
    id,
    kind: 'one',
    combine: (entries, { pick }) => entries.find((e) => e.feature === pick?.[id]) ?? entries[0] ?? null,
  }),

  /** May this happen? The strictest answer counts. One that fails or is late counts as a no. */
  decision: <A>(id: string): Point<(about: A) => Opinion | Promise<Opinion>, (about: A) => Promise<Verdict>> => ({
    id,
    kind: 'decision',
    combine: (entries) => async (about) => {
      const answers = await Promise.all(
        entries.map(async ({ feature, value }): Promise<Opinion> => {
          try {
            return await within(ANSWER_WITHIN_MS, Promise.resolve().then(() => value(about)));
          } catch (error) {
            return { deny: `${feature} could not say: ${error instanceof Error ? error.message : error}` };
          }
        }),
      );
      const denied = answers.flatMap((a) => (a && 'deny' in a ? [a.deny] : []));
      if (denied.length > 0) return { verdict: 'deny', reasons: denied };
      const asked = answers.flatMap((a) => (a && 'ask' in a ? [a.ask] : []));
      return { verdict: asked.length > 0 ? 'ask' : 'allow', reasons: asked };
    },
  }),
};

interface Added extends Entry<unknown> {
  order: number;
  nth: number;
}

export interface AddOptions {
  /** Stable name within the feature. Without it, additions are counted. */
  name?: string;
  /** Lower comes first, 0 by default. The user's order wins over it. */
  order?: number;
}

/** All points of one program and what was added to them. */
export class Points {
  private readonly added = new Map<string, Cell<Added[]>>();
  private readonly combined = new Map<string, Readable<unknown>>();
  private readonly kinds = new Map<string, string>();
  readonly choices: Cell<Choices> = cell<Choices>({});

  /** `isOwn`: a feature of Vibeness itself. Nobody else takes a place with room for one without being picked by the user. */
  constructor(private readonly isOwn: (feature: string) => boolean = () => false) {}

  private at(id: string): Cell<Added[]> {
    let found = this.added.get(id);
    if (!found) this.added.set(id, (found = cell<Added[]>([])));
    return found;
  }

  private check(p: Point<any, any>): void {
    const known = this.kinds.get(p.id);
    if (known && known !== p.kind) throw new Error(`Point ${p.id} is a ${known}, not a ${p.kind}`);
    if (known) return;
    this.kinds.set(p.id, p.kind);
    this.changed.set(this.changed.get() + 1);
  }

  add<V, R>(feature: string, p: Point<V, R>, value: V, { name, order = 0 }: AddOptions = {}): () => void {
    this.check(p);
    // Whoever finds it by its key would find another one as soon as something is added before it.
    if (p.kind === 'map' && name === undefined) throw new Error(`What is added to ${p.id} needs a name: v.add(…, …, { name })`);
    if (name !== undefined && !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name)) throw new Error(`“${String(name).slice(0, 60)}” cannot be a name: lower case letters, digits, - and _, 40 at most`);
    const at = this.at(p.id);
    const own = at.get().filter((e) => e.feature === feature);
    const nth = own.length === 0 ? 0 : Math.max(...own.map((e) => e.nth)) + 1;
    const key = `${feature}.${name ?? nth}`;
    if (own.some((e) => e.key === key)) throw new Error(`${key} is already in ${p.id}`);
    const entry: Added = { key, feature, value, order, nth };
    at.set([...at.get(), entry]);
    return () => at.set(at.get().filter((e) => e !== entry));
  }

  read<V, R>(p: Point<V, R>): Readable<R> {
    this.check(p);
    let found = this.combined.get(p.id);
    if (!found) {
      const at = this.at(p.id);
      found = derived(() => {
        const first = p.kind === 'one' ? (e: Added) => Number(this.isOwn(e.feature)) : () => 0;
        const entries = [...at.get()].sort(
          (a, b) => first(b) - first(a) || a.order - b.order || (a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : a.nth - b.nth),
        );
        return p.combine(entries as Array<Entry<V>>, this.choices.get());
      });
      this.combined.set(p.id, found);
    }
    return found as Readable<R>;
  }

  private readonly changed = cell(0);

  /** Places with room for one that more than one feature would fill, that which does first. */
  readonly rooms: Readable<Array<{ point: string; features: string[] }>> = derived(() => {
    this.changed.get();
    const { pick } = this.choices.get();
    return [...this.kinds].flatMap(([point, kind]) => {
      if (kind !== 'one') return [];
      const all = [...new Set([...this.at(point).get()].sort((a, b) => Number(this.isOwn(b.feature)) - Number(this.isOwn(a.feature)) || a.order - b.order || (a.feature < b.feature ? -1 : 1)).map((e) => e.feature))];
      const chosen = pick?.[point];
      return all.length < 2 ? [] : [{ point, features: chosen && all.includes(chosen) ? [chosen, ...all.filter((f) => f !== chosen)] : all }];
    });
  });

  /** What a feature adds, for the page of features. */
  of(feature: string): Array<{ point: string; key: string }> {
    return [...this.added].flatMap(([point, at]) =>
      at.get().filter((e) => e.feature === feature).map((e) => ({ point, key: e.key })),
    );
  }
}
