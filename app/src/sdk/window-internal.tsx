/**
 * `@vibeness/sdk/window/internal`: what only the features of Vibeness itself need. It changes with every release, and the hub
 * takes no feature that uses it. Everything of the public one is here, too, and knows more of what it hands out.
 */
import type { ComponentType } from 'react';
import type { Chat, ChatSummary, Message, Part } from '../base/chat.ts';
import type { AgentInfo } from '../base/core.ts';
import type { Client } from '../base/clients.ts';
import type { FeatureInfo } from '../base/features.ts';
import type { LoginThere } from '../base/logins-there.ts';
import type { Profile, Settings } from '../base/profiles.ts';
import type { Login, Uses } from '../base/logins.ts';
import type { VaultsInfo } from '../base/vaults.ts';
import type { RelayState } from '../hosts/own-relay.ts';
import type { HostInfo } from '../hosts/hosts.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import { point as made, type Choices, type Entry, type Point } from '../kernel/point.ts';
import type { NewChip } from '../base/chats.ts';
import type { Offered } from './models.ts';
import type { Pane } from './pane.tsx';
import * as trying from './preview.ts';
import * as open from './window.tsx';

export * from './window.tsx';
export { beginningOf, EMPTY as NO_CHAT, isActive, statusOf, wordsOf } from '../base/chat.ts';
export { askedOf, type Asked, type Line } from '../base/asked.ts';
export { hostOf } from '../hosts/ids.ts';
export { CALLED, DRAWING_FAILED, Guard, OF, type Called, type DrawingFailed } from './draw.tsx';
export { changeOf } from '../base/asked.ts';
export { modelsOf, tierOf, usualOf, type Model, type Offered } from './models.ts';
export { copyText } from './copy.ts';
export { InPane, usePane, type Pane } from './pane.tsx';
export { before, draftOfMessage, withChip } from './drafts.ts';
export { isMac } from './keys.ts';
export { FolderField } from './folder.tsx';
export { useAfterAnswers } from './answers.ts';
export { keepInView, roomFor, usePopover } from './popover.ts';
/** What the panel of Web DevTools and the script in the page say to each other. */
export type { Dock, Picked, ShellState, ToPage, ToPanel } from '../devtools/messages.ts';
export type { Ask, Chat, Chip, ChatSummary, Message, Option, Part, Rpc, Subagent, SubagentSummary } from '../base/chat.ts';
export type { Setting, Value } from '../base/profiles.ts';
export type { VaultInfo, VaultsInfo } from '../base/vaults.ts';
export const point = made;
export type { Entry, Point, Verdict } from '../kernel/point.ts';
export type { AgentInfo, Choices, Client, FeatureInfo, HostInfo, LoginThere, Profile, Settings };

/** A place with room for one, and who would fill it. */
export interface Room {
  point: string;
  /** Features that fill it, the one that does first. */
  features: string[];
}

/** See docs/ENTITIES.md. */
export interface LoginInfo extends Omit<Login, 'at'> {
  /** If it is one of the user. */
  folder: string | null;
}
export interface LoginsInfo {
  logins: LoginInfo[];
  /** By profile and feature. */
  uses: Record<string, Record<string, Uses>>;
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
    /** The logins of agents at this computer, and which profile has which. Nothing in a page. */
    logins: Readable<LoginsInfo | undefined>;
    /** The vaults, without a value, and which profile has which. Nothing in a page. */
    vaults: Readable<VaultsInfo | undefined>;
    /** The way to and from other computers. */
    relay: Readable<RelayState | undefined>;
    /** Questions beside a chat (`aside`). They are in no list of chats. */
    asides: Readable<ChatSummary[]>;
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
  app: Omit<open.WindowApi['app'], 'host'> & {
    /** Where the next new chat starts: a host, or null for this computer. */
    host: Cell<string | null>;
    /** Where the window is: at the host of the chat on screen, or of the next one. Pages are always about this computer. */
    here: Readable<string | null>;
    /** One of this chat that is shown in its place. */
    subagent: Cell<{ chat: string; id: string } | null>;
    /** A message that the user wants to see, counted from 1. Whoever draws the chat goes there and empties it. */
    found: Cell<{ chat: string; message: number } | null>;
    /** The draft of any chat of this profile; null for the next new one. */
    draftOf(chat: string | null): Cell<open.Draft>;
    /** The chats on screen: one, or two side by side. `chat` is that of the one with the focus. */
    panes: {
      /** From left to right. */
      all: Readable<Pane[]>;
      focus(pane: Pane): void;
      /** Of two. */
      close(pane: Pane): void;
      /** Beside the chat with the focus, in place of what was there. Null for the next new one. */
      openBeside(chat: string | null): void;
      /** It was removed or put away, so it goes from the screen. */
      leave(chat: string): void;
      /** What was the next new chat is this one from now on. */
      begun(chat: string): void;
    };
    /** The window as if it had one pane, always that with the focus. */
    pane: Pane;
    /** The window was opened for one chat (`ownWindow`). */
    isAlone: boolean;
    ownWindow(chat: string): void;
    /** The message that this window has sent last. */
    sent: Cell<string | null>;
    /** What else new chats start with. In the window of the owner it is kept in the profile. */
    start: Cell<{ agent?: string; wants: Record<string, string> }>;
    /** Another login than the main one, for the next chat only. */
    login: Cell<string | null>;
  };
}

