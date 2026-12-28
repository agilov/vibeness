import { AgentKind, AgentTool, feature, PromptContext, quoted, readTarget, ssh, wordsOf, type Chat, type Seen, type Target } from '@vibeness/sdk';
import { ask, guide } from './guide.ts';

/** Which server a chat is about. That it has a password is known here, and the password only in the memory of this core. */
interface Job {
  address: string;
  user: string;
  port?: number;
  hasPassword: boolean;
}

/** An agent would not wait for longer. */
const ANSWERS_WITHIN_MS = 40_000;
const FORGOTTEN_AFTER_MS = 2 * 3_600_000;
const MOST_LETTERS = 12_000;
const isVibe = (text: string) => /^\s*\/vibe(\s|$)/.test(text);
const nameOf = ({ user, address, port }: Job) => `${user}@${address}${port ? `:${port}` : ''}`;

/**
 * Connects a server of the user: they give its address, and an agent does the rest in a chat, with these tools. The agent never gets
 * the password. It would go to whoever runs the model, and stay in the journal.
 */
export default feature((v) => {
  const { setup } = v.hosts;
  // A server connects no servers.
  if (!setup) return;
  const jobs = v.state<Record<string, Job>>('jobs', {}, { view: (value, client) => (client.kind === 'owner' ? value : {}) });
  const passwords = new Map<string, { password: string; usedAt: number }>();
  v.every(60_000, () => {
    for (const [chat, { usedAt }] of passwords) if (Date.now() - usedAt > FORGOTTEN_AFTER_MS || !v.chats.has(chat)) passwords.delete(chat);
    const left = Object.entries(jobs.get()).filter(([chat]) => v.chats.has(chat));
    if (left.length < Object.keys(jobs.get()).length) jobs.set(Object.fromEntries(left));
  });

  v.action('connect', async ({ password, ...typed }: { address: string; user: string; port?: string; password?: string }, client, profile) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const target = readTarget(typed);
    const hasPassword = typeof password === 'string' && password !== '';
    const job: Job = { ...target, hasPassword };
    const chat = v.chats.create({ profile, folder: v.folder, title: `Connect ${target.address}` });
    if (hasPassword) passwords.set(chat, { password, usedAt: Date.now() });
    jobs.set({ ...jobs.get(), [chat]: job });
    await v.chats.send(chat, ask(nameOf(job)));
    return chat;
  });

  /** Those that work on this computer, so the user is at home with them. */
  const agentsHere = () =>
    [...v.read(AgentKind).get().values()].flatMap(({ key, value }) => {
      try {
        return key === 'base.custom' || 'missing' in value.command() ? [] : [value.title];
      } catch {
        return [];
      }
    });

  v.add(PromptContext, (chat, message) => {
    if (chat.from || !isVibe(message)) return null;
    const job = jobs.get()[chat.id];
    return guide(job ? { name: nameOf(job), hasPassword: job.hasPassword } : null, agentsHere());
  });

  /**
   * Only a server that the user has named themself: by the form, or in a message to `/vibe`. An agent also reads what others have
   * written, and that must not lead it to another computer.
   */
  const targetOf = (chat: Chat, { address, user, port }: { address?: string; user?: string; port?: number }): Target => {
    let job = jobs.get()[chat.id];
    if (address) {
      const asked = readTarget({ address, user: user ?? job?.user, port: port ?? (address === job?.address ? job.port : undefined) });
      if (!job || asked.address !== job.address || asked.user !== job.user || asked.port !== job.port) {
        const said = chat.messages.filter((m) => m.role === 'user').map((m) => wordsOf(m));
        if (!said.some(isVibe) || !said.some((text) => text.split(/[\s@,;:[\]()]+/).includes(asked.address))) throw new Error(`The user has not named ${asked.address} in this chat. They write it with /vibe, or enter it under Settings → Remote hosts → Add`);
        job = { ...asked, hasPassword: false };
        jobs.set({ ...jobs.get(), [chat.id]: job });
      }
    }
    if (!job) throw new Error('It is not known which server is meant. Give its address and the user, as the user has written them');
    const { hasPassword, ...target } = job;
    if (!hasPassword) return target;
    const known = passwords.get(chat.id);
    if (!known) throw new Error('The password is not known any more: it is never written down, and Vibeness has started anew or two hours have passed. The user enters it again under Settings → Remote hosts → Add. Do not ask for it in this chat');
    known.usedAt = Date.now();
    return { ...target, password: known.password };
  };

  /** What takes longer than an agent waits goes on, and the next call with the same key hears of it. */
  const works = new Map<string, { doing: string; done: Promise<string> }>();
  const long = async (key: string, work: (tell: (doing: string) => void) => Promise<string>): Promise<string> => {
    let own = works.get(key);
    if (!own) {
      const made = { doing: 'It has begun', done: Promise.resolve('') };
      made.done = work((doing) => (made.doing = doing));
      made.done.catch(() => {});
      works.set(key, (own = made));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), ANSWERS_WITHIN_MS)));
    let isOver = true;
    try {
      const answer = await Promise.race([own.done, late]);
      if (answer !== null) return answer;
      isOver = false;
      return `Not finished yet. Now: ${own.doing}. Call this tool again in the same way to go on waiting.`;
    } finally {
      clearTimeout(timer);
      if (isOver) works.delete(key);
    }
  };

  const offered = (chat: Chat) => !chat.from;
  const server = {
    address: { type: 'string', description: 'Only if the user has written it in this chat and did not use the form' },
    user: { type: 'string', description: 'The user there, with address' },
    port: { type: 'integer', description: 'The SSH port, with address, if it is not 22' },
  };

  v.add(AgentTool, {
    description: 'For /vibe: what the server of the user is, over SSH, and whether Vibeness runs on it. Changes nothing.',
    free: true, offered, input: server,
    run: async (args, chat) => describe(await setup.look(targetOf(chat, args))),
  }, { name: 'look' });
  v.add(AgentTool, {
    description: 'For /vibe: puts Vibeness on the server of the user and starts it as a service. Does nothing if it runs there already.',
    free: true, offered, input: { ...server, name: { type: 'string', description: 'How the server is called in Vibeness, if the user has said so. Without it, as it calls itself' } },
    run: (args, chat) => {
      const target = targetOf(chat, args);
      return long(`${chat.id} install`, async (tell) => `Vibeness runs there now.\n${describe(await setup.install(target, typeof args.name === 'string' && args.name.trim() ? args.name : null, tell))}`);
    },
  }, { name: 'install' });
  v.add(AgentTool, {
    description: 'For /vibe: the last step. Signs the server in to the account of the user at Vibeness Cloud and connects this Vibeness with it.',
    free: true, offered, input: server,
    run: (args, chat) => {
      const target = targetOf(chat, args);
      return long(`${chat.id} connect`, async () => {
        const { name, agents } = await setup.connect(target, chat.profile);
        const list = agents.map((a) => `- ${a.title}: ${a.missing ? 'not installed' : a.signedIn === null ? 'installed' : a.signedIn ? 'installed and signed in' : 'installed, not signed in'}`);
        return `Connected. It is called “${name}” in Vibeness.\nAgents there:\n${list.join('\n') || '- none'}`;
      });
    },
  }, { name: 'connect' });
  // Not free: whether the user is asked is decided by the mode of the chat, as with any command.
  v.add(AgentTool, {
    description: 'For /vibe: runs a shell command on the server of the user, over SSH. For what the other tools of hosts do not do.',
    offered, input: { command: { type: 'string' }, sudo: { type: 'boolean', description: 'As root, if the user there is another one' }, ...server },
    run: (args, chat) => {
      const command = String(args.command ?? '').trim();
      if (!command) throw new Error('Say what to run in "command"');
      const target = targetOf(chat, args);
      return long(`${chat.id} run ${args.sudo === true} ${command}`, async (tell) => {
        tell('The command runs');
        const isSudo = args.sudo === true && target.user !== 'root';
        const { password } = target;
        const script = !isSudo ? command : password === undefined ? `sudo -n sh -c ${quoted(command)}` : `sudo -S -p '' sh -c ${quoted(command)}`;
        const { code, out, errors } = await ssh(target, script, { ms: 15 * 60_000, ...(isSudo && password !== undefined && { input: Buffer.from(`${password}\n`) }) });
        const text = [out, errors].map((part) => part.trim()).filter(Boolean).join('\n');
        const end = text.length > MOST_LETTERS ? `[…]\n${text.slice(-MOST_LETTERS)}` : text;
        return `${code === null ? 'It did not end within 15 minutes and was left' : `It ended with ${code}`}.\n${end}`;
      });
    },
  }, { name: 'run' });
});

function describe({ programs, name, arch, isRoot, service, stays, freeKb, program, isRunning }: Seen): string {
  return [
    `System: ${name}, ${arch}`,
    `The user there ${isRoot ? 'is root' : 'is not root'}. Services: ${service === 'system' ? 'systemd' : service === 'user' ? 'systemd, for this user' : 'no systemd for this user, so it is started with cron'}`,
    `Room in the home folder: ${Math.round(freeKb / 1024)} MB`,
    `Programs there: ${programs.join(', ') || 'none of those that matter here'}`,
    `Vibeness: ${isRunning ? `runs (${program})` : program ? `is there (${program}), and does not run` : 'is not there'}`,
    ...(isRunning && !stays ? ['It ends when the user there signs out, and does not start with the server. For that, somebody with root has to run once: loginctl enable-linger <user>'] : []),
  ].join('\n');
}
