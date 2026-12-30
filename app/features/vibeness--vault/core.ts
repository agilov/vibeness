import { randomUUID } from 'node:crypto';
import { AgentTool, feature, type Chat } from '@vibeness/sdk/internal';
import { hasLine, look, write } from './envfile.ts';
import type { Request } from './types.ts';

const ANSWERS_WITHIN_MS = 40_000;
const LASTS_MS = 24 * 3_600_000;
/** An agent that was told to go on waiting calls again within this time. */
const CALLS_AGAIN_WITHIN_MS = 10_000;
const MOST_IN_A_CHAT = 10;

/**
 * An agent asks for a secret in a file, and the user allows it once. The value goes from the vault, which is at the computer of the
 * user, straight into the file: not to the model and not into the journal. The request is where the chat is, also on a host.
 */
export default feature((v) => {
  const requests = v.state<Request[]>('requests', [], { view: (value, client) => (client.kind === 'owner' ? value : []) });
  const change = (id: string, next: Partial<Request>) => requests.set(requests.get().map((r) => (r.id === id ? { ...r, ...next } : r)));
  const drop = (id: string) => requests.set(requests.get().filter((r) => r.id !== id));
  const waiting = (id: string): Request => {
    const found = requests.get().find((r) => r.id === id && r.state === 'waits');
    if (!found) throw new Error('Nobody waits for this any more');
    return found;
  };

  // ── What agents may do ──

  /** Calls that wait for the user, by request. */
  const calls = new Map<string, number>();
  const over = new AbortController();
  v.onStop(() => over.abort());
  /** The request as the user has decided it, or null when the agent would give up or does not hear it any more. */
  const decided = (id: string, gone: AbortSignal) =>
    new Promise<Request | null>((resolve) => {
      const end = (request: Request | null) => {
        clearTimeout(timer);
        stop();
        gone.removeEventListener('abort', leave);
        resolve(request);
      };
      const leave = () => end(null);
      const look = () => {
        const now = requests.get().find((r) => r.id === id);
        if (now?.state !== 'waits') end(now ?? null);
      };
      const timer = setTimeout(leave, ANSWERS_WITHIN_MS);
      const stop = requests.subscribe(look);
      gone.addEventListener('abort', leave);
      if (gone.aborted) leave();
      else look();
    });
  const isAtWork = (chat: string) => ['working', 'asks'].includes(v.chats.list.get().find((c) => c.id === chat)?.status ?? '');
  const written = ({ name, file }: Request) => `${name} is in ${file} now. Do not print the value.`;

  /** Whatever a page has begun may have been written by anybody. */
  const offered = (chat: Chat) => !chat.from;
  v.add(AgentTool, {
    description:
      'Asks the user to put a secret (a key, a token, a password) into a file for variables in this project, such as .env. The user allows it in Vibeness, which adds or changes that one line itself, from the vault of the user or with what they enter. You are never told the value. Look with vibeness--vault_names first which secret you want: secrets have names for people, such as “Stripe, test”, and you decide into which variable one goes. Use this instead of asking for a secret in the chat.',
    free: true,
    offered,
    input: {
      secret: { type: 'string', description: 'What you want from the vault: the exact name that vibeness--vault_names has said. If none of them is the right one, how the user would call it, such as “Stripe, test”' },
      name: { type: 'string', description: 'The variable in the file, as this project needs it, such as STRIPE_KEY' },
      file: { type: 'string', description: 'In the folder of this chat, such as .env or apps/web/.env.local' },
      why: { type: 'string', description: 'What it is for, in one sentence for the user' },
    },
    required: ['secret', 'name', 'file', 'why'],
    run: async (args, chat, gone) => {
      const name = String(args.name ?? '').trim();
      if (!/^[A-Za-z_]\w{0,99}$/.test(name)) throw new Error('"name" is the name of a variable, such as STRIPE_KEY');
      const found = await look(chat.folder, String(args.file ?? ''));
      const secret = String(args.secret ?? '').replace(/\p{C}/gu, ' ').trim().slice(0, 100).trim() || name;
      const isIt = (r: Request) => r.chat === chat.id && r.name === name && r.file === found.file;
      let own = requests.get().find(isIt);
      if (!own) {
        if (requests.get().filter((r) => r.chat === chat.id && r.state === 'waits').length >= MOST_IN_A_CHAT) throw new Error('The user has enough to decide already. Wait for that first');
        own = {
          id: randomUUID().slice(0, 13), chat: chat.id, name, file: found.file, folder: chat.folder, secret, why: String(args.why ?? '').trim().slice(0, 500),
          isNew: found.isNew, isChange: hasLine(found, name), isOpen: found.isOpen, at: Date.now(), state: 'waits',
        };
        requests.set([...requests.get(), own]);
      } else if (own.state === 'waits' && own.secret !== secret) change(own.id, { secret });
      const { id } = own;
      calls.set(id, (calls.get(id) ?? 0) + 1);
      const now = await decided(id, AbortSignal.any([gone, over.signal]));
      const left = calls.get(id)! - 1;
      if (left > 0) calls.set(id, left);
      else calls.delete(id);
      // Not told to an agent that was stopped meanwhile: it gets a message then.
      if (!now || gone.aborted || !isAtWork(chat.id)) return 'The user has not decided yet. Call this tool again in the same way to go on waiting. If there is nothing else to do, you can also end your answer: once it is allowed, you get a message.';
      // It is told once, to every call that has waited.
      drop(id);
      if (now.state === 'written') return written(now);
      return `The user does not want ${name} in ${found.file}. Do not ask for it again unless they say so.`;
    },
  }, { name: 'write' });
  v.add(AgentTool, {
    description: 'The names of the secrets in the vault of the user, without their values. The user has chosen them, so they are not names of variables. For vibeness--vault_write.',
    free: true,
    offered,
    input: {},
    run: (_, chat) => {
      if (!v.vaults) return 'The vault is at the computer of the user and not known here. Say with vibeness--vault_write what you want, as the user would call it; they choose the secret.';
      return v.vaults.of(chat.profile).secrets.map((s) => s.name).join('\n') || 'The vault is empty. You can still ask with vibeness--vault_write: the user enters the value.';
    },
  }, { name: 'names' });

  // ── What the user decides ──

  /** What the user has seen of the file, and what it is allowed for. */
  type Seen = Pick<Request, 'id' | 'file' | 'name' | 'isNew' | 'isChange' | 'isOpen'>;
  type Put = Seen & { value: string };
  /** Where the chat is. */
  const put = async ({ id, file, name, value, ...seen }: Put) => {
    const asked = waiting(id);
    if (asked.file !== file || asked.name !== name) throw new Error('This is not what you have seen. Look at it again');
    const found = await look(asked.folder, file);
    if (found.file !== file) throw new Error(`${file} leads to another file now`);
    // Somebody else may have been quicker while git was asked.
    waiting(id);
    const now = { isNew: found.isNew, isChange: hasLine(found, name), isOpen: found.isOpen };
    if (now.isNew !== seen.isNew || now.isChange !== seen.isChange || now.isOpen !== seen.isOpen) {
      change(id, now);
      throw new Error(`${file} has changed in the meantime. Look at it again`);
    }
    if (typeof value !== 'string' || value === '') throw new Error('The secret has no value');
    write(found, name, value);
    change(id, { state: 'written', at: Date.now() });
  };
  v.action('put', put);
  v.action('refuse', ({ id }: { id: string }) => {
    waiting(id);
    change(id, { state: 'refused', at: Date.now() });
  });

  /** At the computer of the user, where the vault is. Only from here does a value leave, to the one host that the window names. */
  v.action('allow', async ({ host, secret: called, value, ...seen }: Seen & { host: string | null; secret: string; value?: string }, client, profile) => {
    const secret = String(called).trim();
    if (!v.vaults || client.kind !== 'owner' || client.device) throw new Error('Only in the window of the owner');
    // Kept first: if the file cannot be written, it need not be entered again. One that is there stays, as others may count on it.
    if (value !== undefined && !v.vaults.of(profile).secrets.some((s) => s.name === secret)) await v.vaults.set(profile, secret, value);
    const args: Put = { ...seen, value: value ?? (await v.vaults.read(profile, secret)) };
    if (host === null) await put(args);
    else await v.hosts.tell(host, 'put', args, profile);
  });

  let isLooking = false;
  v.every(2_000, async () => {
    if (isLooking) return;
    isLooking = true;
    try {
      for (const r of requests.get()) {
        const isLate = Date.now() - r.at > (r.state === 'written' ? CALLS_AGAIN_WITHIN_MS : LASTS_MS);
        if (!v.chats.has(r.chat)) drop(r.id);
        else if (isLate && !calls.has(r.id)) {
          drop(r.id);
          // The agent has stopped waiting, and the user wants it to go on.
          if (r.state === 'written') await v.chats.send(r.chat, written(r)).catch((error) => console.error(`The agent was not told of ${r.file}:`, error));
        }
      }
    } finally {
      isLooking = false;
    }
  });
});
