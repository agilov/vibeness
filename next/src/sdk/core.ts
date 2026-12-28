/** What the core half of a feature may import. Built into every feature, so it must hold no state. */
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { BroughtChat } from '../base/bring.ts';
import type { Chat, ChatSummary, JournalLine, Origin } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import type { FeatureInfo } from '../base/features.ts';
import type { Profile, Settings } from '../base/profiles.ts';
import type { Terminals } from '../base/terminals.ts';
import type { Seen, ServerSetup } from '../hosts/setup.ts';
import { asRoot, quoted, readTarget, ssh, type Target } from '../hosts/ssh.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import type { Offer, Releases } from '../program/messages.ts';
import { point, type AddOptions, type Point } from '../kernel/point.ts';

export { idAt } from '../hosts/ids.ts';
export { CHIP, EMPTY as NO_CHAT, replay, statusOf, wordsOf } from '../base/chat.ts';
export { Turns } from '../base/bring.ts';
export type { BroughtChat, BroughtSubagent, BroughtTurn } from '../base/bring.ts';
export type { Part } from '../base/chat.ts';
export type { NewChip } from '../base/chats.ts';
export { asRoot, point, quoted, readTarget, ssh };
export type { Seen, Target };
export type { AddOptions, Cell, Chat, ChatSummary, Client, FeatureInfo, JournalLine, Offer, Point, Profile, Readable, Releases, Settings };

export interface StateOptions<T> {
  /** What a client other than the owner gets to see. */
  view?(value: T, client: Client): T;
  /**
   * When what is kept takes another shape, add a step that makes the new one of the old one, and never change or remove
   * a step. The number of steps is the format. Before a step a copy is made, for a user who goes back.
   */
  steps?: Array<(old: any) => unknown>;
}

export interface CoreApi {
  /** The id of the feature. */
  readonly id: string;
  /** It goes with the feature, or earlier with what is returned. */
  add<V, R>(point: Point<V, R>, value: V, options?: AddOptions): () => void;
  read<V, R>(point: Point<V, R>): Readable<R>;
  /** State that belongs to this feature: kept on the disk, followed by its half in the window as `live(name)`. */
  state<T>(name: string, initial: T, options?: StateOptions<T>): Cell<T>;
  /** The same for each profile. The window gets that of its own profile, also as `live(name)`. */
  stateOf<T>(name: string, initial: T, options?: StateOptions<T>): (profile: string) => Cell<T>;
  /** What the user has set at this feature. Without a profile, only what is the same in all of them. */
  settings(profile?: string): Readable<Settings>;
  /** What the window may ask this feature to do. `profile` is that of the window. */
  action<A, R>(name: string, run: (args: A, client: Client, profile: string) => R): void;
  /** Something that goes on: the window hears of it with `follow(name)`. Returns how to stop. */
  stream<A, T>(name: string, start: (args: A, send: (data: T) => void, client: Client, profile: string) => (() => void) | Promise<() => void>): void;
  /** An error is shown at the feature, and the timer goes on. */
  every(ms: number, run: () => unknown): void;
  onStop(end: () => unknown): void;
  /** For files of this feature that are not data, such as working copies: one folder for all profiles. It is made when it is asked for. */
  readonly folder: string;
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
  } | null;
  /** All there are, and what is wrong with them. */
  features: Readable<FeatureInfo[]>;
  /** Null without a dev server around, as in the desktop. */
  site: Site | null;
  chats: {
    /** Of this computer. */
    list: Readable<ChatSummary[]>;
    /** Also those of the remote hosts, with the host in front of their ids. Nothing else here knows them. */
    everywhere: Readable<ChatSummary[]>;
    get(id: string): Chat;
    has(id: string): boolean;
    /** What a client may do with a chat. A page only reads those of the owner. */
    may(client: Client, id: string, what: 'read' | 'write'): boolean;
    /** Without an agent or wants, those of the profile. `from`: it is for somebody else, and its agent is limited. */
    create(chat: { profile: string; folder: string; title: string; agent?: string; wants?: Record<string, string>; from?: Origin }): string;
    send(id: string, text: string): Promise<string>;
    stop(id: string): void;
    /** The agent is not needed any more. A message would start another, which goes on with the session. */
    leave(id: string): Promise<void>;
    /**
     * A chat that was held elsewhere, with everything that was said and when. It goes on with its session if the agent still has
     * it. The same key gives the same chat again. Throws, and changes nothing, if it makes no sense or was removed here.
     */
    bring(chat: BroughtChat): Promise<string>;
  };
  /** For a feature with `"hosts": "both"`. */
  hosts: {
    /** Asks this feature on every remote host that is there. Whatever they say is of another computer: look at it before you use it. */
    ask(action: string, args: unknown, profile: string): Promise<Array<{ host: string; value: unknown }>>;
    /** Makes a server of the user one of them, over SSH. Null where there are none, as on a server itself. */
    setup: Pick<ServerSetup, 'look' | 'install' | 'connect'> | null;
  };
  profiles: {
    list: Readable<Profile[]>;
    /** What a feature with an agent is asked with (`AgentKind`), without secrets. */
    loginOf(profile: string, feature: string): LoginOf;
  };
}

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

export interface LoginOf {
  /** Of this feature, in this profile. */
  settings: Settings;
  /** Belongs to this feature and this profile. It is made when it is asked for. */
  readonly folder: string;
}

