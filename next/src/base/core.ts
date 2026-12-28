import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { Loader, type Wanted } from '../kernel/loader.ts';
import { Points, within, type Entry } from '../kernel/point.ts';
import { Scope } from '../kernel/scope.ts';
import { Devices, type Device, type Host, type ServeOptions } from '../hosts/devices.ts';
import type { Socket } from '../hosts/direct.ts';
import { Hosts } from '../hosts/hosts.ts';
import { hostOf, idThere } from '../hosts/ids.ts';
import { TALK } from '../hosts/link.ts';
import type { Build } from '../platform/builder.ts';
import type { AgentCommand, Agents } from '../program/agents.ts';
import { AgentKind, AgentTool, CanRemoveChat, ChatTools, PromptContext, type Confined, type CoreApi, type LoginOf, type Mark, type McpServer, type StateOptions, type Tool } from '../sdk/core.ts';
import type { Judgement } from './acp.ts';
import { CHIP, summaryOf, type Chat, type ChatEvent, type ChatSummary, type Command, type JournalLine, type Option, type Rpc } from './chat.ts';
import { Chats, type NewChat, type NewChip } from './chats.ts';
import { readData, writeData } from './data.ts';
import { OWNER, seesChat, seesFolder, startsIn, type Client } from './clients.ts';
import { Features, type FeatureInfo, type Origin, type Resolved } from './features.ts';
import { Terminals } from './terminals.ts';
import { probe } from './probe.ts';
import { FIRST, Profiles, type Profile, type Settings } from './profiles.ts';

export interface CoreOptions {
  /** The folder of the release this core came with. */
  release: string;
  version: string;
  home: string;
  /** Features of the release that make up this product. */
  product: string[];
  project?: string;
  trustProject?: boolean;
  /** Features of the user are shown and do not run. */
  safe?: boolean;
  /** Of the owner. */
  token: string;
  /** Where agents reach this core. */
  address: string;
  agents: Agents;
  /** One more than features bring, and the first. */
  agent?: { command: string; args: string[]; careful?: AgentKind['careful'] };
  build: Build;
  /** How long an agent may be silent before it has a session. */
  startWithinMs?: number;
  /** Asks the program to change to another release. */
  useRelease?(folder: string): Promise<void>;
  /** Without a program there are none to change to. */
  releases?: NonNullable<CoreApi['releases']>;
  /** Shows chats of other computers, too. */
  hosts?: boolean;
  /** Without a window: desktops of the owner come from outside. `folder`: where new chats start in a profile that they bring along. */
  serve?: ServeOptions & { folder?: string };
}

/** An agent as the window shows it. */
export interface AgentInfo {
  id: string;
  title: string;
  mark: Mark | null;
  /** What to do before it can be used. */
  missing: string | null;
  /** It cannot keep logins apart: all profiles have the same one. */
  oneLogin: boolean;
  /** What its last session in this profile offered, to choose from before there is another. */
  options: Option[];
  commands: Command[];
  /** How to sign in, in a terminal. */
  signIn: string | null;
}

type Offer = Pick<AgentInfo, 'options' | 'commands'>;
const NOTHING: Offer = { options: [], commands: [] };
/** What agents offered the last time, by profile and agent. Accounts differ in their models. */
type Offers = Record<string, Record<string, Offer>>;

interface State {
  cell: Cell<any>;
  feature: string | null;
  /** Only for clients of this profile. */
  profile?: string;
  view(value: any, client: Client): unknown;
  /** Of the owner at this computer. */
  onlyWindow?: true;
}
interface Action {
  feature: string | null;
  /** `call`: the same when it is asked a second time. */
  run(args: any, client: Client, profile: string, call?: string): unknown;
}

interface Asked {
  action: string;
  args: unknown;
  profile?: string;
  /** Where, if not here. A chat says it with its id. */
  host?: string | null;
}
interface Answer {
  status: number;
  answer: object;
}
interface Kept {
  at: number;
  answer: Promise<Answer>;
  /** The same, once it is there. */
  said?: Answer;
}
const REPEATS_WITHIN_MS = 30_000;

interface Stream {
  feature: string | null;
  start(args: any, send: (data: unknown) => void, client: Client, profile: string): (() => void) | Promise<() => void>;
}
interface WindowLine {
  client: Client;
  write(data: unknown): void;
  /** What it follows, by the number that the window has given it. */
  parts: Map<number, () => void>;
}

class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** What a desktop asks of this computer, besides the features that say so. Neither other devices nor what runs here is among it. */
const FOR_DEVICES = new Set([...['create', 'send', 'stop', 'answer', 'configure', 'take', 'now', 'remove', 'restore', 'rename'].map((name) => `chats.${name}`), 'agents.ask', 'agents.account', 'profiles.change']);

const MIME: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

export class Core {
  readonly points = new Points();
  readonly chats: Chats;
  readonly features: Features;
  readonly profiles: Profiles;
  /** Of the owner. */
  get token(): string {
    return this.options.token;
  }

  private readonly loader = new Loader();
  private readonly infos = cell<FeatureInfo[]>([]);
  private readonly agents = cell<Array<Omit<AgentInfo, keyof Offer>>>([]);
  private readonly offers = cell<Offers>({});
  private readonly offersFile: string;
  private readonly states = new Map<string, State>();
  private readonly actions = new Map<string, Action>();
  private readonly streams = new Map<string, Stream>();
  private readonly terminals: Terminals;
  private readonly hosts: Hosts | null;
  private readonly devices: Devices | null;
  /** Chats of this computer and of the hosts, the newest first. */
  private readonly everywhere: Readable<ChatSummary[]>;
  /** Open windows that must hear of new and vanished states. */
  private readonly windows = new Set<() => void>();
  /** By the name that a window has given itself. All it follows comes through one connection: a browser allows six for all windows. */
  private readonly lines = new Map<string, WindowLine>();
  private readonly clients = new Map<string, Client>();
  private readonly watchers: FSWatcher[] = [];
  private readonly open = new Set<ServerResponse>();
  private resolved = new Map<string, Resolved>();
  /** What went wrong in a feature that runs. */
  private readonly troubles = new Map<string, string>();
  /** Errors that the core threw at a feature, which may not have caught them. */
  private readonly thrownAt = new WeakMap<object, string>();
  private readonly answered = new Map<string, Kept>();
  /** Calls of tools and of windows that have no answer yet. */
  private readonly calls = new Set<Promise<unknown>>();
  private updates: Promise<void> = Promise.resolve();
  private nextUpdate: Promise<void> | null = null;
  private secondLook: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  /** Which window belongs to this release. */
  private readonly windowHash: string | undefined;

  constructor(private readonly options: CoreOptions) {
    this.windowHash = /data-window="(\w+)"/.exec(readFileSync(path.join(options.release, 'window', 'index.html'), 'utf8'))?.[1];
    // Journals hold everything that was said, and the keys of agents to the tools.
    mkdirSync(path.join(options.home, 'data'), { recursive: true });
    chmodSync(path.join(options.home, 'data'), 0o700);
    this.clients.set(options.token, OWNER);
    this.features = new Features({ ...options, project: options.project ?? null, trustProject: options.trustProject ?? false, safe: options.safe ?? false });
    this.points.choices.set(this.features.choices.get());
    this.features.choices.subscribe(() => this.points.choices.set(this.features.choices.get()));
    this.profiles = new Profiles(options.home, options.serve?.folder);
    this.chats = new Chats({
      folder: path.join(options.home, 'data', 'chats'),
      agents: options.agents,
      command: (chat, run) => this.commandFor(chat, run),
      offered: (chat) => this.keepOffer(chat),
      startWithinMs: options.startWithinMs ?? 120_000,
      session: (chat, run) => this.sessionFor(chat, run),
      judge: (chat, call) => this.judge(chat, call),
    });
    this.terminals = new Terminals(options.agents, (profile) => this.loginsOf(profile));
    this.hosts = options.hosts
      ? new Hosts({ home: options.home, release: options.release, version: options.version, profiles: () => this.profiles.list.get(), isWanted: (feature) => this.worksThere(feature), onState: (host, name, value) => this.showState(`${host}/${name}`, value) })
      : null;
    this.devices = options.serve ? new Devices(path.join(options.home, 'data'), { ...options.serve, address: options.address }, { version: options.version, talk: TALK, releases: options.releases ?? null, open: (device, say) => this.openDevice(device, say) }) : null;
    this.everywhere = derived(() => {
      const there = this.hosts?.chats.get() ?? [];
      const here = this.chats.summaries.get();
      return there.length === 0 ? here : [...here, ...there].sort((a, b) => b.at - a.at);
    });
    this.offersFile = path.join(options.home, 'data', 'agents.json');
    if (options.agent) this.points.add('base', AgentKind, { title: 'Custom', command: () => options.agent!, careful: options.agent.careful }, { name: 'custom', order: -100 });
    this.own();
  }

