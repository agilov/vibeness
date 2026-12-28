import { feature } from '@vibeness/sdk';
import type { Line, OpenShell, Place, Said } from './types.ts';

/** So many characters are kept for a window that comes later, like in the program. */
const SCROLLBACK = 200_000;

interface Heard {
  lines: Line[];
  /** Characters in them. */
  size: number;
  /** The last that a window has got. */
  seen: number;
  listeners: Set<(line: Line) => void>;
}

export default feature((v) => {
  const shells = v.stateOf<OpenShell[]>('shells', []);
  const heard = new Map<string, Heard>();
  const turns = new Map<string, Promise<unknown>>();

  const find = (profile: string, id: string) => {
    const shell = shells(profile).get().find((s) => s.id === id);
    if (!shell) throw new Error('There is no such shell');
    return shell;
  };

  /** The program tells what a shell says to one listener, so this one is for all windows. */
  const listen = async (profile: string, id: string) => {
    const own: Heard = { lines: [], size: 0, seen: 0, listeners: new Set() };
    heard.set(id, own);
    v.onStop(
      await v.terminals.follow(id, 0, (line) => {
        own.lines.push(line);
        for (own.size += line.line?.length ?? 0; own.size > SCROLLBACK && own.lines.length > 1; ) own.size -= own.lines.shift()!.line?.length ?? 0;
        for (const listener of own.listeners) listener(line);
        if (line.gone !== undefined) shells(profile).set(shells(profile).get().map((s) => (s.id === id ? { ...s, ended: line.gone } : s)));
      }),
    );
    return own;
  };

  /** Shells stay while the core changes, and end with the program. */
  const begin = async (profile: string) => {
    const gone = new Set<string>();
    for (const { id } of shells(profile).get()) if (!(await v.terminals.has(id))) gone.add(id);
    if (gone.size > 0) shells(profile).set(shells(profile).get().filter((s) => !gone.has(s.id)));
    for (const { id } of shells(profile).get()) {
      const own = await listen(profile, id);
      own.seen = own.lines.at(-1)?.seq ?? 0;
    }
  };
  /** One after the other, or two windows would both open the first shell. */
  const inTurn = <T>(profile: string, work: () => T | Promise<T>): Promise<T> => {
    const next = (turns.get(profile) ?? begin(profile)).then(work);
    turns.set(profile, next.catch(() => {}));
    return next;
  };

  /** A shell that is not ready would show what is typed twice, so it may first say what it has to say. */
  const type = async (id: string, command: string) => {
    const end = Date.now() + 5_000;
    const last = () => heard.get(id)?.lines.at(-1)?.seq ?? 0;
    for (let before = -1; Date.now() < end && (last() === 0 || last() !== before); await new Promise((r) => setTimeout(r, 120))) before = last();
    await v.terminals.write(id, `${command}; exit\r`);
  };

  const open = async (profile: string, { folder, cols, rows }: Place, command?: string) => {
    const id = await v.terminals.open({ profile, folder, cols, rows });
    shells(profile).set([...shells(profile).get(), { id, folder, ...(command !== undefined && { command }) }]);
    await listen(profile, id);
    if (command !== undefined) void type(id, command);
    return id;
  };
  const close = async (profile: string, id: string) => {
    find(profile, id);
    shells(profile).set(shells(profile).get().filter((s) => s.id !== id));
    heard.delete(id);
    await v.terminals.close(id);
  };

  /** Whoever opens the drawer finds a shell in it. */
  v.action('first', (place: Place, _, profile) => inTurn(profile, async () => void (shells(profile).get().length > 0 || (await open(profile, place)))));
  v.action('open', ({ command, ...place }: Place & { command?: string }, _, profile) => inTurn(profile, () => open(profile, place, command)));
  v.action('restart', ({ id, cols, rows }: { id: string; cols: number; rows: number }, _, profile) =>
    inTurn(profile, async () => {
      const next = await open(profile, { folder: find(profile, id).folder, cols, rows });
      const all = shells(profile).get();
      const own = all.find((s) => s.id === next)!;
      // In the same place.
      shells(profile).set(all.filter((s) => s !== own).flatMap((s) => (s.id === id ? [own, s] : [s])));
      await close(profile, id);
      return next;
    }),
  );
  v.action('close', ({ id }: { id: string }, _, profile) => close(profile, id));
  v.action('write', ({ id, text, nth }: { id: string; text: string; nth: number }, _, profile) => v.terminals.write(find(profile, id).id, text, nth));
  v.action('resize', ({ id, cols, rows }: { id: string; cols: number; rows: number }, _, profile) => v.terminals.resize(find(profile, id).id, cols, rows));
  v.stream('said', async ({ id, after }: { id: string; after: number }, send: (said: Said) => void, _, profile) => {
    await inTurn(profile, () => {});
    find(profile, id);
    const own = heard.get(id)!;
    send({ seen: own.seen });
    const tell = (line: Line) => {
      own.seen = Math.max(own.seen, line.seq);
      send(line);
    };
    for (const line of own.lines) if (line.seq > after) tell(line);
    own.listeners.add(tell);
    return () => void own.listeners.delete(tell);
  });
});
