/**
 * `@vibeness/sdk/internal`: what only the features of Vibeness itself need. It changes with every release, and the hub takes no
 * feature that uses it. Everything of the public one is here, too, and knows more of what it hands out.
 */
import os from 'node:os';
import path from 'node:path';
import type { BroughtChat } from '../base/bring.ts';
import type { Chat, ChatSummary, Option, Origin } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import type { FeatureInfo } from '../base/features.ts';
import type { Profile } from '../base/profiles.ts';
import type { Terminals } from '../base/terminals.ts';
import type { VaultInfo } from '../base/vaults.ts';
import type { AgentThere, Seen, ServerSetup } from '../hosts/setup.ts';
import { asRoot, FINDS, quoted, readTarget, ssh, type Target } from '../hosts/ssh.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import { point as made, type Entry, type Opinion, type Point, type Verdict } from '../kernel/point.ts';
import type { Offer, Releases } from '../program/messages.ts';
import type { ModelFacts, Offered } from './facts.ts';
import * as open from './core.ts';

export { ENDED_WITH_US } from '../base/chat.ts';
export * from './core.ts';
export { inWords, type ModelFacts, type Offered } from './facts.ts';
export { modelsOf, usualOf } from './models.ts';
export { AWAY, hostOf, idAt, idThere } from '../hosts/ids.ts';
export { EMPTY as NO_CHAT, replay, statusOf, wordsOf } from '../base/chat.ts';
export { keptFor } from '../kernel/fresh.ts';
export { talkTo } from '../platform/talk.ts';
export { Turns } from '../base/bring.ts';
export type { BroughtChat, BroughtSubagent, BroughtTurn } from '../base/bring.ts';
export type { Chat, ChatSummary, JournalLine, Part } from '../base/chat.ts';
export type { NewChip } from '../base/chats.ts';
export const point = made;
export type { Entry, Opinion, Point, Verdict };
export { asRoot, FINDS, quoted, readTarget, ssh };
export type { AgentThere, Client, FeatureInfo, Offer, Profile, Releases, Seen, Target };

export interface StateOptions<T> extends Omit<open.StateOptions<T>, 'view'> {
  view?(value: T, client: Client): T;
  /** Only for the half in the core: no window and no other computer hears of it. */
  isInside?: true;
}