  private kindOf(id: string | null): Entry<AgentKind> {
    const kinds = this.points.read(AgentKind).get();
    const kind = id === null ? [...kinds.values()][0] : kinds.get(id);
    if (!kind) throw new Error(id === null ? 'There is no agent. Turn one on in Features.' : `The agent ${id} is not there. Turn it on in Features.`);
    return kind;
  }

  private commandOf(id: string | null): Omit<AgentCommand, 'cwd'> {
    const found = this.kindOf(id).value.command();
    if ('missing' in found) throw new Error(found.missing);
    return found;
  }

  private commandFor(chat: Chat, run: string): { command: AgentCommand; mode?: string } {
    this.profiles.get(chat.profile);
    const { args, env, ...command } = this.commandOf(chat.agent);
    const logins = this.loginsOf(chat.profile);
    const cwd = existsSync(chat.folder) ? chat.folder : this.options.home;
    if (!chat.from) return { command: { ...command, args, env: { ...logins, ...env }, cwd } };
    const { title, careful } = this.kindOf(chat.agent).value;
    if (!careful) throw new Error(`${title} cannot be told to ask before it does something, so ${chat.from.kind === 'page' ? 'a page' : 'a website'} cannot use it`);
    const limits: Confined = chat.from.kind === 'guest' ? this.confined(chat, run) : {};
    if (chat.from.kind === 'guest') this.limits.set(run, limits);
    return { command: { ...command, args: [...args, ...(limits.args ?? [])], env: { ...logins, ...env, ...limits.env }, cwd }, mode: careful.mode };
  }

  /** Asked once for the command and once for the session, and an agent may have to look around before it can say it. */
  private readonly limits = new Map<string, Confined>();

  private confined(chat: Chat, run: string): Confined {
    const { title, confined } = this.kindOf(chat.agent).value;
    if (!confined) throw new Error(`${title} cannot be kept from its own tools, so a website cannot use it`);
    return confined(this.mcpFor(run), { folder: chat.folder, env: this.loginsOf(chat.profile) });
  }

  private mcpFor = (run: string): McpServer => ({ type: 'http', name: 'vibeness', url: `${this.options.address}/mcp/${run}/${this.keyOf(run)}`, headers: [] });

  private sessionFor(chat: Chat, run: string): { mcpServers: unknown[]; _meta?: object } {
    if (chat.from?.kind !== 'guest') return { mcpServers: [this.mcpFor(run)], ...(chat.from && { _meta: this.kindOf(chat.agent).value.careful?.meta }) };
    const { mcpServers = [], meta } = this.limits.get(run) ?? this.confined(chat, run);
    this.limits.delete(run);
    return { mcpServers, _meta: meta };
  }

  /** The tools this chat has, by the name that agents know. Names may not contain dots everywhere. */
  private toolsOf(chat: Chat): Map<string, Entry<Tool>> {
    const mine = [...this.points.read(AgentTool).get().values()].filter(
      (entry) => this.mayHave(chat, entry) && this.hear(entry.feature, () => entry.value.offered?.(chat) ?? true, false),
    );
    return new Map(mine.map((entry) => [entry.key.replace('.', '_'), entry]));
  }

  /**
   * A website has only what is meant for it. If an agent does not ask, or nobody can tell by its question which tool it wants,
   * the owner could not say no to a single one, so it has only the free ones.
   */
  private mayHave(chat: Chat, { feature, value: { free } }: Entry<{ free?: boolean }>): boolean {
    if (chat.from?.kind !== 'guest') return true;
    return this.mayUse({ kind: 'guest', chat: chat.id }, feature) && (this.asks(chat) || this.isFree(feature, free));
  }

  private asks(chat: Chat): boolean {
    const kind = this.points.read(AgentKind).get().get(chat.agent ?? '')?.value;
    return kind?.toolOf !== undefined && !kind.silent;
  }

  /** What an entry says of itself counts only as it came with Vibeness. */
  private isFree = (feature: string, free: boolean | undefined) => free === true && this.resolved.get(feature)?.info.origin === 'release';

  private sourcesOf = (chat: Chat) => this.points.read(ChatTools).get().filter((entry) => this.mayHave(chat, entry));
  private sourceOf = (chat: Chat, name: unknown) => this.sourcesOf(chat).find((s) => String(name).startsWith(`${s.feature}_`));

  /** What a feature says to a question of the base. One that fails has said `otherwise`, and the others are heard. */
  private hear<T>(feature: string, question: () => T, otherwise: T): T {
    try {
      return question();
    } catch (error) {
      this.trouble(feature, error);
      return otherwise;
    }
  }

  private judge(chat: Chat, toolCall: Record<string, any>): Judgement {
    const kind = this.points.read(AgentKind).get().get(chat.agent ?? '');
    const name = kind && this.hear(kind.feature, () => kind.value.toolOf?.(toolCall) ?? null, null);
    const tool = name ? (this.toolsOf(chat).get(name) ?? this.sourceOf(chat, name)) : undefined;
    if (tool) return this.isFree(tool.feature, tool.value.free) ? 'free' : 'ask';
    // It has no tools of its own there. One that asks for something else has kept one all the same.
    return chat.from?.kind === 'guest' ? 'refuse' : 'ask';
  }

  /**
   * The variables of all agents, because one may start another. If one cannot say its own, nothing starts: it would
   * have the login of another profile.
   */
  private loginsOf(profile: string): Record<string, string | null> {
    const env: Record<string, string | null> = {};
    for (const { feature, value } of this.points.read(AgentKind).get().values()) {
      try {
        Object.assign(env, value.env?.(this.loginOf(feature, profile)));
      } catch (error) {
        throw new Error(`${value.title}: ${error instanceof Error ? error.message : error}`);
      }
    }
    return env;
  }

  private loginOf(feature: string, profile: string): LoginOf {
    const { profiles } = this;
    return { settings: this.settingsOf(feature, profile), get folder() { return profiles.privateFolder(profile, feature); } };
  }

  private settingsOf(feature: string, profile: string): Settings {
    return this.profiles.valuesOf(feature, this.resolved.get(feature)?.info.settings ?? [], profile);
  }

  private set(profile: string, feature: string, name: string, value: unknown, isOwner = false): void {
    const setting = this.resolved.get(feature)?.info.settings.find((s) => s.id === name);
    if (!setting) throw new Refused(404, `There is no setting ${feature}.${name}`);
    if (setting.type === 'secret' && !isOwner) throw new Refused(403, 'Only the owner sets a secret');
    this.profiles.set(feature, setting, profile, value);
  }

  /** Which agents there are. */
  private lookAtAgents(): void {
    this.agents.set(
      [...this.points.read(AgentKind).get().values()].map(({ key: id, value: { title, mark = null, env, signIn = null } }) => {
        let missing: string | null = null;
        try {
          this.commandOf(id);
        } catch (error) {
          missing = error instanceof Error ? error.message : String(error);
        }
        return { id, title, mark, missing, oneLogin: !env, signIn };
      }),
    );
  }

