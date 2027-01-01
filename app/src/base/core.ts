import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { Loader, type Wanted } from '../kernel/loader.ts';
import { Late, Points, within, type Entry, type Point } from '../kernel/point.ts';
import { Scope } from '../kernel/scope.ts';
import type { CloudflareOptions } from '../hosts/cloudflare.ts';
import { OwnRelay } from '../hosts/own-relay.ts';
import { RelayHere } from '../hosts/relay-here.ts';
import { Devices, type Device, type Host, type SayOptions, type ServeOptions } from '../hosts/devices.ts';
import type { Socket } from '../hosts/direct.ts';
import { Hosts } from '../hosts/hosts.ts';
import { ServerSetup } from '../hosts/setup.ts';
import { identityIn } from '../hosts/identity.ts';
import { hashOf } from '../platform/builder.ts';
import { watchFolder } from '../platform/watch.ts';
import type { CoreApi as OpenApi } from '../sdk/core.ts';
import { named } from '../sdk/shown.ts';
import { openly } from './openly.ts';
import { hostOf, idThere } from '../hosts/ids.ts';
import { TALK } from '../hosts/link.ts';
import { lineOf } from '../hosts/wire.ts';
import type { Build } from '../platform/builder.ts';
import { closeDialog, pickFolder } from '../platform/pick-folder.ts';
import type { AgentCommand, Agents } from '../program/agents.ts';
import { AgentKind, AgentTool, CanRemoveChat, PromptContext, type CoreApi, type LoginOf, type Mark, type McpServer, type Site, type StateOptions, type ToolContent } from '../sdk/internal.ts';
import type { Judgement } from './acp.ts';
import { summaryOf, type Chat, type ChatEvent, type ChatSummary, type Command, type JournalLine, type Option, type Rpc } from './chat.ts';
import { Moves, type Settle } from './moves.ts';
import { Chats, type NewChat, type NewChip } from './chats.ts';
import { readData, writeData } from './data.ts';
import { mayWrite, OWNER, seesChat, seesFolder, startsIn, type Client } from './clients.ts';
import { Features, type FeatureInfo, type Origin, type Place, type Resolved } from './features.ts';
import { Terminals } from './terminals.ts';
import { probe } from './probe.ts';
import { Logins } from './logins.ts';
import { CHOICES, LoginsThere, type LoginChoice } from './logins-there.ts';
import { Vaults } from './vaults.ts';
import { keychainHere } from '../platform/keychain.ts';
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
  /** Where cores of this user meet to hand over a chat. */
  moves?: string;
  /** Of the dev server that this core runs in. */
  site?: Site;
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
  /** What installs it, in a terminal. */
  install?: string;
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
const FOR_DEVICES = new Set([...['create', 'send', 'stop', 'answer', 'configure', 'change-agent', 'take', 'now', 'remove', 'restore', 'rename', 'fork', 'back', 'forth', 'own', 'archive'].map((name) => `chats.${name}`), 'agents.ask', 'agents.account', 'agents.login', 'agents.use-login', 'base.look', 'profiles.change']);

// With the charset: a script in somebody's page would be read in that of the page.
const MIME: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };

export class Core {
  readonly points = new Points((id) => this.resolved.get(id)?.info.origin === 'release' || this.resolved.get(id)?.info.customized === true);
  readonly chats: Chats;
  private readonly moves: Moves;
  readonly features: Features;
  readonly profiles: Profiles;
  readonly logins: Logins;
  /** Null on a server: they stay at the computer of the user. */
  readonly vaults: Vaults | null;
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
  private readonly relay: OwnRelay | null;
  private readonly relayHere: RelayHere | null;
  private readonly hosts: Hosts | null;
  private readonly setup: ServerSetup | null;
  private readonly devices: Devices | null;
  /** Only on a server. */
  private readonly loginsThere: LoginsThere | null;
  /** The profiles that the desktops have here, by device. */
  private readonly brought = new Map<string, ReadonlySet<string>>();
  /** Chats of this computer and of the hosts, the newest first. */
  private readonly everywhere: Readable<ChatSummary[]>;
  /** Open windows that must hear of new and vanished states. */
  private readonly windows = new Set<() => void>();
  /** By the name that a window has given itself. All it follows comes through one connection: a browser allows six for all windows. */
  private readonly lines = new Map<string, WindowLine>();
  private readonly clients = new Map<string, Client>();
  private readonly watchers: Array<{ close(): void }> = [];
  private readonly open = new Set<ServerResponse>();
  private resolved = new Map<string, Resolved>();
  /** What went wrong in a feature that runs. */
  private readonly troubles = new Map<string, string>();
  /** Errors that the core threw at a feature, which may not have caught them. */
  private readonly thrownAt = new WeakMap<object, string>();
  private readonly answered = new Map<string, Kept>();
  /** Calls of tools and of windows that have no answer yet. */
  private readonly calls = new Set<Promise<unknown>>();
  /** Tools that wait for the user need not be waited for. */
  private readonly leaving = new AbortController();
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
    this.logins = new Logins(options.home, options.serve !== undefined);
    this.loginsThere = options.serve
      ? new LoginsThere({ logins: this.logins, profiles: this.profiles, kinds: () => [...this.points.read(AgentKind).get().values()], loginOf: (feature, profile) => this.loginOf(feature, profile), has: (feature) => this.hasLogins(feature) })
      : null;
    this.vaults = options.serve ? null : new Vaults(options.home, keychainHere());
    this.chats = new Chats({
      folder: path.join(options.home, 'data', 'chats'),
      agents: options.agents,
      command: (chat) => this.commandFor(chat),
      offered: (chat) => this.keepOffer(chat),
      startWithinMs: options.startWithinMs ?? 120_000,
      session: (chat, run) => this.sessionFor(chat, run),
      judge: (chat, call) => this.judge(chat, call),
      isLeaving: (chat) => this.moves.isOffered(chat),
    });
    this.moves = new Moves({
      folder: options.moves ?? null,
      file: path.join(options.home, 'data', 'moves.json'),
      chats: this.chats,
      chatsFolder: path.join(options.home, 'data', 'chats'),
      mustStay: async (chat) => {
        const { verdict, reasons } = await this.points.read(CanRemoveChat).get()(summaryOf(chat));
        return verdict === 'allow' ? null : reasons.join(' ');
      },
      loginOf: ({ agent, login, loginId, profile }) => login ?? this.loginFolder(agent, profile, loginId),
      nameOf: (profile) => this.profiles.get(profile).name,
    });
    this.terminals = new Terminals(options.agents, (profile, login) => this.loginsOf(profile, login === undefined ? undefined : { feature: this.logins.get(login).feature, id: login }));
    const folder = path.join(options.home, 'data');
    const identity = options.hosts || options.serve ? identityIn(folder) : null;
    this.relay = identity && new OwnRelay({ folder, identity, onChange: () => this.devices?.reach() });
    this.relayHere = options.serve ? new RelayHere(folder) : null;
    this.hosts = identity && options.hosts
      ? new Hosts({ identity, home: options.home, release: options.release, version: options.version, profiles: () => this.profiles.list.get(), isWanted: (feature) => this.worksThere(feature), onState: (host, name, value) => this.showState(`${host}/${name}`, value) })
      : null;
    this.setup = this.hosts && this.relay && new ServerSetup({ version: options.version, relay: this.relay, hosts: this.hosts });
    this.devices = this.relay && identity && options.serve ? new Devices(folder, { ...options.serve, address: options.address }, identity, this.relay, { version: options.version, talk: TALK, releases: options.releases ?? null, open: (device, say) => this.openDevice(device, say) }) : null;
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

