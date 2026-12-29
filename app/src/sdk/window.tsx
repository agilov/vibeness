/**
 * `@vibeness/sdk/window`: what the window half of a feature may import. Public: nothing here is ever removed or changed, only
 * added to (docs/HUB.md). Places that may still change are in `preview.ts`, and what only the features of Vibeness itself need
 * in `window-internal.tsx`.
 *
 * It is built into every feature, so it must hold no state; only React exists once.
 */
import { useMemo, useSyncExternalStore, type ComponentType } from 'react';
import { CHIP, wordsOf as wordsIn } from '../base/chat.ts';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { point as made } from '../kernel/point.ts';
import type { Icon } from './parts.tsx';
import type { AddOptions, AgentInfo, Chat, ChatStart, ChatSummary, Client, Draft, Message, NewChip, Point, Points, Profile, Settings, ToolCall } from './types.ts';

export const point: Points = made;
export { cell, CHIP, derived };
export type { Cell, Icon, Readable };
export type * from './types.ts';
export { All, One } from './draw.tsx';
export { isShortcut, shortcut } from './keys.ts';
export { AgentMark } from './mark.tsx';
export { IconButton, Menu, type MenuItem } from './parts.tsx';

export interface WindowApi {
  /** The id of the feature. */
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
  /** An action of the half in the core, always on this computer. */
  call<R = unknown>(action: string, args?: unknown): Promise<R>;
  /** What the user has set at this feature, in the profile of the window. Of a secret, only whether there is one. */
  readonly settings: Readable<Settings>;
  onStop(end: () => unknown): void;
  client: Readable<Client>;
  connected: Readable<boolean>;
  profiles: Readable<Profile[]>;
  agents: Readable<AgentInfo[]>;
  chats: {
    /** Those of the profile of the window. */
    list: Readable<ChatSummary[]>;
    /**
     * With everything that is said, while it is being said. It arrives only while somebody follows it, as `useLive` does. Undefined
     * until then, and if there is no such chat.
     */
    live(id: string): Readable<Chat | undefined>;
    /** In the profile of the window, and on the host where it is (`v.app.host`). Returns its id. */
    create(chat: ChatStart): Promise<string>;
    /** Returns the id of the message, before the agent has got it. */
    send(id: string, text: string, chips?: NewChip[]): Promise<string>;
    /** The agent leaves what it does. */
    stop(id: string): Promise<void>;
    rename(id: string, title: string): Promise<void>;
  };
  /** What the user looks at. Every feature may read and change it. */
  app: {
    /** Each window has its own; the core knows only that of a chat. */
    profile: Cell<string>;
    /** Null for the next new one. */
    chat: Cell<string | null>;
    /** The key of a page, or null for the chat. */
    page: Cell<string | null>;
    /** The key of a panel beside the chat, or null for none. */
    panel: Cell<string | null>;
    /** What is in the message field. Whoever adds to it sets a new one. */
    draft: Cell<Draft>;
    /** Where the window is: at the host of the chat on screen, or of the next one. Null for this computer. */
    host: Readable<string | null>;
    /** Where new chats start, on that host. */
    folder: Cell<string>;
  };
}

export const feature = (start: (v: WindowApi) => unknown) => start;

export function useLive<T>(source: Readable<T>): T {
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}
export const useDerived = <T,>(compute: () => T, inputs: unknown[]): T => useLive(useMemo(() => derived(compute), inputs));

/** A message in plain words, for titles, lists and searching. */
export const wordsOf = (message: Pick<Message, 'parts' | 'chips'>): string => wordsIn(message as Parameters<typeof wordsIn>[0]);

// ── Places in the window ──
// Where nobody draws one, such as a panel on a web page, what was added to it does nothing.

type InChat = ComponentType<{ chat: Chat | null }>;

/** Something the user can do, by name. `keys` is only shown. */
export const Command = point.map<{ title: string; keys?: string; run(): void }>('window.command');
/** What else can be done with a chat. Whoever lists chats shows it in their menu. */
export const ChatAction = point.map<{ title: string; about?: string; icon: Icon; isFor(chat: ChatSummary): boolean; run(chat: string): void }>('window.chat-action');