  private readOffers(): Offers {
    try {
      return JSON.parse(readFileSync(this.offersFile, 'utf8'));
    } catch {
      return {};
    }
  }

  /** What an agent offers belongs to the agent and the account; what is chosen, to the chat. */
  private readonly asked = new Map<string, Promise<void>>();

  /** What it offers, without a chat. Several windows may want to know at once. */
  private askAgent(agent: string, profile: string): Promise<void> {
    const key = `${profile} ${agent}`;
    let asked = this.asked.get(key);
    if (!asked) {
      const command = { ...this.commandOf(agent), cwd: this.options.home };
      asked = probe(this.options.agents, { ...command, env: { ...this.loginsOf(profile), ...command.env } }, 60_000)
        .then((chat) => this.keepOffer({ ...chat, agent, profile }))
        .finally(() => this.asked.delete(key));
      this.asked.set(key, asked);
    }
    return asked;
  }

  private offerOf = (profile: string, agent: string | undefined): Offer => ({ ...NOTHING, ...this.offers.get()[profile]?.[agent ?? ''] });

  private keepOffer({ agent, profile, options, commands }: Chat): void {
    const id = agent ?? this.agents.get()[0]?.id;
    if (!id) return;
    const before = this.offerOf(profile, id);
    // One comes after the other.
    const known: Offer = { options: options.length > 0 ? options.map(({ refused: _, ...option }) => ({ ...option })) : before.options, commands: commands.length > 0 ? commands : before.commands };
    const offers = this.offers.get();
    if (JSON.stringify(before) === JSON.stringify(known)) return;
    const next = { ...offers, [profile]: { ...offers[profile], [id]: known } };
    writeFileSync(`${this.offersFile}.tmp`, JSON.stringify(next));
    renameSync(`${this.offersFile}.tmp`, this.offersFile);
    this.offers.set(next);
  }

  /** What is not said comes from the profile, as far as this client may choose it. */
  private create({ profile, folder, title, agent, wants, from, call }: NewChat, client: Client): string {
    if (typeof profile !== 'string') throw new Refused(400, 'Say in which profile');
    const { agent: usual, wants: kept } = this.profiles.get(profile);
    const agents = this.agents.get();
    if (agent !== undefined && !agents.some((a) => a.id === agent)) throw new Refused(404, `There is no agent ${agent}`);
    const id = agent ?? (agents.some((a) => a.id === usual) ? usual : agents[0]?.id);
    const { options } = this.offerOf(profile, id);
    const may = ([option]: [string, string]) => this.mayWant(client, options, option);
    if (!Object.entries(wants ?? {}).every(may)) throw new Refused(403, 'Only the owner chooses that');
    // Whatever a page or a website says about itself: only the owner makes a chat for somebody else.
    const origin = client.kind === 'owner' ? from : client.kind === 'project' && !client.answers ? ({ kind: 'page' } as const) : undefined;
    return this.chats.create({ profile, folder, title, call, from: origin, agent: id, wants: wants ?? Object.fromEntries(Object.entries(kept[id ?? ''] ?? {}).filter(may)) });
  }

  /** One of each for every profile, also for those that are added later. */
  private forProfiles<T>(scope: Scope | null, make: (profile: string) => T): (profile: string) => T {
    const made = new Map<string, T>();
    const all = () => {
      for (const { id } of this.profiles.list.get()) if (!made.has(id)) made.set(id, make(id));
    };
    all();
    const stop = this.profiles.list.subscribe(all);
    scope?.onStop(stop);
    return (profile) => {
      this.profiles.get(profile);
      return made.get(profile)!;
    };
  }

  /** The mode decides what an agent may do without asking, so it is for the owner alone. */
  private mayWant(client: Client, options: Option[], id: string): boolean {
    if (client.kind === 'owner') return true;
    const kind = options.find((o) => o.id === id)?.kind;
    return client.kind === 'project' && (kind === 'model' || kind === 'effort');
  }

  /**
   * Everything that can fail, while the core before still works. Changes nothing outside the cache, and takes
   * nothing from what is read here for granted: the other one may still change it.
   */
  async prepare(): Promise<void> {
    this.resolved = await this.features.resolve();
  }

  async start(): Promise<void> {
    this.readAnswers();
    this.profiles.open();
    this.offers.set(this.readOffers());
    this.chats.open();
    this.points.read(AgentKind).subscribe(() => this.lookAtAgents());
    this.lookAtAgents();
    // Before the features: whoever has an order of the chats needs those of the hosts, too.
    this.hosts?.open();
    if (this.features.reread()) this.resolved = await this.features.resolve();
    await this.run();
    await this.chats.resume();
    await this.options.agents.keep(this.chats.runs);
    await this.devices?.open();
    for (const folder of [this.features.userFolder, this.features.projectFolder]) if (folder && existsSync(folder)) this.watch(folder);
    // Watching begins a moment after it was asked for, and nobody tells of what changes until then.
    this.secondLook = setTimeout(() => void this.refresh(), 1_000);
  }