export interface Account {
  signedIn: boolean;
  /** Such as the address or the plan. */
  name?: string;
}

/** Paths of an SVG of 16 by 16, and their colour: one of the theme, if there is one. */
export interface Mark {
  color: string;
  lines?: string;
  shape?: string;
}

/** A conversation that the program of an agent has kept. */
export interface KeptSession {
  id: string;
  title: string;
  folder: string;
  at: number;
}

/** An agent that speaks ACP. The keys of the entries are what chats remember. */
export interface AgentKind {
  title: string;
  mark?: Mark;
  /** Asked at every start of a process, and to show whether it is installed. */
  command(): { command: string; args: string[]; env?: Record<string, string | null> } | { missing: string };
  /**
   * What makes the agent use the login of a profile. Null takes a variable away. Without this, all profiles share one
   * login, and the window says so. Every agent of a profile gets the variables of all: one may start another.
   */
  env?(profile: LoginOf): Record<string, string | null>;
  /**
   * For one that keeps the login and the sessions in a folder: where that is in a profile, and what makes the agent use another
   * one. A chat that is moved to another core goes on with the login it had.
   */
  login?: { folder(profile: LoginOf): string; env(folder: string): Record<string, string | null> };
  /** How to sign in, as the user would type it in a terminal of the profile. */
  signIn?: string;
  /** Whether somebody is signed in, and who. Null if it cannot be found out. Without it, nobody knows before the first message. */
  account?(profile: LoginOf): Account | null | Promise<Account | null>;
  /**
   * The mode in which it asks before every edit and command, and what else it has to be told for that, such as to forget what
   * the user has allowed for themself. Without it, pages cannot use the agent.
   */
  careful?: { mode: string; meta?: object };
  /** What was said to its own program, without Vibeness. */
  sessions?: {
    /** In any order. */
    list(profile: LoginOf): Promise<KeptSession[]>;
    read(profile: LoginOf, id: string): Promise<Pick<BroughtChat, 'folder' | 'title' | 'at' | 'turns'> | null>;
  };
  /** The name of the tool, if this call is for one of Vibeness. By what the agent itself says, and not the model. */
  toolOf?(toolCall: Record<string, any>): string | null;
}
export const AgentKind = point.map<AgentKind>('base.agent');

/** Finds a program as a terminal would, also when Vibeness was not started from one. */
export { findBinaryInPath as findProgram } from '../../../packages/agent-core/src/binaries.ts';

/** What a program answers. `env` is on top of the variables of Vibeness; null takes one away. `code` is null if it did not end by itself. */
export const askProgram = (command: string, args: string[], env: Record<string, string | null> = {}): Promise<{ code: number | null; out: string; errors: string }> =>
  new Promise((resolve) => {
    // The last one is there when Vibeness itself was started by Claude Code.
    const all = Object.fromEntries(Object.entries({ ...process.env, ...env, CLAUDECODE: null }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
    const child = execFile(command, args, { env: all, timeout: 8_000 }, (error, out, errors) =>
      resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : null, out, errors }),
    );
    child.stdin?.end();
  });

/**
 * For agents that keep their login in a folder named by a variable, with the settings `login` (`computer`, `own` or
 * `folder`) and `path`. The login of the computer is the variable as it is, and not the path of the usual folder:
 * Claude Code looks for its login elsewhere as soon as the variable is set.
 */
export function loginIn(variable: string, usual: string, keys: string[]): { env: NonNullable<AgentKind['env']>; login: NonNullable<AgentKind['login']> } {
  const home = path.join(os.homedir(), usual);
  const use = (at: string) => ({ ...Object.fromEntries(keys.map((key) => [key, null])), [variable]: at === home ? null : at });
  const env = (profile: LoginOf): Record<string, string | null> => {
    const { settings } = profile;
    if (settings.login === 'computer') return {};
    if (settings.login === 'folder' && !settings.path) throw new Error('The folder of the login is not chosen yet');
    return use(settings.login === 'own' ? profile.folder : String(settings.path));
  };
  const folder = (profile: LoginOf) => {
    const own = env(profile)[variable];
    return own ?? (own === undefined ? process.env[variable] : undefined) ?? home;
  };
  return { env, login: { folder, env: use } };
}

/** A tool for agents. Its name is `<feature>.<name>`. */
export interface Tool {
  description: string;
  input: Record<string, { type: string; description?: string }>;
  /**
   * It harms nothing, so the user need not be asked. That counts only in features as they came with Vibeness: one that
   * the user or an agent has written may have changed since the user looked at it.
   */
  free?: boolean;
  /** Whether this chat has it; every chat by default. */
  offered?(chat: Chat): boolean;
  /** Whatever it returns is told to the agent as text, except `ToolContent`. */
  run(args: any, chat: Chat): unknown;
}
/** For more than text, such as a picture: the parts of the answer, as MCP has them. */
export interface ToolContent {
  mcp: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
}
export const AgentTool = point.map<Tool>('base.tool');

/** Something to tell the agent with a message. Features add to a message; none can change it. */
/** `isTyped`: the user has written it in their window, and no feature. */
export const PromptContext = point.list<(chat: Chat, message: string, isTyped: boolean) => string | null | undefined>('base.context');

/** May this chat be removed? */
export const CanRemoveChat = point.decision<ChatSummary>('base.can-remove-chat');