  private async commandOf(id: string | null): Promise<Omit<AgentCommand, 'cwd'>> {
    const { value } = this.kindOf(id);
    const found = await answered(value.title, () => value.command());
    if ('missing' in found) throw new Error(found.missing);
    return found;
  }

  private async commandFor(chat: Chat): Promise<{ command: AgentCommand; mode?: string }> {
    this.profiles.get(chat.profile);
    const { args, env, ...command } = await this.commandOf(chat.agent);
    const logins = {
      ...(await this.loginsOf(chat.profile, { feature: this.kindOf(chat.agent).feature, id: chat.loginId })), ...(chat.login !== null && this.kindOf(chat.agent).value.login?.env(chat.login)),
      // Whatever the agent starts has it, too, so it can be found again, even when it has left the agent behind (`vibeness--running`).
      VIBENESS_CHAT: chat.id,
    };
    const cwd = existsSync(chat.folder) ? chat.folder : this.options.home;
    // Whoever only asks something does not expect that files change.
    if (!chat.from) return { command: { ...command, args, env: { ...logins, ...env }, cwd }, mode: chat.aside === null ? undefined : this.kindOf(chat.agent).value.careful?.mode };
    const { title, careful } = this.kindOf(chat.agent).value;
    if (!careful) throw new Error(`${title} cannot be told to ask before it does something, so a page cannot use it`);
    return { command: { ...command, args, env: { ...logins, ...env }, cwd }, mode: careful.mode };
  }

  private mcpFor = (run: string): McpServer => ({ type: 'http', name: 'vibeness', url: `${this.options.address}/mcp/${run}/${this.keyOf(run)}`, headers: [] });

  private sessionFor(chat: Chat, run: string): { mcpServers: unknown[]; _meta?: object } {
    const { feature, value } = this.kindOf(chat.agent);
    const isLimited = Boolean(chat.from || chat.isGuest);
    const own = this.hear(feature, () => value.meta?.(this.loginOf(feature, chat.profile, chat.loginId), { isWatched: !isLimited && chat.aside === null }), undefined);
    // What limits it counts more than what the feature wishes for.
    const meta = merged(own ?? {}, (isLimited && value.careful?.meta) || {});
    return { mcpServers: [this.mcpFor(run)], ...(Object.keys(meta).length > 0 && { _meta: meta }) };
  }

  /** The tools this chat has, by the name that agents know. Names may not contain dots everywhere. */
  private async toolsOf(chat: Chat, only?: unknown): Promise<Map<string, Entry<AgentTool>>> {
    const all = [...this.points.read(AgentTool).get().values()].filter(({ key }) => only === undefined || toolName(key) === only);
    const has = await Promise.all(
      all.map(async ({ feature, value }) => {
        if (!value.offered) return true;
        try {
          return await within(1_000, Promise.resolve().then(() => value.offered!(chat)));
        } catch (error) {
          this.trouble(feature, error);
          return false;
        }
      }),
    );
    return new Map(all.filter((_, at) => has[at]).map((entry) => [toolName(entry.key), entry]));
  }