  private watch(folder: string): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.watchers.push(
      watch(folder, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => void this.refresh(), 80);
      }),
    );
  }

  /**
   * Waits for tools that agents are using: their answers would be lost. A call may have arrived and not been read, or an
   * answer not have left, so it has to be quiet for a moment.
   */
  async finishCalls(ms: number): Promise<void> {
    const end = Date.now() + ms;
    for (let quiet = 0; quiet < 5 && Date.now() < end; quiet = this.calls.size === 0 ? quiet + 1 : 0) await new Promise((r) => setTimeout(r, 10));
  }

  /** Lets go of everything and leaves the agents alone. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.secondLook);
    for (const watcher of this.watchers) watcher.close();
    this.chats.release();
    this.hosts?.close();
    await this.loader.sync(new Map());
    this.keepAnswers();
    for (const response of this.open) response.end();
    await this.devices?.close();
  }

  /**
   * One at a time, or a slow one would bring back what a later one has changed. Whoever asks while one is under way
   * shares the next, which sees everything that was set until it begins.
   */
  refresh(): Promise<void> {
    this.nextUpdate ??= this.updates.then(async () => {
      this.nextUpdate = null;
      if (this.stopped) return;
      const resolved = await this.features.resolve();
      if (this.stopped) return;
      this.resolved = resolved;
      await this.run();
    });
    this.updates = this.nextUpdate.catch(() => {});
    return this.nextUpdate;
  }

  private async run(): Promise<void> {
    const wanted = new Map<string, Wanted>();
    for (const [id, { built }] of this.resolved)
      if (built) wanted.set(id, { hash: built.hash, start: (scope) => this.begin(id, built.core && path.join(built.dir, built.core), scope) });
    await this.loader.sync(wanted);
    this.tell();
  }

  private tell(): void {
    const status = this.loader.status.get();
    this.infos.set(
      [...this.resolved].map(([id, { info }]) => ({ ...info, error: info.error ?? status[id]?.error ?? this.troubles.get(id) ?? null })),
    );
  }

  private async begin(id: string, file: string | undefined, scope: Scope): Promise<void> {
    if (!file) return;
    const half = (await import(pathToFileURL(file).href)) as { default?: (v: CoreApi) => unknown };
    if (typeof half.default !== 'function') throw new Error('core.ts has no default export');
    await half.default(this.api(id, scope));
  }

  private api(id: string, scope: Scope): CoreApi {
    const { chats } = this;
    const failed = (error: unknown) => scope.stopped || this.trouble(id, error);
    const reading = new Set<() => void>();
    scope.onStop(() => reading.forEach((stop) => stop()));
    scope.onStop(() => this.troubles.delete(id));
    /** Following ends with the feature, and a listener that fails does not disturb whoever has made the change. */
    const followed = <R extends Readable<any>>(source: R): R => ({
      ...source,
      subscribe: (listener: () => void) => {
        const stop = source.subscribe(() => {
          try {
            listener();
          } catch (error) {
            failed(error);
          }
        });
        scope.onStop(stop);
        return stop;
      },
    });
    const { home } = this.options;
    return {
      id,
      get folder() {
        const folder = path.join(home, 'files', id);
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        return folder;
      },
      add: (point, value, options) => {
        const remove = this.points.add(id, point, value, options);
        scope.onStop(remove);
        return remove;
      },
      read: (point) => followed(this.points.read(point)),
      state: (name, initial, options) => followed(this.keep(scope, id, name, null, initial, options)),
      stateOf: (name, initial, options) => this.forProfiles(scope, (profile) => followed(this.keep(scope, id, name, profile, initial, options))),
      settings: (profile) =>
        followed(
          derived(() => {
            // Told of after another version has begun; what that one declares is known before.
            this.infos.get();
            const all = this.resolved.get(id)?.info.settings ?? [];
            return this.profiles.valuesOf(id, profile === undefined ? all.filter((s) => !s.per) : all, profile ?? FIRST);
          }),
        ),
      action: (name, run) => this.offer(scope, `${id}.${name}`, { feature: id, run: run as Action['run'] }),
      stream: (name, start) => {
        const full = `${id}.${name}`;
        if (this.streams.has(full)) throw new Error(`Stream ${full} exists already`);
        this.streams.set(full, { feature: id, start: start as Stream['start'] });
        scope.onStop(() => this.streams.delete(full));
      },
      terminals: this.terminals,
      releases: this.options.releases ?? null,
      every: (ms, run) => {
        const timer = setInterval(() => void Promise.resolve().then(run).catch(failed), ms);
        scope.onStop(() => clearInterval(timer));
      },
      onStop: (end) => scope.onStop(end),
      chats: {
        list: followed(chats.summaries),
        everywhere: followed(this.everywhere),
        get: (chat) => chats.get(chat),
        has: (chat) => chats.has(chat),
        create: (chat) => this.create(chat, OWNER),
        send: (chat, text) =>
          this.send(chat, text).catch((error: object) => {
            this.thrownAt.set(error, id);
            throw error;
          }),
        stop: (chat) => chats.stop(chat),
        leave: (chat) => chats.leave(chat),
        asGuest: (chat) => {
          if (chats.get(chat).from?.kind !== 'guest') throw new Error('This chat was not made for a website');
          const client: Client = { kind: 'guest', chat };
          return {
            send: (text) => this.act(client, { action: 'chats.send', args: { chat, text } }) as Promise<string>,
            follow: (on) => {
              const stop = chats.journal(chat, 0, (line) => on(this.shown(line, client) as JournalLine));
              const end = () => {
                reading.delete(end);
                stop();
              };
              reading.add(end);
              return end;
            },
          };
        },
        bring: async (chat) => {
          this.profiles.get(chat.profile);
          return chats.bring(chat);
        },
      },
      hosts: {
        ask: async (action, args, profile) => (await this.hosts?.askAll(`${id}.${action}`, args, profile)) ?? [],
      },
      profiles: {
        list: followed(this.profiles.list),
        add: (profile) => this.profiles.add(profile),
        change: (profile, change) => this.profiles.change(profile, change),
        set: (profile, feature, name, value) => this.set(profile, feature, name, value),
        loginOf: (profile, feature) => {
          const secrets = this.resolved.get(feature)?.info.settings.filter((s) => s.type === 'secret').map((s) => s.id) ?? [];
          const login = this.loginOf(feature, profile);
          return { settings: Object.fromEntries(Object.entries(login.settings).filter(([name]) => !secrets.includes(name))), get folder() { return login.folder; } };
        },
      },
    };
  }

  /** A state of a feature: on the disk, and for the windows. */
  private keep<T>(scope: Scope, feature: string, name: string, profile: string | null, initial: T, { view = (value) => value, steps = [] }: StateOptions<T> = {}): Cell<T> {
    const folder = profile === null ? ['features', feature] : ['profiles', profile, 'features', feature];
    const file = path.join(this.options.home, 'data', ...folder, `${name}.json`);
    const state = cell<T>(readData(file, initial, steps, (text) => this.troubles.set(feature, text)));
    scope.onStop(state.subscribe(() => writeData(file, state.get(), steps)));
    this.share(scope, `${feature}.${name}${profile === null ? '' : `@${profile}`}`, { cell: state, feature, view, ...(profile !== null && { profile }) });
    return state;
  }

  private trouble(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.troubles.get(id) === message) return;
    this.troubles.set(id, message);
    this.tell();
  }

  /**
   * An error that nobody has caught. Says whether it comes from a feature: then it is shown there, and the core can go
   * on. The code of a feature is known by its folder.
   */
  blame(error: unknown): boolean {
    const [, folder] = /[\\/](?:cache|built)[\\/]([\w-]+)[\\/]core\.mjs/.exec((error as Error | null)?.stack ?? '') ?? [];
    const id = this.thrownAt.get(Object(error)) ?? [...this.resolved].find(([, { built }]) => built && path.basename(built.dir) === folder)?.[0];
    if (id && this.loader.status.get()[id]) this.trouble(id, error);
    // Without an id, it was turned off in the meantime.
    return Boolean(id ?? folder);
  }

  private share(scope: Scope | null, name: string, state: State): void {
    if (this.states.has(name)) throw new Error(`State ${name} exists already`);
    this.states.set(name, state);
    for (const tell of this.windows) tell();
    scope?.onStop(() => {
      this.states.delete(name);
      for (const tell of this.windows) tell();
    });
  }

  private offer(scope: Scope | null, name: string, action: Action): void {
    if (this.actions.has(name)) throw new Error(`Action ${name} exists already`);
    this.actions.set(name, action);
    scope?.onStop(() => this.actions.delete(name));
  }

  // ── What the base itself offers ──

  private own(): void {
    const share = (name: string, state: Readable<any>, view: State['view']) => this.share(null, name, { cell: state as Cell<any>, feature: null, view });
    share('base.features', this.infos, (all: FeatureInfo[], client) => all.filter((f) => f.clients.includes(client.kind)));
    share('base.choices', this.features.choices, (value) => value);
    share('base.profiles', this.profiles.list, (all: Profile[], client) =>
      client.kind === 'owner' ? all : all.filter((p) => p.id === this.profileOf(client)).map(({ id, name, color, icon }) => ({ id, name, color, icon })),
    );
    this.forProfiles(null, (profile) => {
      const own = (name: string, state: Readable<any>, view: State['view']) => this.share(null, `${name}@${profile}`, { cell: state as Cell<any>, feature: null, profile, view });
      own('base.agents', derived(() => this.agents.get().map((a): AgentInfo => ({ ...a, ...this.offerOf(profile, a.id) }))), (all, client) => (client.kind === 'guest' ? [] : all));
      // Of a secret, only whether there is one.
      const settings = derived(() =>
        Object.fromEntries(
          this.infos.get().map(({ id, settings: all }) => [
            id,
            Object.fromEntries(Object.entries(this.profiles.valuesOf(id, all, profile)).map(([name, value]) => [name, all.find((s) => s.id === name)!.type === 'secret' ? value !== '' : value])),
          ]),
        ),
      );
      own('base.settings', settings, (all: Record<string, Settings>, client) => Object.fromEntries(Object.entries(all).filter(([id]) => client.kind !== 'guest' && this.mayUse(client, id))));
    });
    // Where a host has a folder of the same name, it is another one: nobody but the window of the owner sees those chats.
    share('base.chats', this.everywhere, (all: ChatSummary[], client) =>
      all.filter((c) => (hostOf(c.id) === null || isWindow(client)) && seesChat(client, c)).map((c) => (client.kind === 'guest' ? { ...c, folder: '', agent: null, session: null, subagents: [], error: c.error && 'This chat cannot be read' } : c)),
    );
    const chat = <A extends { chat: string }>(name: string, run: (args: A, client: Client, call?: string) => unknown) =>
      this.offer(null, `chats.${name}`, {
        feature: null,
        run: (args: A, client, _, call) => {
          if (!this.chats.has(args.chat) || !seesChat(client, this.chats.get(args.chat))) throw new Refused(404, 'There is no such chat');
          // Its agent may do what the owner has allowed for themself.
          if (client.kind === 'project' && !client.answers && !this.chats.get(args.chat).from) throw new Refused(403, 'This is a chat of the owner. Here it can only be read');
          return run(args, client, call);
        },
      });
    chat<{ chat: string; text: string; chips?: unknown }>('send', ({ chat, text, chips }, client, call) =>
      client.kind === 'guest' ? this.send(chat, fromWebsite(text), [], call) : this.send(chat, String(text), readChips(chips, (at) => seesFolder(client, path.resolve(this.chats.get(chat).folder, at))), call),
    );
    chat('stop', ({ chat }) => this.chats.stop(chat));
    chat<{ chat: string; rpc: Rpc; option: string | null }>('answer', ({ chat, rpc, option }, client) => {
      // The agent asks whether it may do something on the owner's computer.
      if (client.kind !== 'owner' && !(client.kind === 'project' && client.answers)) throw new Refused(403, 'Only the owner answers the agent');
      this.chats.answer(chat, rpc, option);
    });
    chat<{ chat: string; option: string; value: string }>('configure', ({ chat, option, value }, client) => {
      const { from, options } = this.chats.get(chat);
      if (!this.mayWant(client, options, option)) throw new Refused(403, 'Only the owner chooses that');
      if (from && options.find((o) => o.id === option)?.kind === 'mode') throw new Refused(400, 'The agent of this chat always asks, because others can write in it');
      this.chats.configure(chat, option, value);
    });
    chat<{ chat: string; message: string }>('take', ({ chat, message }) => this.chats.takeBack(chat, message));
    chat<{ chat: string; message: string }>('now', ({ chat, message }) => this.chats.sendNow(chat, message));
    this.streams.set('chats.journal', {
      feature: null,
      start: ({ chat, after }: { chat: string; after: number }, send, client) => {
        if (!this.chats.has(chat) || !seesChat(client, this.chats.get(chat))) throw new Refused(404, 'There is no such chat');
        return this.chats.journal(chat, after, (line) => send(this.shown(line, client)));
      },
    });
    this.offer(null, 'base.follow', {
      feature: null,
      run: async ({ window, part, name, args, host }: { window: string; part: number; name: string; args: unknown; host?: string | null }, client, profile) => {
        const line = this.lines.get(window);
        if (line?.client !== client) throw new Refused(410, 'This window has no connection');
        const there = this.hostFor(client, name, args, host);
        const stream = this.streams.get(name);
        if (there === null && (!stream || !this.mayUse(client, stream.feature))) throw new Refused(404, `There is no stream ${name}`);
        line.parts.get(part)?.();
        let over = false;
        let stop = () => {};
        // Set at once: the window may go while it begins.
        line.parts.set(part, () => {
          over = true;
          stop();
        });
        const send = (data: unknown) => void (over || line.write({ type: 'part', part, data }));
        // The window knows how far it has come. After a new connection to the host, it is asked for that.
        stop = there !== null ? this.hosts!.follow(there, name, withoutHost(name, args), profile, send, () => void (over || line.write({ type: 'again', part }))) : await stream!.start(args ?? {}, send, client, profile);
        if (over) stop();
      },
    });
    this.offer(null, 'base.unfollow', {
      feature: null,
      run: ({ window, part }: { window: string; part: number }, client) => {
        const line = this.lines.get(window);
        if (line?.client !== client) return;
        line.parts.get(part)?.();
        line.parts.delete(part);
      },
    });
    this.offer(null, 'agents.ask', {
      feature: null,
      run: ({ agent }: { agent: string }, client, profile) => {
        if (client.kind !== 'owner') throw new Refused(403, 'Only in the window of the owner');
        return this.askAgent(agent, profile);
      },
    });
    this.offer(null, 'agents.account', {
      feature: null,
      run: ({ agent }: { agent: string }, client, profile) => {
        if (client.kind !== 'owner') throw new Refused(403, 'Only in the window of the owner');
        const { feature, value } = this.kindOf(agent);
        // One that fails or is late does not know, such as while the folder of the login is not chosen.
        return within(10_000, Promise.resolve().then(() => value.account?.(this.loginOf(feature, profile)))).catch(() => null);
      },
    });
    this.offer(null, 'chats.create', {
      feature: null,
      run: (chat: Omit<NewChat, 'profile'>, client, profile, call) => {
        if (!startsIn(client, chat.folder)) throw new Refused(403, 'Not in this folder');
        return this.create({ ...chat, profile, call }, client);
      },
    });
    const owner = <A>(name: string, run: (args: A, profile: string) => unknown) =>
      this.offer(null, name, {
        feature: null,
        run: (args: A, client, profile) => {
          if (client.kind !== 'owner') throw new Refused(403, 'Only in the window of the owner');
          return run(args, profile);
        },
      });
    owner<{ chat: string; sure?: boolean }>('chats.remove', async ({ chat, sure }) => {
      const { verdict, reasons } = await this.points.read(CanRemoveChat).get()(summaryOf(this.chats.get(chat)));
      if (verdict === 'allow' || (verdict === 'ask' && sure)) await this.chats.remove(chat);
      return { removed: !this.chats.has(chat), verdict, reasons };
    });
    owner<{ chat: string }>('chats.restore', ({ chat }) => this.chats.restore(chat));
    owner<{ chat: string; title: string }>('chats.rename', ({ chat, title }) => this.chats.rename(chat, title));
    const change = <A>(name: string, run: (args: A) => unknown) =>
      owner<A>(`features.${name}`, async (args) => {
        try {
          return await run(args);
        } finally {
          // Also after a refusal: the window then shows why.
          await this.refresh();
        }
      });
    change<{ id: string; on: boolean }>('set', ({ id, on }) => this.features.set(id, on));
    change<{ id: string; origin: Origin; hash: string }>('accept', ({ id, origin, hash }) => this.features.accept(id, origin, hash));
    change<{ id: string; free: boolean }>('free', ({ id, free }) => this.features.setFree(id, free));
    change<{ id: string }>('customize', ({ id }) => this.features.customize(id));
    change<{ id: string }>('restore', ({ id }) => this.features.restore(id));
    change<Parameters<Features['choose']>[0]>('choose', (choices) => this.features.choose(choices));
    owner<Parameters<Profiles['add']>[0]>('profiles.add', (profile) => this.profiles.add(profile));
    owner<{ id: string; sure?: boolean }>('profiles.remove', async ({ id, sure }) => {
      const { name } = this.profiles.get(id);
      if (id === FIRST) throw new Refused(400, 'The first profile stays');
      this.chats.settle();
      const chats = this.chats.summaries.get().filter((c) => c.profile === id);
      const said = await Promise.all(chats.map((c) => this.points.read(CanRemoveChat).get()(c)));
      const denied = said.flatMap((s, i) => (s.verdict === 'deny' ? [`${chats[i]!.title}: ${s.reasons.join(' ')}`] : []));
      if (denied.length > 0) return { removed: false, reasons: ['Something in it has to be finished first.', ...denied], denied: true };
      const goes = [chats.length === 1 ? '1 chat' : chats.length > 1 ? `${chats.length} chats` : null, 'the logins kept in it'].filter(Boolean).join(' and ');
      if (!sure) return { removed: false, reasons: [`${name} is removed with ${goes}. This cannot be undone.`] };
      for (const { id: chat } of chats) await this.chats.remove(chat);
      await this.terminals.closeAll(id);
      await this.hosts?.leave(id);
      this.profiles.remove(id);
      return { removed: true, reasons: [] };
    });
    owner<{ id: string } & Parameters<Profiles['change']>[1]>('profiles.change', ({ id, ...change }) => this.profiles.change(id, change));
    // The profile is that of the window, like everything else a window sets.
    owner<{ feature: string; name: string; value: unknown }>('settings.set', ({ feature, name, value }, profile) => this.set(profile, feature, name, value, true));
    owner<{ id: string }>('features.adds', ({ id }) => this.points.of(id));
    owner('core.restart', () => this.change(this.options.release));
    owner<{ folder: string }>('release.use', ({ folder }) => this.change(folder));
    const { hosts, devices } = this;
    if (hosts) {
      this.share(null, 'base.hosts', { cell: hosts.list as Cell<any>, feature: null, onlyWindow: true, view: (value) => value });
      owner<{ link: string; name?: string }>('hosts.add', ({ link, name }, profile) => hosts.add(String(link), profile, name));
      owner<{ id: string; name: string }>('hosts.rename', ({ id, name }) => hosts.rename(id, name));
      owner<{ id: string; profiles: string[] }>('hosts.assign', ({ id, profiles }) => hosts.assign(id, profiles));
      owner<{ id: string }>('hosts.retry', ({ id }) => hosts.retry(id));
      owner<{ id: string }>('hosts.remove', ({ id }) => hosts.remove(id));
    }
    if (devices) {
      owner<{ by?: 'direct' | 'relay' }>('devices.link', ({ by }) => devices.link(by));
      owner('devices.list', () => devices.list());
      owner<{ id: string }>('devices.revoke', ({ id }) => devices.revoke(id));
    }
  }

  // ── Other computers ──

  private worksThere = (feature: string): boolean => this.resolved.get(feature)?.info.hosts === 'there';

  /** The host that this is for, or null for this computer. Only a window of the owner gets there, and only with what is meant for it. */
  private hostFor(client: Client, name: string, args: unknown, asked?: string | null): string | null {
    const chat = name.startsWith('chats.') ? (args as { chat?: unknown } | null)?.chat : undefined;
    const host = typeof chat === 'string' ? hostOf(chat) : (asked ?? null);
    if (host === null) return null;
    if (!this.hosts || !isWindow(client)) throw new Refused(404, 'There is no such chat');
    if (!FOR_DEVICES.has(name) && name !== 'chats.journal' && !this.worksThere(name.split('.')[0]!)) throw new Refused(403, 'This works only on this computer');
    return host;
  }

  private readonly thereStates = new Map<string, { cell: Cell<any>; scope: Scope }>();
  /** A state of a host, under its name there with the host in front. */
  private showState(name: string, value: unknown): void {
    const known = this.thereStates.get(name);
    if (value === undefined) {
      this.thereStates.delete(name);
      return void known?.scope.stop();
    }
    if (known) return known.cell.set(value);
    const made = { cell: cell<any>(value), scope: new Scope() };
    this.thereStates.set(name, made);
    this.share(made.scope, name, { cell: made.cell, feature: null, onlyWindow: true, view: (now) => now });
  }

  /** A desktop that `devices` has let in. */
  private openDevice({ id }: Device, say: (value: unknown) => void): ReturnType<Host['open']> {
    const client: Client = { kind: 'owner', device: id };
    const parts = new Map<number, () => void>();
    let stop: (() => void) | null = null;
    const follow = async (part: number, name: string, args: unknown, profile: string) => {
      const stream = this.streams.get(name);
      if (!stream || !this.isForDevices(name, stream.feature)) return;
      parts.get(part)?.();
      let over = false;
      let end = () => {};
      parts.set(part, () => {
        over = true;
        end();
      });
      end = await stream.start(args ?? {}, (data) => void (over || say({ part, data })), client, this.profiles.get(profile).id);
      if (over) end();
    };
    const file = async ({ chat, id: name }: { chat: string; id: string }) => {
      const found = this.chats.has(chat) ? this.chats.file(chat, String(name)) : null;
      if (!found) throw new Refused(404, 'There is no such file');
      return { type: found.type, data: found.bytes.toString('base64') };
    };
    const answer = (call: number, work: Promise<unknown>) => void work.then((ok) => say({ id: call, ok }), (error) => say({ id: call, error: error instanceof Error ? error.message : String(error) }));
    return {
      hear: (value) => {
        // It asks the next core, and that one answers.
        if (this.stopped) return;
        if (value?.begin && !stop) {
          for (const profile of value.begin) this.profiles.join(profile);
          stop = this.tellStates(client, (m) => say(m.type === 'state' ? { state: m.name, value: m.value } : { gone: m.name }));
          say({ ready: true });
        } else if (value?.ping !== undefined) say({ pong: value.ping });
        else if (value?.leave) this.devices!.revoke(id);
        else if (value?.follow !== undefined) void follow(value.follow, value.name, value.args, value.profile).catch((error) => console.error('For a device:', error));
        else if (value?.unfollow !== undefined) {
          parts.get(value.unfollow)?.();
          parts.delete(value.unfollow);
        } else if (value?.file) answer(value.id, file(value.file));
        else if (typeof value?.call === 'string')
          answer(value.id, this.once(`${id} ${value.call}`, (call) => this.act(client, value as Asked, call)).then(({ status, answer: said }) => {
            if (status !== 200) throw new Error((said as { error: string }).error);
            return (said as { result: unknown }).result;
          }));
      },
      close: () => {
        stop?.();
        for (const end of parts.values()) end();
      },
    };
  }

  private isForDevices = (name: string, feature: string | null): boolean =>
    feature === null ? FOR_DEVICES.has(name) || /^(chats\.journal|base\.chats|base\.profiles|base\.agents@.+)$/.test(name) : Boolean(this.resolved.get(feature)?.info.hosts);

  /** Straight to this computer. `origin`: of the website, if it comes from one. */
  takeDevice(socket: Socket, origin: string | undefined): void {
    if (this.devices && !this.stopped) this.devices.take(socket, origin);
    else socket.close();
  }

  private change(folder: string): void {
    if (!this.options.useRelease) throw new Refused(400, 'This core has no program that could change it');
    // The answer leaves first: this core will be gone.
    setTimeout(() => void this.options.useRelease!(folder), 20);
  }

  /** Features may add to a message. One that is late or fails adds nothing. */
  async send(id: string, text: string, chips?: NewChip[], call?: string): Promise<string> {
    const chat = this.chats.get(id);
    // Its agent would work somewhere else.
    if (!existsSync(chat.folder)) throw new Refused(410, 'The folder of this chat is gone, so it can only be read');
    const found = await Promise.all(
      this.points.read(PromptContext).get().filter(({ feature }) => chat.from?.kind !== 'guest' || this.mayUse({ kind: 'guest', chat: id }, feature)).map(async ({ feature, value }) => {
        const said = await within(1_000, Promise.resolve().then(() => value(chat))).catch(() => null);
        return said ? [{ feature, text: said }] : [];
      }),
    );
    return this.chats.send(id, text, found.flat(), chips, call);
  }

  // ── Connections ──

  /** A key for somebody other than the owner. */
  admit(client: Client): string {
    if (client.kind === 'guest' && this.chats.get(client.chat).from?.kind !== 'guest') throw new Error('This chat was not made for a website');
    const token = randomBytes(24).toString('hex');
    this.clients.set(token, client);
    return token;
  }

  /** The same for the next core, so an agent keeps its address. */
  private keyOf(run: string): string {
    return createHmac('sha256', this.options.token).update(run).digest('hex').slice(0, 32);
  }

  private clientOf(req: IncomingMessage, url: URL): Client {
    const client = this.clients.get(String(req.headers['x-token'] ?? url.searchParams.get('token')));
    if (!client) throw new Refused(403, 'Unknown client');
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) throw new Refused(403, 'Not from this website');
    return client;
  }

  /** Null for the owner, who has them all. */
  private profileOf(client: Client): string | null {
    if (client.kind === 'owner') return null;
    if (client.kind === 'project') return client.profile ?? FIRST;
    return this.chats.has(client.chat) ? this.chats.get(client.chat).profile : FIRST;
  }

  private maySee(client: Client, name: string, { feature, profile, onlyWindow }: State): boolean {
    if (onlyWindow && !isWindow(client)) return false;
    if (client.kind === 'owner' && client.device && !this.isForDevices(name, feature)) return false;
    return this.mayUse(client, feature) && (profile === undefined || client.kind === 'owner' || profile === this.profileOf(client));
  }

  private mayUse(client: Client, feature: string | null): boolean {
    return feature === null || (this.resolved.get(feature)?.info.clients.includes(client.kind) ?? false);
  }

  private async act(client: Client, { action, args, profile, host }: Asked, call?: string): Promise<unknown> {
    const there = this.hostFor(client, action, args, host);
    if (there !== null) return this.hosts!.call(there, action, withoutHost(action, args), this.profiles.get(profile ?? FIRST).id, call);
    const found = this.actions.get(action);
    if (client.kind === 'owner' && client.device) {
      if (!found) throw new Refused(404, `There is no ${action} on this server`);
      if (!this.isForDevices(action, found.feature)) throw new Refused(403, 'Not from another computer');
      // What a profile here is called and where it works is a matter of this computer.
      if (action === 'profiles.change') args = { id: (args as any)?.id, agent: (args as any)?.agent, wants: (args as any)?.wants };
    }
    if (!found || !this.mayUse(client, found.feature)) throw new Refused(404, `There is no action ${action}`);
    return found.run(args ?? {}, client, this.profileOf(client) ?? this.profiles.get(profile ?? FIRST).id, call);
  }

  /**
   * A browser asks by itself a second time when the connection ends before the answer, as at a change of the core. By the
   * number of the call it gets the same answer, and nothing is done twice.
   */
  private once(name: string | null, work: (call?: string) => Promise<unknown>): Promise<Answer> {
    const answer = (call?: string) =>
      work(call).then(
        (result): Answer => ({ status: 200, answer: { result: result ?? null } }),
        (error): Answer => ({ status: error instanceof Refused ? error.status : 500, answer: { error: error instanceof Error ? error.message : String(error) } }),
      );
    if (name === null) return answer();
    const key = createHash('sha256').update(name).digest('hex');
    for (const [old, { at }] of this.answered) {
      if (Date.now() - at < REPEATS_WITHIN_MS) break;
      this.answered.delete(old);
    }
    const known = this.answered.get(key);
    if (known) return known.answer;
    const kept: Kept = { at: Date.now(), answer: answer(key) };
    this.answered.set(key, kept);
    this.calls.add(kept.answer);
    void kept.answer.then((said) => {
      kept.said = said;
      this.calls.delete(kept.answer);
    });
    return kept.answer;
  }

  private get answersFile(): string {
    return path.join(this.options.home, 'data', 'answers.json');
  }

  /** For the next core, which may be asked again. */
  private keepAnswers(): void {
    const said = [...this.answered].flatMap(([key, { at, said }]) => (said && Date.now() - at < REPEATS_WITHIN_MS ? [[key, { at, said }]] : []));
    try {
      writeFileSync(this.answersFile, JSON.stringify(Object.fromEntries(said)), { mode: 0o600 });
    } catch {
      // The home may be gone already.
    }
  }

  private readAnswers(): void {
    try {
      for (const [key, { at, said }] of Object.entries(JSON.parse(readFileSync(this.answersFile, 'utf8')) as Record<string, { at: number; said: Answer }>))
        this.answered.set(key, { at, said, answer: Promise.resolve(said) });
    } catch {
      // The first start, or a crash.
    }
    rmSync(this.answersFile, { force: true });
  }

  /** Answers a request, or returns false when it is not for the core. `base` is where the core is mounted. */
  async handle(req: IncomingMessage, res: ServerResponse, base = ''): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://core');
    if (base && !url.pathname.startsWith(`${base}/`)) return false;
    const at = url.pathname.slice(base.length);
    try {
      // A server has no window. From outside, there is only the way for devices.
      if (this.options.serve && at !== '/call' && !at.startsWith('/mcp/')) return false;
      if (at.startsWith('/assets/')) return this.sendFile(res, path.join(this.options.release, 'window'), at.slice('/assets/'.length));
      if (at.startsWith('/mcp/')) {
        // Every call finds the core that is there; an open connection would lead to the one before.
        res.setHeader('connection', 'close');
        const call = this.mcp(req, res, at);
        this.calls.add(call);
        return await call.finally(() => this.calls.delete(call));
      }
      if (at === '/call' && req.method === 'POST') {
        if (this.stopped) {
          // What it is about is going. Without an answer, the window asks the next core.
          req.socket.destroy();
          return true;
        }
        const client = this.clientOf(req, url);
        const number = req.headers['x-call'];
        const { status, answer } = await this.once(number ? `${req.headers['x-token']} ${number}` : null, async (call) => {
          const asked = (await body(req)) as Asked;
          if (this.options.serve && !asked.action?.startsWith('devices.')) throw new Refused(404, 'This is a server. Pair a desktop with it');
          return this.act(client, asked, call);
        });
        return json(res, status, answer);
      }
      if (at === '/events') return this.follow(req, res, this.clientOf(req, url), url.searchParams.get('window'));
      if (at === '/journal') return this.journal(req, res, this.clientOf(req, url), url);
      if (at === '/file') {
        const client = this.clientOf(req, url);
        const id = url.searchParams.get('chat') ?? '';
        const there = hostOf(id);
        if (there !== null && !(this.hosts && isWindow(client))) throw new Refused(404, 'There is no such file');
        const file = there !== null ? await this.hosts!.fileIn(there, idThere(id), url.searchParams.get('id') ?? '') : this.chats.has(id) && seesChat(client, this.chats.get(id)) ? this.chats.file(id, url.searchParams.get('id') ?? '') : null;
        if (!file) throw new Refused(404, 'There is no such file');
        res.writeHead(200, { 'content-type': file.type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=31536000, immutable' });
        res.end(file.bytes);
        return true;
      }
      const half = /^\/built\/(\w+)\/(ui\.js|ui\.css)$/.exec(at);
      if (half) {
        this.clientOf(req, url);
        const file = this.features.builtFile(half[1]!, half[2] as 'ui.js', this.resolved);
        if (!file) throw new Refused(404, 'Not built');
        return this.sendFile(res, path.dirname(file), path.basename(file));
      }
      return false;
    } catch (error) {
      if (res.headersSent) {
        // It has begun already, and cannot become something else.
        console.error(error);
        res.destroy();
        return true;
      }
      const status = error instanceof Refused ? error.status : 500;
      return json(res, status, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  private sendFile(res: ServerResponse, folder: string, name: string): true {
    const file = path.resolve(folder, name);
    if (!file.startsWith(`${path.resolve(folder)}${path.sep}`) || !existsSync(file)) throw new Refused(404, 'Not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(readFileSync(file));
    return true;
  }

  private stream(req: IncomingMessage, res: ServerResponse): { write(data: unknown, id?: number): void; onEnd(end: () => void): void } {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write('retry: 150\n\n');
    this.open.add(res);
    const ends: Array<() => void> = [() => this.open.delete(res)];
    const alive = setInterval(() => res.write(': \n\n'), 15_000);
    ends.push(() => clearInterval(alive));
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      for (const e of ends) e();
    };
    req.on('close', end);
    res.on('close', end);
    return {
      write: (data, id) => void (over || res.write(`${id === undefined ? '' : `id: ${id}\n`}data: ${JSON.stringify(data)}\n\n`)),
      onEnd: (e) => void ends.push(e),
    };
  }

  /** All state this client may see, then every change of it. */
  private follow(req: IncomingMessage, res: ServerResponse, client: Client, window: string | null): true {
    const stream = this.stream(req, res);
    if (window) {
      const line: WindowLine = { client, write: stream.write, parts: new Map() };
      this.lines.set(window, line);
      stream.onEnd(() => {
        for (const stop of line.parts.values()) stop();
        if (this.lines.get(window) === line) this.lines.delete(window);
      });
    }
    stream.write({ type: 'hello', version: this.options.version, window: this.windowHash, safe: this.options.safe ?? false, client, profile: this.profileOf(client) });
    const stop = this.tellStates(client, stream.write);
    stream.write({ type: 'ready' });
    stream.onEnd(stop);
    return true;
  }

  private tellStates(client: Client, write: (message: { type: 'state' | 'gone'; name: string; value?: unknown }) => void): () => void {
    const followed = new Map<string, { state: State; stop(): void }>();
    const last = new Map<string, string>();
    const tell = (name: string, state: State) => {
      const failed = {};
      const value = this.hear(state.feature ?? '', () => state.view(state.cell.get(), client), failed);
      if (value === failed) return;
      const text = JSON.stringify(value);
      if (last.get(name) === text) return;
      last.set(name, text);
      write({ type: 'state', name, value });
    };
    const check = () => {
      // What ends with this core comes back with the next one, and the window need not notice.
      if (this.stopped) return;
      for (const [name, { state, stop }] of followed) {
        if (this.states.get(name) === state && this.maySee(client, name, state)) continue;
        stop();
        followed.delete(name);
        last.delete(name);
        write({ type: 'gone', name });
      }
      for (const [name, state] of this.states) {
        if (followed.has(name) || !this.maySee(client, name, state)) continue;
        followed.set(name, { state, stop: state.cell.subscribe(() => tell(name, state)) });
        tell(name, state);
      }
    };
    check();
    this.windows.add(check);
    return () => {
      this.windows.delete(check);
      for (const { stop } of followed.values()) stop();
    };
  }

  /** The browser says by itself, in `Last-Event-ID`, how far it has read. */
  private journal(req: IncomingMessage, res: ServerResponse, client: Client, url: URL): true {
    const id = url.searchParams.get('chat') ?? '';
    if (!this.chats.has(id) || !seesChat(client, this.chats.get(id))) throw new Refused(404, 'There is no such chat');
    const stream = this.stream(req, res);
    const after = Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0);
    stream.onEnd(this.chats.journal(id, after, (line) => stream.write(this.shown(line, client), line.n)));
    return true;
  }

  /**
   * A line of the journal as a client may see it. What was sent to the agent stays here: it holds the key to the
   * tools. What a feature has told the agent is for those who may use the feature.
   */
  private shown(line: JournalLine, client: Client): object {
    const events = line.events.flatMap((event): Array<Partial<ChatEvent>> => {
      if (client.kind === 'guest') return forWebsite(event);
      if (event.type === 'out') return [{ ...event, line: undefined }];
      if (event.type === 'user') return [{ ...event, context: event.context.filter((c) => client.kind === 'owner' || this.mayUse(client, c.feature)) }];
      return [event];
    });
    return { ...line, events };
  }

  /** The tools of features, for the agent of one chat. */
  private async mcp(req: IncomingMessage, res: ServerResponse, at: string): Promise<true> {
    const [, , run = '', key] = at.split('/');
    const chat = this.chats.byRun(run);
    if (!chat || key !== this.keyOf(run) || req.headers.origin) throw new Refused(403, 'Not for you');
    const { id, method, params } = (await body(req)) as { id?: number; method?: string; params?: any };
    if (id === undefined) {
      res.writeHead(202).end();
      return true;
    }
    const answer = (result: unknown) => json(res, 200, { jsonrpc: '2.0', id, result });
    const tools = this.toolsOf(chat);
    if (method === 'initialize')
      return answer({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'vibeness', version: this.options.version } });
    if (method === 'tools/list') {
      // One that fails has none, and the others are there.
      const more = await Promise.all(
        this.sourcesOf(chat).map(async ({ feature, value }) => {
          const found = await Promise.resolve().then(() => value.list(chat)).catch((error: unknown) => void this.trouble(feature, error));
          return (found ?? []).map((tool) => ({ ...tool, name: `${feature}_${tool.name}` })).filter(({ name }) => !tools.has(name));
        }),
      );
      return answer({
        tools: [
          ...[...tools].map(([name, { value }]) => ({ name, description: value.description, inputSchema: { type: 'object', properties: value.input } })),
          ...more.flat(),
        ],
      });
    }
    if (method === 'tools/call') {
      try {
        const source = tools.has(params?.name) ? undefined : this.sourceOf(chat, params?.name);
        if (source) return answer(await source.value.call(chat, String(params.name).slice(source.feature.length + 1), params.arguments ?? {}));
        const tool = tools.get(params?.name);
        if (!tool) throw new Error(`There is no tool ${params?.name}`);
        const result = await tool.value.run(params.arguments ?? {}, chat);
        return answer({ content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result ?? 'Done') }] });
      } catch (error) {
        return answer({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] });
      }
    }
    return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Not supported' } });
  }
}

