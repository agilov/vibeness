/** What the core half of a feature may import. Built into every feature, so it must hold no state. */
import type { Chat, ChatSummary } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import { point, type AddOptions, type Point } from '../kernel/point.ts';

export { point };
export type { AddOptions, Cell, Chat, ChatSummary, Client, Point, Readable };

export interface CoreApi {
  /** The id of the feature. */
  readonly id: string;
  add<V, R>(point: Point<V, R>, value: V, options?: AddOptions): void;
  read<V, R>(point: Point<V, R>): Readable<R>;
  /**
   * State that belongs to this feature: kept on the disk, followed by its half in the window as `live(name)`.
   * `view` says what a client other than the owner gets to see.
   */
  state<T>(name: string, initial: T, options?: { view?(value: T, client: Client): T }): Cell<T>;
  /** What the window may ask this feature to do. */
  action<A, R>(name: string, run: (args: A, client: Client) => R): void;
  /** An error is shown at the feature, and the timer goes on. */
  every(ms: number, run: () => unknown): void;
  onStop(end: () => unknown): void;
  chats: {
    list: Readable<ChatSummary[]>;
    get(id: string): Chat;
    has(id: string): boolean;
    create(chat: { folder: string; title: string; agent?: string; wants?: Record<string, string> }): string;
    send(id: string, text: string): Promise<void>;
    stop(id: string): void;
  };
}

export const feature = (start: (v: CoreApi) => unknown) => start;

/** An agent that speaks ACP. The keys of the entries are what chats remember. */
export interface AgentKind {
  title: string;
  /** Asked at every start of a process, and to show whether it is installed. */
  command(): { command: string; args: string[]; env?: Record<string, string> } | { missing: string };
}
export const AgentKind = point.map<AgentKind>('base.agent');

/** Finds a program as a terminal would, also when Vibeness was not started from one. */
export { findBinaryInPath as findProgram } from '../../../packages/agent-core/src/binaries.ts';

/** A tool for agents. Its name is `<feature>.<name>`. */
export interface Tool {
  description: string;
  input: Record<string, { type: string; description?: string }>;
  /** Whether this chat has it; every chat by default. */
  offered?(chat: Chat): boolean;
  run(args: any, chat: Chat): unknown;
}
export const AgentTool = point.map<Tool>('base.tool');

/** Something to tell the agent with a message. Features add to a message; none can change it. */
export const PromptContext = point.list<(chat: Chat) => string | null | undefined>('base.context');

/** May this chat be removed? */
export const CanRemoveChat = point.decision<ChatSummary>('base.can-remove-chat');