  /** What an entry says of itself counts only as it came with Vibeness. */
  private isFree = (feature: string, free: boolean | undefined) => free === true && this.resolved.get(feature)?.info.origin === 'release';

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
    // Whether this chat has it does not matter here: without it, the call only hears that there is no such tool.
    const tool = name ? [...this.points.read(AgentTool).get().values()].find((entry) => toolName(entry.key) === name) : undefined;
    return tool && this.isFree(tool.feature, tool.value.free) ? 'free' : 'ask';
  }

  /**
   * The variables of all agents, because one may start another. If one cannot say its own, nothing starts: it would
   * have the login of another profile. They are the main ones of the profile, but for `other`, that of a chat.
   */
  private async loginsOf(profile: string, other?: { feature: string; id: string | null }): Promise<Record<string, string | null>> {
    const env: Record<string, string | null> = {};
    for (const { feature, value } of this.points.read(AgentKind).get().values()) {
      try {
        Object.assign(env, await answered(value.title, () => value.env?.(this.loginOf(feature, profile, feature === other?.feature ? other.id : undefined))));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(reason.startsWith(`${value.title}: `) ? reason : `${value.title}: ${reason}`);
      }
    }
    return env;
  }

  /** Null: this agent has the same login everywhere, or nobody knows which. */
  private loginFolder(agent: string | null, profile: string, id?: string | null): string | null {
    const { feature, value } = this.kindOf(agent);
    return value.login?.folder(this.loginOf(feature, profile, id)) ?? null;
  }

  /** A chat from another core goes on with the login it had, or not at all: its session is known only there. */
  private settle(client: Client, profile: string): Settle {
    return ({ title, folder, agent, login, profile: name, from }) => {
      if (!seesFolder(client, folder)) throw new Refused(403, `“${title}” works in ${folder}, which is not in this project`);
      if (agent !== null && !this.points.read(AgentKind).get().has(agent)) throw new Refused(409, `The agent of this chat (${agent}) is not here. Turn it on first`);
      // Any of its logins, the main one first.
      const { feature } = agent === null ? { feature: null } : this.kindOf(agent);
      const idIn = (id: string) => (feature !== null && this.hasLogins(feature) ? [this.logins.of(id, feature), ...this.logins.allOf(id, feature)].find((l) => attempt(() => isSameFolder(this.loginFolder(agent, id, l.id), login)))?.id : undefined);
      const has = (id: string) => idIn(id) !== undefined || isSameFolder(this.loginFolder(agent, id), login);
      const isSame = login === null || has(profile);
      const loginId = isSame ? (login === null ? this.mainOf(agent, profile) : idIn(profile)) : undefined;
      // What a page has begun may have been written by anybody, and in a page anybody may go on with it.
      if (client.kind === 'project') return { profile, from: client.answers ? from : { kind: 'page' }, ...(isSame ? { loginId } : { login: login! }) };
      if (isSame) return { profile, from, loginId };
      const other = this.profiles.list.get().find((p) => attempt(() => has(p.id)));
      throw new Refused(409, other ? `This chat has the login of the profile ${other.name}. Go there and paste the link again` : `No profile has the login of this chat (${login}, “${name}”). Set this folder as the login of its agent in a profile, and paste the link again`);
    };
  }

  /** Its agent can keep logins apart, and does not do that with settings of its own, as copies from before and features of the user may. */
  private hasLogins(feature: string): boolean {
    return [...this.points.read(AgentKind).get().values()].some((entry) => entry.feature === feature && entry.value.login !== undefined) && !this.resolved.get(feature)?.info.settings.some((s) => s.id === 'login');
  }

  /** Every profile has one for each agent, also a profile or an agent that has just come. */
  private adoptLogins(): void {
    const features = new Set([...this.points.read(AgentKind).get().values()].map((entry) => entry.feature).filter((feature) => this.hasLogins(feature)));
    for (const feature of features) for (const profile of this.profiles.list.get()) this.logins.adopt(feature, profile, this.profiles.rawOf(profile.id, feature));
  }

  /** What a chat remembers that begins now. */
  private mainOf(agent: string | null | undefined, profile: string): string | undefined {
    const kind = this.points.read(AgentKind).get().get(agent ?? '');
    return kind && this.hasLogins(kind.feature) ? this.logins.of(profile, kind.feature).id : undefined;
  }

  /** `id`: that of a chat, which may have come before there were any (null). Without one, the main one. */
  private loginOf(feature: string, profile: string, id?: string | null): LoginOf {
    const { profiles, logins } = this;
    if (this.hasLogins(feature)) {
      const login = logins.of(profile, feature, id);
      return { settings: { ...this.settingsOf(feature, profile), login: login.kind, path: login.kind === 'folder' ? login.at : '' }, get folder() { return logins.folderOf(login); } };
    }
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
    // It may say where its program is.
    if ([...this.points.read(AgentKind).get().values()].some((entry) => entry.feature === feature)) void this.lookAtAgents();
  }

  private looks = 0;

  /** Which agents there are. Those that say at once whether they are installed are in the list at once. */
  private async lookAtAgents(): Promise<void> {
    const look = ++this.looks;
    const kinds = [...this.points.read(AgentKind).get().values()];
    type Missing = Pick<AgentInfo, 'missing' | 'install'>;
    const missing = new Map<string, Missing>();
    const missingOf = (found: Awaited<ReturnType<AgentKind['command']>>): Missing => ('missing' in found ? { missing: found.missing, ...(found.install && { install: found.install }) } : { missing: null });
    const reason = (error: unknown): Missing => ({ missing: error instanceof Error ? error.message : String(error) });
    const show = () =>
      this.agents.set(kinds.map(({ key: id, value: { title, mark = null, env, signIn = null } }) => ({ id, title, mark, ...(missing.get(id) ?? { missing: 'Nobody knows yet whether it is installed' }), oneLogin: !env, signIn })));
    const later = kinds.flatMap(({ key, value }) => {
      try {
        const found = value.command();
        if (found instanceof Promise) {
          // What it was the last time, until it has answered.
          const before = this.agents.get().find((a) => a.id === key);
          if (before) missing.set(key, { missing: before.missing, ...(before.install && { install: before.install }) });
          return [answered(value.title, () => found).then(missingOf, reason).then((found) => void missing.set(key, found))];
        }
        missing.set(key, missingOf(found));
      } catch (error) {
        missing.set(key, reason(error));
      }
      return [];
    });
    show();
    if (later.length === 0) return;
    await Promise.all(later);
    if (look === this.looks) show();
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
      const loginId = this.mainOf(agent, profile) ?? null;
      asked = Promise.all([this.commandOf(agent), this.loginsOf(profile)])
        .then(([command, logins]) => probe(this.options.agents, { ...command, cwd: this.options.home, env: { ...logins, ...command.env } }, 60_000))
        .then((chat) => this.keepOffer({ ...chat, agent, profile, loginId }))
        .finally(() => this.asked.delete(key));
      this.asked.set(key, asked);
    }
    return asked;
  }

  private offerOf = (profile: string, agent: string | undefined): Offer => ({ ...NOTHING, ...this.offers.get()[profile]?.[agent ?? ''] });

  private keepOffer({ agent, profile, loginId, options, commands }: Chat): void {
    const id = agent ?? this.agents.get()[0]?.id;
    if (!id) return;
    // Another account may have other models, and new chats have the main one.
    const main = this.mainOf(id, profile);
    if (main !== undefined && this.logins.of(profile, this.kindOf(id).feature, loginId).id !== main) return;
    const before = this.offerOf(profile, id);
    // One comes after the other.
    const known: Offer = { options: options.length > 0 ? options.map(({ refused: _, ...option }) => ({ ...option })) : before.options, commands: commands.length > 0 ? commands : before.commands };
    const offers = this.offers.get();
    if (JSON.stringify(before) === JSON.stringify(known)) return;
    this.saveOffers({ ...offers, [profile]: { ...offers[profile], [id]: known } });
  }

  private saveOffers(next: Offers): void {
    writeFileSync(`${this.offersFile}.tmp`, JSON.stringify(next));
    renameSync(`${this.offersFile}.tmp`, this.offersFile);
    this.offers.set(next);
  }

  /** Whatever changes the main login of a profile. The next one may offer something else, so it is asked again. */
  private withLogins(change: () => void): void {
    const mains = () => new Map(this.profiles.list.get().flatMap(({ id }) => [...this.points.read(AgentKind).get().keys()].map((agent) => [`${id} ${agent}`, this.mainOf(agent, id)] as const)));
    const before = mains();
    change();
    const now = mains();
    const offers = Object.fromEntries(Object.entries(this.offers.get()).map(([profile, of]) => [profile, Object.fromEntries(Object.entries(of).filter(([agent]) => before.get(`${profile} ${agent}`) === now.get(`${profile} ${agent}`)))]));
    if (JSON.stringify(offers) !== JSON.stringify(this.offers.get())) this.saveOffers(offers);
  }

  /** What is not said comes from the profile, as far as this client may choose it. */
  private create({ profile, folder, folders, title, agent, loginId, wants, from, guestOf, call }: NewChat, client: Client): string {
    if (typeof profile !== 'string') throw new Refused(400, 'Say in which profile');
    const { agent: usual, wants: kept } = this.profiles.get(profile);
    const agents = this.agents.get();
    if (agent !== undefined && !agents.some((a) => a.id === agent)) throw new Refused(404, `There is no agent ${agent}`);
    const id = agent ?? (agents.some((a) => a.id === usual) ? usual : agents[0]?.id);
    const { options } = this.offerOf(profile, id);
    const may = ([option]: [string, string]) => this.mayWant(client, options, option);
    if (!Object.entries(wants ?? {}).every(may)) throw new Refused(403, 'Only the owner chooses that');
    if (loginId !== undefined) {
      if (client.kind !== 'owner') throw new Refused(403, 'Only the owner chooses that');
      if (!this.logins.allOf(profile, this.kindOf(id ?? null).feature).some((l) => l.id === loginId)) throw new Refused(404, 'This profile does not have this login');
    }
    // Whatever a page says about itself: only the owner makes a chat for somebody else.
    const origin = client.kind === 'owner' ? from : client.kind === 'project' && !client.answers ? ({ kind: 'page' } as const) : undefined;
    if (folders !== undefined && client.kind !== 'owner') throw new Refused(403, 'Only the owner chooses that');
    return this.chats.create({ profile, folder, folders: folders && this.othersOf(folder, folders), title, call, guestOf, from: origin, agent: id, loginId: loginId ?? this.mainOf(id, profile), wants: wants ?? Object.fromEntries(Object.entries(kept[id ?? ''] ?? {}).filter(may)) });
  }

  /** Folders beside that of a chat, as they can be used. */
  private othersOf(folder: string, folders: unknown): string[] {
    const all = [...new Set((Array.isArray(folders) ? folders : []).map((f) => path.resolve(String(f).replace(/^~(?=$|[\\/])/, os.homedir()))))].filter((f) => f !== path.resolve(folder));
    if (all.length > 10) throw new Refused(400, 'Ten other folders are the most');
    const gone = all.find((f) => !statSync(f, { throwIfNoEntry: false })?.isDirectory());
    if (gone) throw new Refused(404, `There is no folder ${gone}`);
    return all;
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

  /** The mode decides what an agent may do without asking, so it is for whoever answers it. */
  private mayWant(client: Client, options: Option[], id: string): boolean {
    if (client.kind === 'owner' || (client.kind === 'project' && client.answers)) return true;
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
    this.logins.open();
    this.vaults?.open();
    this.offers.set(this.readOffers());
    this.moves.open();
    this.chats.open();
    this.points.read(AgentKind).subscribe(() => {
      this.adoptLogins();
      void this.lookAtAgents();
    });
    const adopt = () => {
      this.adoptLogins();
      for (const profile of this.profiles.list.get()) this.vaults?.adopt(profile);
    };
    this.profiles.list.subscribe(adopt);
    adopt();
    void this.lookAtAgents();
    // Before the features: whoever has an order of the chats needs those of the hosts, too.
    this.hosts?.open();
    if (this.features.reread()) this.resolved = await this.features.resolve();
    await this.run();
    // Before an agent goes on: it does so with the login it had.
    await this.loginsThere?.settle();
    await this.chats.resume();
    await this.options.agents.keep(this.chats.runs);
    this.relayHere?.open();
    this.devices?.open();
    for (const folder of [this.features.userFolder, this.options.trustProject ? this.features.openProject() : null]) if (folder) this.watch(folder);
    this.followProject();
    // Watching begins a moment after it was asked for, and nobody tells of what changes until then.
    this.secondLook = setTimeout(() => void this.refresh(), 1_000);
  }

  private readonly followed = new Set<string>();
  private projectTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly projectChanged = () => {
    clearTimeout(this.projectTimer);
    this.projectTimer = setTimeout(() => void this.refresh(), 80);
  };
  /** Tools of the project are made anew when its code changes that they use. Each file by itself: all of a project would be too much to watch. */
  private followProject(): void {
    const now = new Set(this.stopped ? [] : this.features.filesOfProject);
    for (const file of this.followed) {
      if (now.has(file)) continue;
      unwatchFile(file, this.projectChanged);
      this.followed.delete(file);
    }
    for (const file of now) {
      if (this.followed.has(file)) continue;
      this.followed.add(file);
      watchFile(file, { interval: 400, persistent: false }, this.projectChanged);
    }
  }

  private watch(folder: string): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.watchers.push(
      watchFolder(folder, () => {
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
    this.leaving.abort();
    const end = Date.now() + ms;
    for (let quiet = 0; quiet < 5 && Date.now() < end; quiet = this.calls.size === 0 ? quiet + 1 : 0) await new Promise((r) => setTimeout(r, 10));
  }

  /** Lets go of everything and leaves the agents alone. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.secondLook);
    closeDialog();
    for (const watcher of this.watchers) watcher.close();
    clearTimeout(this.projectTimer);
    this.followProject();
    this.moves.close();
    this.chats.release();
    this.hosts?.close();
    await this.loader.sync(new Map());
    this.keepAnswers();
    for (const response of this.open) response.end();
    await this.devices?.close();
    this.relayHere?.close();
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
      this.followProject();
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
    const half = (await import(pathToFileURL(file).href)) as { default?: (v: OpenApi | CoreApi) => unknown };
    if (typeof half.default !== 'function') throw new Error('core.ts has no default export');
    await half.default(this.api(id, scope));
  }

  private api(id: string, scope: Scope): OpenApi | CoreApi {
    const { chats } = this;
    const failed = (error: unknown) => scope.stopped || this.trouble(id, error);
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
    const v: CoreApi = {
      id,
      get folder() {
        const folder = path.join(home, 'files', id);
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        return folder;
      },
      add: (point, value, options) => {
        const remove = this.points.add(id, point as Point<any, any>, value, options);
        scope.onStop(remove);
        return remove;
      },
      read: (point) => followed(this.points.read(point as Point<any, any>)),
      state: (name, initial, options) => {
        named('The state', name);
        return followed(this.keep(scope, id, name, null, initial, options));
      },
      stateOf: (name, initial, options) => {
        named('The state', name);
        return this.forProfiles(scope, (profile) => followed(this.keep(scope, id, name, profile, initial, options)));
      },
      settings: (profile) =>
        followed(
          derived(() => {
            // Told of after another version has begun; what that one declares is known before.
            this.infos.get();
            const all = this.resolved.get(id)?.info.settings ?? [];
            return this.profiles.valuesOf(id, profile === undefined ? all.filter((s) => !s.per) : all, profile ?? FIRST);
          }),
        ),
      action: (name, run) => {
        named('The action', name);
        this.offer(scope, `${id}.${name}`, { feature: id, run: run as Action['run'] });
      },
      stream: (name, start) => {
        named('The stream', name);
        const full = `${id}.${name}`;
        if (this.streams.has(full)) throw new Error(`Stream ${full} exists already`);
        this.streams.set(full, { feature: id, start: start as Stream['start'] });
        scope.onStop(() => this.streams.delete(full));
      },
      every: (ms, run) => {
        const timer = setInterval(() => void Promise.resolve().then(run).catch(failed), ms);
        scope.onStop(() => clearInterval(timer));
      },
      onStop: (end) => scope.onStop(end),
      terminals: this.terminals,
      releases: this.options.releases ?? null,
      features: followed(this.infos),
      site: this.options.site ?? null,
      chats: {
        list: followed(derived(() => chats.summaries.get().filter((c) => c.aside === null))),
        asides: followed(derived(() => this.everywhere.get().filter((c) => c.aside !== null))),
        everywhere: followed(derived(() => this.everywhere.get().filter((c) => c.aside === null))),
        read: async (chat) => chats.get(chat),
        has: (chat) => chats.has(chat),
        may: async (client, chat, what) => chats.has(chat) && seesChat(client, chats.get(chat)) && (what === 'read' || mayWrite(client, chats.get(chat))),
        create: async (chat) => this.create(chat, OWNER),
        send: (chat, text) =>
          this.send(chat, text).catch((error: object) => {
            this.thrownAt.set(error, id);
            throw error;
          }),
        stop: async (chat) => chats.stop(chat),
        configure: (chat, option, value) => chats.configure(chat, option, value),
        remove: (chat) => chats.remove(chat),
        bring: async (chat) => {
          this.profiles.get(chat.profile);
          return chats.bring({ ...chat, loginId: this.mainOf(chat.agent, chat.profile) });
        },
      },
      hosts: {
        list: followed(derived(() => (this.hosts?.list.get() ?? []).map(({ id: host, name, note, profiles, state }) => ({ id: host, name, note, profiles, isOnline: state === 'online' })))),
        ask: async (action, args, profile) => (await this.hosts?.askAll(`${id}.${action}`, args, profile)) ?? [],
        tell: async (host, action, args, profile) => {
          if (!this.hosts) throw new Error('There are no hosts here');
          return this.hosts.call(host, `${id}.${action}`, args, profile);
        },
        setup: this.setup,
      },
      offered: (profile, agent) => this.offerOf(profile, agent).options,
      vaults: this.vaults && {
        of: (profile) => this.vaults!.of(profile),
        read: (profile, name) => this.vaults!.read(this.vaults!.of(profile).id, name),
        set: (profile, name, value) => this.vaults!.set(this.vaults!.of(profile).id, name, value),
      },
      profiles: {
        list: followed(this.profiles.list),
        loginOf: (profile, feature, id) => {
          const secrets = this.resolved.get(feature)?.info.settings.filter((s) => s.type === 'secret').map((s) => s.id) ?? [];
          const login = this.loginOf(feature, profile, id ?? undefined);
          return { settings: Object.fromEntries(Object.entries(login.settings).filter(([name]) => !secrets.includes(name))), get folder() { return login.folder; } };
        },
      },
    };
    return this.resolved.get(id)?.built?.internal?.includes('core') ? v : openly(v);
  }

  /** A state of a feature: on the disk, and for the windows. */
  private keep<T>(scope: Scope, feature: string, name: string, profile: string | null, initial: T, { view = (value) => value, steps = [], isInside }: StateOptions<T> = {}): Cell<T> {
    const folder = profile === null ? ['features', feature] : ['profiles', profile, 'features', feature];
    const file = path.join(this.options.home, 'data', ...folder, `${name}.json`);
    const state = cell<T>(readData(file, initial, steps, (text) => this.troubles.set(feature, text)));
    scope.onStop(state.subscribe(() => writeData(file, state.get(), steps)));
    if (!isInside) this.share(scope, `${feature}.${name}${profile === null ? '' : `@${profile}`}`, { cell: state, feature, view, ...(profile !== null && { profile }) });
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
      own('base.agents', derived(() => this.agents.get().map((a): AgentInfo => ({ ...a, ...this.offerOf(profile, a.id) }))), (all) => all);
      // Of a secret, only whether there is one.
      const settings = derived(() =>
        Object.fromEntries(
          this.infos.get().map(({ id, settings: all }) => [
            id,
            Object.fromEntries(Object.entries(this.profiles.valuesOf(id, all, profile)).map(([name, value]) => [name, all.find((s) => s.id === name)!.type === 'secret' ? value !== '' : value])),
          ]),
        ),
      );
      own('base.settings', settings, (all: Record<string, Settings>, client) => Object.fromEntries(Object.entries(all).filter(([id]) => this.mayUse(client, id))));
    });
    // Where a host has a folder of the same name, it is another one: nobody but the window of the owner sees those chats.
    share('base.chats', this.everywhere, (all: ChatSummary[], client) =>
      all.filter((c) => (hostOf(c.id) === null || isWindow(client)) && seesChat(client, c)),
    );
    const readOnly = () => new Refused(403, 'This is a chat of the owner. Here it can only be read');
    const chat = <A extends { chat: string }>(name: string, run: (args: A, client: Client, call?: string) => unknown) =>
      this.offer(null, `chats.${name}`, {
        feature: null,
        run: (args: A, client, _, call) => {
          if (!this.chats.has(args.chat) || !seesChat(client, this.chats.get(args.chat))) throw new Refused(404, 'There is no such chat');
          if (!mayWrite(client, this.chats.get(args.chat))) throw readOnly();
          return run(args, client, call);
        },
      });
    chat<{ chat: string; text: string; chips?: unknown }>('send', async ({ chat, text, chips }, client, call) => {
      if (client.kind === 'project' && !(await this.chats.makeRoom(chat, MOST_AGENTS_OF_PAGES))) throw new Refused(429, `${MOST_AGENTS_OF_PAGES} agents are at work already. Wait for one, or stop it`);
      return this.send(chat, String(text), readChips(chips, (at) => seesFolder(client, path.resolve(this.chats.get(chat).folder, at))), call, client.kind === 'owner');
    });
    chat('stop', ({ chat }) => this.chats.stop(chat));
    chat('offer', ({ chat }) => this.moves.offer(chat));
    chat('keep', ({ chat }) => this.moves.keep(chat));
    this.offer(null, 'chats.receive', {
      feature: null,
      run: ({ link }: { link: string }, client, profile) => this.moves.take(String(link), this.settle(client, profile)),
    });
    share('base.offered', derived(() => Object.keys(this.moves.offered.get())), (all: string[], client) => all.filter((id) => this.chats.has(id) && seesChat(client, this.chats.get(id))));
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
    chat<{ chat: string; agent: string }>('change-agent', ({ chat, agent }) => {
      const { value } = this.kindOf(agent);
      if (this.chats.get(chat).from && !value.careful) throw new Refused(403, `${value.title} cannot be told to ask before it does something, so a page cannot use it`);
      return this.chats.changeAgent(chat, agent, this.mainOf(agent, this.chats.get(chat).profile));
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
        // A page may begin chats with it, and nothing is said here.
        if (client.kind !== 'owner' && !this.kindOf(agent).value.careful) throw new Refused(403, 'Not for a page');
        return this.askAgent(agent, profile);
      },
    });
    /** Whoever installs an agent looks again. It says nothing that is not in the list anyway. */
    this.offer(null, 'base.look', { feature: null, run: () => this.lookAtAgents() });
    this.offer(null, 'agents.account', {
      feature: null,
      run: ({ agent, login }: { agent: string; login?: string }, client, profile) => {
        // A page whose scripts may use the agent anyway hears whether, and not who.
        const isTrusted = client.kind === 'project' && client.answers === true;
        if (client.kind !== 'owner' && !isTrusted) throw new Refused(403, 'Only in the window of the owner');
        const { feature, value } = this.kindOf(agent);
        // One that fails or is late does not know, such as while the folder of the login is not chosen.
        const account = within(10_000, Promise.resolve().then(() => value.account?.(this.loginOf(feature, profile, isTrusted ? undefined : login)))).catch(() => null);
        return isTrusted ? account.then((known) => known && { signedIn: known.signedIn }) : account;
      },
    });
    /** What a desktop may know and choose about logins here: this one thing, and only for the profiles that it has brought along. */
    const login = <A extends { agent: string }>(name: string, takes: string[], run: (logins: LoginsThere, args: A, profile: string) => unknown) =>
      this.offer(null, name, {
        feature: null,
        run: (args: A, client, profile) => {
          if (!this.loginsThere || client.kind !== 'owner' || !client.device) throw new Refused(403, 'Only for a server, from the desktop of its owner');
          if (!this.brought.get(client.device)?.has(profile)) throw new Refused(403, 'This server does not belong to that profile');
          if (Object.keys(args).some((key) => !takes.includes(key))) throw new Refused(400, 'Nothing else can be set from another computer');
          return run(this.loginsThere, args, profile);
        },
      });
    const inUse = () => new Set([...[...this.brought.values()].flatMap((ids) => [...ids]), ...this.chats.summaries.get().map((c) => c.profile)]);
    login<{ agent: string }>('agents.login', ['agent'], (logins, { agent }, profile) => logins.look(this.kindOf(agent), profile, inUse()));
    login<{ agent: string; login: LoginChoice }>('agents.use-login', ['agent', 'login'], async (logins, { agent, login: choice }, profile) => {
      if (!CHOICES.includes(choice)) throw new Refused(400, 'There is no such login');
      const kind = this.kindOf(agent);
      this.withLogins(() => logins.choose(kind, profile, choice));
      return logins.look(kind, profile, inUse());
    });
    this.offer(null, 'chats.create', {
      feature: null,
      run: ({ guestOf: _, ...chat }: Omit<NewChat, 'profile'>, client, profile, call) => {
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
    chat<{ chat: string; sure?: boolean }>('remove', async ({ chat, sure }) => {
      const { verdict, reasons } = await this.points.read(CanRemoveChat).get()(summaryOf(this.chats.get(chat)));
      if (verdict === 'allow' || (verdict === 'ask' && sure)) {
        this.moves.keep(chat);
        await this.chats.remove(chat);
      }
      return { removed: !this.chats.has(chat), verdict, reasons };
    });
    owner<{ chat: string; folders: string[] }>('chats.work', ({ chat, folders }) => this.chats.work(chat, this.othersOf(this.chats.get(chat).folder, folders)));
    owner<{ chat: string }>('chats.trust', ({ chat }) => this.chats.trust(chat));
    this.offer(null, 'chats.restore', {
      feature: null,
      run: ({ chat }: { chat: string }, client) => {
        const was = this.chats.removed(chat);
        if (client.kind !== 'owner' && !(was && seesChat(client, was) && mayWrite(client, was))) throw new Refused(404, 'This chat cannot be brought back');
        this.chats.restore(chat);
      },
    });
    chat<{ chat: string; message?: string; aside?: boolean }>('fork', ({ chat, message, aside }, _, call) => this.chats.fork(chat, { message, aside: aside === true }, call));
    chat<{ chat: string; message: string }>('back', ({ chat, message }) => this.chats.back(chat, message));
    chat('forth', ({ chat }) => this.chats.forth(chat));
    chat('own', ({ chat }) => this.chats.own(chat));
    chat<{ chat: string; on: boolean }>('archive', ({ chat, on }) => this.chats.archive(chat, on === true));
    chat<{ chat: string; title: string }>('rename', ({ chat, title }) => this.chats.rename(chat, String(title).slice(0, 200)));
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
    /** They run without a question here, and git or `removed` knows what was before. So this harms nothing that the page could not. */
    const inProject = <A>(name: string, run: (args: A) => unknown) =>
      this.offer(null, `project.${name}`, {
        feature: null,
        run: async (args: A, client) => {
          const { project, trustProject } = this.options;
          if (!trustProject || !project || !seesFolder(client, project)) throw new Refused(403, 'Only in the dev server of the project');
          const done = await run(args);
          await this.refresh();
          return done;
        },
      });
    inProject<{ id: string; at: Place }>('place', ({ id, at }) => this.features.place(id, at));
    inProject<{ id: string }>('remove', ({ id }) => this.features.putAside(id));
    inProject<{ name: string }>('restore', ({ name }) => this.features.bringBack(name));
    owner<{ at?: string }>('folders.pick', ({ at }) => pickFolder(at));
    owner<Parameters<Profiles['add']>[0]>('profiles.add', (profile) => this.profiles.add(profile));
    owner<{ id: string; sure?: boolean }>('profiles.remove', async ({ id, sure }) => {
      const { name } = this.profiles.get(id);
      if (id === FIRST) throw new Refused(400, 'The first profile stays');
      this.chats.settle();
      const chats = this.chats.summaries.get().filter((c) => c.profile === id);
      const said = await Promise.all(chats.map((c) => this.points.read(CanRemoveChat).get()(c)));
      const denied = said.flatMap((s, i) => (s.verdict === 'deny' ? [`${chats[i]!.title}: ${s.reasons.join(' ')}`] : []));
      if (denied.length > 0) return { removed: false, reasons: ['Something in it has to be finished first.', ...denied], denied: true };
      const goes = [chats.length === 1 ? '1 chat' : chats.length > 1 ? `${chats.length} chats` : null, 'its settings'].filter(Boolean).join(' and ');
      if (!sure) return { removed: false, reasons: [`${name} is removed with ${goes}. This cannot be undone. Its logins and its vault stay.`] };
      for (const { id: chat } of chats) {
        // A question on the side has gone with its chat.
        if (!this.chats.has(chat)) continue;
        this.moves.keep(chat);
        await this.chats.remove(chat);
      }
      await this.terminals.closeAll(id);
      await this.hosts?.leave(id);
      this.profiles.remove(id, this.logins.isKept);
      this.logins.leave(id);
      this.vaults?.leave(id);
      return { removed: true, reasons: [] };
    });
    owner<{ id: string } & Parameters<Profiles['change']>[1]>('profiles.change', ({ id, ...change }) => this.profiles.change(id, change));
    this.share(null, 'base.logins', {
      cell: derived(() => {
        const { logins, uses } = this.logins.state.get();
        return { logins: logins.map(({ at, ...login }) => ({ ...login, folder: login.kind === 'folder' ? at : null })), uses };
      }) as Cell<any>,
      feature: null, onlyWindow: true, view: (value) => value,
    });
    owner<{ feature: string; name: string; folder?: string }>('base.logins.add', ({ feature, name, folder }) => {
      if (!this.hasLogins(feature)) throw new Refused(400, 'This agent cannot keep logins apart');
      return this.logins.add({ feature, name, folder });
    });
    owner<{ id: string; name: string }>('base.logins.rename', ({ id, name }) => this.logins.rename(id, name));
    owner<{ id: string; profile: string; as: 'main' | 'more' | null }>('base.logins.use', ({ id, profile, as }) => this.withLogins(() => this.logins.use(profile, id, as)));
    owner<{ id: string; sure?: boolean }>('base.logins.remove', ({ id, sure }) => {
      const { name, kind, feature } = this.logins.get(id);
      if (kind === 'computer') throw new Refused(400, 'The login of this computer is always there');
      const users = this.logins.usersOf(id).map((profile) => this.profiles.get(profile));
      const denied = users.filter((p) => this.logins.allOf(p.id, feature).length === 1).map((p) => `${p.name} has no other login for this agent. Give it another one first.`);
      const isBusy = this.chats.summaries.get().some((c) => ['working', 'asks'].includes(c.status) && this.chats.get(c.id).loginId === id);
      if (isBusy) denied.push('An agent works with it. Stop it first.');
      if (denied.length > 0) return { removed: false, reasons: denied, denied: true };
      const goes = kind === 'own' ? 'is removed with its settings and the sessions in it. This cannot be undone.' : 'is taken out of Vibeness. Its folder stays as it is.';
      const goOn = users.length > 0 ? `Its chats go on with the usual login of ${users.map((p) => p.name).join(' and ')}, and the agent is told the end of what was said.` : '';
      const next = users.filter((p) => this.logins.mainOf(p.id, feature) === id).map((p) => `New chats in ${p.name} use “${this.logins.allOf(p.id, feature).find((l) => l.id !== id)!.name}” then.`);
      if (!sure) return { removed: false, reasons: [`“${name}” ${goes}`, goOn, ...next].filter(Boolean) };
      this.withLogins(() => this.logins.remove(id));
      return { removed: true, reasons: [] };
    });
    if (this.vaults) this.ofVaults(this.vaults, owner);
    // The profile is that of the window, like everything else a window sets.
    owner<{ feature: string; name: string; value: unknown }>('settings.set', ({ feature, name, value }, profile) => this.set(profile, feature, name, value, true));
    owner<{ id: string }>('features.adds', ({ id }) => this.points.of(id));
    owner('core.restart', () => this.change(this.options.release));
    owner<{ folder: string }>('release.use', ({ folder }) => this.change(folder));
    const { relay, hosts, devices } = this;
    if (relay) {
      this.share(null, 'base.relay', { cell: relay.state as Cell<any>, feature: null, onlyWindow: true, view: (value) => value });
      owner<{ link: string }>('relay.set', ({ link }) => relay.set(String(link)));
      owner('relay.remove', () => relay.remove());
      owner('relay.link', () => relay.link());
      owner('relay.state', () => relay.state.get());
      owner<Pick<CloudflareOptions, 'token' | 'account'> & { replace?: boolean }>('relay.cloudflare', ({ token, account, replace }) =>
        relay.onCloudflare({ token: String(token).trim(), account, replace: replace === true, code: readFileSync(path.join(this.options.release, 'relay', 'worker.js'), 'utf8') }));
      const { relayHere } = this;
      if (relayHere) {
        owner<{ url: string }>('relay.here', async ({ url }) => {
          const link = relayHere.set(String(url));
          await relay.set(link);
          return link;
        });
        owner('relay.nothere', () => relayHere.remove());
      }
    }
    if (hosts) {
      this.share(null, 'base.hosts', { cell: hosts.list as Cell<any>, feature: null, onlyWindow: true, view: (value) => value });
      owner<{ link: string; name?: string }>('hosts.add', ({ link, name }, profile) => hosts.add(String(link), profile, name));
      owner<{ id: string; name: string }>('hosts.rename', ({ id, name }) => hosts.rename(id, name));
      owner<{ id: string; note: string }>('hosts.note', ({ id, note }) => hosts.describe(id, String(note)));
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

  // ── Vaults ──

  private ofVaults(vaults: Vaults, owner: <A>(name: string, run: (args: A) => unknown) => void): void {
    this.share(null, 'base.vaults', { cell: vaults.state as Cell<any>, feature: null, onlyWindow: true, view: (value) => value });
    owner<{ name: string }>('base.vaults.add', ({ name }) => vaults.add(name));
    owner<{ id: string; name: string }>('base.vaults.rename', ({ id, name }) => vaults.rename(id, name));
    owner<{ id: string; profile: string }>('base.vaults.use', ({ id, profile }) => vaults.use(profile, id));
    owner<{ id: string }>('base.vaults.remove', ({ id }) => vaults.remove(id));
    owner<{ id: string; name: string; value: string }>('base.vaults.set', ({ id, name, value }) => vaults.set(id, name, value));
    owner<{ id: string; name: string }>('base.vaults.forget', ({ id, name }) => vaults.forget(id, name));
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
  private openDevice({ id }: Device, say: (value: unknown, options?: SayOptions) => void): ReturnType<Host['open']> {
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
      // A long journal must not hold up the rest.
      const line = lineOf(`part ${part}`);
      end = await stream.start(args ?? {}, (data) => void (over || say({ part, data }, { line })), client, this.profiles.get(profile).id);
      if (over) end();
    };
    const file = async ({ chat, id: name }: { chat: string; id: string }) => {
      const found = this.chats.has(chat) ? this.chats.file(chat, String(name)) : null;
      if (!found) throw new Refused(404, 'There is no such file');
      return found;
    };
    const answer = (call: number, work: Promise<unknown>) => void work.then((ok) => say({ id: call, ok }), (error) => say({ id: call, error: error instanceof Error ? error.message : String(error) }));
    return {
      hear: (value) => {
        // It asks the next core, and that one answers.
        if (this.stopped) return;
        if (value?.begin && !stop) {
          for (const profile of value.begin) this.profiles.join(profile);
          this.brought.set(id, new Set((value.begin as Profile[]).map((p) => p.id)));
          stop = this.tellStates(client, (m) => say(m.type === 'state' ? { state: m.name, value: m.value } : { gone: m.name }));
          say({ ready: true });
        } else if (value?.ping !== undefined) say({ pong: value.ping });
        else if (value?.leave) {
          this.brought.delete(id);
          this.devices!.revoke(id);
        }
        else if (value?.follow !== undefined) void follow(value.follow, value.name, value.args, value.profile).catch((error) => console.error('For a device:', error));
        else if (value?.unfollow !== undefined) {
          parts.get(value.unfollow)?.();
          parts.delete(value.unfollow);
        } else if (value?.file) void file(value.file).then(({ type, bytes }) => say({ id: value.id, ok: { type } }, { data: bytes, line: lineOf(`file ${value.id}`) }), (error: Error) => say({ id: value.id, error: error.message }));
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
    if (this.devices && !this.stopped) this.devices.takeSocket(socket, origin);
    else socket.close();
  }

  private change(folder: string): void {
    if (!this.options.useRelease) throw new Refused(400, 'This core has no program that could change it');
    // The answer leaves first: this core will be gone.
    setTimeout(() => void this.options.useRelease!(folder), 20);
  }

  /** Features may add to a message. One that is late or fails adds nothing. */
  async send(id: string, text: string, chips?: NewChip[], call?: string, isTyped = false): Promise<string> {
    const chat = this.chats.get(id);
    // Its agent would work somewhere else.
    if (!existsSync(chat.folder)) throw new Refused(410, 'The folder of this chat is gone, so it can only be read');
    const found = await Promise.all(
      this.points.read(PromptContext).get().map(async ({ feature, value }) => {
        const said = await within(1_000, Promise.resolve().then(() => value(chat, text, { isTyped, files: (chips ?? []).flatMap((c) => (c.kind === 'file' ? [String(c.name)] : [])) }))).catch(() => null);
        return said ? [{ feature, text: said }] : [];
      }),
    );
    return this.chats.send(id, text, found.flat(), chips, call);
  }

  // ── Connections ──

  /** A key for somebody other than the owner. `token`: the one that they had from the core before. */
  admit(client: Client, token = randomBytes(24).toString('hex')): string {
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
    const { origin, 'sec-fetch-site': site } = req.headers;
    // Also another page of this computer: it may be the site of another project.
    if (site === 'cross-site' || site === 'same-site' || (origin && (!URL.canParse(String(origin)) || new URL(String(origin)).host !== req.headers.host))) throw new Refused(403, 'Not from this website');
    return client;
  }

  /** Null for the owner, who has them all. */
  private profileOf(client: Client): string | null {
    return client.kind === 'owner' ? null : (client.profile ?? FIRST);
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
      if (this.options.serve && at === '/proof') {
        // For the commands in the terminal, before they say who they are (`program/serve.ts`).
        const nonce = url.searchParams.get('nonce') ?? '';
        if (!/^[0-9a-f]{48}$/.test(nonce)) return false;
        res.writeHead(200, { 'content-type': 'text/plain' }).end(createHmac('sha256', this.options.token).update(`vibeness server ${nonce}`).digest('hex'));
        return true;
      }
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
          if (this.options.serve && !/^(devices|relay)\./.test(asked.action ?? '')) throw new Refused(404, 'This is a server. Pair a desktop with it');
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
      if (event.type === 'out') return [{ ...event, line: undefined }];
      if (event.type === 'created' && client.kind !== 'owner') return [{ ...event, login: undefined }];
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
        if (method === 'initialize')
      return answer({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'vibeness', version: this.options.version } });
    if (method === 'tools/list')
      return answer({ tools: [...(await this.toolsOf(chat))].map(([name, { feature, value }]) => ({ name, description: value.describe ? this.hear(feature, () => value.describe!(chat), value.description) : value.description, inputSchema: { type: 'object', properties: value.input, ...(value.required && { required: value.required }) } })) });
    if (method === 'tools/call') {
      const closed = new AbortController();
      res.once('close', () => closed.abort());
      try {
        const tool = (await this.toolsOf(chat, String(params?.name))).get(params?.name);
        if (!tool) throw new Error(`There is no tool ${params?.name}`);
        const result = await tool.value.run(params.arguments ?? {}, chat, AbortSignal.any([closed.signal, this.leaving.signal]));
        const parts = (result as Partial<ToolContent> | null | undefined)?.mcp;
        return answer({ content: Array.isArray(parts) ? parts : [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result ?? 'Done') }] });
      } catch (error) {
        return answer({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] });
      }
    }
    return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Not supported' } });
  }
}

/** What an agent's feature says of it. One that never answers must not keep a chat waiting for ever. */
const answered = <T>(title: string, question: () => T | Promise<T>): Promise<T> =>
  within(ANSWER_WITHIN_MS, Promise.resolve().then(question)).catch((error: unknown) => {
    throw error instanceof Late ? new Error(`${title}: its feature did not answer for ${ANSWER_WITHIN_MS / 1000} s`) : error;
  });
const ANSWER_WITHIN_MS = 10_000;

/** So long a name may be for every agent, together with what they put in front of it. */
const LONGEST_NAME = 46;
/** As agents know a tool. Ids have no `_`, so no two tools get the same name. */
function toolName(key: string): string {
  const name = key.replace('.', '_');
  return name.length <= LONGEST_NAME ? name : `${name.slice(0, LONGEST_NAME - 9)}_${hashOf(name).slice(0, 8)}`;
}

const isSameFolder = (a: string | null, b: string | null): boolean => {
  const real = (at: string) => (existsSync(at) ? realpathSync(at) : path.resolve(at));
  return a === b || (a !== null && b !== null && real(a) === real(b));
};

/** A login whose folder is not chosen yet is not the one. */
const attempt = (question: () => boolean): boolean => {
  try {
    return question();
  } catch {
    return false;
  }
};

/** The owner at this computer, and not one of their others. */
const isWindow = (client: Client): boolean => client.kind === 'owner' && client.device === undefined;

/** As the host calls it. */
const withoutHost = (name: string, args: unknown): unknown => (name.startsWith('chats.') && typeof (args as any)?.chat === 'string' ? { ...(args as object), chat: idThere((args as any).chat) } : args);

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

/** A message with many pictures. */
const MOST_BYTES = 200 * 1024 * 1024;
/** Each is a process, and a script could begin any number of chats. */
const MOST_AGENTS_OF_PAGES = 12;

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MOST_BYTES) throw new Refused(413, 'This is too much at once');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function json(res: ServerResponse, status: number, value: unknown): true {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
  return true;
}

/** Of two plain objects, one within the other. Where both say something, the second counts. */
function merged(one: object, two: object): Record<string, unknown> {
  const isPlain = (v: unknown): v is object => typeof v === 'object' && v !== null && !Array.isArray(v);
  const all: Record<string, unknown> = { ...one };
  for (const [key, value] of Object.entries(two)) all[key] = isPlain(all[key]) && isPlain(value) ? merged(all[key], value) : value;
  return all;
}
