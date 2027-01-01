import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { AgentKind, AgentTool, AWAY, ENDED_WITH_US, FactsOfModels, feature, hostOf, idAt, idThere, inWords, modelsOf, PromptContext, usualOf, type Chat, type ChatSummary, type Client, type Offered } from '@vibeness/sdk/internal';
import { graphics, machine, room } from './machine.ts';
import { rolesIn, type Role } from './roles.ts';

/** Work that an agent has handed on. */
interface Talk {
  /** Who has handed it on, and where it is done: on a host, with its name in front. */
  chat: string;
  guest: string;
  profile: string;
  agent: string;
  folder: string;
  at: number;
  /** Nobody has heard yet what came of it. */
  waits: boolean;
}
interface Agent {
  key: string;
  feature: string;
  title: string;
  /** Null: nobody knows. */
  signedIn: boolean | null;
  /** What it says of its own plan. Null: nobody knows. */
  usage: string | null;
  /** Those it has offered the last time. The first is the one it takes by itself. */
  models: Offered[];
}
type Installed = Omit<Agent, 'signedIn' | 'usage' | 'models'>;
/** A computer with agents, in its own words. */
interface About {
  system: string;
  /** What is left on its disk. */
  free: string | null;
  programs: string[];
  /** Where chats begin there, and where some were lately. */
  folders: string[];
  agents: Agent[];
}
interface Work {
  agent: string;
  folder: string;
  title: string;
  prompt: string;
  /** Who the other agent is to be, in the words of the user. */
  role?: string;
  /** By its id, one of those that the agent offers. */
  model?: string;
  mayChange: boolean;
}

/** Agents give up on a tool after a minute. */
const WAIT_MS = 40_000;
const MOST_ANSWER = 20_000;
const MOST_AT_ONCE = 3;
const FRESH_MS = 5 * 60_000;

const USAGE_MS = 6_000;
const MOST_MODELS = 20;

/** A host that is there and does not answer must not hold up anything else. */
const HOST_MS = 10_000;

const rules = ({ mayChange, role }: Pick<Work, 'mayChange' | 'role'>) => `Another agent hands you this work, in the name of the same user, who can read this conversation. You do not see its conversation.
${mayChange ? 'You may change files as far as the work needs it, and nothing else. Somebody else may be working in the same folder.' : 'Do not change any files: say what you have found, and leave changes to the one who asks.'}
End with a short account for that agent: what came of it, how you checked it, and what you are not sure of. Disagree where you see it differently. If something is missing, end with a question, and the answer comes to you.${role ? `\n\nFor this work, you are the following, as the user has described it:\n${role}` : ''}`;

const isAtWork = (chat: Pick<ChatSummary, 'status'> | undefined) => chat?.status === 'working' || chat?.status === 'asks';
const text = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/[^\P{C}\n\t]/gu, '').slice(0, most) : '');
/** What another computer says of itself stands beside our own words, so it gets no line of its own. */
const word = (value: unknown, most: number) => text(value, most * 2).replace(/\s+/g, ' ').trim().slice(0, most);
const words = (value: unknown, most: number) => (Array.isArray(value) ? value.slice(0, 30).map((v) => word(v, most)).filter(Boolean) : []);

/** What it has said in the end, after all the work. */
function answerOf({ messages }: Chat): string {
  // An answer to earlier work is none to this.
  const last = messages.slice(messages.findLastIndex((m) => m.role === 'user') + 1).findLast((m) => m.role === 'agent');
  if (!last) return '(It has said nothing. The user may have stopped it, so do not hand it on again by yourself.)';
  const from = last.parts.findLastIndex((p) => p.type === 'tool') + 1;
  const wordsOf = (parts: typeof last.parts) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('').trim();
  const said = wordsOf(last.parts.slice(from)) || wordsOf(last.parts);
  const short = said.length > MOST_ANSWER ? `${said.slice(0, MOST_ANSWER)}\n[… the rest was left out]` : said;
  if (last.error) return `It could not go on: ${last.error}${short ? `\n\nUntil then it had said:\n${short}` : ''}`;
  return last.stopped ? `The user has stopped it. Do not hand it on again unless they want that.${short ? `\n\nUntil then it had said:\n${short}` : ''}` : short || '(It has said nothing.)';
}