/** A page of the settings, which open above the window, with a line in their list. `v.app.page` holds the key of the open one. */
export const Page = point.map<{ title: string; icon: Icon; render: ComponentType }>('desktop.page');
/**
 * At the right of the chat, one at a time. `v.app.panel` holds the key of the open one, and any feature may set it. `count` is
 * shown on the button of the panels when it is not 0. `fills`: without space around it.
 */
export const Panel = point.map<{ title: string; icon: Icon; keys?: string; fills?: boolean; count?(): number; render: ComponentType }>('desktop.panel');
/** A button in the top bar, before the one for a new chat. */
export const TopAction = point.map<{ title: string; icon: Icon; keys?: string; run(): void }>('desktop.action');
/** Above the messages of the chat that is open, in its full width. */
export const Banner = point.list<ComponentType<{ chat: Chat }>>('desktop.banner');
/** Before the title of a chat in the sidebar: something small that tells it from the others. */
export const ChatMark = point.list<ComponentType<{ chat: ChatSummary }>>('sidebar.chat-mark');

/** Above the message field. An entry that has nothing to say returns null. */
export const AboveComposer = point.list<InChat>('composer.above');
/** Buttons in the message field, such as an `IconButton`. */
export const ComposerAction = point.list<InChat>('composer.action');
/** Below the message field, on the right: what holds for this chat. */
export const ComposerFooter = point.list<InChat>('composer.footer');
/**
 * Commands that the user writes with a slash and the name of the addition. They stand with those of the agent. If the agent or another
 * feature has one of this name already, this one is `/<feature>:<name>`.
 */
export const ComposerCommand = point.map<{
  about: string;
  /** What to write behind it. */
  hint?: string;
  /** What it does with what was written behind it. Without this, the agent gets the message as it is. If it fails, the message comes back with the reason. */
  run?(rest: string, chat: string | null): void | Promise<void>;
}>('composer.command');
/** In the menu behind the plus. `key`: a letter, together with Ctrl or Cmd. */
export const ComposerMenu = point.map<{ title: string; icon: Icon; key?: string; run(): void }>('composer.menu');

/** Under every message. */
export const MessageFooter = point.list<ComponentType<{ chat: Chat; message: Message }>>('feed.message-footer');
/** How calls of some tools look. The first one that matches is used; what it leaves out stays as usual. */
export const ToolLook = point.list<{
  match(call: ToolCall): boolean;
  /** What is being done, such as “Reading the page”: shown while it goes on. */
  label?(call: ToolCall): string;
  /** In place of input and output. */
  Body?: ComponentType<{ call: ToolCall }>;
}>('feed.tool');

/**
 * Lets a feature run a command where the user sees it. The terminal fills it; while that is off, it is empty, and whoever
 * wanted it shows the command instead.
 */
export const Shell = point.one<{
  /** Types the command into a new shell of the profile and runs it. Resolves when the shell has ended, which it does after the command. */
  run(command: string): Promise<void>;
}>('terminal.shell');

/** Where a card is besides the deck: behind a button beside it, right above the message, or in the menu behind the plus. */
export type CardPlace = 'chip' | 'above' | 'menu';
/** A tool on the deck of Web DevTools, for the page that is being developed. */
export const Card = point.map<{
  title: string;
  /** One line about what it is for. */
  about?: string;
  icon?: Icon;
  render: ComponentType;
  /** Where it is until the user has chosen. Without it, only on the deck. */
  place?: CardPlace;
  /** The title where there is little room. */
  short?: string;
  /** A state that the user should not forget: its button stands out. */
  warns?: boolean;
  /** What a click in the menu does. Without it, the deck opens at the card. */
  run?(): void;
}>('panel.card');
export interface Logged {
  feature: string;
  /** What was done, in a few words. */
  what: string;
  detail?: unknown;
  error?: string;
}
/** Whoever keeps account of what tools do. */
export const Log = point.one<(entry: Logged) => void>('panel.log');
/** Something a tool did in the page, so that the agent can read of it. Actions of its half in the core are told by themselves. */
export const log = (v: Pick<WindowApi, 'id' | 'read'>, what: string, detail?: unknown): void => v.read(Log).get()?.value({ feature: v.id, what, detail });
