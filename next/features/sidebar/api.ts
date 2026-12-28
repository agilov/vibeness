import type { ComponentType } from 'react';
import { point, type ChatSummary } from '@vibeness/sdk/window';

/** Above everything in the sidebar. */
export const SidebarTop = point.list<ComponentType>('sidebar.top');

/** Before the title of a chat: something small that tells it from the others. */
export const ChatMark = point.list<ComponentType<{ chat: ChatSummary }>>('sidebar.chat-mark');
