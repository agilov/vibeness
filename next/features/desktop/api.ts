import type { ComponentType } from 'react';
import { point, type Cell } from '@vibeness/sdk/window';

/** The left side of the window. */
export const Sidebar = point.one<ComponentType>('desktop.sidebar');

/** Opens in place of the chat. `v.app.page` holds its key. */
export const Page = point.map<{ title: string; icon: ComponentType<{ size?: number }>; render: ComponentType }>('desktop.page');

/** Beside the chat, with a button above. `count` is shown on the button when it is not 0. */
export const Panel = point.map<{ title: string; icon: ComponentType<{ size?: number }>; count?(): number; render: ComponentType }>('desktop.panel');

/** Below everything else, over the whole width, with a button above. The feature may open and close it, too. */
export const Drawer = point.map<{ title: string; icon: ComponentType<{ size?: number }>; open: Cell<boolean>; render: ComponentType }>('desktop.drawer');