/** The owner at this computer, and not one of their others. */
const isWindow = (client: Client): boolean => client.kind === 'owner' && client.device === undefined;

/** As the host calls it. */
const withoutHost = (name: string, args: unknown): unknown => (name.startsWith('chats.') && typeof (args as any)?.chat === 'string' ? { ...(args as object), chat: idThere((args as any).chat) } : args);

/** What a website may see: what was said, and that something is being done, but not what. */
function forWebsite(event: ChatEvent): Array<Partial<ChatEvent>> {
  switch (event.type) {
    case 'created':
      return [{ ...event, folder: '', profile: undefined }];
    case 'user':
      return [{ ...event, context: [], chips: undefined }];
    case 'tool':
      return event.of ? [] : [{ type: 'tool', id: event.id, title: event.title && 'Tool', kind: event.kind, status: event.status }];
    case 'text':
      return event.of ? [] : [event];
    case 'ask':
      return [{ ...event, title: 'Permission', input: undefined, options: [] }];
    case 'turn-end':
      return [{ ...event, error: event.error && 'The agent has failed' }];
    case 'gone':
      return [{ ...event, reason: 'The agent has stopped' }];
    case 'out':
      return [{ ...event, line: undefined }];
    case 'start':
    case 'ready':
    case 'session':
    case 'renamed':
    case 'taken':
    case 'first':
      return [event];
    default:
      return [];
  }
}