export default feature((v) => {
  /** Work for a chat at the computer of the user, which only that one asks about. Also when the user has kept it as a chat. */
  const taken = v.state<string[]>('taken', [], { isInside: true });
  const talks = v.state<Talk[]>('talks', [], { isInside: true });
  /** How much was handed on since the user has written something, by chat. */
  const counts = v.state<Record<string, number>>('counts', {}, { isInside: true });
  /** Calls that wait right now, by the chat in which the work is done. */
  const calls = new Map<string, number>();
  const change = (guest: string, next: Partial<Talk>) => talks.set(talks.get().map((t) => (t.guest === guest ? { ...t, ...next } : t)));
  const summaryOf = (id: string) => v.chats.everywhere.get().find((c) => c.id === id) ?? v.chats.asides.get().find((c) => c.id === id);
  const hostsOf = (profile: string) => v.hosts.list.get().filter((h) => h.profiles.includes(profile));
  const isOnline = (guest: string) => hostOf(guest) === null || v.hosts.list.get().some((h) => h.id === hostOf(guest) && h.isOnline);

  // ── What there is on this computer ──

  /** Those that are installed, and that can be held to asking before they do something. */
  let there: Array<Installed> = [];
  const look = async () => {
    const found = await Promise.all([...v.read(AgentKind).get().values()].map(async ({ key, feature: of, value }) => {
      if (!value.careful) return [];
      const command = await Promise.resolve().then(() => value.command()).catch(() => ({ missing: '' }));
      return 'missing' in command ? [] : [{ key, feature: of, title: value.title }];
    }));
    there = found.flat();
  };
  void look();
  v.onStop(v.read(AgentKind).subscribe(() => void look()));

  const accounts = new Map<string, { at: number; signedIn: Promise<boolean | null> }>();
  const isSignedIn = ({ key, feature: of }: Installed, profile: string): Promise<boolean | null> => {
    const known = accounts.get(`${profile} ${key}`);
    if (known && Date.now() - known.at < FRESH_MS) return known.signedIn;
    const asked = Promise.resolve().then(() => v.read(AgentKind).get().get(key)?.value.account?.(v.profiles.loginOf(profile, of))).then((said) => said?.signedIn ?? null, () => null);
    const signedIn = Promise.race([asked, new Promise<null>((r) => setTimeout(() => r(null), 4_000))]);
    accounts.set(`${profile} ${key}`, { at: Date.now(), signedIn });
    return signedIn;
  };
  /** Its feature remembers it for a moment. */
  const usageOf = ({ key, feature: of }: Installed, profile: string): Promise<string | null> => {
    const asked = Promise.resolve().then(() => v.read(AgentKind).get().get(key)?.value.usage?.(v.profiles.loginOf(profile, of)) ?? null).catch(() => null);
    return Promise.race([asked, new Promise<null>((r) => setTimeout(() => r(null), USAGE_MS))]);
  };
  let own: ReturnType<typeof machine> | null = null;
  const here = () => (own ??= machine());
  /** Asked once, as nobody changes it while Vibeness runs. */
  const withGraphics = graphics().catch(() => null).then((found) => void (found && (own = { ...here(), system: `${here().system}, ${found}` })));
  /** As people know them, without the older ones of a series and without one for each effort. */
  const modelsFor = (agent: string, profile: string): Offered[] => {
    const option = v.offered(profile, agent).find((o) => o.kind === 'model');
    const all = modelsOf(option).filter((m) => !m.isOld || m.variants.some((x) => x.id === option!.current));
    const isNow = (m: (typeof all)[number]) => m.variants.some((x) => x.id === option!.current);
    return all.toSorted((a, b) => Number(isNow(b)) - Number(isNow(a))).slice(0, MOST_MODELS).map((m) => ({ id: isNow(m) ? option!.current : usualOf(m), name: m.name, ...(m.about && { about: m.about }) }));
  };
  const aboutHere = async (profile: string): Promise<About> => {
    await Promise.all([look(), withGraphics]);
    const folder = v.profiles.list.get().find((p) => p.id === profile)?.folder;
    const lately = v.chats.list.get().filter((c) => c.profile === profile).map((c) => c.folder);
    return {
      ...here(),
      free: room(),
      folders: [...new Set([folder, ...lately])].filter((f): f is string => Boolean(f) && existsSync(f!)).slice(0, 6),
      agents: await Promise.all(there.map(async (a) => {
        const [signedIn, usage] = await Promise.all([isSignedIn(a, profile), usageOf(a, profile)]);
        return { ...a, signedIn, usage, models: modelsFor(a.key, profile) };
      })),
    };
  };

  // ── What is done on this computer, for a chat of this or of another one ──

  /** Said with the next message, and by nobody else. */
  const toTell = new Map<string, string>();
  const take = async (chat: string, profile: string, { agent, folder, title, prompt, model, ...how }: Work): Promise<string> => {
    await look();
    if (!there.some((a) => a.key === agent)) throw new Error('This agent is not there, or cannot be told to ask before it does something');
    if (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${folder}`);
    const guest = await v.chats.create({ profile, folder, title: (title || prompt).replace(/\s+/g, ' ').slice(0, 60).trim(), agent, guestOf: chat, ...(model && { wants: { [optionOf(profile, agent, model)]: model } }) });
    await more(guest, { prompt, ...how });
    return guest;
  };
  /** The option of an agent with which this model is chosen. Another computer may name one that is not there. */
  const optionOf = (profile: string, agent: string, model: string): string => {
    const option = v.offered(profile, agent).find((o) => o.kind === 'model');
    if (!option?.choices.some((c) => c.id === model)) throw new Error('This agent does not offer that model there');
    return option.id;
  };
  const more = async (guest: string, { prompt, model, ...how }: Pick<Work, 'prompt' | 'role' | 'model' | 'mayChange'>) => {
    if (model) {
      const { profile, agent } = await v.chats.read(guest);
      v.chats.configure(guest, optionOf(profile, agent ?? '', model), model);
    }
    toTell.set(guest, rules(how));
    await v.chats.send(guest, prompt);
  };
  const said = async (guest: string) => {
    const chat = await v.chats.read(guest);
    return { answer: answerOf(chat), isCutOff: chat.messages.at(-1)?.error === ENDED_WITH_US };
  };

  // ── The same, asked for by the computer of the user ──

  const owner = (client: Client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
  };
  /** Only those that came from there. */
  const fromAway = (guest: unknown): string => {
    const id = String(guest);
    if (!taken.get().includes(id) || !v.chats.has(id)) throw new Error('There is no such work');
    return id;
  };
  const howOf = ({ role, model, mayChange }: Partial<Work>) => ({ mayChange: mayChange === true, ...(typeof model === 'string' && model && { model }), ...(typeof role === 'string' && role && { role }) });
  v.action('about', (_: unknown, client, profile) => (owner(client), aboutHere(profile)));
  v.action('take', async ({ chat, agent, folder, title, prompt, ...how }: Work & { chat: string }, client, profile) => {
    owner(client);
    if (!/^[\w-]{1,80}$/.test(chat)) throw new Error('This is not a chat');
    const guest = await take(`${AWAY}${chat}`, profile, { agent: String(agent), folder: String(folder), title: String(title ?? ''), prompt: String(prompt), ...howOf(how) });
    taken.set([...taken.get().filter((id) => v.chats.has(id)), guest]);
    return guest;
  });
  v.action('more', ({ guest, prompt, ...how }: Work & { guest: string }, client) => (owner(client), more(fromAway(guest), { prompt: String(prompt), ...howOf(how) })));
  v.action('said', ({ guest }: { guest: string }, client) => (owner(client), said(fromAway(guest))));
  v.action('stop', ({ guest }: { guest: string }, client) => (owner(client), v.chats.stop(fromAway(guest))));
  /** The chat it was for is gone. One that the user has kept stays. */
  v.action('remove', async ({ guest }: { guest: string }, client) => {
    owner(client);
    const id = String(guest);
    if (taken.get().includes(id) && v.chats.asides.get().some((c) => c.id === id)) await v.chats.remove(id);
  });

  const tell = (guest: string, action: string, args: object, profile: string): Promise<unknown> => {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('The host does not answer')), HOST_MS)));
    return Promise.race([v.hosts.tell(hostOf(guest)!, action, { guest: idThere(guest), ...args }, profile), late]).finally(() => clearTimeout(timer));
  };
  const saidBy = async ({ guest, profile }: Talk): Promise<{ answer: string; isCutOff: boolean }> => {
    const host = hostOf(guest);
    if (host === null) return said(guest);
    const heard = (await tell(guest, 'said', {}, profile)) as { answer?: unknown; isCutOff?: unknown } | null;
    return { answer: text(heard?.answer, MOST_ANSWER + 200) || '(It has said nothing.)', isCutOff: heard?.isCutOff === true };
  };
  const stop = async ({ guest, profile }: Talk): Promise<void> => {
    const host = hostOf(guest);
    if (host === null) await v.chats.stop(guest);
    else await tell(guest, 'stop', {}, profile);
  };

  // ── The map ──

  /** Of the hosts, by host and profile. What they say is of another computer: only texts, and not too many. */
  const known = new Map<string, { at: number; about: About | null }>();
  const readModels = (value: unknown): Offered[] => (Array.isArray(value) ? value.slice(0, MOST_MODELS).map((m) => ({ id: word(m?.id, 200), name: word(m?.name, 80), about: word(m?.about, 200) })).filter((m) => m.id && m.name) : []);
  const readAbout = (value: unknown): About | null => {
    const { system, free, programs, folders, agents } = (value ?? {}) as Record<string, unknown>;
    if (typeof system !== 'string' || !Array.isArray(agents)) return null;
    return {
      system: word(system, 200), free: word(free, 20) || null, programs: words(programs, 30), folders: words(folders, 400),
      agents: agents.slice(0, 20).map((a) => ({ key: word(a?.key, 100), feature: word(a?.feature, 80), title: word(a?.title, 60), signedIn: typeof a?.signedIn === 'boolean' ? a.signedIn : null, usage: word(a?.usage, 400) || null, models: readModels(a?.models) })).filter((a) => a.key && a.title),
    };
  };
  const lookAt = async (host: string, profile: string): Promise<About | null> => {
    const late = new Promise<null>((r) => setTimeout(() => r(null), 8_000));
    const about = await Promise.race([v.hosts.tell(host, 'about', {}, profile).then(readAbout, () => null), late]);
    if (about || !known.has(`${host} ${profile}`)) known.set(`${host} ${profile}`, { at: Date.now(), about });
    return about;
  };
  /** Known before anybody asks: agents read what a tool is for once, at their beginning. */
  const refresh = () => {
    for (const { id, isOnline: on, profiles } of v.hosts.list.get())
      for (const profile of on ? profiles : []) if (Date.now() - (known.get(`${id} ${profile}`)?.at ?? 0) > FRESH_MS) {
        known.set(`${id} ${profile}`, { at: Date.now(), about: known.get(`${id} ${profile}`)?.about ?? null });
        void lookAt(id, profile);
      }
  };
  refresh();
  v.onStop(v.hosts.list.subscribe(refresh));
  v.every(60_000, refresh);

  /** In the project, and in the folders of the logins that this profile has. */
  const rolesOf = (chat: Chat): Role[] => {
    const theirs = [...v.read(AgentKind).get().values()].flatMap(({ feature: of, value }) => {
      try {
        const at = value.login?.folder(v.profiles.loginOf(chat.profile, of));
        return at ? [path.join(at, 'agents')] : [];
      } catch {
        return [];
      }
    });
    return rolesIn([path.join(chat.folder, '.claude/agents'), path.join(chat.folder, '.codex/agents'), ...theirs]);
  };
  const roleOf = (asked: unknown, chat: Chat): Role | undefined => {
    const name = String(asked ?? '').trim().toLowerCase();
    if (!name) return undefined;
    const all = rolesOf(chat);
    const found = all.find((role) => role.name.toLowerCase() === name);
    if (!found) throw new Error(`There is no role “${String(asked)}”. ${all.length > 0 ? 'vibeness--delegate_agents lists them' : 'The user has none'}`);
    return found;
  };

  const strengths = (profile: string, of: string) => String(v.settings(profile).get()[of] ?? '').trim();
  const noteHere = (profile: string) => (strengths(profile, 'here') ? `; the user says: ${strengths(profile, 'here')}` : '');
  const others = (profile: string) => strengths(profile, 'other');
  const nameOf = (agent: Installed, chat: Chat) => `${agent.title}${agent.key === chat.agent ? ' (like you)' : ''}`;
  const goodAt = (agents: Array<Installed>, chat: Chat) => {
    const all = [...new Map([...agents].reverse().map((a) => [a.key, a])).values()].reverse();
    return [...all.map((a) => `- ${nameOf(a, chat)}: ${strengths(chat.profile, a.feature) || 'nothing is noted'}`), ...(others(chat.profile) ? [`- Others: ${others(chat.profile)}`] : [])];
  };

  /** Short, because it stands in every chat. */
  const summary = (chat: Chat): string => {
    const hosts = hostsOf(chat.profile).flatMap(({ id, name, note, isOnline: on }) => {
      const about = known.get(`${id} ${chat.profile}`)?.about;
      return on && about && about.agents.length > 0 ? [{ name, note, about }] : [];
    });
    const lines = [
      'Hands work to another agent of the user and brings you what came of it: a question, a second opinion, looking through much text or code, a check, something that you cannot do yourself such as making a picture or hearing audio, or a build and tests on another system.',
      'Who is good at what:',
      ...goodAt([...there, ...hosts.flatMap((h) => h.about.agents)], chat),
      `Where: this computer (${here().system}${noteHere(chat.profile)}): ${there.map((a) => a.title).join(', ') || 'none'}.`,
      ...hosts.map(({ name, note, about }) => `Host “${name}” (${about.system}${note && `; the user says: ${note}`}): ${about.agents.map((a) => a.title).join(', ')}.`),
      'Use it when the user asks for it, or when it is worth the time and the limit of the other agent. Do small things, decisions and what needs this conversation yourself. The other agent knows nothing of this conversation. It keeps what you have handed to it before in this chat. Check what matters in its answer. The user sees everything, and is asked before it runs or changes something. It is like a subagent of your own, by another maker or on another computer: what one of yours can do as well, give to yours. vibeness--delegate_agents tells more: what is there right now, and what is left of the plan of each. Look there before larger work, and give it to one with enough left.',
    ];
    return lines.join('\n');
  };

  const map = async (chat: Chat): Promise<string> => {
    const [here, ...far] = await Promise.all([aboutHere(chat.profile), ...hostsOf(chat.profile).map(async (h) => ({ ...h, about: h.isOnline ? await lookAt(h.id, chat.profile) : null }))]);
    const offers = [here, ...far.map((h) => h.about)].flatMap((about) => about?.agents ?? []).flatMap((a) => a.models);
    const facts = (await v.read(FactsOfModels).get()?.value(offers).catch(() => null)) ?? [];
    const factsOf = new Map(offers.flatMap((model, i) => (facts[i] ? [[model, inWords(facts[i])] as const] : [])));
    const models = (all: Offered[]) => (all.length === 0 ? '' : `\n  Models: ${all.map((m, i) => [`${m.name}${i === 0 ? ' (the usual one)' : ''}`, factsOf.get(m)].filter(Boolean).join(': ')).join('; ')}`);
    const agents = (all: Agent[]) => all.map((a) => `\n- ${nameOf(a, chat)}${a.signedIn === false ? ' (nobody is signed in)' : ''}${a.usage ? `. Its plan: ${a.usage}` : ''}${models(a.models)}`).join('') || 'none that can be used';
    const place = ({ system, free, programs }: About, note: string) => `${note ? `The user says: ${note}\n` : ''}System: ${system}${free ? `, ${free} free on the disk` : ''}\nPrograms: ${programs.join(', ') || 'none of the usual ones'}`;
    const roles = rolesOf(chat);
    const short = (about: string) => (about.length > 110 ? `${about.slice(0, 109)}…` : about);
    return [
      'Good at:', ...goodAt([...here.agents, ...far.flatMap((h) => h.about?.agents ?? [])], chat),
      `\nThis computer\n${place(here, strengths(chat.profile, 'here'))}\nAgents: ${agents(here.agents)}\nThey work in your folder, ${chat.folder}, and see your files as they are.`,
      ...far.map(({ name, note, isOnline: on, about }) => `\nHost “${name}”\n${!on ? 'Not connected right now.' : !about ? 'Connected, but its Vibeness knows nothing of delegation yet.' : `${place(about, note)}\nAgents: ${agents(about.agents)}\nIt has files of its own and not yours: say how to get what is needed, such as a branch to fetch. Folders: ${about.folders.join(', ') || 'none is known'}`}`),
      ...(roles.length > 0 ? [`\nRoles that the user has described, for any of them ("role"):\n${roles.map((role) => `- ${role.name}${role.about ? `: ${short(role.about)}` : ''}`).join('\n')}`] : []),
      ...(factsOf.size > 0 ? ['\nPrices are for a million tokens over the API. On a plan they only tell how much of it a model uses, next to another one. What is said of a model holds for the model, and its agent may pass on less, such as no sound. What is not said is not known.'] : []),
      `\nLeft for this message of the user: ${Math.max(0, mostOf(chat) - (counts.get()[chat.id] ?? 0))}. At most ${MOST_AT_ONCE} at once.`,
    ].join('\n');
  };
  const mostOf = (chat: Chat) => Number(v.settings(chat.profile).get().most ?? 8);

  // ── Waiting ──

  const over = new AbortController();
  v.onStop(() => over.abort());
  /** At work, or nobody knows because its host is away. */
  const goesOn = (guest: string) => !isOnline(guest) || isAtWork(summaryOf(guest));
  /** True when it is done; false when the one who waits would give up, or does not hear it any more. */
  const isDone = (guest: string, gone: AbortSignal, ms: number) =>
    new Promise<boolean>((resolve) => {
      const end = (done: boolean) => {
        clearTimeout(timer);
        for (const stopIt of stops) stopIt();
        gone.removeEventListener('abort', leave);
        resolve(done);
      };
      const leave = () => end(false);
      const check = () => goesOn(guest) || end(true);
      const timer = setTimeout(leave, ms);
      const stops = [v.chats.asides.subscribe(check), v.hosts.list.subscribe(check)];
      gone.addEventListener('abort', leave);
      if (gone.aborted) leave();
      else check();
    });
  const titleOf = ({ agent, guest, profile }: Talk) => {
    const host = hostOf(guest);
    const title = (host === null ? there : (known.get(`${host} ${profile}`)?.about?.agents ?? there)).find((a) => a.key === agent)?.title ?? 'The agent';
    return host === null ? title : `${title} on ${v.hosts.list.get().find((h) => h.id === host)?.name ?? 'the host'}`;
  };

  /** `since`: when the agent has called. All of it together has to fit into its patience, as nobody hears of it when it hangs up. */
  const hear = async (talk: Talk, chat: Chat, hung: AbortSignal, since: number): Promise<string> => {
    const { guest } = talk;
    const title = titleOf(talk);
    const gone = AbortSignal.any([hung, over.signal]);
    calls.set(guest, (calls.get(guest) ?? 0) + 1);
    const done = await isDone(guest, gone, Math.max(1_000, WAIT_MS - (Date.now() - since)));
    const left = calls.get(guest)! - 1;
    if (left > 0) calls.set(guest, left);
    else calls.delete(guest);
    // Not told to one that was stopped meanwhile.
    const isLeft = () => gone.aborted || !isAtWork(summaryOf(chat.id));
    const { answer } = done && !isLeft() && summaryOf(guest) ? await saidBy(talk) : { answer: '' };
    // The answer of a host takes its time, too. What nobody has heard is not told yet.
    if (!done || isLeft()) {
      const why = !isOnline(guest) ? `${title} cannot be reached right now, and goes on there` : summaryOf(guest)?.status === 'asks' ? `${title} waits for the user, who has to allow something` : `${title} is still at it`;
      return `${why}. Go on with your own work if you have any, and call vibeness--delegate_wait for the result. You can also end your answer: then it comes to you as a message.`;
    }
    if (!summaryOf(guest)) return 'The user has removed this conversation.';
    change(guest, { waits: false });
    return `${title} answers:\n\n${answer}`;
  };

  // ── What agents may do ──

  /** Whatever a page has begun may have been written by anybody. And whoever has got work does it, and hands it to nobody else. */
  const offered = async (chat: Chat) => {
    if (chat.from || chat.aside) return false;
    await look();
    return there.length > 0 || hostsOf(chat.profile).some((h) => (known.get(`${h.id} ${chat.profile}`)?.about?.agents.length ?? 0) > 0);
  };
  const hostOfName = (asked: unknown, chat: Chat): string | null => {
    const name = String(asked ?? '').trim();
    if (!name || /^(this computer|here|local|localhost)$/i.test(name)) return null;
    const all = hostsOf(chat.profile);
    const found = all.find((h) => h.name.toLowerCase() === name.toLowerCase() || h.id === name);
    if (!found) throw new Error(`There is no host “${name}”. ${all.length > 0 ? `There are: ${all.map((h) => h.name).join(', ')}` : 'The user has none'}. Without a host, it is this computer`);
    if (!found.isOnline) throw new Error(`The host ${found.name} is not connected right now`);
    return found.id;
  };
  const agentOf = (asked: unknown, all: Array<Installed>) => {
    const name = String(asked ?? '').trim().toLowerCase();
    const found = all.find((a) => [a.key, a.feature, a.title].some((n) => n.toLowerCase() === name)) ?? all.find((a) => a.title.toLowerCase().split(' ')[0] === name);
    if (!found) throw new Error(`There is no agent “${String(asked ?? '')}” ${all.length > 0 ? `there. There are: ${all.map((a) => a.title).join(', ')}` : 'there, and no other'}`);
    return found;
  };
  const modelOf = (asked: unknown, agent: Installed, host: string | null, chat: Chat): string | undefined => {
    const name = String(asked ?? '').trim().toLowerCase();
    if (!name) return undefined;
    const all = host === null ? modelsFor(agent.key, chat.profile) : (known.get(`${host} ${chat.profile}`)?.about?.agents.find((a) => a.key === agent.key)?.models ?? []);
    const found = all.find((m) => m.name.toLowerCase() === name || m.id.toLowerCase() === name);
    if (!found) throw new Error(all.length > 0 ? `${agent.title} has no model “${String(asked)}” there. It has: ${all.map((m) => m.name).join(', ')}` : `It is not known which models ${agent.title} has there, as it was not used there yet or nobody has looked since: vibeness--delegate_agents does. Leave out "model" otherwise`);
    return found.id;
  };
  const talkWith = (chat: Chat, agent: string, host: string | null, folder?: string) =>
    talks.get().findLast((t) => t.chat === chat.id && t.agent === agent && hostOf(t.guest) === host && (folder === undefined || t.folder === folder) && summaryOf(t.guest)?.aside === chat.id);
  const agentsAt = async (host: string | null, chat: Chat) => (host === null ? there : ((known.get(`${host} ${chat.profile}`)?.about ?? (await lookAt(host, chat.profile)))?.agents ?? []));

  const AGENT = { type: 'string', description: 'Its name, such as Codex' };
  const HOST = { type: 'string', description: 'The name of a host of the user. Without it, this computer' };

  v.add(AgentTool, {
    description: 'To whom you can hand work right now with vibeness--delegate_start: the agents of the user, what each is good at, on which computers they are, and what system and programs are there.',
    free: true,
    offered,
    input: {},
    run: (_, chat) => map(chat),
  }, { name: 'agents' });

  /** What is on its way to another agent, by chat, agent, host and folder: known at once, and not only when a host has answered. */
  const starting = new Map<string, string>();
  const keyOf = (chat: string, agent: string, host: string | null, folder: string) => [chat, agent, host ?? '', folder].join('\n');
  const isStopped = async (chat: string, since: number) => !v.chats.has(chat) || (await v.chats.read(chat)).messages.some((m) => m.stopped && (m.doneAt ?? 0) >= since);

  v.add(AgentTool, {
    description: 'Hands work to another agent of the user, on this computer or on a host.',
    describe: summary,
    offered,
    input: {
      agent: AGENT,
      prompt: { type: 'string', description: 'The whole work: the goal, where to look, what you know already, how long and in which form the answer should be, and how to tell that it is done. No secrets and nothing private' },
      description: { type: 'string', description: 'The work in three to five words' },
      model: { type: 'string', description: 'One of its models, by the name that vibeness--delegate_agents lists. Without it, the usual one, which is right for most work' },
      role: { type: 'string', description: 'One of the roles that the user has described, such as those in .claude/agents and .codex/agents. The other agent gets its text' },
      host: HOST,
      folder: { type: 'string', description: 'Only with a host: the folder there, as a whole path. Without it, where chats begin there' },
      may_change: { type: 'boolean', description: 'Whether it may change files for this work. Without it, it only looks and answers' },
      run_in_background: { type: 'boolean', description: 'Do not wait. The result comes to you as a message once you have ended your answer, or with vibeness--delegate_wait' },
    },
    required: ['agent', 'prompt'],
    run: async (args, chat, gone) => {
      const since = Date.now();
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) throw new Error('Say what is to be done in "prompt"');
      const role = roleOf(args.role, chat);
      let how: Pick<Work, 'mayChange' | 'role' | 'model'> = { mayChange: args.may_change === true, ...(role && { role: `${role.name}\n${role.prompt}` }) };
      const host = hostOfName(args.host, chat);
      const agent = agentOf(args.agent, await agentsAt(host, chat));
      const model = modelOf(args.model, agent, host, chat);
      const folder = host === null ? chat.folder : String(args.folder ?? '').trim() || known.get(`${host} ${chat.profile}`)?.about?.folders[0] || '';
      if (model) how = { ...how, model };
      if (!folder) throw new Error('Say in which folder of the host, in "folder"');
      const most = mostOf(chat);
      const count = counts.get()[chat.id] ?? 0;
      if (count >= most) throw new Error(`You have handed on work ${count} times since the user has said something, and they allow no more. Go on without, or tell the user what you would hand on`);
      const key = keyOf(chat.id, agent.key, host, folder);
      let talk = talkWith(chat, agent.key, host, folder);
      if (starting.has(key) || (talk && goesOn(talk.guest))) throw new Error(`${talk ? titleOf(talk) : agent.title} is not done with what it has. Wait for it with vibeness--delegate_wait`);
      const atWork = talks.get().filter((t) => t.chat === chat.id && isAtWork(summaryOf(t.guest)) && !starting.has(keyOf(t.chat, t.agent, hostOf(t.guest), t.folder))).length;
      if (atWork + [...starting.values()].filter((c) => c === chat.id).length >= MOST_AT_ONCE) throw new Error('Enough agents work for you already. Wait for one of them');
      // From the last wait to here, no other call can come in between.
      starting.set(key, chat.id);
      counts.set({ ...Object.fromEntries(Object.entries(counts.get()).filter(([id]) => v.chats.has(id))), [chat.id]: count + 1 });
      const at = Date.now();
      try {
        if (talk) {
          if (host === null) await more(talk.guest, { prompt, ...how });
          else await tell(talk.guest, 'more', { prompt, ...how }, chat.profile);
          // Not before: what has not arrived has no answer, and the one before was heard.
          change(talk.guest, { waits: true, at });
        } else {
          const work: Work = { agent: agent.key, folder, title: String(args.description ?? ''), prompt, ...how };
          const made = host === null ? await take(chat.id, chat.profile, work) : idAt(host, word(await tell(idAt(host, ''), 'take', { chat: chat.id, ...work }, chat.profile), 100));
          talk = { chat: chat.id, guest: made, profile: chat.profile, agent: agent.key, folder, at, waits: true };
          talks.set([...talks.get(), talk]);
        }
        // Of a host, the news of a chat come after the answer to the call.
        for (let n = 0; host !== null && n < 50 && !isAtWork(summaryOf(talk.guest)); n++) await new Promise((r) => setTimeout(r, 100));
      } finally {
        starting.delete(key);
      }
      if (args.run_in_background === true) return `${titleOf(talk)} is at work. The result comes to you as a message once you have ended your answer, or with vibeness--delegate_wait.`;
      return hear(talk, chat, gone, since);
    },
  }, { name: 'start' });

  v.add(AgentTool, {
    description: 'Goes on waiting for an agent to which you have handed work with vibeness--delegate_start.',
    free: true,
    offered: (chat) => talks.get().some((t) => t.chat === chat.id) || offered(chat),
    input: { agent: AGENT, host: HOST },
    required: ['agent'],
    run: async (args, chat, gone) => {
      const host = hostOfName(args.host, chat);
      const agent = agentOf(args.agent, await agentsAt(host, chat));
      const talk = talkWith(chat, agent.key, host);
      if (!talk) throw new Error(`You have not handed anything to ${agent.title} there yet`);
      return hear(talk, chat, gone, Date.now());
    },
  }, { name: 'wait' });

  v.add(AgentTool, {
    description: 'Stops an agent that works for you, started with vibeness--delegate_start.',
    free: true,
    offered: (chat) => talks.get().some((t) => t.chat === chat.id) || offered(chat),
    input: { agent: AGENT, host: HOST },
    required: ['agent'],
    run: async (args, chat) => {
      const host = hostOfName(args.host, chat);
      const agent = agentOf(args.agent, await agentsAt(host, chat));
      const talk = talkWith(chat, agent.key, host);
      if (!talk || !isAtWork(summaryOf(talk.guest))) return `${agent.title} does nothing for you there right now.`;
      await stop(talk);
      change(talk.guest, { waits: false });
      return `${titleOf(talk)} was stopped.`;
    },
  }, { name: 'stop' });

  v.add(PromptContext, (chat, _, { isTyped }) => {
    if (isTyped && counts.get()[chat.id]) {
      const { [chat.id]: _gone, ...rest } = counts.get();
      counts.set(rest);
    }
    const tells = toTell.get(chat.id);
    toTell.delete(chat.id);
    return tells ?? null;
  });

  // ── What nobody waits for any more ──

  /** What did not work, such as while a chat is being moved, is tried again after a while. */
  const AGAIN_MS = 15_000;
  const failedAt = new Map<string, number>();
  /** Each by itself: a host that is slow holds up only what is on it. */
  const looking = new Set<string>();
  const drop = (guest: string) => talks.set(talks.get().filter((t) => t.guest !== guest));
  const settle = async (talk: Talk): Promise<void> => {
    const guest = summaryOf(talk.guest);
    const isOurs = guest?.aside === talk.chat;
    if (!summaryOf(talk.chat)) {
      // Here, it has gone with its chat.
      if (guest && isOurs && hostOf(talk.guest) !== null) await tell(talk.guest, 'remove', {}, talk.profile);
      return drop(talk.guest);
    }
    if (!guest) return void (Date.now() - talk.at > AGAIN_MS && drop(talk.guest));
    if (!talk.waits) return;
    // The user has stopped the one who waits, or has put the chat away: nobody wants to know any more, also when they have gone on to
    // something else since.
    const isOver = async () => summaryOf(talk.chat)?.isArchived || (await isStopped(talk.chat, talk.at));
    if (await isOver()) {
      if (isAtWork(guest) && isOurs) await stop(talk);
      return change(talk.guest, { waits: false });
    }
    const isFree = () => !calls.has(talk.guest) && !isAtWork(summaryOf(talk.chat)) && !isAtWork(summaryOf(talk.guest));
    if (!isFree()) return;
    const { answer, isCutOff } = await saidBy(talk);
    // Asking a host takes a while, and the user or the agent may have gone on.
    if (await isOver()) return;
    const now = talks.get().find((t) => t.guest === talk.guest);
    if (!now?.waits || now.at !== talk.at || !isFree()) return;
    change(talk.guest, { waits: false });
    // Whoever starts Vibeness again has not asked for anything yet. The agent hears of it when it waits for the answer.
    if (isCutOff) return;
    try {
      await v.chats.send(talk.chat, `${titleOf(talk)} answers:\n\n${answer}`);
    } catch (error) {
      change(talk.guest, { waits: true });
      throw error;
    }
  };
  v.every(1_000, () => {
    for (const talk of talks.get()) {
      const { guest } = talk;
      const isStarting = starting.has(keyOf(talk.chat, talk.agent, hostOf(guest), talk.folder));
      if (looking.has(guest) || isStarting || !isOnline(guest) || Date.now() - (failedAt.get(guest) ?? 0) < AGAIN_MS) continue;
      looking.add(guest);
      void settle(talk).then(() => failedAt.delete(guest), () => failedAt.set(guest, Date.now())).finally(() => looking.delete(guest));
    }
  });
});