export interface CoreApi extends Omit<open.CoreApi, 'chats' | 'profiles' | 'action' | 'stream' | 'state' | 'stateOf'> {
  state<T>(name: string, initial: T, options?: StateOptions<T>): Cell<T>;
  stateOf<T>(name: string, initial: T, options?: StateOptions<T>): (profile: string) => Cell<T>;
  action<A, R>(name: string, run: (args: A, client: Client, profile: string) => R): void;
  stream<A, T>(name: string, start: (args: A, send: (data: T) => void, client: Client, profile: string) => open.MaybePromise<() => void>): void;
  /** Shells of the user. They stay while the core changes, so remember their ids. */
  terminals: Pick<Terminals, 'open' | 'has' | 'write' | 'resize' | 'close' | 'follow'>;
  /** Null without a program, as in a dev server. The program checks who has signed a release; nobody else needs to. */
  releases: {
    known(): Promise<Releases>;
    /** What the first line of a release says. Fails when it was not signed by Vibeness. */
    look(head: string): Promise<Offer>;
    /** Puts the release in this file into the home and says its version. Only one that is newer than what runs. */
    install(file: string): Promise<string>;
    /** Changes the core, and this feature ends with it. Fails if the core stays. */
    use(version: string): Promise<void>;
    /** The application of the release with this first line, from an archive. It takes its place when Vibeness ends. Only when the offer has one. */
    installApplication(head: string, file: string): Promise<void>;
    /** Vibeness ends, and the application that waits is opened. */
    restart(): Promise<void>;
  } | null;
  /** All there are, and what is wrong with them. */
  features: Readable<FeatureInfo[]>;
  /** Null without a dev server around, as in the desktop. */
  site: Site | null;
  chats: Omit<open.CoreApi['chats'], 'list' | 'read' | 'create' | 'may'> & {
    list: Readable<ChatSummary[]>;
    /** Without a question: only for what the feature has made itself. */
    remove(id: string): Promise<void>;
    /** Questions beside a chat, of the user and of its agent. Those on remote hosts, too, with the host in front of their ids. */
    asides: Readable<ChatSummary[]>;
    has(id: string): boolean;
    read(id: string): Promise<Chat>;
    may(client: Client, id: string, what: 'read' | 'write'): Promise<boolean>;
    /** Also those of the remote hosts, with the host in front of their ids. Nothing else here knows them. */
    everywhere: Readable<ChatSummary[]>;
    /** Chooses for a chat, such as another model. */
    configure(id: string, option: string, value: string): void;
    /** `from`: it is for somebody else, and its agent is limited. */
    create(chat: Parameters<open.CoreApi['chats']['create']>[0] & { from?: Origin; /** It answers the agent of this chat, and is in no list. */ guestOf?: string }): Promise<string>;
    /**
     * A chat that was held elsewhere, with everything that was said and when. It goes on with its session if the agent still has
     * it. The same key gives the same chat again. Throws, and changes nothing, if it makes no sense or was removed here.
     */
    bring(chat: BroughtChat): Promise<string>;
  };
  /** For a feature with `"hosts": "both"`. */
  hosts: {
    /** The other computers of the user. */
    list: Readable<Array<{ id: string; name: string; note: string; profiles: string[]; isOnline: boolean }>>;
    /** Asks this feature on every remote host that is there. Whatever they say is of another computer: look at it before you use it. */
    ask(action: string, args: unknown, profile: string): Promise<Array<{ host: string; value: unknown }>>;
    /** Asks this feature on one of them, and fails if it does. The same holds for what it says. */
    tell(host: string, action: string, args: unknown, profile: string): Promise<unknown>;
    /** Makes a server of the user one of them, over SSH. Null where there are none, as on a server itself. */
    setup: Pick<ServerSetup, 'look' | 'install' | 'connect' | 'makeRelay' | 'hasRelay'> | null;
  };
  /** The secrets of the user, see docs/ENTITIES.md. Null on a server: they stay at the computer of the user. A value is for where the user has allowed it, and for nobody else. */
  vaults: {
    of(profile: string): VaultInfo;
    read(profile: string, name: string): Promise<string>;
    set(profile: string, name: string, value: string): Promise<void>;
  } | null;
  /** What can be chosen of an agent in a profile, as it has said the last time. Nothing if it was never used there. */
  offered(profile: string, agent: string): Option[];
  profiles: {
    list: Readable<Profile[]>;
    /** What a feature with an agent is asked with (`AgentKind`), without secrets. `id`: the login of a chat (`loginId`), and not the main one. */
    loginOf(profile: string, feature: string, id?: string | null): open.LoginOf;
  };
}

/** What a feature gets that imports this file. */
export const feature = (start: (v: CoreApi) => unknown) => start;

/** The tools of features, for one agent process. */
export interface McpServer {
  type: 'http';
  name: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
}

/** What only the dev server knows that the core runs in. */
export interface Site {
  /** The line of the project that a stack from the browser leads to. */
  locate(stack: string): Promise<{ file: string; line?: number } | null>;
  /**
   * Resolves when no file has changed for a moment. `since`: the first change since somebody has asked before. `trouble`: what
   * else did not go well, such as a server that did not start again.
   */
  settled(): Promise<{ since: number; trouble: string | null }>;
}

/** A conversation that the program of an agent has kept. */
export interface KeptSession {
  id: string;
  title: string;
  folder: string;
  at: number;
}

