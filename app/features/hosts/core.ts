import { AgentKind, AgentTool, asRoot, feature, FINDS, PromptContext, readTarget, ssh, type AgentThere, type Chat, type Seen, type Target } from '@vibeness/sdk/internal';
import path from 'node:path';
import { ask, guide, guideToAll } from './guide.ts';
import { tools } from './tools.ts';

/** Which server a chat is about. That it has a password is known here, and the password only in the memory of this core. */
interface Job {
  address: string;
  user: string;
  port?: number;
  hasPassword: boolean;
}

/** An agent would not wait for longer. */
const ANSWERS_WITHIN_MS = 40_000;
/** A result that nobody has come for. */
const KEPT_FOR_MS = 2 * 60_000;
const FORGOTTEN_AFTER_MS = 2 * 3_600_000;
const MOST_LETTERS = 12_000;
const isVibe = (text: string) => /^\s*\/vibe(\s|$)/.test(text);
const nameOf = ({ user, address, port }: Pick<Job, 'user' | 'address' | 'port'>) => `${user}@${address}${port ? `:${port}` : ''}`;

type Named = Pick<Job, 'user' | 'address' | 'port'>;
const isSame = (a: Named, b: Named) => a.address.toLowerCase() === b.address.toLowerCase() && a.user === b.user && (a.port ?? 22) === (b.port ?? 22);
/** Whether a message names this very server. What it says about the user or the port has to be right, too. */
const names = (message: string, asked: Named): boolean => {
  const words = message.split(/[\s,;"'`<>()]+/).map((word) => word.replace(/[.:!?]+$/, '')).filter(Boolean);
  return words.some((word) => {
    const user = word.includes('@') ? word.slice(0, word.lastIndexOf('@')).replace(/^ssh:\/\//, '') : asked.user;
    let said: Named;
    try {
      said = readTarget({ address: word, user });
    } catch {
      return false;
    }
    return isSame({ ...said, port: said.port ?? (asked.port !== undefined && words.includes(String(asked.port)) ? asked.port : undefined) }, asked);
  });
};

/**
 * Connects a server of the user: they give its address, and an agent does the rest in a chat, with these tools. The agent never gets
 * the password. It would go to whoever runs the model, and stay in the journal.
 */
export default feature((v) => {
  const { setup } = v.hosts;
  // A server connects no servers.
  if (!setup) return;
  const jobs = v.state<Record<string, Job>>('jobs', {}, { view: (value, client) => (client.kind === 'owner' ? value : {}) });
  /** What the user has written to `/vibe` themself, by chat. Only servers in it may be reached besides the one of the form. */
  const written = v.state<Record<string, string[]>>('written', {}, { view: (value, client) => (client.kind === 'owner' ? value : {}) });
  const passwords = new Map<string, { password: string; usedAt: number }>();
  v.every(60_000, () => {
    for (const [chat, { usedAt }] of passwords) if (Date.now() - usedAt > FORGOTTEN_AFTER_MS || !v.chats.has(chat)) passwords.delete(chat);
    const left = Object.entries(jobs.get()).filter(([chat]) => v.chats.has(chat));
    if (left.length < Object.keys(jobs.get()).length) jobs.set(Object.fromEntries(left));
    const texts = Object.entries(written.get()).filter(([chat]) => v.chats.has(chat));
    if (texts.length < Object.keys(written.get()).length) written.set(Object.fromEntries(texts));
  });

  v.action('connect', async ({ password, ...typed }: { address: string; user: string; port?: string; password?: string }, client, profile) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const target = readTarget(typed);
    const hasPassword = typeof password === 'string' && password !== '';
    const job: Job = { ...target, hasPassword };
    const chat = await v.chats.create({ profile, folder: v.folder, title: `Connect ${target.address}` });
    if (hasPassword) passwords.set(chat, { password, usedAt: Date.now() });
    jobs.set({ ...jobs.get(), [chat]: job });
    await v.chats.send(chat, ask(nameOf(job)));
    return chat;
  });

  /** Those that work on this computer, so the user is at home with them. */
  const agentsHere = async () => {
    const all = [...v.read(AgentKind).get().values()].filter(({ key }) => key !== 'base.custom');
    // The message goes out within a second, with this or without. One that takes its time is left out.
    const late = new Promise<false>((r) => setTimeout(() => r(false), 300));
    const there = await Promise.all(all.map(async ({ value }) => value.command()).map((asked) => Promise.race([late, asked.then((found) => !('missing' in found), () => false)])));
    return all.filter((_, at) => there[at]).map(({ value }) => value.title);
  };

  v.add(PromptContext, async (chat, message, { isTyped }) => {
    if (chat.from || !isVibe(message)) return null;
    if (isTyped) written.set({ ...written.get(), [chat.id]: [...(written.get()[chat.id] ?? []), message].slice(-10) });
    const job = jobs.get()[chat.id];
    const agents = await agentsHere();
    return job ? guide({ name: nameOf(job), hasPassword: job.hasPassword }, agents, setup.hasRelay) : guideToAll(agents, setup.hasRelay, tools(path.join(v.folder, '../../user-features')));
  });

  /**
   * Only a server that the user has named themself: by the form, or in a message to `/vibe` that they have typed. An agent also reads
   * what others have written, and that must not lead it to another computer.
   */
  const targetOf = (chat: Chat, { address, user, port }: { address?: string; user?: string; port?: number }): Target => {
    const job = jobs.get()[chat.id];
    let own = job;
    if (address) {
      const asked = readTarget({ address, user: user || job?.user, port: port ?? (address === job?.address ? job.port : undefined) });
      if (!job || !isSame(asked, job)) {
        if (!(written.get()[chat.id] ?? []).some((message) => names(message, asked))) {
          throw new Error(`The user has not named ${asked.user}@${asked.address}${asked.port ? `:${asked.port}` : ''} in this chat. ${job ? `This chat is about ${nameOf(job)}; call the tools without an address` : 'They write it in a message that begins with /vibe, or enter it under Settings → Remote hosts → Add'}`);
        }
        own = { ...asked, hasPassword: false };
        // So that the next tools need no address. What came from the form stays.
        if (!job) jobs.set({ ...jobs.get(), [chat.id]: own });
      }
    }
    if (!own) throw new Error('It is not known which server is meant. Give its address and the user, as the user has written them');
    const { hasPassword, ...target } = own;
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
      // Whoever asks much later wants to know how it is then.
      const forget = () => void setTimeout(() => works.get(key) === made && works.delete(key), KEPT_FOR_MS).unref?.();
      made.done.then(forget, forget);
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
      return long(`${chat.id} install ${nameOf(target)}`, async (tell) => `Vibeness runs there now.\n${describe(await setup.install(target, typeof args.name === 'string' && args.name.trim() ? args.name : null, tell))}`);
    },
  }, { name: 'install' });
  v.add(AgentTool, {
    description: 'For /vibe: makes the server of the user their relay, the way between all their computers. Only if the user has asked for a relay on a server of their own, and has none yet; after install and before connect.',
    free: true, offered, input: { ...server, at: { type: 'string', description: 'Only if the server is reached from the internet at another address than over SSH: that address' } },
    run: async (args, chat) => `The relay runs there and is reached at ${await setup.makeRelay(targetOf(chat, args), typeof args.at === 'string' ? args.at : null)}. Go on with connect.`,
  }, { name: 'relay' });
  v.add(AgentTool, {
    description: 'For /vibe: the last step. Tells the server the relay of the user and connects this Vibeness with it.',
    free: true, offered, input: server,
    run: (args, chat) => {
      const target = targetOf(chat, args);
      return long(`${chat.id} connect ${nameOf(target)}`, async () => {
        const { name, agents } = await setup.connect(target, chat.profile);
        const profileName = v.profiles.list.get().find((p) => p.id === chat.profile)?.name ?? 'this profile';
        const list = agents.map((a) => `- ${a.title}: ${loginOf(a, profileName)}`);
        const isOfServer = agents.some((a) => a.login && (a.login.login === 'computer' || a.login.login === null));
        return [
          `Connected. It is called “${name}” in Vibeness.`,
          `Agents there:\n${list.join('\n') || '- none'}`,
          ...(isOfServer ? ['With the login of the server, chats get what is set up on it: its MCP servers, skills and permissions. Tell the user so in one line.'] : []),
          ...(agents.some((a) => a.login && a.login.login !== null) ? [`Which login an agent uses, the user changes under ${WHERE}.`] : []),
        ].join('\n');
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
      return long(`${chat.id} run ${nameOf(target)} ${args.sudo === true} ${command}`, async (tell) => {
        tell('The command runs');
        const { script, input } = args.sudo === true && target.user !== 'root' ? asRoot(target, command) : { script: `${FINDS}${command}`, input: undefined };
        const { code, out, errors } = await ssh(target, script, { ms: 15 * 60_000, input });
        const text = [out, errors].map((part) => part.trim()).filter(Boolean).join('\n');
        const end = text.length > MOST_LETTERS ? `[…]\n${text.slice(-MOST_LETTERS)}` : text;
        return `${code === null ? 'It did not end within 15 minutes and was left' : `It ended with ${code}`}.\n${end}`;
      });
    },
  }, { name: 'run' });
});

const WHERE = 'Settings → Remote hosts';
/** For an agent, and so for a model and the journal: whose it is can be told from the beginning of the address. */
const whose = ({ name }: { name?: string }) => (name ? `, ${name.replace(/([^\s@])[^\s@]*@/g, '$1…@')}` : '');

/** What is known of the login that an agent has there, in words for an agent. Nothing is guessed. */
function loginOf({ missing, account, login }: AgentThere, profile: string): string {
  if (missing) return 'not installed';
  const names = { computer: 'the login of the server', own: `a separate login for the profile ${profile}`, folder: 'the login in a folder that was chosen on the server' };
  const which = !login ? 'it is not known which login it uses, because the Vibeness there is an older one' : login.login === null ? 'it has one login for the whole server' : `it uses ${names[login.login]}`;
  const state = account === null ? 'it does not say whether somebody is signed in' : account.signedIn ? `signed in${whose(account)}` : 'not signed in';
  const other = login?.other && login.login !== null ? `. But somebody is signed in in ${names[login.login === 'own' ? 'computer' : 'own']}${whose(login.other)}: the user can choose that one under ${WHERE} and need not sign in` : '';
  const shared = login && login.shared.length > 0 ? `. The profile ${login.shared.map((p) => p.name).join(', ')} uses the same login there, so settings and history are shared, too${login.login === null ? '' : `; the user can choose a separate one under ${WHERE}`}` : '';
  return `installed; ${which}; ${state}${other}${shared}`;
}

function describe({ inTheWay, programs, name, arch, isRoot, service, stays, freeKb, program, isRunning }: Seen): string {
  return [
    `System: ${name}, ${arch}`,
    `The user there ${isRoot ? 'is root' : 'is not root'}. Services: ${service === 'system' ? 'systemd' : service === 'user' ? 'systemd, for this user' : 'no systemd for this user, so it is started with cron'}`,
    `Room in the home folder: ${Math.round(freeKb / 1024)} MB`,
    `Programs there: ${programs.join(', ') || 'none of those that matter here'}`,
    `Vibeness: ${isRunning ? `runs (${program})` : program ? `is there (${program}), and does not run` : 'is not there'}`,
    ...(inTheWay ? [inTheWay] : []),
    ...(isRunning && !stays ? ['It ends when the user there signs out, and does not start with the server. For that, somebody with root has to run once: loginctl enable-linger <user>'] : []),
  ].join('\n');
}
