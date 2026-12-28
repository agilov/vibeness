/** What the window half of a feature may import. Built into every feature; only React exists once. */
import { Component, useMemo, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { CHIP, EMPTY, isActive, statusOf, wordsOf, type Ask, type Chat, type ChatStatus, type ChatSummary, type Chip, type Command as AgentCommand, type Message, type Option, type Part, type PlanEntry, type Rpc, type Subagent, type SubagentSummary } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import type { AgentInfo } from '../base/core.ts';
import type { NewChip } from '../base/chats.ts';
import type { FeatureInfo } from '../base/features.ts';
import type { CloudState } from '../hosts/cloud.ts';
import type { HostInfo } from '../hosts/hosts.ts';
import { hostOf } from '../hosts/ids.ts';
import type { Account } from './core.ts';
import type { Profile, Setting, Settings, Value } from '../base/profiles.ts';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { point, type AddOptions, type Choices, type Entry, type Point, type Verdict } from '../kernel/point.ts';

export { cell, CHIP, derived, EMPTY as NO_CHAT, hostOf, isActive, point, statusOf, wordsOf };
export { isMac, isShortcut, shortcut } from './keys.ts';
export { FolderField } from './folder.tsx';
export { AgentMark } from './mark.tsx';
export { keepInView, usePopover } from './popover.ts';
/** What the panel of Web DevTools and the script in the page say to each other. */
export type { Dock, Picked, ShellState, ToPage, ToPanel } from '../devtools/messages.ts';
export type { Account, AddOptions, AgentCommand, AgentInfo, Ask, Cell, Chat, ChatStatus, ChatSummary, Choices, Client, Chip, Entry, FeatureInfo, HostInfo, NewChip, Message, Option, Part, PlanEntry, Point, Profile, Readable, Rpc, Setting, Settings, Subagent, SubagentSummary, Value, Verdict };

/** A message that is being written: `CHIP` in the text stands for the next of the chips. */
export interface Draft {
  text: string;
  chips: NewChip[];
  /** Where the cursor is; at the end without it. */
  at?: number;
}

export interface WindowApi {
  readonly id: string;
  /** It goes with the feature, or earlier with what is returned. */
  add<V, R>(point: Point<V, R>, value: V, options?: AddOptions): () => void;
  read<V, R>(point: Point<V, R>): Readable<R>;
  /** The state `name` of the half in the core, for the profile of the window if there is one for each. Undefined until it has arrived. */
  live<T>(name: string): Readable<T | undefined>;
  /**
   * What the half in the core tells under this name (`v.stream`), until the end that is returned. After a lost connection it
   * is asked again, so `args` says from where.
   */
  follow<T>(name: string, args: () => unknown, on: (data: T) => void): () => void;
  /**
   * Something small about how the window looks, such as a width: kept in this browser under a name of this feature, so that no
   * two use the same. With `own`, every window has its own.
   */
  kept<T>(name: string, initial: T, options?: { own?: boolean }): Cell<T>;
  /**
   * An action of the half in the core. With `"hosts": "there"` in `feature.json`, that is the one where the window is (`v.app.here`);
   * the same holds for `live` and `follow`. `at` is for what goes on after the window has moved on.
   */
  call<R = unknown>(action: string, args?: unknown, at?: string | null): Promise<R>;
  /** What the user has set at this feature, in the profile of the window. Of a secret, only whether there is one. */
  readonly settings: Readable<Settings>;
  onStop(end: () => unknown): void;
  /** What the base offers to everybody. */
  base: {
    client: Readable<Client>;
    connected: Readable<boolean>;
    /** Features of the user do not run, because Vibeness could not start with them. */
    safe: Readable<boolean>;
    profiles: Readable<Profile[]>;
    /** By feature, in the profile of the window. */
    settings: Readable<Record<string, Settings>>;
    /** Where the window is. */
    agents: Readable<AgentInfo[]>;
    agentsAt(host: string | null): Readable<AgentInfo[]>;
    /** Other computers whose chats are here, too: those of the profile of the window. */
    hosts: Readable<HostInfo[]>;
    /** Also those of the other profiles, for whoever changes that. */
    allHosts: Readable<HostInfo[]>;
    /** The account at Vibeness Cloud, through which they are reached. */
    cloud: Readable<CloudState | undefined>;
    /** Those of the profile of the window, of this computer and of all hosts. `hostOf(id)` says where one is. */
    chats: Readable<ChatSummary[]>;
    chat(id: string): Readable<Chat>;
    /** Chats that are being moved to another core. They take no messages. */
    offered: Readable<string[]>;
    /** The address of a picture that was sent in a chat. */
    file(chat: string, id: string): string;
    features: Readable<FeatureInfo[]>;
    /** Of the window: features that failed here. */
    failed: Readable<Record<string, string>>;
    choices: Readable<Choices>;
    call<R = unknown>(action: string, args?: unknown, at?: string | null): Promise<R>;
  };
  /** What the user looks at. Every feature may read and change it. */
  app: {
    /** Each window has its own; the core knows only that of a chat. */
    profile: Cell<string>;
    chat: Cell<string | null>;
    /** Where the next new chat starts: a host, or null for this computer. */
    host: Cell<string | null>;
    /** Where the window is: at the host of the chat on screen, or of the next one. Pages are always about this computer. */
    here: Readable<string | null>;
    /** One of this chat that is shown in its place. */
    subagent: Cell<{ chat: string; id: string } | null>;
    /** A message that the user wants to see, counted from 1. Whoever draws the chat goes there and empties it. */
    found: Cell<{ chat: string; message: number } | null>;
    /** The key of a page, or null for the chat. */
    page: Cell<string | null>;
    /** The key of a panel beside the chat, or null for none. */
    panel: Cell<string | null>;
    /** What is in the composer. Whoever adds to it sets a new one. */
    draft: Cell<Draft>;
    /** That of any chat of this profile; null for the next new one. */
    draftOf(chat: string | null): Pick<Cell<Draft>, 'get' | 'set'>;
    /** The message that this window has sent last. */
    sent: Cell<string | null>;
    /** Where new chats start. */
    folder: Cell<string>;
    /** What else new chats start with. In the window of the owner it is kept in the profile. */
    start: Cell<{ agent?: string; wants: Record<string, string> }>;
  };
}

export const feature = (start: (v: WindowApi) => unknown) => start;

/** The whole window. The product brings one: the desktop, or the panel on a page. */
export const Root = point.one<ComponentType>('window.root');
/** The messages of a chat, and the field to write in. Whoever draws a chat puts them where it likes. */
export const Feed = point.one<ComponentType<{ chat: Chat }>>('window.feed');
export const Composer = point.one<ComponentType<{ chat: Chat | null }>>('window.composer');
/** What else can be done with a chat. Whoever lists chats shows it in their menu. */
export const ChatAction = point.map<{ title: string; about?: string; icon: ComponentType<{ size?: number; className?: string }>; isFor(chat: ChatSummary): boolean; run(chat: string): void }>('window.chat-action');
/** Something the user can do, by name. */
export const Command = point.map<{ title: string; keys?: string; run(): void }>('window.command');

export function useLive<T>(source: Readable<T>): T {
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}

/** From any feature to the window, which knows them all. */
export const DRAWING_FAILED = 'vibeness:drawing-failed';
export interface DrawingFailed {
  feature: string;
  error: string;
}

/** After every action that a feature has asked its half in the core for, for whoever keeps account. */
export const CALLED = 'vibeness:called';
export interface Called {
  feature: string;
  action: string;
  args: unknown;
  result?: unknown;
  error?: string;
}

/** One entry of a point. If it fails, it shows that, and the rest of the window goes on. */
export class Guard extends Component<{ feature: string; children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  override componentDidCatch(error: unknown) {
    const detail: DrawingFailed = { feature: this.props.feature, error: error instanceof Error ? error.message : String(error) };
    window.dispatchEvent(new CustomEvent(DRAWING_FAILED, { detail }));
  }
  override componentDidUpdate(before: { children: ReactNode }) {
    // Another version of the feature gets another chance.
    if (this.state.error && before.children !== this.props.children) this.setState({ error: null });
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="vx-failed">
        <b>{this.props.feature}</b> {this.state.error}
      </div>
    );
  }
}

/** What fills a point with room for one. */
export function One<P extends object>({ entry, props }: { entry: Entry<ComponentType<P>> | null; props: P }) {
  if (!entry) return null;
  const { value: View, feature: id, key } = entry;
  return (
    <Guard key={key} feature={id}>
      <View {...props} />
    </Guard>
  );
}

/** Everything in a point, in its order. */
export function All<P extends object>({ entries, props }: { entries: Array<Entry<ComponentType<P>>>; props: P }) {
  return entries.map((entry) => <One key={entry.key} entry={entry} props={props} />);
}

export const useDerived = <T,>(compute: () => T, inputs: unknown[]): T => useLive(useMemo(() => derived(compute), inputs));