export interface AgentKind extends open.AgentKind {
  /**
   * For one that keeps the login and the sessions in a folder: where that is in a profile, and what makes the agent use another
   * one. A chat that is moved to another core goes on with the login it had.
   */
  login?: { folder(profile: open.LoginOf): string; env(folder: string): Record<string, string | null> };
  /** What was said to its own program, without Vibeness. */
  sessions?: {
    /** In any order. */
    list(profile: open.LoginOf): Promise<KeptSession[]>;
    read(profile: open.LoginOf, id: string): Promise<Pick<BroughtChat, 'folder' | 'title' | 'at' | 'turns'> | null>;
  };
  /**
   * What is left of the plan of whoever is signed in, in a few words of its own, for other agents that have work to give. Asking must cost
   * nothing. The user sees it as the feature draws it (`AgentUsage`).
   */
  usage?(profile: open.LoginOf): Promise<string | null>;
  /**
   * What else goes along as `_meta` of ACP when a session is opened. `isWatched`: it is a chat of the user, and not one of a page, of another agent or
   * on the side.
   */
  meta?(profile: open.LoginOf, chat: { isWatched: boolean }): object;
  /** The name of the tool, if this call is for one of Vibeness. By what the agent itself says, and not the model. */
  toolOf?(toolCall: Record<string, any>): string | null;
}

export interface AgentTool extends Omit<open.AgentTool, 'offered' | 'run'> {
  /**
   * It harms nothing, so the user need not be asked. That counts only in features as they came with Vibeness: one that
   * the user or an agent has written may have changed since the user looked at it.
   */
  free?: boolean;
  offered?(chat: Chat): open.MaybePromise<boolean>;
  /** In place of `description`, for what is different from chat to chat. Asked right after `offered`. */
  describe?(chat: Chat): string;
  /** `gone`: nobody hears the answer any more, or this core is about to go and should not be kept waiting. */
  run(args: any, chat: Chat, gone: AbortSignal): unknown;
}

/** The same place, with other words for what is put there or comes from there. */
const known = <V, R>(point: open.Point<any, any>): Point<V, R> => point as Point<V, R>;
type MapOf<V> = Map<string, Entry<V>>;
export const AgentKind = known<AgentKind, MapOf<AgentKind>>(open.AgentKind);
export const AgentTool = known<AgentTool, MapOf<AgentTool>>(open.AgentTool);
type Context = (chat: Chat, message: string, info: open.PromptInfo) => open.MaybePromise<string | null | undefined>;
export const PromptContext = known<Context, Array<Entry<Context>>>(open.PromptContext);
type About = (chat: ChatSummary) => Opinion | Promise<Opinion>;
export const CanRemoveChat = known<About, (chat: ChatSummary) => Promise<Verdict>>(open.CanRemoveChat);

/** What is known of models, in the order of the question. Null for one that nobody knows. */
export const FactsOfModels = made.one<(models: Offered[]) => Promise<Array<ModelFacts | null>>>('models.facts');

type Source = (query: string, profile: string) => open.MaybePromise<open.Found[]>;

/**
 * For agents that keep their login in a folder named by a variable, with the settings `login` (`computer`, `own` or
 * `folder`) and `path`. The login of the computer is the variable as it is, and not the path of the usual folder:
 * Claude Code looks for its login elsewhere as soon as the variable is set.
 */
export function loginIn(variable: string, usual: string, keys: string[]) {
  const home = path.join(os.homedir(), usual);
  const use = (at: string) => ({ ...Object.fromEntries(keys.map((key) => [key, null])), [variable]: at === home ? null : at });
  const env = (profile: open.LoginOf): Record<string, string | null> => {
    const { settings } = profile;
    if (settings.login === 'computer') return {};
    if (settings.login === 'folder' && !settings.path) throw new Error('The folder of the login is not chosen yet');
    return use(settings.login === 'own' ? profile.folder : String(settings.path));
  };
  const folder = (profile: open.LoginOf): string => {
    const own = env(profile)[variable];
    return own ?? (own === undefined ? process.env[variable] : undefined) ?? home;
  };
  return { env, login: { folder, env: use } };
}
export const SearchSource = known<Source, Array<Entry<Source>>>(open.SearchSource);
