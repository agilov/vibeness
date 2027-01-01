import { randomUUID } from 'node:crypto';
import { AgentKind, feature, findProgram, type Client } from '@vibeness/sdk/internal';
import { KNOWN, words, type Own } from './types.ts';

export default feature((v) => {
  /** The ids of those Vibeness knows, and what the user has written down for others. */
  const added = v.state<Array<string | Own>>('added', []);
  const there = new Map<string, () => void>();

  const begin = (one: string | Own) => {
    const known = typeof one === 'string' ? KNOWN.find((k) => k.id === one) : undefined;
    const own = known ?? one;
    // A version before may have known more.
    if (typeof own === 'string' || there.has(own.id)) return;
    const command = () => {
      const { args } = own;
      if (known && !findProgram(known.program)) return { missing: `${known.name} is not installed`, install: known.install };
      const at = findProgram(own.command);
      if (at) return { command: at, args };
      const npx = known?.npx && findProgram('npx');
      return npx ? { command: npx, args: ['-y', known.npx!, ...args] } : { missing: `There is no program ${own.command}` };
    };
    // Nothing is known about how they ask or keep logins apart, so no page can use them.
    there.set(own.id, v.add(AgentKind, { title: own.name, signIn: known?.signIn, command }, { name: own.id, order: 10 }));
  };
  for (const one of added.get()) begin(one);

  // On a server nobody opens the page where they are added: what is installed there is meant to be used.
  const isServer = v.hosts.setup === null;
  if (isServer) v.every(10_000, () => KNOWN.filter((k) => !there.has(k.id) && findProgram(k.program)).forEach((k) => begin(k.id)));

  const idOf = (one: string | Own) => (typeof one === 'string' ? one : one.id);
  const owner = (client: Client) => {
    if (client.kind !== 'owner') throw new Error('Only the owner adds agents');
  };
  const add = (one: string | Own) => {
    if (added.get().some((a) => idOf(a) === idOf(one))) return;
    begin(one);
    added.set([...added.get(), one]);
  };
  v.action('add', ({ id }: { id: string }, client) => {
    owner(client);
    if (!KNOWN.some((k) => k.id === id)) throw new Error(`Nobody knows ${id}`);
    add(id);
  });
  v.action('write', ({ name, line }: { name: string; line: string }, client) => {
    owner(client);
    const [command, ...args] = words(line);
    if (!name.trim() || !command) throw new Error('It needs a name and a command');
    const id = `own-${randomUUID().slice(0, 8)}`;
    add({ id, name: name.trim(), command, args });
    return `${v.id}.${id}`;
  });
  /** Its chats stay, and can only be read. */
  v.action('remove', ({ id }: { id: string }, client) => {
    owner(client);
    there.get(id)?.();
    there.delete(id);
    added.set(added.get().filter((a) => idOf(a) !== id));
  });
  // Installed in the meantime: asked for again when somebody looks.
  v.action('look', (_: object, client) => {
    owner(client);
    for (const one of added.get()) {
      there.get(idOf(one))?.();
      there.delete(idOf(one));
      begin(one);
    }
  });
});