/** What a feature gets that imports this file. */
export const feature = (start: (v: WindowApi) => unknown) => start;

/** The same places, with other words for what is put there or comes from there. */
const known = <V, R>(point: open.Point<any, any>): Point<V, R> => point as Point<V, R>;
type InChat = ComponentType<{ chat: Chat | null }>;
type ListOf<V> = Array<Entry<V>>;
type MapOf<V> = Map<string, Entry<V>>;
export type ToolPart = Extract<Part, { type: 'tool' }>;

/**
 * What is left of the plan. Every maker counts in its own way, so the feature of the agent asks and draws it: in full where the user looks at the
 * context, and with `isShort` beside it all the time, where it should be nothing as long as there is enough. `agent`: its key.
 */
export const AgentUsage = made.list<{ agent: string; render: ComponentType<{ chat: Chat; isShort: boolean }> }>('composer.agent-usage');
/**
 * What fills the memory of the agent, drawn when the user looks at the context. Only the agent itself knows; `instead` is what can be told from
 * the chat alone, for when it does not say.
 */
export const AgentContext = made.list<{ agent: string; render: ComponentType<{ chat: Chat; instead: React.ReactNode }> }>('composer.agent-context');
/**
 * What else can be named behind an `@` in the message, beside files. `find` is asked with every letter; `take` makes of the chosen one what is sent
 * along.
 */
