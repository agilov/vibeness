import { existsSync } from 'node:fs';
import { feature } from '@vibeness/sdk/internal';
import { asTyped, plain, typedLines, withoutTyped } from './plain.ts';
import type { OpenShell, Place, Ran, Said } from './types.ts';

/** The last line there is, and the last that a window has got. */
interface Heard {
  last: number;
  seen: number;
}

export default feature((v) => {
  const shells = v.stateOf<OpenShell[]>('shells', []);
  const heard = new Map<string, Heard>();
  /** Keys that were pressed in shells with a command, and only as long as these are there. Never on the disk. */
  const typed = new Map<string, string>();
  const lastKey = new Map<string, number>();
  const turns = new Map<string, Promise<unknown>>();

  const find = (profile: string, id: string) => {
    const shell = shells(profile).get().find((s) => s.id === id);
    if (!shell) throw new Error('There is no such shell');
    return shell;
  };

  /** To know when it ends. */
  const listen = async (profile: string, id: string) => {
    const own: Heard = { last: 0, seen: 0 };
    heard.set(id, own);
    v.onStop(
      await v.terminals.follow(id, 0, (line) => {
        own.last = line.seq;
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
      own.seen = own.last;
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
    const last = () => heard.get(id)?.last ?? 0;
    for (let before = -1; Date.now() < end && (last() === 0 || last() !== before); await new Promise((r) => setTimeout(r, 120))) before = last();
    await v.terminals.write(id, `${asTyped(command)}\r`);
  };

  const open = async (profile: string, { folder, cols, rows }: Place, command?: string, login?: string) => {
    // The system would blame the shell for it.
    if (!existsSync(folder)) throw new Error(`The folder ${folder} is gone, so no shell can start in it`);
    const id = await v.terminals.open({ profile, login, folder, cols, rows });
    shells(profile).set([...shells(profile).get(), { id, folder, ...(command !== undefined && { command }) }]);
    await listen(profile, id);
    if (command !== undefined) {
      typed.set(id, '');
      void type(id, command);
    }
    return id;
  };
  const close = async (profile: string, id: string) => {
    find(profile, id);
    shells(profile).set(shells(profile).get().filter((s) => s.id !== id));
    heard.delete(id);
    typed.delete(id);
    lastKey.delete(id);
    await v.terminals.close(id);
  };

  /** Whoever opens the drawer finds a shell in it. */
  v.action('first', (place: Place, _, profile) => inTurn(profile, async () => void (shells(profile).get().length > 0 || (await open(profile, place)))));
  v.action('open', ({ command, login, ...place }: Place & { command?: string; login?: string }, _, profile) => inTurn(profile, () => open(profile, place, command, login)));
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
  /** What the command of this shell has said. After its end, when nothing more comes. */
  v.action('heard', async ({ id }: { id: string }, _, profile): Promise<Ran> => {
    const { ended = '', command = '' } = find(profile, id);
    let said = '';
    const stop = await v.terminals.follow(id, 0, ({ line }) => (said += line ?? ''));
    stop();
    return { output: withoutTyped(plain(said, command), typedLines(typed.get(id) ?? '')), ended, isClean: typed.has(id) };
  });
  v.action('write', ({ id, text, nth }: { id: string; text: string; nth: number }, _, profile) => {
    const shell = find(profile, id);
    // The same keys may come twice, and have the same number then.
    if (typed.has(id) && nth > (lastKey.get(id) ?? 0)) {
      typed.set(id, (typed.get(id)! + text).slice(-100_000));
      lastKey.set(id, nth);
    }
    return v.terminals.write(shell.id, text, nth);
  });
  v.action('resize', ({ id, cols, rows }: { id: string; cols: number; rows: number }, _, profile) => v.terminals.resize(find(profile, id).id, cols, rows));
  v.stream('said', async ({ id, after }: { id: string; after: number }, send: (said: Said) => void, _, profile) => {
    await inTurn(profile, () => {});
    find(profile, id);
    const own = heard.get(id)!;
    send({ seen: own.seen });
    return v.terminals.follow(id, after, (line) => {
      own.seen = Math.max(own.seen, line.seq);
      send(line);
    });
  });
});
