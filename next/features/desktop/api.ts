import type { ComponentType } from 'react';
import { point, type Readable } from '@vibeness/sdk/window';

type Icon = ComponentType<{ size?: number }>;

/** The left side of the window. */
export const Sidebar = point.one<ComponentType>('desktop.sidebar');

/** A page of the settings, in place of the chat and with a line in the sidebar. `v.app.page` holds the key of the open one. */
export const Page = point.map<{ title: string; icon: Icon; render: ComponentType }>('desktop.page');

/**
 * At the right of the chat, one at a time. `v.app.panel` holds the key of the open one, and any feature may set it. `count` is
 * shown on the button of the panels when it is not 0. `fills`: without space around it.
 */
export const Panel = point.map<{ title: string; icon: Icon; keys?: string; fills?: boolean; count?(): number; render: ComponentType }>('desktop.panel');

/** In the top bar, after the button that folds the sidebar. */
export const Top = point.list<ComponentType>('desktop.top');

/** A button in the top bar, before the one for a new chat. */
export const TopAction = point.map<{ title: string; icon: Icon; keys?: string; run(): void }>('desktop.action');

/** Between the top bar and the chat. */
export const Banner = point.list<ComponentType>('desktop.banner');

/** Over the whole window, such as a dialog. Each draws nothing while it is closed. */
export const Over = point.list<ComponentType>('desktop.over');

/** In place of an empty chat, as long as it is needed, such as before the very first one. */
export const First = point.list<{ isNeeded: Readable<boolean>; render: ComponentType }>('desktop.first');
