/**
 * `@vibeness/sdk/window/preview`: places that are being tried. They may change or go with any release, so the hub takes no
 * feature that uses them. One that has proved itself moves to `window.tsx`, and stays here under the same name for a while.
 */
import type { ComponentType } from 'react';
import type { Readable } from '../kernel/cell.ts';
import { point as made } from '../kernel/point.ts';
import type { Chat, Points } from './types.ts';

const point: Points = made;

type InChat = ComponentType<{ chat: Chat | null }>;

// ── Whole parts ──
// Room for one: that of Vibeness, until the user picks another on the page of features.

/** The whole window. The product brings one: the desktop, or the panel on a page. */
export const Root = point.one<ComponentType>('window.root');
/** The messages of a chat, and the field to write in. Whoever draws a chat puts them where it likes. */
export const Feed = point.one<ComponentType<{ chat: Chat }>>('window.feed');
export const Composer = point.one<InChat>('window.composer');
/** The left side of the window. */
export const Sidebar = point.one<ComponentType>('desktop.sidebar');

// ── In the window ──

/** In the top bar, after the button that folds the sidebar. */
export const Top = point.list<ComponentType>('desktop.top');
/** Over the whole window, such as a dialog. Each draws nothing while it is closed. */
export const OverWindow = point.list<ComponentType>('desktop.over');
/** The same in Web DevTools, such as the deck. */
export const OverPanel = point.list<ComponentType>('panel.over');
/** In place of an empty chat, as long as it is needed, such as before the very first one. */
export const First = point.list<{ isNeeded: Readable<boolean>; render: ComponentType; /** Somebody wants the chat now. */ skip?(): void }>('desktop.first');
/** Above everything in the sidebar. */
export const SidebarTop = point.list<ComponentType>('sidebar.top');
/** Below the message field, before the folder: on which computer that is. */
export const ComposerPlace = point.list<InChat>('composer.place');
/** Asked right before a message is sent: what else belongs to its end, such as words that are still being heard. */
export const BeforeSend = point.list<() => string>('composer.before-send');
/** Asked about text that is pasted into an empty field. Whoever makes something else of it says true. */
export const Pasted = point.list<(text: string) => boolean>('composer.pasted');