/** From a window, which may send anything. `maySee`: a path of the project. */
function readChips(chips: unknown, maySee: (path: string) => boolean): NewChip[] {
  if (chips === undefined) return [];
  if (!Array.isArray(chips) || chips.length > 100) throw new Refused(400, 'These are no chips');
  return chips.map((c): NewChip => {
    if (c?.kind === 'file') return { kind: 'file', name: String(c.name), type: String(c.type), data: String(c.data) };
    if (c?.kind === 'note') return { kind: 'note', name: String(c.name).slice(0, 200), text: String(c.text).slice(0, 100_000) };
    if (c?.kind !== 'path' || typeof c.path !== 'string') throw new Refused(400, 'This is no chip');
    if (!maySee(c.path)) throw new Refused(403, 'Not in this folder');
    return { kind: 'path', path: c.path, ...(c.folder && { folder: true }) };
  });
}

/** Commands bring permissions of their own, and `@path` would attach a file without a question. */
function fromWebsite(text: unknown): string {
  const said = typeof text === 'string' ? text.trim() : '';
  if (!said || said.length > 20_000) throw new Refused(400, 'The message is empty or too long');
  if (said.startsWith('/')) throw new Refused(400, 'Commands are not available here');
  return said.replaceAll('@', '@\u200b').replaceAll(CHIP, '');
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function json(res: ServerResponse, status: number, value: unknown): true {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
  return true;
}