export const MentionSource = made.list<{ find(query: string): Promise<Array<{ key: string; title: string; detail: string }>>; take(key: string): Promise<NewChip> }>('composer.mention');
/** Sends a message as if it was written in the field, with everything the next new chat begins with. Returns the chat. Filled by the message field. */
export const SendMessage = made.one<(text: string, chat: string | null) => Promise<string>>('composer.send');
/** A part of the overview of a chat: what is there beside what was said. It draws nothing as long as there is nothing. */
export const ChatSection = made.list<ComponentType<{ chat: Chat }>>('files.section');
/** Servers that were started for a chat and answer at this computer. */
export interface LocalServer {
  chat: string;
  url: string;
  title: string;
}
export const LocalServers = made.list<Readable<LocalServer[]>>('browser.servers');
/** Shows an address of this computer beside the chat. Without it, the browser of the system does. */
export const ShowAddress = made.one<(url: string) => void>('browser.show');
export const Feed = known<ComponentType<{ chat: Chat }>, Entry<ComponentType<{ chat: Chat }>> | null>(trying.Feed);
export const Composer = known<InChat, Entry<InChat> | null>(trying.Composer);
export const TitleAction = known<InOpenChat, ListOf<InOpenChat>>(trying.TitleAction);
type Links = {
  fileOf(chat: Chat, text: string): trying.NamedFile | null;
  known: Readable<number>;
  open(chat: Chat, file: trying.NamedFile): void;
  menu(chat: Chat, file: trying.NamedFile, at: { x: number; y: number }): void;
};
export const FileLinks = known<Links, Entry<Links> | null>(trying.FileLinks);
export const ComposerPlace = known<InChat, ListOf<InChat>>(trying.ComposerPlace);
export const AboveComposer = known<InChat, ListOf<InChat>>(open.AboveComposer);
export const ComposerAction = known<InChat, ListOf<InChat>>(open.ComposerAction);
export const ComposerFooter = known<InChat, ListOf<InChat>>(open.ComposerFooter);
type Mark = ComponentType<{ chat: ChatSummary }>;
export const ChatMark = known<Mark, ListOf<Mark>>(open.ChatMark);
type Footer = ComponentType<{ chat: Chat; message: Message }>;
export const MessageFooter = known<Footer, ListOf<Footer>>(open.MessageFooter);
/** What is put into a place. */
type Adds<P> = P extends open.Point<infer V, any> ? V : never;
type Action = Omit<Adds<typeof open.ChatAction>, 'isFor'> & { isFor(chat: ChatSummary): boolean };
export const ChatAction = known<Action, MapOf<Action>>(open.ChatAction);
type Look = Omit<Adds<typeof open.ToolLook>, 'match' | 'label' | 'Body'> & { match(call: ToolPart): boolean; label?(call: ToolPart): string; Body?: ComponentType<{ call: ToolPart }> };
export const ToolLook = known<Look, ListOf<Look>>(open.ToolLook);
export const Command = known<Adds<typeof open.Command>, MapOf<Adds<typeof open.Command>>>(open.Command);
export const Page = known<Adds<typeof open.Page>, MapOf<Adds<typeof open.Page>>>(open.Page);
export const Panel = known<Adds<typeof open.Panel>, MapOf<Adds<typeof open.Panel>>>(open.Panel);
export const TopAction = known<Adds<typeof open.TopAction>, MapOf<Adds<typeof open.TopAction>>>(open.TopAction);
export const ComposerMenu = known<Adds<typeof open.ComposerMenu>, MapOf<Adds<typeof open.ComposerMenu>>>(open.ComposerMenu);
export const ComposerCommand = known<Adds<typeof open.ComposerCommand>, MapOf<Adds<typeof open.ComposerCommand>>>(open.ComposerCommand);
export const Card = known<Adds<typeof open.Card>, MapOf<Adds<typeof open.Card>>>(open.Card);
type InOpenChat = ComponentType<{ chat: Chat }>;
export const Banner = known<InOpenChat, ListOf<InOpenChat>>(open.Banner);
/** What a command has said, without what is only for a terminal, and why its shell is over. */
export interface Ran {
  output: string;
  ended: string;
  /** Nothing in it was typed by the user while it ran. */
  isClean: boolean;
}
type Runs = {
  /** `login`: the shell has this one instead of the main one of its agent. */
  run(command: string, login?: string): Promise<void>;
  /** The same, and tells what came of it. Null if the shell was closed before. */
  hear?(command: string): Promise<Ran | null>;
};
/** Runs commands in the terminal for a chat, and has its agent go on from what came of it. Without a chat, that waits in the message. */
/** A plan that waits for the user. */
export interface PlanToReview {
  chat: string;
  /** Markdown. */
  text: string;
  title: string;
  /** What the user can say to it, besides comments. */
  answers: Array<{ name: string; kind?: 'allow' | 'always' | 'reject'; run(): unknown }>;
  /** Brings the comments to the agent, in words that it understands. */
  onComments(message: string): Promise<unknown>;
  children?: React.ReactNode;
}
/** Draws a plan as a document that can be commented on. For features of agents that hand over a plan in a way of their own. */
export const PlanReview = made.one<ComponentType<PlanToReview>>('feed.plan-review');
/** What an answer has changed in files, by their paths, and still could take back. */
export interface FilesOfAnswer {
  /** Edits of the agent name them. */
  own: string[];
  /** They changed in the meantime, and nobody knows by whom. */
  others: string[];
  /** Taken back together with the answer. */
  back: string[];
}
/** What a model is good at, as the user has written it. `agent`: its key. Null where nothing is written. `changed`: whoever draws it follows this. */
export const ModelNotes = made.one<{ of(agent: string, model: Pick<Offered, 'name' | 'about'>): string | null; changed: Readable<unknown> }>('models.notes');
/** Files go back together with the chat. Without it, they stay when messages are taken back. */
export const FilesGoBack = made.one<{
  /** By the id of the answer, also of those that were taken back. */
  of(chat: string): Readable<Record<string, FilesOfAnswer>>;
  /** Before the chat goes back: everything after this message, or nothing and the reason. */
  back(chat: string, message: string, others: boolean): Promise<unknown>;
  /** After the chat has its messages again. */
  forth(chat: string): Promise<unknown>;
}>('feed.files-go-back');
export const RunInChat = made.one<(chat: string | null, commands: string) => Promise<void>>('feed.run');
export const Shell = known<Runs, Entry<Runs> | null>(open.Shell);
export const Log = known<Adds<typeof open.Log>, Entry<Adds<typeof open.Log>> | null>(open.Log);
