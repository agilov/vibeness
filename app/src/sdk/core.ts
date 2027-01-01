/**
 * `@vibeness/sdk`: what the core half of a feature may import. Public: nothing here is ever removed or changed, only added to
 * (docs/HUB.md). What only the features of Vibeness itself need is in `internal.ts`.
 *
 * It is built into every feature, so it must hold no state. Whatever is asked for here is a promise, and whatever a feature is
 * asked may be one: only so can a feature get a process of its own one day. States are the exception, because they can be copied.
 */
import { execFile } from 'node:child_process';
import { wordsOf as wordsIn, CHIP } from '../base/chat.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import { point as made } from '../kernel/point.ts';
import type { Account, AddOptions, Chat, ChatStart, ChatSummary, Client, Mark, Message, Point, Points, Profile, Settings } from './types.ts';

export const point: Points = made;
export { CHIP };
export type { Cell, Readable } from '../kernel/cell.ts';
export type * from './types.ts';

export type MaybePromise<T> = T | Promise<T>;

export interface StateOptions<T> {
  /** What a client other than the owner gets to see. */
  view?(value: T, client: Client): T;
  /**
   * When what is kept takes another shape, add a step that makes the new one of the old one, and never change or remove
   * a step. The number of steps is the format. Before a step a copy is made, for a user who goes back.
   */
  steps?: Array<(old: any) => unknown>;
}

/**
 * Names of states, actions and streams are like those of additions (`AddOptions.name`): lower case letters, digits, `-` and `_`, 40 at
 * most. They stay, because data and windows know them.
 */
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
  stream<A, T>(name: string, start: (args: A, send: (data: T) => void, client: Client, profile: string) => MaybePromise<() => void>): void;
  /** An error is shown at the feature, and the timer goes on. */
  every(ms: number, run: () => unknown): void;
  onStop(end: () => unknown): void;
  /** For files of this feature that are not data, such as working copies: one folder for all profiles. It is made when it is asked for. */
  readonly folder: string;
  chats: {
    /** Of this computer. */
    list: Readable<ChatSummary[]>;
    /** With everything that was said. Fails if there is no such chat. */
    read(id: string): Promise<Chat>;
    /** What a client may do with a chat. A page only reads those of the owner. */
    may(client: Client, id: string, what: 'read' | 'write'): Promise<boolean>;
    /** Returns its id. */
    create(chat: ChatStart & { profile: string }): Promise<string>;
    /** Returns the id of the message, before the agent has got it. */
    send(id: string, text: string): Promise<string>;
    /** The agent leaves what it does. */
    stop(id: string): Promise<void>;
  };
  profiles: { list: Readable<Profile[]> };
}

export const feature = (start: (v: CoreApi) => unknown) => start;

/** A message in plain words, for titles, lists and searching. */
export const wordsOf = (message: Pick<Message, 'parts' | 'chips'>): string => wordsIn(message as Parameters<typeof wordsIn>[0]);

export interface LoginOf {
  /** Of this feature, in this profile. */
  settings: Settings;
  /** Belongs to this feature and this profile. It is made when it is asked for. */
  readonly folder: string;
}

/** An agent that speaks ACP. The keys of the entries are what chats remember, so an entry keeps its name. */
export interface AgentKind {
  title: string;
  mark?: Mark;
  /** Asked at every start of a process, and to show whether it is installed. `install`: what the user would type in a terminal to have it. */
  command(): MaybePromise<{ command: string; args: string[]; env?: Record<string, string | null> } | { missing: string; install?: string }>;
  /**
   * What makes the agent use the login of a profile. Null takes a variable away. Without this, all profiles share one
   * login, and the window says so. Every agent of a profile gets the variables of all: one may start another.
   */
  env?(profile: LoginOf): MaybePromise<Record<string, string | null>>;
  /** How to sign in, as the user would type it in a terminal of the profile. */
  signIn?: string;
  /** Whether somebody is signed in, and who. Null if it cannot be found out. Without it, nobody knows before the first message. */
  account?(profile: LoginOf): MaybePromise<Account | null>;
  /**
   * The mode in which it asks before every edit and command. `meta` goes along as `_meta` of ACP when the session is opened, such as
   * for forgetting what the user has allowed for themself. Without all this, pages cannot use the agent.
   */
  careful?: { mode: string; meta?: object };
}
export const AgentKind = point.map<AgentKind>('base.agent');

/** Finds a program as a terminal would, also when Vibeness was not started from one. */
export { findBinaryInPath as findProgram } from '../platform/binaries.ts';

export interface AskOptions {
  /** On top of the variables of Vibeness; null takes one away. */
  env?: Record<string, string | null>;
  cwd?: string;
  /** Then it is ended. 8 seconds without it. */
  timeoutMs?: number;
}
/** What a program answers. `code` is null if it did not end by itself. */
export const askProgram = (command: string, args: string[], { env = {}, cwd, timeoutMs = 8_000 }: AskOptions = {}): Promise<{ code: number | null; out: string; errors: string }> =>
  new Promise((resolve) => {
    // The last one is there when Vibeness itself was started by Claude Code.
    const all = Object.fromEntries(Object.entries({ ...process.env, ...env, CLAUDECODE: null }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
    const child = execFile(command, args, { env: all, cwd, timeout: timeoutMs }, (error, out, errors) =>
      resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : null, out, errors }),
    );
    child.stdin?.end();
  });

/** A tool for agents. Its name is `<feature>_<name>`, with the name it was added under. */
export interface AgentTool {
  description: string;
  /** Each argument as a JSON schema. */
  input: Record<string, { type: string; description?: string; [more: string]: unknown }>;
  /** Arguments that must not be missing. */
  required?: string[];
  /** Whether this chat has it; every chat by default. */
  offered?(chat: Chat): MaybePromise<boolean>;
  /** Whatever it returns is told to the agent as text, except `ToolContent`. */
  run(args: any, chat: Chat): unknown;
}
/** For more than text, such as a picture: the parts of the answer, as MCP has them. */
export interface ToolContent {
  mcp: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
}
export const AgentTool = point.map<AgentTool>('base.tool');

export interface PromptInfo {
  /** The user has written the message in their window, and no feature. */
  isTyped: boolean;
  /** The names of files that go along. */
  files: string[];
}
/** Something to tell the agent with a message. Features add to a message; none can change it. */
export const PromptContext = point.list<(chat: Chat, message: string, info: PromptInfo) => MaybePromise<string | null | undefined>>('base.context');

/** May this chat be removed? */
export const CanRemoveChat = point.decision<ChatSummary>('base.can-remove-chat');

export interface Found {
  title: string;
  detail: string;
  /** Opens this chat. What has none is only shown. */
  chat?: string;
  /** At this message, counted from 1. */
  message?: number;
}
/** For what is not a chat. The query comes in lower case; what belongs to a profile is found only there. */
export const SearchSource = point.list<(query: string, profile: string) => MaybePromise<Found[]>>('search.source');
