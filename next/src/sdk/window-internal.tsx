/**
 * `@vibeness/sdk/window/internal`: what only the features of Vibeness itself need. It changes with every release, and the hub
 * takes no feature that uses it. Everything of the public one is here, too, and knows more of what it hands out.
 */
import type { ComponentType } from 'react';
import type { Chat, ChatSummary, Message, Part } from '../base/chat.ts';
import type { AgentInfo } from '../base/core.ts';
import type { Client } from '../base/clients.ts';
import type { FeatureInfo } from '../base/features.ts';
import type { Profile, Settings } from '../base/profiles.ts';
import type { CloudState } from '../hosts/cloud.ts';
import type { HostInfo } from '../hosts/hosts.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import type { Choices, Entry, Point } from '../kernel/point.ts';
import * as trying from './preview.ts';
import * as open from './window.tsx';

export * from './window.tsx';
export { EMPTY as NO_CHAT, isActive } from '../base/chat.ts';
export { hostOf } from '../hosts/ids.ts';
export { CALLED, DRAWING_FAILED, Guard, type Called, type DrawingFailed } from './draw.tsx';
export { isMac } from './keys.ts';
export { FolderField } from './folder.tsx';
export { keepInView, usePopover } from './popover.ts';
/** What the panel of Web DevTools and the script in the page say to each other. */
export type { Dock, Picked, ShellState, ToPage, ToPanel } from '../devtools/messages.ts';
export type { Ask, Chat, ChatSummary, Message, Option, Part, Rpc, Subagent, SubagentSummary } from '../base/chat.ts';
export type { Setting, Value } from '../base/profiles.ts';
export type { AgentInfo, Choices, Client, FeatureInfo, HostInfo, Profile, Settings };

/** A place with room for one, and who would fill it. */
export interface Room {
  point: string;
  /** Features that fill it, the one that does first. */
  features: string[];
}

export interface WindowApi extends Omit<open.WindowApi, 'call' | 'chats' | 'app' | 'client' | 'profiles' | 'agents'> {
  /**
   * With `"hosts": "there"` in `feature.json`, that is the half in the core where the window is (`v.app.here`); the same holds
   * for `live` and `follow`. `at` is for what goes on after the window has moved on.
   */
  call<R = unknown>(action: string, args?: unknown, at?: string | null): Promise<R>;
  client: Readable<Client>;
  profiles: Readable<Profile[]>;
  /** Where the window is. */
  agents: Readable<AgentInfo[]>;
  chats: Omit<open.WindowApi['chats'], 'list' | 'live'> & {
    /** Those of the profile of the window, of this computer and of all hosts. `hostOf(id)` says where one is. */
    list: Readable<ChatSummary[]>;
    live(id: string): Readable<Chat>;
  };
  base: {
    /** Features of the user do not run, because Vibeness could not start with them. */
    safe: Readable<boolean>;
    /** By feature, in the profile of the window. */
    settings: Readable<Record<string, Settings>>;
    agentsAt(host: string | null): Readable<AgentInfo[]>;
    /** Other computers whose chats are here, too: those of the profile of the window. */
    hosts: Readable<HostInfo[]>;
    /** Also those of the other profiles, for whoever changes that. */
    allHosts: Readable<HostInfo[]>;
    /** The account at Vibeness Cloud, through which they are reached. */
    cloud: Readable<CloudState | undefined>;
    /** Chats that are being moved to another core. They take no messages. */
    offered: Readable<string[]>;
    /** The address of a picture that was sent in a chat. */
    file(chat: string, id: string): string;
    features: Readable<FeatureInfo[]>;
    /** Of the window: features that failed here. */
    failed: Readable<Record<string, string>>;
    choices: Readable<Choices>;
    /** Those that more than one feature would fill. */
    rooms: Readable<Room[]>;
    /** An action of the base, by its name. */
    call<R = unknown>(action: string, args?: unknown, at?: string | null): Promise<R>;
  };
  app: open.WindowApi['app'] & {
    /** Where the next new chat starts: a host, or null for this computer. */
    host: Cell<string | null>;
    /** Where the window is: at the host of the chat on screen, or of the next one. Pages are always about this computer. */
    here: Readable<string | null>;
    /** One of this chat that is shown in its place. */
    subagent: Cell<{ chat: string; id: string } | null>;
    /** A message that the user wants to see, counted from 1. Whoever draws the chat goes there and empties it. */
    found: Cell<{ chat: string; message: number } | null>;
    /** The draft of any chat of this profile; null for the next new one. */
    draftOf(chat: string | null): Pick<Cell<open.Draft>, 'get' | 'set'>;
    /** The message that this window has sent last. */
    sent: Cell<string | null>;
    /** What else new chats start with. In the window of the owner it is kept in the profile. */
    start: Cell<{ agent?: string; wants: Record<string, string> }>;
  };
}

/** What a feature gets that imports this file. */
export const feature = (start: (v: WindowApi) => unknown) => start;

/** The same places, with other words for what is put there or comes from there. */
const known = <V, R>(point: Point<any, any>): Point<V, R> => point;
type InChat = ComponentType<{ chat: Chat | null }>;
type ListOf<V> = Array<Entry<V>>;
type MapOf<V> = Map<string, Entry<V>>;
export type ToolPart = Extract<Part, { type: 'tool' }>;

export const Feed = known<ComponentType<{ chat: Chat }>, Entry<ComponentType<{ chat: Chat }>> | null>(trying.Feed);
export const Composer = known<InChat, Entry<InChat> | null>(trying.Composer);
export const ComposerPlace = known<InChat, ListOf<InChat>>(trying.ComposerPlace);
export const AboveComposer = known<InChat, ListOf<InChat>>(open.AboveComposer);
export const ComposerAction = known<InChat, ListOf<InChat>>(open.ComposerAction);
export const ComposerFooter = known<InChat, ListOf<InChat>>(open.ComposerFooter);
type Mark = ComponentType<{ chat: ChatSummary }>;
export const ChatMark = known<Mark, ListOf<Mark>>(open.ChatMark);
type Footer = ComponentType<{ chat: Chat; message: Message }>;
export const MessageFooter = known<Footer, ListOf<Footer>>(open.MessageFooter);
type Action = Omit<Parameters<typeof open.ChatAction.combine>[0][number]['value'], 'isFor'> & { isFor(chat: ChatSummary): boolean };
export const ChatAction = known<Action, MapOf<Action>>(open.ChatAction);
